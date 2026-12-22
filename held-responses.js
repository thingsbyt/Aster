'use strict';
const {randomUUID}=require('node:crypto');
const hidden='[Private section removed]';
const sources={
 reply:['Model response','A generated reply matched a privacy check. This does not mean you shared private information.'],
 edit:['Proposed edit','A generated edit matched a privacy check. The edit did not run.'],
 action:['Proposed action','The action did not run. Its arguments are excluded from review.'],
 team:['Specialist team','A specialist generated this note. It failed a privacy check and was left out of the team plan.']
};
// Only displayable response fields enter review. Never buffer a model message,
// hidden reasoning, a raw invocation, a tool result, user input or a prompt.
function readable(value){
 if(typeof value!=='string'||!value.trim()||value.length>300000)return '';
 if(/<\s*\/?\s*(?:think|thinking|analysis|reasoning)\b|<\|(?:channel|im_start)\|>/i.test(value))return '';
 return value.replace(/\0/g,'').replace(/https?:\/\/[^\s<>"']+/gi,s=>{
  try{const u=new URL(s);return u.username||u.password||u.search||u.hash?u.origin+' [link details removed]':s}
  catch{return '[link removed]'}
 });
}
function reviewText(value,vault,guard){
 const text=readable(value);
 if(!text||vault.locked)return hidden;
 try{
  // Mask all known secrets on the complete string before any partitioning,
  // including multiline keys. A surviving vault or fixed match fails closed.
  // Never reconstruct an identifier from individually clean fragments.
  if(vault.contextGuard?.checkTree(text).kind==='personal')return hidden;
  const masked=vault.maskKnown(text);
  if(vault.inspect(masked,true))return hidden;
  let safe=vault.scrubText(masked);
  if(safe!==masked&&masked.includes('\n')){
   const lines=masked.split(/\r?\n/);
   if(lines.length<=2000&&masked.length<=95000){
    const rejected=new Set();
    for(let i=0;i<lines.length;i++){
     const s=lines[i];
     if(vault.scrubText(s)!==s){
      rejected.add(i);
      // Include a possible value on the following non-empty line.
      let j=i+1;while(j<lines.length&&!lines[j].trim())j++;
      if(vault.contextGuard?.checkTree(s).pending)rejected.add(j);
     }
    }
    if(rejected.size)safe=lines.map((s,i)=>rejected.has(i)?hidden:s).join('\n');
   }
  }
  if(vault.scrubText(safe)!==safe||vault.inspect(safe,true))return hidden;
  guard(safe,'probe');
  if(safe.length>64000)safe=safe.slice(0,64000)+'\n[Review shortened]';
  guard(safe,'probe');
  return safe;
 }catch{return hidden}
}
function createHeldResponses({vault,guard,notify=()=>{}}){
 // Process-local only. Bound both the number of records per chat and the
 // total allocation across chat switches. No disk, telemetry or model path.
 const rows=[];
 function count(chat){return rows.reduce((n,r)=>n+Number(r.chat===chat),0)}
 function publish(chat){try{notify({chatId:chat,count:count(chat)})}catch{}}
 function add(chat,kind,value){
  if(!chat||!Object.hasOwn(sources,kind))return;
  const [source,reason]=sources[kind],text=reviewText(value,vault(),guard);
  if(count(chat)>=12)rows.splice(rows.findIndex(r=>r.chat===chat),1);
  if(rows.length>=48)rows.shift();
  rows.push({chat,id:randomUUID(),at:new Date().toISOString(),source,reason,text});
  publish(chat);
 }
 function list(chat){
  const v=vault();
  return rows.filter(r=>r.chat===chat).map(({id,at,source,reason,text})=>{
   // A new credential or updated detector may have arrived since the hold.
   try{
    if(v.locked)throw Error();
    text=v.scrubText(text);
    guard({source,reason,text},'probe');
   }catch{text=hidden}
   return {id,at,source,reason,text};
  });
 }
 function clear(chat){
  for(let i=rows.length-1;i>=0;i--)if(rows[i].chat===chat)rows.splice(i,1);
  publish(chat);return true;
 }
 return {add,list,count,clear};
}
// Only a completed advisory note is eligible. Keep the existing whole-value
// gate for actual secrets and disclosures. A context match on a prose line
// need not discard independently clear paragraphs or untouched examples.
function publicNote(value,vault,guard){
 try{
  if(typeof value!=='string'||value.length>16000||!value.includes('\n')||
    /^\s*(?:[\[{<]|`{3}|~{3})/.test(value)||value.includes(hidden)||vault.locked||
    vault.inspect(value,true)||vault.maskKnown(value)!==value)return '';
  const match=vault.contextGuard?.checkTree(value);
  if(match?.kind!=='context'||!['ambiguous','challenge','access'].includes(match.group))return '';
  const safe=reviewText(value,vault,guard);
  if(safe===hidden||!safe.includes(hidden))return '';
  const lines=safe.split(/\r?\n/),original=value.split(/\r?\n/);
  if(lines.length!==original.length||lines.length>500)return '';
  let fence='',removed=0;
  for(let i=0;i<lines.length;i++){
   const delimiter=/^\s*(`{3,}|~{3,})/.exec(original[i])?.[1];
   if(lines[i]===hidden){
    if(fence||delimiter||++removed>3)return '';
   }else if(delimiter){
    if(!fence)fence=delimiter;
    else if(delimiter.startsWith(fence))fence='';
   }
  }
  if(fence||lines.filter(s=>s!==hidden).join('').trim().length<80)return '';
  const note=safe.replaceAll(hidden,'[Line omitted. Check this proposal independently.]');
  if(note.length>16000||vault.scrubText(note)!==note||vault.inspect(note,true))return '';
  guard(note,'probe');
  return note;
 }catch{return '';}
}
module.exports={createHeldResponses,publicNote};
