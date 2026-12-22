'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {TaskProgress,progressSeconds}=require('../task-progress');
const {EvidenceSession}=require('../evidence-session');
const {Store}=require('../store');

function setup(extra={}){
 let now=5000,index=0,ok=true;
 const scheduled=new Map(),sent=[];
 const clock={
  setInterval(callback,ms){scheduled.set(++index,{callback,ms});return index;},
  clearInterval(id){scheduled.delete(id);}
 };
 const task=new TaskProgress({chatId:'a',seconds:60,startedAt:now,send:r=>sent.push(r),current:()=>ok,
  evidence:()=>null,now:()=>now,clock,...extra});
 const tick=()=>{for(const t of scheduled.values()){now+=t.ms;t.callback();}};
 return {task,sent,scheduled,tick,permit:value=>{ok=value;}};
}
test('one live card clock, silent unchanged ticks, paused input, off and mid-run re-enable',()=>{
 const {task,sent,scheduled,tick,permit}=setup();
 tick();tick();
 assert.equal(sent.length,1);assert.equal(sent[0].elapsedMs,60000);
 permit(false);
 task.observe('tool-outcome',{chatId:'a',name:'read_page',result:'verified'});
 tick();assert.equal(sent.length,1);permit(true);
 task.setSeconds(15);assert.equal(scheduled.size,1);tick();
 assert.equal(sent.length,2);assert.equal(sent[1].elapsedMs,195000);assert.match(sent[1].blurb,/1 verified/);
 task.setSeconds(0);assert.equal(scheduled.size,0);tick();
 task.observe('tool-outcome',{chatId:'a',name:'draft_preview',result:'returned'});
 task.setSeconds(30);tick();tick();
 assert.equal(sent.length,3);assert.equal(sent[2].seq,3);assert.equal(sent[0].runId,sent[2].runId);
 task.stop();task.setSeconds(60);tick();assert.equal(scheduled.size,0);assert.equal(sent.length,3);
});
test('only screened session evidence, with attribution for the same chat and same page',async()=>{
 const evidence=new EvidenceSession({screen:()=>true});
 const data='data:image/jpeg;base64,/9j/2Q==';
 await evidence.collect('a',async()=>{
  const {task,tick,sent}=setup({evidence:()=>evidence.progress('a')});
  assert.ok(evidence.capture({chatId:'a',title:'City library',url:'https://news.example.org/city',data}));
  assert.equal(evidence.progress('b'),undefined);
  tick();assert.equal(sent[0].image.data,data);assert.equal(sent[0].source.url,sent[0].image.url);
  assert.equal(evidence.capture({chatId:'a',url:'https://news.example.org/checkout',data}),false);
  evidence.source('a',{url:'https://news.example.org/hours',title:'Opening times',excerpt:'Monday to Friday'});
  tick();assert.equal(sent[1].source.excerpt,'Monday to Friday');assert.equal(sent[1].image,undefined);
  tick();assert.equal(sent.length,2);task.stop();return 'answer';
 });
 assert.equal(evidence.progress('a'),undefined);
});
test('a quiet start needs no timer and activity cannot leak raw task fields or invent verification',()=>{
 const {task,tick,sent,scheduled}=setup({seconds:0});
 assert.equal(scheduled.size,0);
 task.observe('status','PRIVATE');task.observe('tool-outcome',{chatId:'b',result:'verified'});
 task.observe('team-board',{chatId:'a',id:1,phase:'review',roles:[{id:'PRIVATE',state:'working'},{id:'s',state:'accepted'}]});
 task.observe('tool-outcome',{chatId:'a',name:'PRIVATE',result:'failed / PRIVATE'});
 tick();assert.equal(sent.length,0);task.setSeconds(120);tick();
 assert.match(sent[0].blurb,/1 of 2 assignments accepted/);assert.match(sent[0].blurb,/1 failed attempt/);
 assert.doesNotMatch(JSON.stringify(sent),/PRIVATE|verified/);task.stop();
});
test('a settings change outside the agent context retains only the original proof reader',async()=>{
 const session=new EvidenceSession({screen:()=>true});
 let reader,release;
 const pending=new Promise(resolve=>release=resolve);
 const first=session.collect('a',async()=>{
  session.source('a',{url:'https://news.example.org/story',title:'Safe article'});
  reader=session.progressReader('a');await pending;return 'article';
 });
 assert.equal(session.progress('a'),undefined);
 assert.equal(reader().source.title,'Safe article');
 release();await first;assert.equal(reader(),undefined);
 await session.collect('a',async()=>{
  session.source('a',{url:'https://news.example.org/other',title:'New article'});
  assert.equal(reader(),undefined);
 });
});
test('a creative update reports a failed check without copying any generated text',()=>{
 const {task,tick,sent}=setup();
 task.observe('oversight',{revision:3,lines:[{name:'Visual issue needs recheck',state:'missing',detail:'PRIVATE'}]});
 tick();assert.match(sent[0].blurb,/3 draft changes.*Visual check needs another pass/);
 assert.doesNotMatch(JSON.stringify(sent),/PRIVATE/);task.stop();
});
test('saved preference survives restart, invalid or missing values default to one minute',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-update-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const load=()=>new Store(dir).load();
 const store=await load();assert.equal(store.list().settings.progressSeconds,60);
 for(const v of [0,15,30,60,120,300]){
   await store.setProgressSeconds(v);assert.equal((await load()).list().settings.progressSeconds,v);
 }
 for(const bad of [null,-1,1,undefined,{},'0',999999]){
  assert.equal(progressSeconds(bad),60);await assert.rejects(store.setProgressSeconds(bad));
 }
 assert.equal((await load()).list().settings.progressSeconds,300);
});
