'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {localReply}=require('../local-reply');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {recovery}=require('../generated-privacy');
const make=()=>boundary(new SecretVault());
const reply='Example only. My password is peach123!\n<article>Leave the rest of this text visible.</article>';
test('flagged text goes directly to the owner, never through retry or escalation, even on repeated matches',()=>{
 const guard=make(),received=[],alerts=[],held=[];
 const display=localReply('a',()=> 'a',(type,x)=>received.push([type,x]));
 const screen=recovery(guard.check,(...a)=>alerts.push(a),(...a)=>held.push(a),display);
 for(let i=0;i<7;i++){
  const msg={role:'assistant',content:reply};
  assert.deepEqual(screen(msg,'stop'),{});
  assert.equal(msg.content,received[i][1].receipt);
  assert.equal(received[i][0],'local-model-reply');
  assert.equal(received[i][1].text,reply);
  assert.doesNotMatch(JSON.stringify(msg),/peach|article/);
  guard.check([msg],'history');
  guard.beforeModel('',{body:JSON.stringify({messages:[msg]})});
 }
 assert.equal(new Set(received.map(x=>x[1].receipt)).size,7);
 assert.deepEqual(alerts,[]);assert.deepEqual(held,[]);
 assert.equal(guard.preflight(reply,[],'a').ok,false);
 assert.throws(()=>guard.check(reply,'tool'),{code:'PRIVATE_INPUT'});
 assert.throws(()=>guard.beforeModel('',{body:JSON.stringify({messages:[{role:'assistant',content:reply}]})}),{code:'PRIVATE_INPUT'});
});
test('a visible reply cannot approve a tool call or leak into a different chat',()=>{
 const guard=make(),received=[],held=[];
 let chat='a';
 const display=localReply('a',()=>chat,(t,x)=>received.push(x));
 const screen=recovery(guard.check,()=>{},k=>held.push(k),display);
 const fn=(id,text)=>({id,type:'function',function:{name:'browse',arguments:JSON.stringify({action:'read_page',query:text})}});
 const good=fn('a','ingredients');
 const msg={role:'assistant',content:reply,tool_calls:[good,fn('b',reply)]};
 const result=screen(msg,'stop');
 assert.equal(result.retry,undefined);assert.ok(result.notice);
 assert.deepEqual(msg.tool_calls,[good]);assert.equal(received[0].text,reply);
 assert.deepEqual(held,['action']);guard.check(msg,'history');
 chat='b';assert.equal(display(reply),null);assert.equal(received.length,1);
});
test('real unit loop displays one complete local answer, passes a safe checkpoint and accepts the next request',async()=>{
 const guard=make(),received=[],saved=[],traces=[],requests=[];
 let history=[];
 async function run(text,answer){
  const control=new RunControl();
  const res=await runUnitAgent({model:'offline',endpoint:'http://127.0.0.1:8081/v1',desktopTools:true,
   control,activeSignal:control.signal,profileJson:'{}',history,guardGenerated:guard.check,
   maxSteps:4,modelContext:65536,stripImages,stripPriorPageImages,getViewUrl:()=> 'about:blank',
   displayReply:localReply('test',()=> 'test',(type,value)=>received.push(value)),
   event:(type,value)=>traces.push([type,value]),onHeld:()=>assert.fail('no hold for model prose'),
   saveHistory:async h=>{guard.check(h,'history');saved.push(structuredClone(h))},
   fetchFn:async(u,init)=>{guard.beforeModel(u,init);requests.push(init.body);return Response.json({role:'assistant',content:answer})},
   readCompletion:async r=>r.json(),runLegacyTool:()=>assert.fail('no tools')
  },text);
  history=res.history;
  assert.equal(res.trace.status,'completed');return res.answer;
 }
 const first=await run('Give me a short example sentence.',reply);
 assert.equal(received.length,1);assert.equal(received[0].text,reply);
 assert.equal(first,received[0].receipt);
 assert.equal(await run('Continue with a different example.','The morning was quiet.'),'The morning was quiet.');
 assert.equal(requests.length,2);
 assert.doesNotMatch(JSON.stringify([requests,saved,traces,history]),/peach123|Leave the rest of this text|withheld one model response/);
});
