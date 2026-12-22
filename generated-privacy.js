'use strict';
// Only generated responses pass through this path. User input, authorization,
// saved history, tool inputs and the final model request retain their own gates.
const withheld='A proposed action was withheld before execution. Its arguments may contain private data. Do not reuse the rejected material. Recreate only the necessary public content from the original request and verified work. Keep independent work moving.';
const clipped='The previous action exceeded the output limit. Nothing from that turn ran. Send a smaller complete action. For a large file, start with a small valid draft and extend it through focused edits. Inspect existing revisions first.';
const unresolved='I skipped a generated step that repeatedly failed a privacy check. Earlier work is still available.';
function privateMatch(guard,value,mode='tool'){
 try{guard(value,mode);return false;}
 catch(e){if(e?.code==='PRIVATE_INPUT')return true;throw e;}
}
// Locate a line number only in the model's own proposed text. No excerpts,
// field values, matching tokens, or untrusted field names go into the notice.
function nearLine(call,guard){
 let a;try{a=JSON.parse(call.function?.arguments);}catch{return '';}
 const fields=[[a?.content,'proposed content'],[a?.text,'proposed text'],[a?.code,'proposed code']];
 if(Array.isArray(a?.changes))a.changes.slice(0,16).forEach((v,i)=>{
  fields.push([v?.replace,'proposed change '+(i+1)],[v?.find,'match in change '+(i+1)]);
 });
 const [s,where]=fields.find(([v])=>typeof v==='string'&&v.length<=250000&&privateMatch(guard,v,'probe'))||[];
 if(!s)return '';
 let lo=0,hi=s.length;
 while(hi-lo>1){
  const mid=(lo+hi)>>>1;
  if(privateMatch(guard,s.slice(0,mid),'probe'))hi=mid;else lo=mid;
 }
 return ' The check triggered near line '+s.slice(0,hi).split('\n').length+' of the '+where+'. Preserve existing revisions. Make one small independent edit at a time.';
}
function screen(msg,finish,guard,onHeld,display){
 const calls=Array.isArray(msg.tool_calls)?msg.tool_calls:[];
 if(finish==='length'&&calls.length)return {retry:clipped,truncated:true};
 if(!guard)return {};
 // A proposal is not a tool execution. Probe it without publishing a
 // blocked-action alarm. Real actions and the next model request still
 // pass through their independent, enforcing gates.
 // A blocked argument never enters the next prompt, even via a tool echo.
 const safe=[],held=[];
 for(const call of calls){
  let decoded;
  try{decoded=JSON.parse(call.function?.arguments);}catch{}
  if(privateMatch(guard,call,'probe')||(decoded&&privateMatch(guard,decoded,'probe')))held.push(call);
  else safe.push(call);
 }
 if(held.length)msg.tool_calls=safe;
 let bodyHeld=privateMatch(guard,msg,'probe');
 // Only the live response parser supplies a display capability. A role
 // field inside a tool result or an imported transcript cannot opt in.
 // Keep a flagged reply visible. Route its safe receipt to every other
 // destination (tools, subsequent inference, metrics, logs and storage).
 if((bodyHeld||held.length&&!safe.length)&&typeof display==='function'&&typeof msg.content==='string'&&msg.content.trim()){
  const receipt=display(msg.content);
  if(receipt){
   for(const k of Object.keys(msg))delete msg[k];
   Object.assign(msg,{role:'assistant',content:receipt},safe.length?{tool_calls:safe}:{});
   bodyHeld=false;
  }
 }
 if(onHeld&&(bodyHeld||held.length)){
  try{
   if(bodyHeld)onHeld('reply',typeof msg.content==='string'?msg.content:'');
   for(const call of held.slice(0,12)){
    const fn=call?.function||{};
    if(!['draft','draft_start_new','draft_edit','write_file','edit_file'].includes(fn.name)){onHeld('action','');continue}
    let a;try{a=JSON.parse(fn.arguments)}catch{}
    const fields=[a?.content,a?.text,a?.code];
    if(Array.isArray(a?.changes))for(const c of a.changes.slice(0,16))fields.push(c?.replace);
    onHeld('edit',fields.filter(v=>typeof v==='string').join('\n'));
   }
  }catch{} // The review feature can never turn a hold into an approval.
 }
 if(bodyHeld){
  // Reject all unknown fields if the problem is outside the call list.
  if(!safe.length||privateMatch(guard,{role:'assistant',content:'',tool_calls:safe},'probe'))
   return {retry:'The last model response was withheld. Continue using public information only. No proposed actions in that response ran.'};
  for(const k of Object.keys(msg))delete msg[k];
  Object.assign(msg,{role:'assistant',content:'',tool_calls:safe});
 }
 if(!held.length&&!bodyHeld)return {};
 const notice=held.length?withheld+nearLine(held[0],guard):'A model comment was withheld. Continue using public information only.';
 return safe.length?{notice}:{retry:notice};
}
function recovery(guard,event,onHeld,display){
 let consecutive=0;
 return (msg,finish)=>{
  // Only use a fixed category for recovery. Never echo the rejected
  // function, its parameters, source, identifiers or path back to the model.
  const draft=Array.isArray(msg.tool_calls)&&msg.tool_calls.some(c=>
   ['draft','draft_start_new','draft_edit','write_file','edit_file'].includes(c?.function?.name));
  const heldAction=!!msg.tool_calls?.length;
  const result=screen(msg,finish,guard,onHeld,display);
  if(!result.truncated&&result.retry){
   consecutive++;
   const line=result.retry.match(/near line (\d+) of the proposed (?:content|change|text|code)/)?.[1];
   if(draft&&consecutive<=2){
    result.retry+=consecutive===1?
      ' For public graphics or keyboard code, use descriptive names for lighting and input variables. Remove any private material entirely. Rebuild only the smallest independent public section. Never split or disguise a private value.':
      ' Change approach now. Inspect the draft list and previously saved files first. Use only verified public parts. Make a minimal independently written preview in a fresh draft. Do not repeat the blocked proposal or overwrite completed work.';
    event('activity',consecutive===1?'Defender held a proposed edit'+(line?' near line '+line:'')+'. Retrying with a smaller public change.':
      'Defender held another edit. Asking the builder to inspect saved work and change approach.');
   }else event('activity',consecutive>2?unresolved:(heldAction?'Defender held a proposed action with private arguments. Keeping independent work.':'Defender withheld one model response. Keeping prior work and requesting a clean revision.'));
   if(consecutive>2)throw Object.assign(Error(unresolved),{code:'PRIVATE_OUTPUT'});
  }else if(!result.truncated){
   consecutive=0;
   if(result.notice)event('activity',heldAction?'Defender held a proposed action with private arguments. Continuing the other actions.':'Defender withheld part of a response. Continuing the other actions.');
  }
  return result;
 };
}
// Repeated rejected calls cannot cancel unrelated work. Only trusted menu
// entries can be retired. Never store or reintroduce their raw arguments.
// A second exhausted path ends with a partial receipt, never a success.
function workflow(...options){
 const inspect=recovery(...options);
 let available=new Set(),retired=null;
 function screenTurn(msg,finish){
  const calls=Array.isArray(msg.tool_calls)?msg.tool_calls:[];
  const offered=calls.map(c=>c.function?.name).filter(n=>available.has(n));
  const repeated=retired&&calls.some(c=>retired.has(c.function?.name));
  let verdict;
  try{verdict=inspect(msg,finish);}
  catch(error){
   if(error?.code!=='PRIVATE_OUTPUT')throw error;
   if(retired||!offered.length)return {partial:unresolved};
   retired=new Set(offered);
   return {retry:'A generated action could not be cleared and is unavailable for this run. Do not recreate, replace or route around it. Finish only independent parts of the original request with the remaining tools. Report the uncompleted part honestly. Do not repeat prior actions.'};
  }
  return repeated?{partial:unresolved}:verdict;
 }
 screenTurn.menu=tools=>{
  const eligible=retired?tools.filter(t=>!retired.has(t.function?.name)):tools;
  available=new Set(eligible.map(t=>t.function?.name).filter(Boolean));
  return eligible;
 };
 screenTurn.gap=()=>retired?unresolved:'';
 return screenTurn;
}
module.exports={workflow,recovery,privateMatch,screen,clipped};
