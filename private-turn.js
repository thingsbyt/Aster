'use strict';
// A confirmed exception belongs to one exact composer submission. A separate
// port has no access to regular chat, attachments, tools, memory or recording.
// Never modify the shared port or relax a subsequent request.
const {randomBytes,createHmac,timingSafeEqual}=require('node:crypto');
const {ModelPort}=require('./model-port');
const {detectDisclosureKind}=require('./personal-disclosure');
const {qwen4ReasoningParameters}=require('./qwen4-api');
const instruction='Reply directly to this single message. Do not repeat sensitive values. You have no tools or chat history. Do not describe actions as completed.';
function local(route){
 try{
  const u=new URL(route.endpoint);
  return !!route.model&&['http:','https:'].includes(u.protocol)&&
    ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&!u.username&&!u.password&&!u.hash&&!u.search;
 }catch{return false}
}
function createPrivateTurn({getChat,getRoute,available,vault,clock=Date.now,request}){
 const key=randomBytes(32);
 const signature=s=>createHmac('sha256',key).update(s,'utf16le').digest();
 const changed={ok:false,error:'This choice expired or the conversation changed. Review the message again.'};
 let pending=null,busy=false;
 function clear(){pending=null;}
 function cancel(id){
  if(pending&&pending.onceId===id)clear();
 }
 function unsaved(text){
  // A one-message warning never authorizes the release of an existing
  // entry. Recheck at dispatch in case the vault changed during review.
  try{return !vault.inspect(text,false);}catch{return false;}
 }
 function offer(result,text,attachments){
  clear();
  if(result?.ok!==false||['locked','attachment'].includes(result.kind)||typeof text!=='string'||!text||text.length>250000)return result;
  const category=detectDisclosureKind(text)||(/\b(?:password|passphrase|passwd|pwd)\b/i.test(text)?'password':'credential');
  const base={...result,category,allowOnce:false};
  const chat=getChat(),route=getRoute();
  if(!chat||attachments||busy||!local(route)||!available())return {...base,unavailable:'local'};
  if(vault.locked||!text.isWellFormed()||!unsaved(text))return {...base,unavailable:'protected'};
  const onceId=randomBytes(24).toString('hex'),expiresAt=clock()+120000;
  pending={onceId,expiresAt,chat,route,endpoint:route.endpoint,model:route.model,dialect:route.dialect,hash:signature(text)};
  return {...base,allowOnce:true,onceId,expiresAt};
 }
 async function send(text,onceId){
  const grant=pending;
  clear(); // Consume before the first await. No replay, including after failure.
  const valid=()=>grant&&grant.chat===getChat()&&getRoute()===grant.route&&
    grant.route.model===grant.model&&grant.route.endpoint===grant.endpoint&&grant.route.dialect===grant.dialect&&
    local(grant.route)&&available()&&!vault.locked;
  if(busy||!valid()||clock()>=grant.expiresAt||onceId!==grant.onceId||typeof text!=='string'||
     text.length>250000||!timingSafeEqual(grant.hash,signature(text)))return changed;
  busy=true;
  try{
   const port=new ModelPort(request);
   port.route=grant.route;
   const messages=[{role:'system',content:instruction},{role:'user',content:text}];
   const endpoint=grant.endpoint+'/chat/completions';
   const target=grant.dialect==='ollama'?grant.endpoint+'/chat':endpoint;
   let sent=false;
   // Only the literal typed text can be approved. No automatic insertion
   // from a saved entry. Validate the actual bytes after model adaptation.
   port.beforeModel=(url,init)=>{
    const payload=JSON.parse(init.body);
    if(sent||clock()>=grant.expiresAt||!valid()||!unsaved(text)||url!==target||init.redirect!=='error'||
       init.method!=='POST'||payload.model!==grant.model||payload.stream!==false||
       payload.tools||payload.tool_choice||payload.context||payload.images||
       JSON.stringify(payload.messages)!==JSON.stringify(messages))throw Error('Invalid private request.');
    sent=true;
   };
   const body={model:grant.model,messages,stream:false,max_tokens:1536,temperature:.3,
    ...qwen4ReasoningParameters('none',0,{model:grant.model})};
   const res=await port.fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
    signal:AbortSignal.timeout(120000),body:JSON.stringify(body)});
   if(!sent||!res.ok||!valid())throw Error();
   const result=await res.json(),message=result?.choices?.[0]?.message;
   if(!valid()||message?.role!=='assistant'||message.tool_calls?.length||message.function_call||
      typeof message.content!=='string'||!message.content.trim()||message.content.length>64000)throw Error();
   const answer=message.content.replace(/<think>[\s\S]*?<\/think>/gi,'').trim();
   if(!answer||/<\/?(?:think|thinking|analysis|reasoning)\b/i.test(answer))throw Error();
   // Display only in the temporary dialog. Never emit an event or history row.
   return {ok:true,answer:vault.maskKnown(answer)};
  }catch{
   return {ok:false,error:'The local model did not return a usable reply. No automatic retry was made.'};
  }finally{busy=false;}
 }
 return {offer,send,clear,cancel};
}
module.exports={createPrivateTurn};
