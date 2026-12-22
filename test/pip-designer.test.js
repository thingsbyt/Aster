'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {station}=require('../scripts/measure-center.cjs');
const R=require('../pip-recipe'),Designer=require('../pip-designer'),F=require('../pip-field');
const {validState}=require('../training-center');
const recipe={pattern:[2,7,4,9,8,6,3,7,1,9],edits:4,changes:['difference'],inverse:true};
const plan={title:'Generated trial',reflection:'No previous result.',hypothesis:'Differences separate signals.',predicted:10,recipe};
const route={endpoint:'http://127.0.0.1:8081/v1',model:'test-local',pref:{chatOnly:false}};
function answer(p,finish_reason='stop'){
 const chunk={choices:[{delta:{content:JSON.stringify(p)},finish_reason}]};
 return new Response('data: '+JSON.stringify(chunk)+'\n\ndata: [DONE]\n\n');
}
async function fixture(t){
 let now=Date.now();
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-designer-')),requests=[],apps=[];
 const f={free:true,next:()=>answer(plan),advance:(ms=460000)=>now+=ms,requests};
 const port={route,fetch:async(url,init)=>{
  assert.equal(url,route.endpoint+'/chat/completions');assert.equal(init.redirect,'error');
  requests.push(JSON.parse(init.body));return f.next(init);
 }};
 f.start=async()=>{
  const a=await station({folder,now:()=>now,port,probe:async()=>({free:f.free,slots:2})});
  // Drive the school manually. The independent practice timer can claim
  // the worker while the designer preference is still being saved.
  a.c.cycle.clear();
  t.mock.method(a.c.cycle,'wake',()=>{});
  apps.push(a);return a;
 };
 t.after(async()=>{
  for(const {s,c} of apps){
   s.school.close();await c.designerJob?.done;await c.cycle.job;await c.io.catch(()=>{});
  }
  await fs.rm(folder,{recursive:true,force:true});
 });
 Object.assign(f,await f.start());
 f.open=()=>f.c.command('field-designer',true);
 f.tick=async()=>{f.advance();await f.s.school.tick();};
 return f;
}
test('one switch, the production scheduler, a real worker, structured reflection, restart, and a separate stop',async t=>{
 const f=await fixture(t),{s,c}=f;
 await c.command('auto',false);await f.open();assert.ok(c.cycle.enabled);
 assert.ok(s.lab.self.automatic);
 assert.equal(c.snapshot().discovery.designer.state,'waiting');
 await f.tick();
 const d=c.snapshot().discovery.designer;
 assert.equal(d.total,1);assert.equal(d.recent[0].predicted,10);assert.equal(d.recent[0].tests,16);
 assert.equal(c.d.discovery.explore.last.source,'model');assert.equal(c.d.discovery.explore.last.gene,'d');
 assert.ok(c.d.discovery.plan);assert.equal(c.d.cycle.total,1);
 assert.equal(f.requests.length,1);assert.ok(!f.requests[0].tools);
 assert.equal(c.snapshot().spent,1);
 assert.equal(c.snapshot().discovery.designer.state,'cooling');
 await s.school.tick();assert.equal(f.requests.length,1);
 f.next=()=>answer({...plan,recipe:{...recipe,changes:['initials','shuffle']}});
 await f.tick();
 const evidence=JSON.parse(f.requests[1].messages[1].content);
 assert.equal(evidence.recentExperiments[0].before,d.recent[0].before);
 assert.equal(evidence.recentExperiments[0].after,d.recent[0].after);
 assert.doesNotMatch(JSON.stringify(evidence),/Generated trial|No previous result|Differences separate|prior\.memory|goal|title/);
 assert.equal(c.d.designer.total,2);
 assert.equal(c.d.designer.recent[0].kept,false);
 assert.ok(c.d.designer.recent[0].controls.length>0);
 assert.ok(validState(JSON.parse(JSON.stringify(c.d))));
 const restored=await f.start();assert.deepEqual(restored.c.d.designer,c.d.designer);
 assert.deepEqual(restored.c.snapshot().discovery.designer.recent,c.snapshot().discovery.designer.recent);
 await c.command('field-designer',false);
 assert.ok(c.cycle.enabled);assert.ok(s.lab.self.automatic);assert.equal(c.snapshot().discovery.designer.state,'off');
});
test('instructions, malformed plans, duplicate operations, grade injection and stale stream answers fail closed',async t=>{
 for(const p of [{...plan,kept:true},{...plan,recipe:{...recipe,code:'run'}},{...plan,reflection:'<img src=x>'},
   {...plan,recipe:{...recipe,changes:['rank','rank']}},{...plan,recipe:{...recipe,changes:['rank','lengths']}},
   {...plan,recipe:{...recipe,changes:['unknown']}},{...plan,recipe:{...recipe,pattern:[1,1,1,1,1,1]}},{...plan,predicted:17}])assert.equal(R.proposal(p),false);
 const f=await fixture(t),{c}=f;await f.open();
 f.next=()=>answer({...plan,grade:'success'});await f.tick();
 assert.equal(c.d.designer.lastError,'invalid');assert.equal(c.d.discovery,undefined);
 assert.equal(c.d.cycle.total,0);assert.equal(c.snapshot().spent,1);
 f.next=()=>answer(plan,'length');await f.tick();assert.equal(c.d.designer.total,0);
 f.next=()=>answer(plan);await f.tick();assert.equal(c.d.designer.total,1);
 await f.tick();assert.equal(c.d.designer.total,1);assert.equal(c.d.designer.lastError,'repeat');
 const corrupt=structuredClone(c.d.designer);corrupt.recent[0].kept=true;corrupt.recent[0].cost=1;
 assert.equal(Designer.valid(corrupt),false);
});
test('no model calls while absent, off loopback, busy, over budget, paused, or in the wrong harness',async t=>{
 const f=await fixture(t),{s,c}=f;await f.open();f.advance();
 const act=()=>Designer.run(c,()=>{throw Error('unauthorized worker');});
 s.port.route=null;assert.equal(await act(),false);
 s.port.route={...route,endpoint:'https://example.org/v1'};assert.equal(await act(),false);
 s.port.route=route;s.school.enabled=()=>false;
 assert.equal(c.snapshot().model,false);assert.equal(await act(),false);
 s.school.enabled=()=>true;f.free=false;await f.tick();
 assert.equal(c.snapshot().spent,0);assert.equal(c.d.designer.lastError,'busy');
 f.free=true;await c.command('limit',1);
 s.lab.self.attempts.push(s.school.clock());f.advance();assert.equal(await act(),false);
 s.lab.self.attempts=[];await c.command('auto',false);assert.equal(await act(),false);
 await c.command('auto',true);await c.command('field-cycle',false);f.advance();assert.equal(await act(),false);
 assert.equal(f.requests.length,0);
});
test('foreground work and pause interrupt an inference without awarding credit or retaining output',async t=>{
 for(const action of ['foreground','pause','route']){
  const f=await fixture(t),{s,c}=f;await f.open();
  let received,finish;const sent=new Promise(r=>received=r);
  f.next=({signal})=>new Promise((resolve,reject)=>{
   finish=()=>resolve(answer(plan));signal.addEventListener('abort',()=>reject(signal.reason),{once:true});received();
  });
  const tick=f.tick();await sent;
  assert.equal(c.snapshot().discovery.designer.state,'designing');
  if(action==='foreground')await s.yieldToTask();
  if(action==='pause')await c.command('field-designer',false);
  if(action==='route'){s.port.route={...route,model:'changed'};finish();}
  await tick;
  assert.equal(c.d.discovery,undefined);assert.equal(c.d.designer.total,0);
  assert.equal(s.current,null);assert.equal(c.designerJob,null);
 }
});
test('component results never become full proposal credit, even when a simpler idea earns a specialist',()=>{
 const combo={...recipe,changes:['difference','shuffle']};
 const p={...plan,recipe:combo};
 let found=false;
 for(let i=1;i<=8&&!found;i++){
  const b=F.round(F.bank(),{seed:i,curriculum:'explore',recipe:combo,at:i});
  const d=Designer.record({enabled:true,total:0,kept:0,recent:[]},p,b.explore,null,i,5);
  assert.ok(Designer.valid(d));const r=d.recent[0];
  assert.ok(!r.kept&&r.controls.length);
  if(d.kept){
   assert.ok(r.controls.at(-1).kept);
   assert.deepEqual(b.explore.origins.at(-1).recipe.changes,['difference']);
   assert.ok(F.valid(JSON.parse(JSON.stringify(b))));
   found=true;
  }
 }
 assert.ok(found);
});
