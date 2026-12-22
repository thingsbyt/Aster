// Retain only worker numbers, coarse stages and timestamps. A reader's
// assignment, URL, screenshot, query or report never enters this summary.
function createResearchProgress(){
 let running=false,batch=null,reads=0;
 const finished=['completed','blocked','failed','timed out','stopped','incomplete'];
 function event(type,value,now=Date.now()){
  if(type==='task-running'){
   running=!!value;batch=null;reads=0;return;
  }
  if(!running)return;
  if(type==='research-batch'){
   batch=null;
   if(!['read','search'].includes(value?.kind)||!Number.isSafeInteger(value.count)||value.count<1||value.count>64)return;
   const label=value.kind==='read'?'Source reader':'Web search';
   batch={kind:value.kind,workers:Array.from({length:value.count},(_,i)=>({label:label+' '+(i+1),stage:'starting',at:now}))};
   return;
  }
  if(!batch||type!=='agent-visual'||typeof value?.activity!=='string')return;
  const worker=batch.workers.find(w=>w.label===value.label);
  if(!worker||finished.includes(worker.stage))return;
  let stage=value.activity.trim().toLowerCase();
  if(stage==='failed'&&value.timedOut)stage='timed out';
  if(batch.kind==='search'&&/^\d+ links? found$/.test(stage))stage='completed';
  if(stage.startsWith('typing search'))stage='entering query';
  if(!finished.includes(stage)&&!['opening source','searching','preparing browser','page loaded','reading page','entering query','opening a search result'].includes(stage))return;
  // Repainting the same stage must not reset the waiting clock.
  if(stage===worker.stage)return;
  worker.stage=stage;worker.at=now;
  if(batch.kind==='read'&&stage==='completed')reads++;
 }
 function summary(now=Date.now()){
  if(!batch)return null;
  const {workers,kind}=batch;
  const pending=workers.filter(w=>!finished.includes(w.stage));
  const counts=[];
  for(const stage of finished){
   const n=workers.filter(w=>w.stage===stage).length;
   if(n)counts.push(n+' '+stage);
  }
  const name=kind==='read'?'source reads':'searches';
  const lines=['Waiting for '+pending.length+' of '+workers.length+' '+name+'.'];
  if(!pending.length)lines[0]='All workers finished. Waiting for the research tool to return.';
  if(counts.length)lines[0]+=' This batch has '+counts.join(', ')+'.';
  for(const w of pending){
   const seconds=Math.max(0,Math.floor((now-w.at)/1000));
   lines.push(w.label+' last reported "'+w.stage+'" '+(seconds?seconds+'s ago.':'just now.'));
  }
  if(reads)lines.push(reads+(reads===1?' read':' reads')+' returned text in this run.');
  return lines;
 }
 return {event,summary};
}

function formatTaskStatus({chat={},startedAt=0,now=Date.now(),activity='',status='',sources=[],waitingForAnswer=false,research=null,directionPending=false}={}){
 const seconds=startedAt?Math.max(0,Math.floor((now-startedAt)/1000)):0,minutes=Math.floor(seconds/60),secs=String(seconds%60).padStart(2,'0');
 const actions=Array.isArray(chat.task?.actions)?chat.task.actions:[];
 const lastEdit=actions.findLastIndex(a=>a.ok&&['draft_start','draft_start_new','draft_edit'].includes(a.name));
 const lastSave=actions.findLastIndex(a=>a.ok&&['sandbox_save_draft','draft_save','save_attached_edit'].includes(a.name));
 const lines=[`Update · ${minutes}:${secs} elapsed`];
 if(waitingForAnswer)lines.push('Waiting for your answer before continuing.');
 else if(research?.length)lines.push(...research);
 else if(directionPending&&/^(?:Updating direction|Redirecting now)/i.test(status))lines.push('Waiting for the current step to release control.');
 else if(/^Running tool:/i.test(String(status||''))){const toolLabel=String(activity||'').trim()||String(status).replace(/^Running tool:\s*/i,'running ');lines.push(`Currently: ${toolLabel}`);}
 else if(/waiting|generat|thinking|working/i.test(status+' '+activity))lines.push('Currently: waiting for the model’s next response.');
 else if(activity)lines.push(`Currently: ${activity}`);
 if(directionPending)lines.push('Your direction is queued and has not yet been applied.');
 if(chat.draft?.name)lines.push(`Draft: ${chat.draft.name} (version ${chat.draft.version??'unknown'}).`);
 if(actions.some((a,i)=>i>lastEdit&&a.ok&&a.name==='draft_preview'))lines.push('The current draft was opened in the preview.');
 if(actions.some((a,i)=>i>lastEdit&&a.ok&&['preview_click','preview_key','preview_test_key','preview_test_click','preview_audio','preview_evaluate','preview_scenario'].includes(a.name)))lines.push('Preview checks were attempted; an input or observation alone does not confirm the result.');
 if(lastSave>=0&&lastSave>=lastEdit)lines.push('A save was recorded in this run.');
 else if(chat.draft)lines.push('No save of the current draft has been recorded in this run.');
 if(sources.length)lines.push('Sources opened: '+sources.slice(-2).map(x=>x.title||x.url).join('; ')+'.');
 const last=actions.at(-1);if(last&&!research?.length){lines.push(`Last recorded action: ${String(last.name||'action').replaceAll('_',' ')}${last.ok?'':' (failed)'}.`);if(!last.ok&&last.detail)lines.push(`Last action error: ${String(last.detail).slice(0,220)}`);}
 return lines.join('\n');
}
function formatPreviewEvaluateResult(rawJson,{limit=10000,previewChars=3000}={}){
 if(typeof rawJson!=='string')throw new Error('Preview returned an unreadable value.');
 let data;
 try{data=JSON.parse(rawJson);}catch{throw new Error('Preview returned an unreadable value.');}
 if(!data||typeof data!=='object')throw new Error('Preview returned an unreadable value.');
 if(!data.ok)throw new Error(`Preview expression failed: ${data.error}`);
 if(rawJson.length<=limit){
  return JSON.stringify({
   value:data.value,
   ...(data.undefined?{note:'The expression returned undefined.'}:{}),
   notice:'The expression ran only inside the isolated preview; results are untrusted.'
  });
 }
 const val=data.value;
 const valueType=Array.isArray(val)?'array':(val===null?'null':typeof val);
 const serializedValue=typeof val==='string'?val:(JSON.stringify(val)??String(val));
 const out={
  truncated:true,
  totalChars:rawJson.length,
  limit,
  valueType
 };
 if(Array.isArray(val)){
  out.arrayLength=val.length;
 }else if(val&&typeof val==='object'){
  const keys=Object.keys(val);
  out.topLevelKeys=keys.slice(0,20);
  if(keys.length>20)out.totalTopLevelKeys=keys.length;
  const sized=keys.slice(0,40).map(k=>{
   let chars=0;
   try{chars=(JSON.stringify(val[k])||'').length;}catch{chars=0;}
   return {key:k,chars};
  }).sort((a,b)=>b.chars-a.chars).slice(0,6);
  if(sized.length)out.largestKeys=sized;
 }
 out.preview=serializedValue.slice(0,Math.max(200,previewChars));
 out.notice=`Preview result exceeded the ${limit}-character limit (${rawJson.length} chars) and was truncated instead of failing. Narrow your preview_evaluate expression to return only the specific summary fields you need; results are untrusted.`;
 return JSON.stringify(out);
}
module.exports={formatTaskStatus,formatPreviewEvaluateResult,createResearchProgress};
