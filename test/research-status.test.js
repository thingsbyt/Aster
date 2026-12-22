'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createResearchProgress,formatTaskStatus}=require('../task-status');
const {handleLiveMessage}=require('../live-message');
const {RunControl}=require('../run-control');
const {createRunJournal}=require('../run-journal');

function desktop(){
 const source=fs.readFileSync(require.resolve('../main.js'),'utf8');
 function load(start,end){
   const i=source.indexOf(start),j=source.indexOf(end,i);
   assert.ok(i>=0&&j>i);return source.slice(i,j);
 }
 let now=1000;
 const control=new RunControl(),ui=[],ctx={createResearchProgress,formatTaskStatus,setTimeout,clearTimeout,
  Date:class extends Date{static now(){return now;}},control,activeChatId:'chat',taskStartedAt:now,
  currentStatus:'Ready',currentActivity:'',taskStatusEvidence:[],questionGate:{pending:null},
  chats:{taskState:async()=>({task:{actions:[{name:'read_sources_together',ok:true}]}})},
  win:{isDestroyed:()=>false,webContents:{send:(_,v)=>ui.push(v)}},ecologyInput:()=>{},genesis:null,
  worksheetLive:false,researchBuildLive:false,researchCheck:false,qualityCheck:false,realGameCheck:false,
  realCoordinatorCheck:false,realNewGameCheck:false,basicLiveCheck:false,articleModelLive:false};
 vm.runInNewContext(
  load('let activeProgress=null;','let currentActivity =')+
  load('const researchProgress=createResearchProgress();','let pendingPageImage =')+
  load('const event = (type, value) =>','const quantities =')+
  '\nthis.summary=statusSummary;this.emit=event;',ctx);
 const ask=text=>handleLiveMessage({control,text,event:ctx.emit,summary:ctx.summary});
 const worker=(n,activity,extra)=>ctx.emit('agent-visual',{label:'Source reader '+n,activity,...extra});
 return {ctx,ui,control,emit:ctx.emit,ask,worker,advance:ms=>{now+=ms;}};
}

test('desktop status shows the unfinished reader after a sibling was blocked and direction changed',async()=>{
 const {ctx,ui,control,emit,ask,worker,advance}=desktop();
 emit('task-running',true);
 for(const count of [3,1,2]){
  emit('research-batch',{kind:'read',count});
  for(let i=1;i<=count;i++){
   worker(i,'Opening source');worker(i,'completed');worker(i,'completed');
  }
  emit('research-batch',null);
 }
 advance(83000);
 emit('status','Running tool: read sources together');
 emit('research-batch',{kind:'read',count:2});
 worker(1,'Page loaded');
 worker(2,'Page loaded',{assignment:'OMIT_A',report:'OMIT_B',url:'OMIT_C',image:'OMIT_D'});
 worker(1,'Reading page');worker(1,'blocked');
 emit('activity','No source text verified. OMIT_E');
 ask('Try the public archives too');
 advance(30000);
 worker(2,'Page loaded');
 worker(2,'OMIT_F');
 advance(32000);
 const {status}=await ask('what is happening?');
 assert.match(status,/2:25 elapsed/);
 assert.match(status,/Waiting for 1 of 2 source reads.*1 blocked/);
 assert.match(status,/Source reader 2.*page loaded.*62s ago/);
 assert.match(status,/6 reads returned text/);
 assert.match(status,/direction is queued/);
 assert.doesNotMatch(status,/OMIT|Last recorded action|No source text verified|waiting for the model/i);
 assert.equal(control.hasPending(),true);
 assert.ok(!ui.some(v=>v.type==='research-batch'));
 ctx.questionGate.pending={id:'q'};
 assert.match(await ctx.summary(),/Waiting for your answer/);
 ctx.questionGate.pending=null;
 worker(2,'failed',{timedOut:true});
 assert.match(await ctx.summary(),/All workers finished.*1 blocked, 1 timed out/);
 emit('research-batch',null);control.takeDirections();
 emit('status','Thinking');
 assert.doesNotMatch(await ctx.summary(),/Source reader|queued|timed out/);
 emit('task-running',false);emit('task-running',true);
 emit('research-batch',{kind:'read',count:1});
 assert.doesNotMatch(await ctx.summary(),/6 reads returned/);
});

test('a stalled chat save cannot prevent a live check-in',{timeout:2200},async()=>{
 const {ctx,emit,ask,worker}=desktop();
 emit('task-running',true);emit('research-batch',{kind:'read',count:1});worker(1,'Reading page');
 ctx.chats.taskState=()=>new Promise(()=>{});
 const {status}=await ask('are you still working?');
 assert.match(status,/Source reader 1.*reading page/);
});

test('search result counts are terminal, queries and arbitrary worker names stay out of summaries',()=>{
 const p=createResearchProgress(),event=p.event;
 event('task-running',true,0);event('research-batch',{kind:'search',count:3},0);
 for(const [label,activity] of [['Web search 1','15 links found'],['Web search 2','Typing search: NEVER_INCLUDE'],
  ['Source reader 1','completed'],['Web search 3','failed'],['Web search 9','NEVER_INCLUDE']])
  event('agent-visual',{label,activity},2500);
 const status=p.summary(7400).join('\n');
 assert.match(status,/1 of 3 searches.*1 completed, 1 failed/);
 assert.match(status,/Web search 2.*entering query.*4s ago/);
 assert.doesNotMatch(status,/NEVER_INCLUDE|returned text/);
 event('task-running',false);assert.equal(p.summary(),null);
});

test('a running transcript distinguishes task wall time from its last model sample',()=>{
 let now=1000;
 const journal=createRunJournal(()=>now),box={children:[]};
 const sample=()=>journal.collect(box,'chat').items.findLast(v=>v.label==='Usage').text;
 journal.reset('chat',false);journal.event('task-running',true,box);
 now+=83000;journal.event('unit-meter',{footer:'[unit-meter] progress=steady | elapsed=1m23s'},box);
 now+=62000;
 assert.match(sample(),/Task elapsed 2m25s.*sample 62s ago.*elapsed=1m23s/);
 now+=2000;assert.match(sample(),/2m27s.*64s ago/);
 journal.event('unit-meter',{footer:'new sample'},box);
 journal.event('task-running',false,box);
 now+=10000;assert.equal(sample(),'new sample');
});
