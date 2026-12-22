const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {applyChanges,validateDraftSyntax}=require('./attachment-edit');
const {validateFiles}=require('./sandbox-workspace');
const {buildEvidenceRecord,normalizeEvidenceRecord,searchEvidenceRecords,MAX_NOTE_CHARS,MAX_PROJECT_NAME_CHARS,MAX_EVIDENCE_PER_CHAT}=require('./evidence-log');
const {containsSecret}=require('./unit-library');
const {extractCheckOutcome,recordVersionCheck,summarizeVersionHistory,resolveRestoreTarget}=require('./version-history');
const {mergeProjectKnowledge,normalizeProjectKnowledge}=require('./project-knowledge');
const {emptyTokenUsage,normalizeTokenUsage,addTokenUsage}=require('./unit-meter');
class ChatStore {
  constructor(folder,codec=null){this.codec=codec;this.folder=folder;this.file=path.join(folder,'fieldwork-chats.json');this.data={chats:[],activeId:null};this.queue=Promise.resolve();}
  async load(){await fs.mkdir(this.folder,{recursive:true});try{const saved=(this.codec?this.codec.decode:JSON.parse)(await fs.readFile(this.file,'utf8'));if(!Array.isArray(saved.chats))throw new Error('Chat data is invalid.');this.data=saved;}catch(e){if(e.code!=='ENOENT')throw e;}if(!this.data.chats.length)await this.create();if(!this.data.chats.some(c=>c.id===this.data.activeId))this.data.activeId=this.data.chats[0].id;let migrated=false;for(const chat of this.data.chats)for(const entry of chat.entries||[])if(!entry.id){entry.id=randomUUID();migrated=true;}if(migrated)await this.mutate(()=>{});return this;}
  // Cold conversations do not change on task/history checkpoints. Cache only
  // those encoded records, keyed by object identity, and bound retained memory.
  encode(cold){
    const {chats,...meta}=this.data;
    const prefix=JSON.stringify(meta);
    const next=new WeakMap();
    let bytes=0;
    const body=chats.map(chat=>{
      const json=(cold&&this.encoded?.get(chat))||JSON.stringify(chat);
      if((bytes+=json.length*2)<=16*1024*1024)next.set(chat,json);
      return json;
    });
    return {json:prefix.slice(0,-1)+(prefix.length===2?'':',')+'"chats":['+body.join(',')+']}',next};
  }
  editChat(id,fn){return this.mutate(fn,id);}
  mutate(fn,id){
    const operation=this.queue.then(async()=>{
      const scoped=typeof id==='string';
      const before=scoped?this.data:structuredClone(this.data);
      const temp=path.join(this.folder,'chats-'+randomUUID()+'.tmp');
      if(scoped){
        this.data={...before,chats:before.chats.map(c=>c.id===id?structuredClone(c):c)};
      }else this.encoded=null;
      try{
        const result=fn(),{json,next}=this.encode(scoped);
        await fs.writeFile(temp,this.codec?this.codec.encode(json):json,{encoding:'utf8',flag:'wx',mode:0o600});
        await fs.rename(temp,this.file);
        this.encoded=next;
        return result;
      }catch(error){
        this.data=before;this.encoded=null;
        await fs.rm(temp,{force:true}).catch(()=>{});
        if(error.code==='ENOSPC'){
          const full=new Error('Not enough free disk space to save this chat. Free some space and try again; the last saved version was kept.');
          full.code='ENOSPC';throw full;
        }
        throw error;
      }
    });
    this.queue=operation.catch(()=>{});
    return operation;
  }
  async projectMap(id){
    await this.queue;
    const c=this.data.chats.find(c=>c.id===id);
    return c?require('./genesis-project').outline(c):null;
  }
  async resumeState(id,input){
    await this.queue;
    const c=this.data.chats.find(c=>c.id===id);
    return {prior:structuredClone(c?.task),resume:require('./genesis-project').resume(c,input)};
  }
  async studioSnapshot(studio,options){
    await this.queue;
    return studio.snapshot({...options,chats:this.data.chats});
  }
  async taskState(id){
    await this.queue;
    const c=this.data.chats.find(c=>c.id===id);
    if(!c)throw Error('Chat not found.');
    return structuredClone({task:c.task,draft:c.draft&&{name:c.draft.name,version:c.draft.version}});
  }
  async list(){await this.queue;return {activeId:this.data.activeId,chats:this.data.chats.map(({id,title,updated})=>({id,title,updated})).sort((a,b)=>b.updated.localeCompare(a.updated))};}
  async get(id){await this.queue;const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');return structuredClone(chat);}
  create(){return this.mutate(()=>{const now=new Date().toISOString();const chat={id:randomUUID(),title:'New chat',created:now,updated:now,entries:[],history:[]};this.data.chats.push(chat);this.data.activeId=chat.id;return structuredClone(chat);});}
  select(id){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');this.data.activeId=id;return structuredClone(chat);});}
  remove(id){return this.mutate(()=>{if(!this.data.chats.some(c=>c.id===id))throw new Error('Chat not found.');this.data.chats=this.data.chats.filter(c=>c.id!==id);if(!this.data.chats.length){const now=new Date().toISOString();this.data.chats.push({id:randomUUID(),title:'New chat',created:now,updated:now,entries:[],history:[]});}if(this.data.activeId===id)this.data.activeId=this.data.chats[0].id;return structuredClone(this.data.chats.find(c=>c.id===this.data.activeId));});}
  append(id,kind,text,trialId=null,directorRunId=null){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');if(!['user','assistant'].includes(kind)||typeof text!=='string'||text.length>300000)throw new Error('Invalid message.');chat.entries.push({id:randomUUID(),kind,text,...(trialId?{trialId}:{}),...(directorRunId?{directorRunId}:{}),at:new Date().toISOString()});chat.updated=new Date().toISOString();if(chat.title==='New chat'&&kind==='user')chat.title=text.replace(/\s+/g,' ').slice(0,54);return structuredClone(chat);});}
  rateMessage(id,entryId,rating,note=''){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id),entry=chat?.entries.find(x=>x.id===entryId);if(!entry||entry.kind!=='assistant')throw new Error('Response not found.');if(![null,'like','dislike'].includes(rating)||typeof note!=='string'||note.length>1000)throw new Error('Invalid feedback.');if(rating)entry.feedback={rating,note:note.trim(),updated:new Date().toISOString()};else delete entry.feedback;return structuredClone(entry);});}
  async feedbackFor(query){await this.queue;const words=new Set(String(query||'').toLowerCase().match(/[a-z0-9]{4,}/g)||[]),examples=[];for(const chat of this.data.chats){let request='';for(const entry of chat.entries||[]){if(entry.kind==='user')request=entry.text;else if(entry.kind==='assistant'&&entry.feedback){const sample=`${request} ${entry.text} ${entry.feedback.note||''}`.toLowerCase();let score=0;for(const word of words)if(sample.includes(word))score++;examples.push({rating:entry.feedback.rating,note:entry.feedback.note||'',request:request.slice(0,300),response:entry.text.slice(0,400),updated:entry.feedback.updated||entry.at,score});}}}return examples.filter(x=>x.score>0).sort((a,b)=>b.score-a.score||String(b.updated).localeCompare(String(a.updated))).slice(0,4).map(({score,updated,...rest})=>rest);}
  saveOversight(id,report,lesson={},learning=false){return this.editChat(id,()=>{
    const c=this.data.chats.find(row=>row.id===id);if(!c?.task||!report)return;
    c.task.oversight=structuredClone(report);
    if(learning&&!c.task.interventionCounted&&['completed','incomplete'].includes(report.stage)&&lesson?.outcome){
      require('./defender-outcomes').record(c,report.kind,lesson.outcome);
      c.task.interventionCounted=true;
    }
    if(learning&&report.stage==='completed'){
      for(const key of ['anchors','revision'])if(lesson?.[key]===true){
        c.reviewLessons??={};c.reviewLessons[key]=Math.min(1000,(Number(c.reviewLessons[key])||0)+1);
      }
    }
  });}
  saveStudioCheckpoint(id,ref){return this.editChat(id,()=>{
  const task=this.data.chats.find(c=>c.id===id)?.task;
  if(!task)throw Error('No active Blender task.');
  if(ref)task.studioResume=structuredClone(ref);else delete task.studioResume;
 });}
 saveBlenderTurn(id,history,receipt){return this.editChat(id,()=>{const c=this.data.chats.find(c=>c.id===id);if(!c)throw Error('Chat not found.');c.history=structuredClone(history);if(receipt)c.blenderBuilds=[...(c.blenderBuilds||[]),structuredClone(receipt)].slice(-60);c.updated=new Date().toISOString();});}
  saveHistory(id,history){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');chat.history=structuredClone(history);chat.updated=new Date().toISOString();});}
  saveAttachments(id,items){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');chat.textAttachments=chat.textAttachments||[];for(const item of items){if(!['text','document'].includes(item.kind)||typeof item.name!=='string'||typeof item.text!=='string')continue;chat.textAttachments=chat.textAttachments.filter(a=>a.name!==item.name);chat.textAttachments.push({name:item.name,text:item.text});}chat.textAttachments=chat.textAttachments.slice(-10);return chat.textAttachments.map(a=>a.name);});}
  _resolveDraft(chat,name=null){if(!chat)return null;if(typeof name==='string'&&name.trim()){const key=name.trim().toLowerCase();if(chat.draft&&chat.draft.name.toLowerCase()===key)return {draft:chat.draft,isActive:true,key};if(chat.drafts&&chat.drafts[key])return {draft:chat.drafts[key],isActive:false,key};return null;}return chat.draft?{draft:chat.draft,isActive:true,key:chat.draft.name.toLowerCase()}:null;}
  async listDrafts(id){await this.queue;const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');const files=chat.sandboxFiles||[];const checks=chat.previewObservations||[];const alts=chat.alternatives||[];const items=[];const add=(d,active)=>{if(!d)return;const key=d.name.toLowerCase();const bytes=Buffer.from(d.text);const isHtml=/\.html?$/i.test(d.name)||/^(?:\s|<!--[^]*?-->)*(?:<!doctype\s+html|<html(?:\s|>))/i.test(d.text);const savedMatchesSandbox=files.some(f=>f.name.toLowerCase()===key&&Buffer.from(f.data,'base64').equals(bytes));const alternativesCount=alts.filter(x=>x.draftName?x.draftName.toLowerCase()===key:active).length;const observationsCount=checks.filter(x=>x.version===d.version&&(x.draftName?x.draftName.toLowerCase()===key:active)).length;items.push({name:d.name,version:d.version,bytes:bytes.length,active,isHtml,savedMatchesSandbox,alternativesCount,observationsCount});};if(chat.draft)add(chat.draft,true);for(const key of Object.keys(chat.drafts||{}).sort())add(chat.drafts[key],false);return {activeDraft:chat.draft?.name||null,drafts:items};}
  async getDraft(id,name=null){await this.queue;const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');const resolved=this._resolveDraft(chat,name);if(!resolved){if(typeof name==='string'&&name.trim()){const available=[...(chat.draft?[chat.draft.name]:[]),...Object.values(chat.drafts||{}).map(d=>d.name)];throw new Error(available.length?`Draft "${name.trim()}" not found. Available drafts: ${available.join(', ')}.`:'Start a draft first.');}throw new Error('Start a draft first.');}return structuredClone({...resolved.draft,active:resolved.isActive});}
  startNewDraft(id,name,content,{overwrite=false}={}){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');if(typeof name!=='string'||!name||name.length>200||typeof content!=='string'||!content||Buffer.byteLength(content)>128*1024||content.includes('\0'))throw new Error('Provide a valid draft name and initial text under 128 KB.');const key=name.toLowerCase();const existingActive=chat.draft&&chat.draft.name.toLowerCase()===key?chat.draft:null;const existingStashed=!existingActive&&chat.drafts&&chat.drafts[key]?chat.drafts[key]:null;const existing=existingActive||existingStashed;if(existing&&!overwrite){throw new Error(`Draft "${existing.name}" already exists (v${existing.version}). Pass overwrite: true to replace it with new content, use draft(action="edit", name=${JSON.stringify(existing.name)}, ...) to modify it, draft(action="read", name=${JSON.stringify(existing.name)}) to inspect it, or draft(action="delete", name=${JSON.stringify(existing.name)}) to discard it.`);}let switchedFrom=null;if(existingActive){existingActive.text=content;existingActive.original='';existingActive.version++;delete existingActive.previousChecks;delete existingActive.experimentLabel;return {name:existingActive.name,version:existingActive.version,resumed:false,overwritten:true};}if(chat.draft){switchedFrom=chat.draft.name;chat.drafts=chat.drafts||{};chat.drafts[chat.draft.name.toLowerCase()]=chat.draft;const keys=Object.keys(chat.drafts);while(keys.length>32){delete chat.drafts[keys.shift()];}}if(existingStashed){delete chat.drafts[key];existingStashed.text=content;existingStashed.original='';existingStashed.version++;delete existingStashed.previousChecks;delete existingStashed.experimentLabel;chat.draft=existingStashed;return {name:existingStashed.name,version:existingStashed.version,resumed:false,overwritten:true,...(switchedFrom?{switchedFrom}:{})};}chat.draft={name,original:'',text:content,version:0};return {name,version:0,resumed:false,overwritten:false,...(switchedFrom?{switchedFrom}:{})};});}
  deleteDraft(id,name=null){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');const resolved=this._resolveDraft(chat,name);if(!resolved){if(typeof name==='string'&&name.trim()){const available=[...(chat.draft?[chat.draft.name]:[]),...Object.values(chat.drafts||{}).map(d=>d.name)];throw new Error(available.length?`Draft "${name.trim()}" not found. Available drafts: ${available.join(', ')}.`:'No drafts exist in this chat.');}throw new Error('No active draft to delete.');}const removed=resolved.draft;if(resolved.isActive){if(chat.drafts&&chat.drafts[resolved.key])delete chat.drafts[resolved.key];const remainingKeys=Object.keys(chat.drafts||{});if(remainingKeys.length){const promoteKey=remainingKeys[remainingKeys.length-1];chat.draft=chat.drafts[promoteKey];delete chat.drafts[promoteKey];}else{chat.draft=null;}}else if(chat.drafts&&chat.drafts[resolved.key]){delete chat.drafts[resolved.key];}chat.updated=new Date().toISOString();const remainingDrafts=[...(chat.draft?[chat.draft.name]:[]),...Object.values(chat.drafts||{}).map(d=>d.name)];return {deleted:true,name:removed.name,version:removed.version,activeDraft:chat.draft?.name||null,remainingDrafts};});}
  startDraft(id,name){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');if(typeof name!=='string'||!name)throw new Error('Attachment not available in this chat.');const key=name.toLowerCase();if(chat.draft&&chat.draft.name.toLowerCase()===key){return {name:chat.draft.name,version:chat.draft.version,resumed:true};}const stashed=chat.drafts?.[key]||null;const item=!stashed?(chat.textAttachments||[]).find(x=>x.name===name):null;if(!stashed&&!item)throw new Error('Attachment not available in this chat.');let switchedFrom=null;if(chat.draft){switchedFrom=chat.draft.name;chat.drafts=chat.drafts||{};chat.drafts[chat.draft.name.toLowerCase()]=chat.draft;const keys=Object.keys(chat.drafts);while(keys.length>32){delete chat.drafts[keys.shift()];}}if(stashed){chat.draft=stashed;delete chat.drafts[key];return {name:chat.draft.name,version:chat.draft.version,resumed:true,...(switchedFrom?{switchedFrom}:{})};}chat.draft={name,original:item.text,text:item.text,version:0};return {name,version:0,resumed:false,...(switchedFrom?{switchedFrom}:{})};});}
  updateDraft(id,changes,version,name=null){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);const resolved=this._resolveDraft(chat,name);const draft=resolved?.draft;if(!draft){if(typeof name==='string'&&name.trim()){const available=[...(chat?.draft?[chat.draft.name]:[]),...Object.values(chat?.drafts||{}).map(d=>d.name)];throw new Error(available.length?`Draft "${name.trim()}" not found. Available drafts: ${available.join(', ')}.`:'Start a draft first.');}throw new Error('Start a draft first.');}const effectiveVersion=(version===undefined||version===null)?draft.version:version;if(!Number.isInteger(effectiveVersion))throw new Error(`Provide the current draft version as a number. Current version is ${draft.version}; no changes were applied.`);if(effectiveVersion!==draft.version)throw new Error(`Draft version changed; current version is ${draft.version}. No changes were applied. Read it before retrying.`);const updated=applyChanges(draft.text,changes);if(updated===draft.text)throw new Error('Changes have no effect.');const beforeSyntax=validateDraftSyntax(draft.name,draft.text);if(beforeSyntax.ok){const afterSyntax=validateDraftSyntax(draft.name,updated);if(!afterSyntax.ok)throw new Error(`Syntax check failed after edit (rolled back; version remains ${draft.version}): ${afterSyntax.detail}`);}draft.text=updated;draft.version++;delete draft.previousChecks;delete draft.experimentLabel;return {name:draft.name,version:draft.version,active:resolved.isActive};});}
  saveAgentReport(id,report){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');if(!report||typeof report.label!=='string'||report.label.length>160||typeof report.report!=='string'||report.report.length>16000)throw new Error('Invalid agent report.');chat.agentReports=chat.agentReports||[];const entry={id:randomUUID(),label:report.label,assignment:String(report.assignment||'').slice(0,1800),activity:String(report.activity||'').slice(0,300),report:report.report,thinking:String(report.thinking||'').slice(-48000),notice:String(report.notice||'').slice(0,1000),startedAt:Number.isFinite(report.startedAt)?report.startedAt:null,endedAt:Number.isFinite(report.endedAt)?report.endedAt:null,timeline:Array.isArray(report.timeline)?report.timeline.slice(-100).map(x=>({activity:String(x.activity||'').slice(0,500),url:String(x.url||'').slice(0,1000)})):[]};chat.agentReports.push(entry);if(chat.agentReports.length>30)chat.agentReports.shift();return structuredClone(entry);});}
  addArtifact(id,item){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');if(!item||!['source','file'].includes(item.kind)||typeof item.value!=='string'||item.value.length>2000||typeof item.title!=='string'||item.title.length>300)throw new Error('Invalid item.');chat.artifacts=chat.artifacts||[];const existing=chat.artifacts.find(x=>x.kind===item.kind&&x.value===item.value);if(existing)return structuredClone(existing);const entry={id:randomUUID(),kind:item.kind,value:item.value,title:item.title,detail:String(item.detail||'').slice(0,1000),created:new Date().toISOString()};chat.artifacts.push(entry);if(chat.artifacts.length>200)chat.artifacts.shift();return structuredClone(entry);});}
  archiveMessages(id,messages){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');if(!Array.isArray(messages))throw new Error('Invalid archive batch.');const entries=messages.map(m=>({id:randomUUID(),role:String(m.role||'unknown').slice(0,30),text:typeof m.content==='string'?m.content:JSON.stringify(m.content??''),toolCalls:Array.isArray(m.tool_calls)?structuredClone(m.tool_calls):undefined,at:new Date().toISOString()}));const next=[...(chat.archive||[]),...entries];if(next.length>4000||Buffer.byteLength(JSON.stringify(next))>20*1024*1024)throw new Error('This chat’s local history archive is full; compaction was not performed.');chat.archive=next;chat.updated=new Date().toISOString();return entries.length;});}
  commitReviewedDraft(id,version,entry,previousData,stillActive,draftName=null,expectedDraftData=null){
    return this.editChat(id,()=>{
      const chat=this.data.chats.find(c=>c.id===id);
      if(!stillActive())throw Error('Save interrupted.');
      const resolved=draftName
        ? this._resolveDraft(chat,draftName)
        : (this._resolveDraft(chat,entry.name) || (chat?.draft ? {draft:chat.draft,isActive:true} : null));
      const targetDraft=resolved?.draft||null;
      const expectedB64=typeof expectedDraftData==='string'&&expectedDraftData?expectedDraftData:entry.data;
      if(targetDraft?.version!==version || Buffer.from(targetDraft.text).toString('base64')!==expectedB64)throw Error('The reviewed draft changed. Review the current version.');
      const files=chat.sandboxFiles||[];
      const sameName=file=>file.name.toLowerCase()===entry.name.toLowerCase();
      if(files.find(sameName)?.data!==previousData)throw Error('The destination changed during review.');
      chat.sandboxFiles=validateFiles([...files.filter(file=>!sameName(file)),entry]);
      chat.updated=new Date().toISOString();
    });
  }
  saveSandboxFiles(id,files){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');chat.sandboxFiles=validateFiles(files);chat.updated=new Date().toISOString();return chat.sandboxFiles.map(x=>({name:x.name,bytes:Buffer.from(x.data,'base64').length}));});}
  upsertSandboxFile(id,entry){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');const files=chat.sandboxFiles||[];const key=String(entry?.name||'').toLowerCase();chat.sandboxFiles=validateFiles([...files.filter(f=>f.name.toLowerCase()!==key),entry]);chat.updated=new Date().toISOString();return {name:entry.name,bytes:Buffer.from(entry.data,'base64').length};});}
  deleteSandboxFile(id,filePath){
    return this.editChat(id,()=>{
      const chat=this.data.chats.find(c=>c.id===id);
      if(!chat)throw new Error('Chat not found.');
      const target=String(filePath||'').trim();
      if(!target||target.length>200||target.includes('\\')||target.startsWith('/')||target.split('/').some(p=>!p||p==='.'||p==='..'))throw new Error('Invalid sandbox file path.');
      const files=chat.sandboxFiles||[];
      const key=target.toLowerCase();
      const idx=files.findIndex(f=>f.name.toLowerCase()===key);
      if(idx<0){
        const avail=files.map(f=>f.name);
        throw new Error(avail.length?`Sandbox file "${target}" not found. Available sandbox files: ${avail.join(', ')}.`:`Sandbox file "${target}" not found (sandbox is empty).`);
      }
      const removed=files[idx];
      const freedBytes=Buffer.from(removed.data,'base64').length;
      const next=files.filter((_,i)=>i!==idx);
      chat.sandboxFiles=next;
      let clearedDraftName=null;
      if(chat.draft&&chat.draft.name.toLowerCase()===key){
        clearedDraftName=chat.draft.name;
        if(chat.drafts&&chat.drafts[key])delete chat.drafts[key];
        const remainingKeys=Object.keys(chat.drafts||{});
        if(remainingKeys.length){
          const promoteKey=remainingKeys[remainingKeys.length-1];
          chat.draft=chat.drafts[promoteKey];
          delete chat.drafts[promoteKey];
        }else{
          chat.draft=null;
        }
      }else if(chat.drafts&&chat.drafts[key]){
        clearedDraftName=chat.drafts[key].name;
        delete chat.drafts[key];
      }
      chat.updated=new Date().toISOString();
      const remainingBytes=next.reduce((sum,f)=>sum+Buffer.from(f.data,'base64').length,0);
      return {deleted:true,name:removed.name,freedBytes,remainingCount:next.length,remainingBytes,clearedDraft:Boolean(clearedDraftName),...(clearedDraftName?{clearedDraftName}:{})};
    });
  }
  startTask(id,goal,reviewGoal="",checkpoint=null,readOnly=false){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');if(['running','failed','stopped','incomplete','paused_for_review'].includes(chat.task?.status)){
      chat.lastInterrupted={...chat.task,status:chat.task.status==='running'?'interrupted':chat.task.status};
    }
    chat.task={goal:String(goal).slice(0,50000),...(readOnly?{studioReadOnly:true}:{}),...(reviewGoal?{reviewGoal}:{}),...(checkpoint?{checkpoint:structuredClone(checkpoint),...(Array.isArray(chat.task?.plan)?{plan:structuredClone(chat.task.plan)}:{})}:{}),directions:[],actions:[],status:'running',started:new Date().toISOString()};return structuredClone(chat.task);});}
  setTaskPlan(id,steps){return this.editChat(id,()=>{const task=this.data.chats.find(c=>c.id===id)?.task;if(!task)throw new Error('No active task.');if(!Array.isArray(steps)||steps.length<1||steps.length>8)throw new Error('Provide one to eight plan steps.');const plan=steps.map(s=>{if(!s||typeof s.title!=='string'||!s.title.trim()||s.title.length>180||!['pending','in_progress','done','blocked'].includes(s.status)||typeof s.check!=='string'||!s.check.trim()||s.check.length>300)throw new Error('Each step needs a short title, status, and concrete check.');return {title:s.title.trim(),status:s.status,check:s.check.trim()};});if(plan.filter(s=>s.status==='in_progress').length>1)throw new Error('Only one step may be in progress.');task.plan=plan;return structuredClone(plan);});}
  taskDirection(id,text){return this.editChat(id,()=>{const task=this.data.chats.find(c=>c.id===id)?.task;if(!task)return;task.directions.push(String(text).slice(0,50000));task.directions=task.directions.slice(-20);});}
  experiment(id,version,operation,value,name=null){
    return this.editChat(id,()=>{
      const chat=this.data.chats.find(c=>c.id===id);
      const alternatives=chat?(chat.alternatives ||= []):[];
      let resolved=this._resolveDraft(chat,name);
      if(!resolved && operation==='switch'){
        const hit=alternatives.find(x=>x.id===value);
        if(hit?.draftName)resolved=this._resolveDraft(chat,hit.draftName);
      }
      const draft=resolved?.draft;
      if(!draft || draft.version!==version)throw Error('The draft changed. Select its current revision and try again.');
      const draftKey=draft.name.toLowerCase();
      const sameDraftAlt=x=>x.draftName?x.draftName.toLowerCase()===draftKey:resolved.isActive;
      const draftAlts=alternatives.filter(sameDraftAlt);
      const snapshot={draftName:draft.name,text:draft.text,revision:version,checks:[...(draft.previousChecks||[]),...(chat.previewObservations||[]).filter(x=>x.version===version&&(x.draftName?x.draftName.toLowerCase()===draftKey:resolved.isActive))].slice(-48)};
      if(operation==='keep'){
        if(typeof value!=='string'||!value.trim()||value.length>80)throw Error('Name this version in 1–80 characters.');
        if(draftAlts.length>=8)throw Error('All eight version slots are occupied. Switch between existing versions.');
        if(draftAlts.some(x=>x.text===draft.text))throw Error('This version is already kept.');
        alternatives.push({...snapshot,id:randomUUID(),label:value.trim()});
      }else if(operation==='switch'){
        const index=alternatives.findIndex(x=>x.id===value&&sameDraftAlt(x));
        if(index<0)throw Error('Version unavailable.');
        const target=alternatives[index];
        if(target.text===draft.text)throw Error('Already using this version.');
        alternatives[index]={...snapshot,id:randomUUID(),label:draft.experimentLabel||('Revision '+version)};
        draft.text=target.text;draft.version++;draft.experimentLabel=target.label;
        draft.previousChecks=target.checks;
      }else throw Error('Unknown version action.');
      return {name:draft.name,version:draft.version,count:alternatives.filter(sameDraftAlt).length};
    });
  }
  observePreview(id,version,action,result,changed=false,draftName=null,meta={}){
    return this.editChat(id,()=>{
      const chat=this.data.chats.find(c=>c.id===id);
      const resolved=this._resolveDraft(chat,draftName);
      const target=resolved?.draft;
      if(!chat || !target || target.version!==version)return;
      const entry={draftName:target.name,version,action,result,at:new Date().toISOString()};
      if(changed && ['preview_test_click','preview_test_key'].includes(action)){
        const cp={name:target.name,text:target.text,version,check:entry};
        chat.testedCheckpoint=cp;
        chat.testedCheckpoints=chat.testedCheckpoints||{};
        chat.testedCheckpoints[target.name.toLowerCase()]=cp;
      }
      chat.previewObservations=[...(chat.previewObservations||[]),entry].slice(-48);
      const check=extractCheckOutcome(action,result,{...(meta&&typeof meta==='object'?meta:{}),at:entry.at});
      const updated=recordVersionCheck(chat.verifiedVersions||[],{
        draftName:target.name,
        version:target.version,
        text:target.text,
        check,
        label:target.experimentLabel||null,
        restoredFromVersion:Number.isInteger(target.restoredFromVersion)?target.restoredFromVersion:null
      });
      chat.verifiedVersions=updated.entries;
      chat.updated=entry.at;
    });
  }
  recordVerifiedVersion(id,{draftName=null,version=null,action='draft_preview',result='',meta={}}={}){
    return this.editChat(id,()=>{
      const chat=this.data.chats.find(c=>c.id===id);
      if(!chat)throw new Error('Chat not found.');
      const resolved=this._resolveDraft(chat,draftName);
      const target=resolved?.draft;
      if(!target)return null;
      const ver=Number.isInteger(version)?version:target.version;
      if(ver!==target.version)return null;
      const check=extractCheckOutcome(action,result,meta);
      const updated=recordVersionCheck(chat.verifiedVersions||[],{
        draftName:target.name,
        version:target.version,
        text:target.text,
        check,
        label:target.experimentLabel||null,
        restoredFromVersion:Number.isInteger(target.restoredFromVersion)?target.restoredFromVersion:null
      });
      chat.verifiedVersions=updated.entries;
      chat.updated=new Date().toISOString();
      return summarizeVersionHistory(chat.verifiedVersions,target.name,target.version);
    });
  }
  async getVersionHistory(id,name=null){
    await this.queue;
    const chat=this.data.chats.find(c=>c.id===id);
    if(!chat)throw new Error('Chat not found.');
    const resolved=this._resolveDraft(chat,name);
    const resolvedName=resolved?.draft?.name||(typeof name==='string'&&name.trim()?name.trim():null);
    const currentVer=resolved?.draft&&Number.isInteger(resolved.draft.version)?resolved.draft.version:null;
    return summarizeVersionHistory(chat.verifiedVersions||[],resolvedName,currentVer);
  }
  restoreVerifiedVersion(id,{name=null,target='best',version=null,versionId=null}={}){
    return this.editChat(id,()=>{
      const chat=this.data.chats.find(c=>c.id===id);
      if(!chat)throw new Error('Chat not found.');
      const resolved=this._resolveDraft(chat,name);
      const resolvedName=resolved?.draft?.name||(typeof name==='string'&&name.trim()?name.trim():null);
      const hit=resolveRestoreTarget(chat.verifiedVersions||[],{draftName:resolvedName,target,version,versionId});
      if(!hit.ok)throw new Error(hit.error);
      const source=hit.entry;
      if(typeof source.text!=='string'||!source.text)throw new Error('Preserved version code is empty and cannot be restored.');
      let draft=resolved?.draft||null;
      let isActive=Boolean(resolved?.isActive);
      if(!draft){
        const fallback=this._resolveDraft(chat,source.draftName);
        draft=fallback?.draft||null;
        isActive=Boolean(fallback?.isActive);
      }
      if(!draft){
        chat.draft={name:source.draftName,original:'',text:source.text,version:0,restoredFromVersion:source.version,previousChecks:structuredClone(source.checks||[])};
        draft=chat.draft;
        isActive=true;
      }else{
        if(draft.text===source.text){
          const summary=summarizeVersionHistory(chat.verifiedVersions||[],draft.name,draft.version);
          return {restored:false,alreadyCurrent:true,name:draft.name,version:draft.version,restoredFromVersion:source.version,restoredRole:hit.role,score:source.score,status:source.status,summary};
        }
        draft.text=source.text;
        draft.version++;
        draft.restoredFromVersion=source.version;
        draft.experimentLabel=source.label||`Restored v${source.version}`;
        draft.previousChecks=structuredClone(source.checks||[]);
      }
      const restoredRec={
        id:`ver-${randomUUID().slice(0,8)}`,
        draftName:draft.name,
        version:draft.version,
        label:draft.experimentLabel||`Restored v${source.version}`,
        text:draft.text,
        bytes:Buffer.byteLength(draft.text,'utf8'),
        restoredFromVersion:source.version,
        capturedAt:new Date().toISOString(),
        updatedAt:new Date().toISOString(),
        checks:structuredClone(source.checks||[]),
        status:source.status,
        score:source.score,
        metrics:structuredClone(source.metrics||{})
      };
      chat.verifiedVersions=[...(chat.verifiedVersions||[]),restoredRec];
      chat.updated=restoredRec.updatedAt;
      const summary=summarizeVersionHistory(chat.verifiedVersions,draft.name,draft.version);
      return {restored:true,active:isActive,name:draft.name,version:draft.version,restoredFromVersion:source.version,restoredRole:hit.role,score:source.score,status:source.status,bytes:restoredRec.bytes,summary};
    });
  }
  taskAction(id,name,ok,detail){return this.editChat(id,()=>{const task=this.data.chats.find(c=>c.id===id)?.task;if(!task)return;task.actions.push({name:String(name).slice(0,100),ok:!!ok,detail:String(detail||'').slice(0,400),at:new Date().toISOString()});task.actions=task.actions.slice(-100);});}
  finishTask(id,status,pipWork){return this.editChat(id,()=>{const task=this.data.chats.find(c=>c.id===id)?.task;if(!task)return;if(pipWork)task.pipWork=structuredClone(pipWork);task.status=status;task.ended=new Date().toISOString();});}
  updateProject(id,patch){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');if(!patch||typeof patch!=='object'||Array.isArray(patch))throw new Error('Invalid project update.');const allowed=['name','goal','progress','decisions','next_steps','sources'];const project={...(chat.project||{})};for(const key of Object.keys(patch)){const cap=key==='name'?MAX_PROJECT_NAME_CHARS:6000;if(!allowed.includes(key)||typeof patch[key]!=='string'||patch[key].length>cap)throw new Error(`Invalid project field: ${key}`);project[key]=key==='name'?patch[key].trim():patch[key];}project.updated=new Date().toISOString();chat.project=project;chat.updated=project.updated;return structuredClone(project);});}
  recordProjectKnowledge(id,{verifiedFact=null,deadEnd=null,clearDeadEnds=null}={}){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');const project={...(chat.project||{})};const merged=mergeProjectKnowledge(project,{verifiedFact,deadEnd,clearDeadEnds});if(!merged.changed)return structuredClone(normalizeProjectKnowledge(project));project.verifiedFacts=merged.knowledge.verifiedFacts;project.deadEnds=merged.knowledge.deadEnds;project.updated=new Date().toISOString();chat.project=project;chat.updated=project.updated;return structuredClone(merged.knowledge);});}
  addEvidence(id,record){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');chat.evidence=chat.evidence||[];const built=buildEvidenceRecord(record,{existing:chat.evidence,chatId:chat.id,chatTitle:chat.title,defaultProjectName:chat.project?.name||''});if(built.duplicate){const idx=chat.evidence.findIndex(x=>x.id===built.existingId);if(idx>=0)chat.evidence[idx]=built.record;if(built.noteUpdated)chat.updated=built.record.updatedAt||new Date().toISOString();return structuredClone({...built.record,duplicate:true,noteUpdated:built.noteUpdated});}if(chat.evidence.length>=MAX_EVIDENCE_PER_CHAT)throw new Error(`This project has reached its evidence limit (${MAX_EVIDENCE_PER_CHAT} records).`);chat.evidence.push(built.record);chat.updated=built.record.collectedAt;return structuredClone({...built.record,duplicate:false,noteUpdated:false});});}
  updateEvidenceNote(id,evidenceId,note,projectName){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');chat.evidence=chat.evidence||[];const idx=chat.evidence.findIndex(x=>x.id===evidenceId||String(x.ref||'').toUpperCase()===String(evidenceId||'').trim().toUpperCase());if(idx<0)throw new Error('Evidence record not found.');if(typeof note!=='string'||note.length>MAX_NOTE_CHARS)throw new Error(`Note must be under ${MAX_NOTE_CHARS} characters.`);const trimmedNote=note.trim();if(trimmedNote&&containsSecret(trimmedNote))throw new Error('Refused to save note: looks like a secret or credential.');const normalized=normalizeEvidenceRecord(chat.evidence[idx],{chatId:chat.id,chatTitle:chat.title,defaultProjectName:chat.project?.name||'',fallbackIndex:idx+1});normalized.whyCollected=trimmedNote;normalized.note=trimmedNote;if(typeof projectName==='string'&&projectName.trim()){const cleanProj=projectName.trim().slice(0,MAX_PROJECT_NAME_CHARS);if(containsSecret(cleanProj))throw new Error('Refused to save project name: looks like a secret or credential.');normalized.projectName=cleanProj;}normalized.updatedAt=new Date().toISOString();chat.evidence[idx]=normalized;chat.updated=normalized.updatedAt;return structuredClone(normalized);});}
  async listEvidence({chatId=null,scope='chat'}={}){await this.queue;const targets=scope==='all'?this.data.chats:this.data.chats.filter(c=>c.id===(chatId||this.data.activeId));const records=[];for(const chat of targets){const list=Array.isArray(chat.evidence)?chat.evidence:[];for(let i=0;i<list.length;i++){const norm=normalizeEvidenceRecord(list[i],{chatId:chat.id,chatTitle:chat.title,defaultProjectName:chat.project?.name||'',fallbackIndex:i+1});if(norm)records.push(norm);}}return structuredClone(records);}
  async searchEvidence({chatId=null,scope='chat',query='',project='',domain='',ref='',limit=25}={}){const records=await this.listEvidence({chatId,scope});return searchEvidenceRecords(records,{query,project,domain,ref,limit});}
  removeEvidence(id,evidenceId){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');chat.evidence=(chat.evidence||[]).filter(x=>x.id!==evidenceId);return structuredClone(chat.evidence);});}
  async getTokenUsage(id){await this.queue;const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');const raw=chat.tokenUsage&&typeof chat.tokenUsage==='object'?chat.tokenUsage:emptyTokenUsage();return structuredClone({...normalizeTokenUsage(raw),runs:Math.max(0,Math.round(Number(raw.runs)||0)),updatedAt:raw.updatedAt||null});}
  addTokenUsage(id,delta,runKey=null){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');const inc=normalizeTokenUsage(delta);const prevRaw=chat.tokenUsage&&typeof chat.tokenUsage==='object'?chat.tokenUsage:{};const seen=Array.isArray(prevRaw.recordedRunKeys)?prevRaw.recordedRunKeys.slice(-24):[];const key=typeof runKey==='string'&&runKey.trim()?runKey.trim():null;if(key&&seen.includes(key))return structuredClone({...normalizeTokenUsage(prevRaw),runs:Math.max(0,Math.round(Number(prevRaw.runs)||0)),updatedAt:prevRaw.updatedAt||null});if(inc.total<=0&&inc.requests<=0)return structuredClone({...normalizeTokenUsage(prevRaw),runs:Math.max(0,Math.round(Number(prevRaw.runs)||0)),updatedAt:prevRaw.updatedAt||null});const next={...addTokenUsage(prevRaw,inc),runs:Math.max(0,Math.round(Number(prevRaw.runs)||0))+1,updatedAt:new Date().toISOString(),recordedRunKeys:key?[...seen,key].slice(-24):seen};chat.tokenUsage=next;chat.updated=next.updatedAt;return structuredClone({...normalizeTokenUsage(next),runs:next.runs,updatedAt:next.updatedAt});});}
  saveUnitMetrics(id,trace){return this.editChat(id,()=>{const chat=this.data.chats.find(c=>c.id===id);if(!chat)throw new Error('Chat not found.');if(!trace||typeof trace!=='object')throw new Error('Invalid unit metrics trace.');const clean=structuredClone(trace);if(Array.isArray(clean.stepHistory)&&clean.stepHistory.length>200)clean.stepHistory=clean.stepHistory.slice(-200);const prior=Array.isArray(chat.unitMetrics?.recent)?chat.unitMetrics.recent:[];chat.unitMetrics={latest:clean,recent:[...prior,clean].slice(-10)};if(clean.tokenUsage&&typeof clean.tokenUsage==='object'){const inc=normalizeTokenUsage(clean.tokenUsage);const prevRaw=chat.tokenUsage&&typeof chat.tokenUsage==='object'?chat.tokenUsage:{};const seen=Array.isArray(prevRaw.recordedRunKeys)?prevRaw.recordedRunKeys.slice(-24):[];const runKey=clean.startedAt?`${clean.startedAt}|${clean.endedAt||''}`:null;if((inc.total>0||inc.requests>0)&&(!runKey||!seen.includes(runKey))){chat.tokenUsage={...addTokenUsage(prevRaw,inc),runs:Math.max(0,Math.round(Number(prevRaw.runs)||0))+1,updatedAt:new Date().toISOString(),recordedRunKeys:runKey?[...seen,runKey].slice(-24):seen};}}chat.updated=new Date().toISOString();return structuredClone(chat.unitMetrics);});}
}
module.exports={ChatStore};
