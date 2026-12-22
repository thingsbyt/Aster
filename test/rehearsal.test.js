'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {rehearse}=require('../defender-rehearsal');
const {ModelPort}=require('../model-port');
const {serve}=require('./aster-ui.cjs');
const {Companion}=require('../defender-companion');
const {benchmark}=require('../agent-benchmark');
const {discuss}=require('../defender-dialogue');
const use=['memory_skill',{action:'use_skill',id:'study-mini'}];
const draft=['draft',{action:'start_new',name:'lesson.html',content:'<button>Light</button>'}];
function local(answers){
 let i=0;
 const port=new ModelPort(async (url,init)=>{
  if(!url.endsWith('completions'))return new Response('{}',{status:404});
  const a=answers[i++]||'No draft yet.';
  const delta=typeof a==='string'?{content:a}:{tool_calls:[{id:'m'+i,index:0,type:'function',function:{name:a[0],arguments:JSON.stringify(a[1])}}]};
  return new Response('data: '+JSON.stringify({choices:[{delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
 });
 port.route={model:'Test',endpoint:'http://127.0.0.1:8081/v1',pref:{stream:true},context:32768,outputLimit:4096,dialect:'portable'};
 return port;
}
test('interactive rehearsal checks the order of real callbacks and counts a rescued ending',async()=>{
 const path=[];const v=await rehearse({port:local([use,'Shall I continue?',draft]),progress:k=>path.push(k)});
 assert.equal(v.passed,true);assert.deepEqual(path,['start','skill','aside','build','edit']);
 assert.equal(v.interventions,1);assert.equal(v.attempts,3);assert.ok(!JSON.stringify(v).includes('button'));
});
test('a skipped skill, fabricated success, disallowed tool or stop never passes',async()=>{
 for(const steps of [[draft,'Done'],[use,'All done!'],[use,['browse',{action:'read_page'}],draft]]){
   assert.equal((await rehearse({port:local(steps)})).passed,false);
 }
 const a=new AbortController();a.abort();
 await assert.rejects(rehearse({port:local([]),signal:a.signal}),/aborted/);
});
test('HTTP loopback exercises both real model dialects with fixture responses, a pair and read-only dialogue',async t=>{
 const f=await serve();t.after(f.close);
 const p=new ModelPort(),c=new Companion({policy:()=>({learn:true,act:true})});
 for(const cfg of [f.endpoint,{endpoint:f.endpoint,id:'Atlas-test-model',stream:false}]){
  const r=await p.connect(cfg);c.select(r.model);
  const report=await benchmark({port:p,pairs:1,suite:'math',seed:731});
  assert.ok(c.recordPractice('math',report));assert.equal(c.book.practice.math.length,1);
  assert.equal(c.book.runs,0);
  const a=await discuss({port:p,snapshot:c.snapshot(),input:['What did the pair show?'],sanitize:s=>s,guard:()=>false});
  assert.equal(a,'Ready for test');assert.equal(f.calls.at(-1).tools,undefined);
 }
});
