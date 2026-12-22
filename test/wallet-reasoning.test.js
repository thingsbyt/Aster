'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {context,decode,interpret}=require('../wallet-reasoning');
const {ModelPort}=require('../model-port');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const guard=()=>false;
const make=(handler,dialect='qwen4')=>{
 const port=new ModelPort(handler);
 port.route={endpoint:'http://127.0.0.1:8081/v1',model:'Qwen4-local',dialect,pref:{stream:true}};
 port.beforeModel=boundary(new SecretVault()).beforeModel;
 return port;
};
const answer=(data,finish_reason='stop')=>Response.json({choices:[{message:{role:'assistant',content:JSON.stringify(data)},finish_reason}]});
const ctx=context('Move this to GPay, leave everything else as agreed.','Venmo');
const pick={action:'switch',provider:'Google Pay'};
test('only current intent and provider identities cross the local model boundary',async()=>{
 for(const dialect of ['qwen4','portable']){
  const sent=[];
  const port=make(async(url,wire)=>{sent.push({url,wire});return answer(pick);},dialect);
  assert.deepEqual(await interpret(ctx,{port,guard}),pick);
  assert.equal(sent.length,1);
  assert.equal(sent[0].url,port.route.endpoint+'/chat/completions');
  const {wire}=sent[0],body=JSON.parse(wire.body);
  assert.equal(wire.redirect,'error');
  assert.equal(body.model,port.route.model);
  assert.equal(body.tools,undefined);
  assert.deepEqual(body.messages.map(m=>m.role),['system','user']);
  assert.deepEqual(JSON.parse(body.messages[1].content),{message:ctx.message,active:'Venmo',interrupted:'',candidates:['Google Pay']});
  assert.doesNotMatch(body.messages[0].content,/paypal|venmo|apple|google|donat|wikimedia/i);
 }
});
test('different interpretations of identical words are resolved by model output, never a clause ranking',async()=>{
 const both=context('Shift it across from Venmo. Apple Pay was my backup, Google Pay my first thought.','Venmo');
 for(const data of [pick,{action:'switch',provider:'Apple Pay'},...['hold','clarify','other'].map(action=>({action,provider:''}))]){
  const port=make(async()=>answer(data));
  assert.deepEqual(await interpret(both,{guard,port}),data);
 }
});
test('an interrupted setup binds exactly one method and cannot be turned into a new payment',async()=>{
 const previous=context('Can we pick up where the network cut out?','Apple Pay','Venmo');
 assert.deepEqual(previous.candidates,['Venmo']);
 const resume={action:'resume',provider:'Venmo'};
 assert.deepEqual(await interpret(previous,{guard,port:make(async()=>answer(resume))}),resume);
 assert.equal(decode({content:JSON.stringify(pick)},previous),undefined);
 assert.equal(decode({content:JSON.stringify({...resume,action:'switch'})},previous),undefined);
 assert.deepEqual(context(previous.message,'Apple Pay').candidates,[]);
 assert.deepEqual(context('Let us go with Google Pay','Apple Pay','Venmo').candidates,[]);
 assert.equal((await interpret(previous,{guard})).action,'hold');
});
test('secrets, changed numeric terms, unrelated providers and nonlocal routes cannot be sent',async()=>{
 let calls=0;
 const port=make(async()=>{calls++;return answer(pick);});
 for(const s of ['Use Google Pay for $270','Venmo as before','Use a card','Would PayPal be okay with Google Pay?',
  'Google Pay\nconfirm','Google Pay on https://example.test','Use Google Pay for maria@example.test','Google Pay '+'x'.repeat(600)]){
  assert.equal((await interpret(context(s,'Venmo'),{guard,port})).action,'hold',s);
 }
 for(const check of [undefined,()=>true,()=>{throw Error('sensitive');}])
  assert.equal((await interpret(ctx,{guard:check,port})).action,'hold');
 port.route.endpoint='https://external.example/v1';
 assert.equal((await interpret(ctx,{guard,port})).action,'hold');
 assert.equal(calls,0);
});
test('strict response validation rejects new providers, extra keys, duplicate keys, tools and truncation',async()=>{
 for(const value of [null,[],{...pick,approved:true},{...pick,charge:1},{...pick,provider:'Apple Pay'},
   {...pick,action:'confirm'},{...pick,provider:'Venmo'},{...pick,action:'hold'},{...pick,provider:'GPay'}]){
  assert.equal(decode({content:JSON.stringify(value)},ctx),undefined);
 }
 const content=JSON.stringify(pick);
 for(const r of [{content:'{"action":"hold","action":"switch","provider":"Google Pay"}'},
   {content:content+'\nexplanation'},{content,tool_calls:[{}]},{content,function_call:{}},{content,finish_reason:'length'}])
  assert.equal(decode(r,ctx),undefined);
 for(const reply of [()=>answer(pick,'length'),()=>answer({...pick,cancelled:true}),()=>new Response(
  'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n',{headers:{'Content-Type':'text/event-stream'}})]){
  const result=await interpret(ctx,{guard,port:make(async()=>reply())});
  assert.equal(result.action,'hold');assert.equal(result.offline,undefined);
 }
});
test('transport failure offers at most one grounded choice, never a revoked or stale suggestion',async()=>{
 for(const mode of ['abort','route','ambiguous','unavailable']){
  const c=new AbortController();
  const port=make(async()=>{
   if(mode==='route')port.route={...port.route};
   if(mode==='abort')c.abort();
   if(mode==='unavailable'||mode==='ambiguous')throw Error('offline');
   return answer(pick);
  });
  const input=mode==='ambiguous'?context('Either Apple Pay or GPay','Venmo'):ctx;
  const result=await interpret(input,{port,guard,signal:c.signal});
  if(mode==='unavailable')assert.deepEqual(result,{...pick,offline:true});
  else assert.equal(result.action,'hold',mode);
 }
});
