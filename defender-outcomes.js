'use strict';
// Chat-local, bounded scores. These select a coaching hint, never a policy,
// tool, site permission, retry count or completion threshold.
const fields=['improved','unchanged','regressed'];
const kinds=new Set(['build','scene','research','writing','general','code']);
function tally(data={},kind){
 const a=data?.outcomes?.[kind];
 return Object.fromEntries(fields.map(k=>[k,Number.isInteger(a?.[k])?Math.min(1000,Math.max(0,a[k])):0]));
}
function record(chat,kind,outcome){
 if(!kinds.has(kind)||!fields.includes(outcome))return;
 chat.reviewLessons??={};
 const row=tally(chat.reviewLessons,kind);
 if(Object.values(row).reduce((a,b)=>a+b,0)>=24)for(const k of fields)row[k]=Math.floor(row[k]/2);
 row[outcome]++;chat.reviewLessons.outcomes??={};chat.reviewLessons.outcomes[kind]=row;
}
function hint(data,kind){
 if(!kinds.has(kind))return '';
 const {improved,unchanged,regressed}=tally(data,kind);
 if(improved+unchanged+regressed<2)return '';
 if(regressed+unchanged>improved)return kind==='scene'?
 'Earlier revisions in this chat often failed to improve the checks. Change the smallest defective surface or joint. Keep dimensions and contacts of validated neighbors.':
 'Prior corrections often left checks open. Verify each requested item against an observation before drafting. Start with the least certain one.';
 if(improved>=2&&improved>unchanged+regressed)return kind==='scene'?
 'Focused edits cleared earlier checks here. Preserve the successful silhouette and edit only the flagged components.':
 'Targeted checks helped in earlier work here. Recheck the weakest claim against the original evidence.';
 return '';
}
function compare(before,after){
 if(!before||!after)return null;
 const introduced=after.some(k=>!before.includes(k)),resolved=before.some(k=>!after.includes(k));
 return introduced?'regressed':resolved?'improved':'unchanged';
}
function phaseTrace(){
 const names={setup:'Setup',research:'Sources',layout:'Layout',speed:'Routes',modeling:'Assets',export:'Export',vision:'Review',prompt:'Prompt'};
 const phases=[];
 let current=null;
 function enter(stage){
  if(!Object.hasOwn(names,stage)||current?.stage===stage)return;
  current={stage,label:names[stage],detail:'',state:'pending'};phases.push(current);
  if(phases.length>16)phases.shift();
 }
 function note(text){
  if(current)current.detail=String(text).slice(0,168);
 }
 function snapshot(end){
  return phases.map((p,i)=>({...p,state:i<phases.length-1?'seen':end==='failed'?'missing':end==='completed'?'seen':end==='incomplete'?'review':'pending'}));
 }
 return {enter,note,snapshot};
}
module.exports={tally,record,hint,compare,phaseTrace};
