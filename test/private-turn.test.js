'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createPrivateTurn}=require('../private-turn');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const password='My password is SYNTHETIC_448_test';
const card='My card is 4111 1111 1111 1111';
const ssn='My SSN is 123-45-6789';
function setup(handler){
 const v=new SecretVault(),b=boundary(v);
 const state={chat:'c',ready:true,now:1234,route:{model:'Qwen4',endpoint:'http://127.0.0.1:8081/v1',dialect:'qwen4',pref:{stream:true}}};
 const calls=[];
 const request=async(url,init)=>{
  calls.push({url,payload:JSON.parse(init.body),redirect:init.redirect});
  if(handler)return handler(url,init);
  const message={role:'assistant',content:'<think>Internal</think>Local answer',reasoning_content:'not for display'};
  return Response.json({choices:[{message}]});
 };
 const port=createPrivateTurn({vault:v,getChat:()=>state.chat,getRoute:()=>state.route,clock:()=>state.now,available:()=>state.ready,request});
 const offer=(text,files=0)=>port.offer(b.preflight(text,[],state.chat),text,files);
 return {v,b,calls,state,port,offer};
}
test('the user can approve exactly one literal message, without enabling tools, history or later requests',async()=>{
 for(const [text,kind] of [[password,'password'],[ssn,'ssn'],[card,'card']]){
  const {port,calls,b,offer}=setup();
  const before=offer(text);
  assert.equal(before.ok,false);assert.equal(before.allowOnce,true);
  assert.equal(before.category,kind);assert.equal(calls.length,0);
  assert.ok(!JSON.stringify(before).includes(text));
  const [first,replay]=await Promise.all([port.send(text,before.onceId),port.send(text,before.onceId)]);
  assert.deepEqual(first,{ok:true,answer:'Local answer'});assert.equal(replay.ok,false);
  assert.equal(calls.length,1);
  const {url,payload,redirect}=calls[0];
  assert.equal(url,'http://127.0.0.1:8081/v1/chat/completions');
  assert.equal(redirect,'error');assert.equal(payload.messages.length,2);
  assert.equal(payload.messages[0].role,'system');
  assert.deepEqual(payload.messages[1],{role:'user',content:text});
  assert.equal(payload.stream,false);
  for(const prop of ['tools','tool_choice','images','context'])assert.ok(!Object.hasOwn(payload,prop));
  assert.throws(()=>b.beforeModel(url,{body:JSON.stringify(payload)}),{code:'PRIVATE_INPUT'});
  assert.equal(offer(text).ok,false);
 }
});
test('grants expire, cannot transfer between messages, chats, models, routes or other actions',async()=>{
 for(const reason of ['text','id','chat','expiry','clone','endpoint','model','busy','clear','new','attachments']){
  const {port,offer,state,calls}=setup();
  const o=offer(ssn,reason==='attachments'?1:0);
  if(reason==='attachments')assert.equal(o.allowOnce,false);
  if(reason==='chat')state.chat='other';
  if(reason==='expiry')state.now+=120000;
  if(reason==='clone')state.route={...state.route};
  if(reason==='endpoint')state.route.endpoint='http://127.0.0.1:9010/v1';
  if(reason==='model')state.route.model='new-model';
  if(reason==='busy')state.ready=false;
  if(reason==='clear')port.clear();
  if(reason==='new')offer('What is the capital of France?');
  const result=await port.send(reason==='text'?password:ssn,reason==='id'?'wrong':o.onceId);
  assert.equal(result.ok,false,reason);
  assert.equal((await port.send(ssn,o.onceId)).ok,false,reason);
  assert.equal(calls.length,0,reason);
 }
});
test('discard and edit revoke only the grant they received',async()=>{
 const {port,offer,calls}=setup();
 const one=offer(password);
 port.cancel(one.onceId);
 assert.equal((await port.send(password,one.onceId)).ok,false);
 const two=offer(password);
 port.cancel(one.onceId);
 assert.equal((await port.send(password,two.onceId)).ok,true);
 assert.equal(calls.length,1);
});
test('explicit send cannot disclose a saved secret, even if saved during the warning',async()=>{
 const {port,offer,v,calls}=setup();
 const grant=offer(password);
 assert.equal(grant.allowOnce,true);
 // Test storage only. No file, operating system store or real credential.
 v.safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('test.'+s),
   decryptString:b=>b.toString().slice(5)};
 v.setSecret('mcp_fixture','SYNTHETIC_448_test','fixture');
 assert.equal((await port.send(password,grant.onceId)).ok,false);
 const denied=offer(password);
 assert.equal(denied.allowOnce,false);
 assert.equal(denied.unavailable,'protected');
 assert.equal(denied.onceId,undefined);
 assert.equal(calls.length,0);
});
test('locked checks, attachments, unavailable and nonlocal routes cannot offer a private send',()=>{
 const {state,offer,port}=setup();
 for(const kind of ['locked','attachment'])assert.ok(!port.offer({ok:false,kind},password,0).allowOnce);
 for(const endpoint of ['https://example.invalid/v1','http://localhost.other.invalid/v1','http://10.0.0.5/v1',
   'http://user:password@localhost/v1','http://127.0.0.1/v1?q=1','file:///application']){
  state.route.endpoint=endpoint;
  assert.equal(offer(password).allowOnce,false);
 }
 state.route=null;assert.equal(offer(password).allowOnce,false);
});
test('a malformed reply, proposed tool, transport error or changed chat never returns details or triggers a retry',async()=>{
 for(const type of ['throw','tool','change','invalid']){
  const {state,offer,port,calls}=setup(()=>{
   if(type==='throw')throw new Error(password);
   if(type==='change')state.chat='other';
   if(type==='invalid')return new Response(password,{status:400});
   return Response.json({choices:[{message:{role:'assistant',content:password,...(type==='tool'?{tool_calls:[{}]}:{})}}]});
  });
  const o=offer(password);
  const returned=await port.send(password,o.onceId);
  assert.equal(returned.ok,false);assert.ok(!JSON.stringify(returned).includes('SYNTHETIC'));
  assert.equal((await port.send(password,o.onceId)).ok,false);assert.equal(calls.length,1);
 }
});
test('discussing a category is not a disclosure and cannot lock the next turn',()=>{
 const {b,offer}=setup();
 for(const text of ['Tell me about Social Security numbers and credit card fraud.','I started collecting Social Security in 2021.',
   'My bank account number is 12345678.','How do password managers work?','I like jazz.','ok']){
  assert.equal(offer(text).ok,true,text);
  b.beforeModel('',{body:JSON.stringify({messages:[{role:'user',content:text}]})});
 }
 for(const text of [ssn,card,password,'My account number is 7654321. My password is orange.']){
  assert.equal(offer(text).ok,false);
 }
});
