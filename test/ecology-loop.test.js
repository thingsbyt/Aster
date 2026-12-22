'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DefenderEcology}=require('../defender-ecology'),{PipHabitat}=require('../unit-pip-habitat');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control'),{readCompletion}=require('../stream');
test('Unit hands a single bounded recovery prompt to the next model call, then measures the host verdict',async()=>{
 const e=new DefenderEcology(new PipHabitat(null,{mode:'protector'}),{adaptive:()=>true,draw:()=>0});
 const control=new RunControl(),sent=[],seen=[];let proofs=0;
 const url='https://example.com/check';
 const fetchFn=async(_url,request)=>{
   sent.push(JSON.parse(request.body));
   const n=sent.length;assert.ok(n<=4);
   const delta=n>2?{content:'I could not verify that page.'}:{tool_calls:[{index:0,id:'read'+n,
     function:{name:'browse',arguments:JSON.stringify({action:'read_page',query:n===1?'first':'second'})}}]};
   const s=JSON.stringify({choices:[{delta,finish_reason:n>2?'stop':'tool_calls'}]});
   return new Response('data: '+s+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
 };
 e.receive('task-running',true);
 await runUnitAgent({endpoint:'http://127.0.0.1:8081/v1',model:'fixture',modelContext:131072,
   modelOutputLimit:4096,thinking:'none',maxSteps:4,control,activeSignal:control.signal,history:[],
   getSlots:()=>1,profileJson:JSON.stringify({currentPage:{url,title:'Example'}}),getViewUrl:()=>url,
   readCompletion,fetchFn,event:(k,v)=>e.receive(k,v),ecologyHint:()=>e.takeHint(),
   ecologyProof:x=>{proofs++;e.receive('ecology-proof',x);},saveUnitMetrics:async()=>{},
   runLegacyTool:async(name)=>{seen.push(name);throw Error('This page is unavailable.');}},
   'Read the first two sections of this page.');
 assert.equal(seen.length,2);assert.equal(proofs,1);
 assert.doesNotMatch(JSON.stringify(sent.slice(0,2)),/Defender noticed/);
 assert.match(JSON.stringify(sent[2].messages),/Defender noticed/);
 assert.equal(e.stats.hint.pass,0);assert.equal(e.history.filter(f=>f.code==='hint').length,1);
 e.receive('task-running',false);
});
