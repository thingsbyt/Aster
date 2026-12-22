'use strict';
// No model, adapter, cartridge or site can set this policy.
function boundary(vault,publish=()=>{},context=require('./credential-guard').createGuard()){
 let hidden=0;
 function observation(name,raw){
  try{
   return require('./observation-privacy').protectObservation(name,raw,inspect,()=>{
    hidden++;signal('webFiltered');
   });
  }catch{signal('locked');throw Error('Defender could not verify the browser result.');}
 }
 const signal=code=>{try{publish(code);}catch{}};
 const redact=()=>{/(?:)/.test('');};
 function inspect(value,chat,arm){
  try{
   const r=typeof value==='string'&&(chat||arm===true)?context.inspect(value,chat,arm):null;
   const hard=vault.inspect(value,true);
   if(r?.blocked)return r;
   if(hard)return {blocked:true,kind:'fixed'};
   if(r&&!/^\s*[\[{"]/.test(value))return r;
   return context.checkTree(value);
  }finally{redact();}
 }
 function review(value,chat){
  let match;
  try{match=inspect(value,chat,!!chat);}
  catch{signal('locked');throw Error('Defender stopped the request because it could not check protected data.');}
  return match;
 }
 function check(value,channel,chat){
  enforce(review(value,chat),channel);
 }
 function enforce(match,channel){
  if(match.blocked){
   if(channel!=='probe')signal(channel==='model'?'modelBlocked':channel==='tool'?'toolBlocked':'chatBlocked');
   const message=match.kind==='personal'?'Defender held a private detail locally. Remove it before continuing.':
    channel==='model'?'Defender held a model request containing a possible credential.':
    channel==='history'?'Defender could not clear this update for storage. The previous checkpoint is unchanged.':
    channel==='tool'?'Defender withheld a possible credential from a tool.':
    'Defender stopped a possible credential. Sign in directly on the site or use the private MCP token window.';
   throw Object.assign(Error(message),{code:'PRIVATE_INPUT'});
  }
 }
 // Work only on a new parse of Aster's own canonical request. Never edit
 // messages, tool calls, required fields, constraints, or permission checks.
 // A fixed/vault match anywhere disqualifies the entire request from recovery.
 function withoutFlaggedHelp(body){
  let wire;
  try{wire=JSON.parse(body);}catch{return null;}
  if(!Array.isArray(wire?.tools)||JSON.stringify(wire)!==body)return null;
  let removed=0;
  const omit=subject=>{
   if(typeof subject?.description!=='string')return;
   const hit=review(subject.description);
   if(hit.blocked&&(hit.kind==='context'||hit.kind==='learned')){
    delete subject.description;removed++;
   }
  };
  const visit=(schema,depth)=>{
   if(!schema||typeof schema!=='object'||depth>12)return;
   omit(schema);
   for(const child of Object.values(schema.properties||{}))visit(child,depth+1);
   if(schema.items)visit(schema.items,depth+1);
  };
  for(const tool of wire.tools){
   if(tool?.type!=='function')continue;
   omit(tool.function);
   visit(tool.function?.parameters,0);
  }
  return removed?JSON.stringify(wire):null;
 }
 function preflight(text,attachments,chat,practice=false){
  try{
   if(typeof text!=='string'||text.length>250000)throw Error();
   const r=inspect(text,practice?null:chat,true);
   if(practice||r.blocked){
    if(!practice)signal('chatBlocked');
    return {ok:!r.blocked,kind:r.kind||'clear',ticket:r.group&&r.group!=='continuation'?context.ticket(r.group):undefined};
   }
   if(attachments.length&&inspect(attachments).blocked){signal('chatBlocked');return {ok:false,kind:'attachment'};}
   return {ok:true};
  }catch{if(!practice)signal('locked');return {ok:false,kind:'locked'};}
 }
 // Every model route checks the final serialized payload after adaptation.
 if(vault&&typeof vault.scrubText==='function')vault.contextGuard=context;
 return {
   check,preflight,observation,filteredCount:()=>hidden,
   beforeModel(url,init){
     if(!init?.body)return;
     if(typeof init.body!=='string'){signal('locked');throw Error('Defender could not inspect this model request.');}
     const hit=review(init.body);
     if(hit.blocked){
       const cleaned=(hit.kind==='context'||hit.kind==='learned')?withoutFlaggedHelp(init.body):null;
       // Fail closed on everything else, including a second independent hit.
       // No request has been dispatched and no tool is retried.
       if(cleaned===null)enforce(hit,'model');
       check(cleaned,'model');
       init.body=cleaned;
       signal('toolHelpWithheld');
     }
     signal('modelChecked');
   },
   signal
 };
}
function scope(server){
 const target=server.transport==='http'?[server.url,server.authHeaderName.toLowerCase(),server.authScheme]:
   [server.command,server.args,server.envVarName];
 return require('node:crypto').createHash('sha256')
   .update(JSON.stringify([server.id,server.transport,server.readOnly,...target])).digest('hex');
}
module.exports={boundary,scope};

