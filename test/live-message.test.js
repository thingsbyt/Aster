'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),{once}=require('node:events');
const {RunControl}=require('../run-control');
const {handleLiveMessage,classify}=require('../live-message');
const {QuestionGate}=require('../user-question');
const {formatTaskStatus}=require('../task-status');
const {readCompletion}=require('../stream');
const {ModelPort}=require('../model-port');
const channels=['ask','steer','urgent','queued'];
test('whole-message check-ins include natural phrasing without consuming directions',()=>{
 for(const text of ['are you continuing?', "you're still working on it, right?", 'why did you stop anyway?',
  'hey.... are you still building it?', 'are you still going?', 'are you making progress?',
  'is this still running?', 'are you continuing or did you stop?', 'are you waiting for me?',
  'did you stop working?', 'Are you still working on the project?', 'did you pause?']){
   assert.equal(classify(text),'status',text);
 }
 for(const text of ['are you continuing? use a different source','are you continuing the story?',
  'did you check? keep going.', 'did you check and if it is done build the rest?',
  'have you checked the price? if so, pause.', 'did you check? wait until it loads, then retry',
  'did you check it and now add a graph?', 'what is happening on reddit?', 'building',
  'stop painting and build a sphere instead','continue', 'what skill are you using? use a different one.']){
   assert.equal(classify(text),'direction',text);
 }
});
test('all live inputs use a real in-flight HTTP stream without issuing a second request', {timeout:7500}, async t=>{
 const control=new RunControl();
 let requests=0,observed=0,reply;
 const server=http.createServer((req,res)=>{
  requests++;req.resume();reply=res;
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.write('data: {"choices":[{"delta":{"content":"first "}}]}\n\n');
 });
 t.after(()=>{control.stop();server.closeAllConnections();server.close();});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const port=new ModelPort(),endpoint='http://127.0.0.1:'+server.address().port+'/v1';
 port.route={model:'fixture',endpoint,pref:{stream:true},dialect:'portable',context:16384,outputLimit:1200};
 const signal=control.beginRequest();
 const res=await port.fetch(endpoint+'/chat/completions',{method:'POST',signal,body:JSON.stringify({
    model:'fixture',stream:true,messages:[{role:'user',content:'Build the scene.'}]
 })});
 const pending=readCompletion(res);
 control.onSideQuestion=()=>observed++;
 control.recordSkill('Atomic Asset Engineering');
 const summary=async()=>formatTaskStatus({status:'Generating',chat:{task:{actions:[{name:'use_skill',ok:true}]}}});
 for(const channel of channels){
  const ask=text=>handleLiveMessage({channel,control,text,summary});
  assert.match((await ask('are you continuing?')).status,/Last recorded action: use skill/);
  assert.match((await ask("you're still working on it, right?")).status,/use skill/);
  assert.match((await ask('which skill are you using? the atomic asset building etc?')).status,/Atomic Asset Engineering/);
  assert.equal(signal.aborted,false);assert.equal(control.hasPending(),false);
 }
 reply.end('data: {"choices":[{"delta":{"content":"draft"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
 assert.equal((await pending).content,'first draft');
 assert.equal(requests,1);assert.equal(observed,12);
});
test('a status or explanation cannot resolve a pending question through any entry point',async()=>{
 const control=new RunControl(),gate=new QuestionGate();
 const result=gate.ask('Which layout?', ['Wide','Tall'],control.signal);
 const summary=async()=>formatTaskStatus({waitingForAnswer:true});
 const id=gate.pending.id;
 for(const channel of channels){
  for(const text of ['are you continuing?','what is your approach?','what did you find?']){
   assert.match((await handleLiveMessage({control,channel,text,summary,gate})).status,/Waiting for your answer/);
   assert.equal(gate.pending.id,id);
  }
 }
 assert.throws(()=>handleLiveMessage({control,gate,text:'Wide',channel:'queued'}),/own card/);
 handleLiveMessage({control,gate,text:'Tall',channel:'steer'});
 assert.equal((await result).answer,'Tall');
});
test('matching chat and steering text cannot resolve a button-only decision',async()=>{
 const gate=new QuestionGate(),control=new RunControl();
 const label='Use the other wallet';
 const result=gate.choose('Switch?',['Keep open',label],control.signal);
 const id=gate.pending.id;
 for(const channel of channels){
  assert.throws(()=>handleLiveMessage({gate,channel,control,text:label}),/button|own card/);
  assert.equal(gate.pending.id,id);
  assert.equal(control.hasPending(),false);
 }
 handleLiveMessage({gate,control,channel:'ask',text:'stop'});
 await assert.rejects(result,/stopped/);
 assert.equal(gate.pending,null);
});
test('explicit holds after a question stop the run even during a pending decision',async()=>{
 for(const channel of channels)for(const text of ['did you check? wait for me.', 'are you continuing? please pause',
 'which skill are you using? stop now', 'did you check? do not proceed.', 'please stop!']){
  const control=new RunControl(),gate=new QuestionGate(),active=control.beginRequest();
  const result=gate.ask('Which source?',[],control.signal);
  const halted=handleLiveMessage({gate,channel,control,text});
  assert.match(halted.status,/Stopping/);assert.equal(active.aborted,true);
  assert.equal(control.hasPending(),false);assert.equal(gate.pending,null);
  await assert.rejects(result,/stopped/);
 }
});
test('a real change stays intact with the original delivery priority',()=>{
 for(const channel of channels){
  const text='are you continuing? use a different source',control=new RunControl(),active=control.beginRequest();
  handleLiveMessage({channel,text,control});
  assert.equal(active.aborted,channel!=='queued');
  assert.deepEqual(control.takeDirections(),[text]);
 }
});
test('late status replies do not describe a different task or hide cancellation',async()=>{
 let current=true;
 const control=new RunControl();
 const ask=()=>handleLiveMessage({control,text:'are you continuing?',channel:'ask',summary:async()=>'stale text',isCurrent:()=>current});
 const reply=ask();current=false;assert.match((await reply).status,/ended/);
 current=true;const other=ask();control.stop();assert.match((await other).status,/stopping/);
});
