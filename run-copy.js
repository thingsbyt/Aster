'use strict';
const {randomUUID}=require('node:crypto');
const {reviewRows}=require('./run-journal');
const {LUMEN_BRAND}=require('./lumen-brand');
const labels=new Set(['You','Aster','Activity','Model thinking','Question','Saved file','Status','Tool','Director','Defender','Specialist','Decision','Task','Usage','Check','Plan','Agent','Review','Visual','Draft','Browser','Receipt','Result','Discrepancy','Evidence']);
const join=values=>values.filter(v=>typeof v==='string'&&v.trim()).join(' / ');

// Explanation text stays in the host until a user requests the transcript.
// The live UI still receives only a role, a category and an opaque reference.
function createRunNotes(){
 let owner;
 const notes=new Map();
 function reset(id){owner=id;notes.clear();}
 function add(id,label,reason){
  if(!id||typeof reason!=='string'||!reason.trim())return;
  if(owner!==id)reset(id);
  if(notes.size>=16000)return;
  const key=randomUUID();
  notes.set(key,{label,text:reason});
  return key;
 }
 function read(id,label,key){
  const n=id===owner&&notes.get(key);
  if(n&&n.label===label)return n.text;
 }
 return {reset,add,read};
}
// Raw responses, JSON, multiline stacks, tool inputs and private forms
// aren't clipboard material. Only summarize recognizable failures.
function failureReason(value){
 if(typeof value!=='string'||!value.trim())return '';
 if(/permission|denied|unauthorized|forbidden|not allowed/i.test(value))return 'Permission denied';
 if(/timed? ?out|timeout/i.test(value))return 'Timed out';
 if(/not found|missing file|no such file|cannot resolve/i.test(value))return 'Target not found';
 if(/user declined|cancelled|canceled|aborted/i.test(value))return 'Cancelled';
 if(/human verification|human check/i.test(value))return 'Human verification required';
 if(/blocked|withheld|restricted/i.test(value))return 'Blocked';
 if(/connection refused|failed to fetch|network error|ECONNREFUSED/i.test(value))return 'Connection failed';
 if(/syntaxerror|syntax error/i.test(value))return 'Syntax error';
 return '';
}
// Keep the final combined check. A pair of otherwise innocuous records can
// look like one assignment together. Isolate whole records, never individual
// words, then recheck the *exact* clipboard payload before returning it.
function checkedCopy(lines,editable,vault,redactions){
 const blocked=t=>vault.inspect(t,true)||!!vault.contextGuard?.checkTree(t).blocked;
 const fail=()=>{throw Error('Defender could not isolate private material in this run. Nothing copied.');};
 const render=()=>[...lines,...(redactions?['Privacy filter changed '+redactions+' entries.']:[])].join('\n\n');
 const segment=(a,b)=>lines.slice(a,b).join('\n\n');
 const hide=(a,b)=>{
  // Two overlapping findings may share an entry. Check both edges before
  // replacing it so one removal cannot leave the neighboring value exposed.
  while(a>0&&editable.has(a-1)&&blocked(segment(a-1,a+1)))a--;
  while(b<lines.length&&editable.has(b)&&blocked(segment(b-1,b+1)))b++;
  let count=0;
  for(let i=a;i<b;i++)if(editable.has(i)){
   if(!editable.get(i))redactions++;
   lines[i]=lines[i].split(':',1)[0]+': [Private entry withheld]';editable.delete(i);count++;
  }
  return count;
 };
 // The credential check uses overlapping text windows. A finding can
 // disappear if a split changes its offset. Narrow a known failing prefix
 // first, then mask earlier rows with equal-length whitespace *only* for
 // localization. Never use a diagnostic probe as the clipboard verdict.
 function localize(a,b){
  let low=a,end=b;
  while(end-low>1){
   const mid=(low+end)>>>1;
   if(blocked(segment(a,mid)))end=mid;
   else low=mid;
  }
  const size=segment(a,end).length;
  let start=a,high=end;
  while(high-start>1){
   const mid=(start+high)>>>1;
   if(blocked(segment(mid,end).padStart(size)))start=mid;
   else high=mid;
  }
  return hide(start,end);
 }
 let checks=0;
 function isolate(a,b){
  if(++checks>128)return 0;
  if(!blocked(segment(a,b)))return 0;
  if(b-a<=1)return hide(a,b);
  const m=(a+b)>>>1;
  const count=isolate(a,m)+isolate(m,b);
  if(count||checks>128)return count;
  return localize(a,b);
 }
 for(let pass=0;pass<=8;pass++){
  const text=render();
  if(text.length>8000000)throw Error('Run exceeds the full copy limit. Nothing copied.');
  if(!blocked(text))return {text,redactions};
  if(pass===8||!editable.size)fail();
  checks=0;
  if(!isolate(0,lines.length)){
   // A match straddling the filter footer must not suppress the whole run.
   if(checks>128||!hide(lines.length-1,lines.length))fail();
  }
 }
 fail();
}
function fullTranscript({chat,items,restored=false,held=[]},vault,notes){
 if(!Array.isArray(items)||items.length>80000||!chat||!vault||vault.locked)throw Error('Run unavailable. Check the current chat and private storage.');
 const lines=['Aster | Full run | Copied in v'+LUMEN_BRAND.version,'Chat, visible activity and recorded checks. Raw tool data and private forms are excluded.'];
 if(restored)lines.push('Reopened chat. Earlier transient activity and thinking are unavailable. Saved records are included below.');
 let redactions=0,size=0,count=0;
 const editable=new Map(),pending=new Set();
 const add=(label,value)=>{
  if(!labels.has(label)||typeof value!=='string'||!value.trim())return;
  size+=value.length+label.length+4;
  if(size>8000000)throw Error('Run exceeds the full copy limit. Nothing copied.');
  const safe=value.replace(/\u0000/g,'').replace(/https?:\/\/[^\s<>"']+/gi,raw=>{
   try{
    const url=new URL(raw);
    if(!url.username&&!url.password&&!url.search&&!url.hash)return raw;
    return url.origin+url.pathname+' [link details withheld]';
   }catch{return '[unreadable link]';}
  });
  const continuation=pending.delete(label);
  const text=continuation?'[Private entry withheld]':vault.scrubText(safe);
  if(vault.contextGuard&&text!==safe&&vault.contextGuard.checkTree(safe).pending)pending.add(label);
  editable.set(lines.length,text!==value);
  if(text!==value)redactions++;
  lines.push(label+': '+text);
  count++;
 };
 const seen=new Set();
 for(const row of items){
  if(!row||!labels.has(row.label)||typeof row.text!=='string')continue;
  const note=row.note&&notes?.read(chat.id,row.label,row.note);
  const value=note?join([row.text,note]):row.text;
  add(row.label,value);
  if(['Review','Check','Defender','Specialist','Plan'].includes(row.label))seen.add(row.label+'\n'+value);
 }
 if(chat.task){
  const {status,started,ended,plan,actions,oversight}=chat.task;
  lines.push('Latest saved task');
  add('Task',join([status,started,ended]));
  for(const step of plan||[])add('Plan',join([step.status,step.title,step.check]));
  if(!items.some(x=>x?.label==='Tool')){
   for(const a of actions||[])add('Tool',join([a.at,a.name,a.ok?'returned':'failed',!a.ok&&failureReason(a.detail)]));
   if(actions?.length>=100)lines.push('The saved action history retains the latest 100 entries.');
  }
  for(const row of reviewRows(oversight))if(!seen.has(row.label+'\n'+row.text))add(row.label,row.text);
 }
 for(const a of chat.agentReports||[])add('Agent',[a.label,a.assignment,a.report].filter(v=>typeof v==='string'&&v).join('\n'));
 for(const e of chat.evidence||[]){
  if(!e||e.chatId&&e.chatId!==chat.id)continue;
  const url=typeof e.url==='string'&&/^https?:\/\//i.test(e.url)?e.url:'';
  add('Evidence',[join([e.ref,e.pageTitle||e.title,e.collectedAt]),url,e.excerpt||e.originalEvidence].filter(v=>typeof v==='string'&&v).join('\n'));
 }
 if(held.length){
  lines.push('Defender review | Recent withheld responses in this chat session | Redacted, untrusted text only');
  for(const r of held){
   add('Defender',join([r.at,r.source,r.reason]));
   add('Review',r.text);
  }
 }
 const usage=chat.tokenUsage;
 if(usage?.total>0)add('Usage','Saved chat total / '+Number(usage.total)+' tokens / '+Number(usage.requests||0)+' requests');
 if(!count)throw Error('There is no run to copy yet.');
 return checkedCopy(lines,editable,vault,redactions);
}
module.exports={fullTranscript,createRunNotes,failureReason};
