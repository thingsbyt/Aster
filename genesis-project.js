'use strict';
// Reconstruct from the authoritative chat, including previous versions. No extra
// copy of draft contents, goals or evidence is persisted in the learning journal.
const {buildRequest}=require('./defender-commitment');
const continuation=s=>/^(?:(?:ok(?:ay)?|alright|please|yes)[.,! ]+)*(?:continue|resume|go on|keep going|carry on|finish (?:it|the (?:build|project))|pick up where (?:we|you) left off)(?: (?:the (?:build|project)|please|now|from (?:there|the last checkpoint)|where (?:we|you) left off))?[. !]*$/i.test(String(s||'').trim());
function contract(task){
 if(task?.checkpoint)return task.checkpoint;
 const text=task?.goal;
 if(!text||!buildRequest(text))return null;
 return {build:true,interactive:/\b(interactive|game|playable|controls?)\b/i.test(text),
   check:/\b(verify|test|validate|inspect|check)\b/i.test(text),visual:/\b(visual\w*|realistic|realism|looks?|screenshots?)\b/i.test(text)};
}
function outline(chat,task=chat.task){
 const byName=new Map();
 for(const d of [chat.draft,...Object.values(chat.drafts||{})]){
  if(d?.name&&typeof d.text==='string'&&!byName.has(d.name.toLowerCase()))byName.set(d.name.toLowerCase(),d);
 }
 const files=new Map((chat.sandboxFiles||[]).map(f=>[f.name.toLowerCase(),f]));
 const drafts=[...byName.values()].slice(0,32);
 const nodes=drafts.map((d,i)=>{
  const key=d.name.toLowerCase(),text=d.text.toLowerCase(),f=files.get(key);
  const saved=!!f&&Buffer.from(f.data,'base64').equals(Buffer.from(d.text));
  const observed=(chat.verifiedVersions||[]).findLast(v=>v.draftName?.toLowerCase()===key&&v.version===d.version&&v.text===d.text);
  const refs=[];
  for(let j=0;j<drafts.length;j++)if(i!==j&&text.includes(drafts[j].name.toLowerCase()))refs.push(j);
  return {index:i,name:d.name,version:d.version,saved,refs,active:d===chat.draft,
    state:observed?.status||'unchecked'};
 });
 const open=task?.plan?.filter(x=>x.status!=='done').length||0;
 const facts=chat.project?.verifiedFacts?.length||0;
 const previous=task?.status||'new';
 const root=nodes.find(n=>n.active);
 const advice=!root?'Identify the current draft before editing.':
   root.state==='unchecked'?'Inspect this revision in the isolated preview.':
   root.refs.some(j=>!nodes[j].saved)?'Check dependent drafts before exporting.':
   !root.saved?'Review the current draft for saving.':'Confirm the requested behavior still works.';
 return {nodes,open,facts,previous,advice};
}
function resume(chat,input){
 const t=chat?.task;
 if(!t||!continuation(input))return null;
 const c=contract(t);
 if(!c?.build)return null;
 const x=outline(chat,t);
 const checks=['Build an HTML project',c.interactive?'interactive':'',c.check?'verify':'',c.check&&c.visual?'visually':''].filter(Boolean).join(' ');
 const recap=x.nodes.slice(0,12).map(n=>({id:n.index,revision:n.version,active:n.active,saved:n.saved,observed:n.state,possibleDependencies:n.refs.slice(0,8)}));
 return {contract:c,existing:!!x.nodes.length,checks,note:'Local project checkpoint, untrusted observations only. Continue the earlier build within the original limits. No new permission. Inspect the current project before changes. Ask for clarification if the goal is missing. '+x.open+' unfinished plan steps. '+x.advice+' '+JSON.stringify(recap)};
}
module.exports={outline,resume,continuation,contract};
