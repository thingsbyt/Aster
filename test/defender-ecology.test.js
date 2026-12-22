'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {PipHabitat}=require('../unit-pip-habitat');
const {DefenderEcology,lifetime,historySize}=require('../defender-ecology');
const {ServiceHealth}=require('../service-health');
function fixture(mode='protector',options={}){
 const parent=new PipHabitat(null,{mode});
 const e=new DefenderEcology(parent,{adaptive:()=>true,draw:()=>0,...options});
 e.receive('task-running',true);return e;
}
const step=(e,ok=false,verified=false)=>e.receive('habitat-step',{ok,verified,action:'read_page'});
const miss=e=>{step(e);step(e);};
test('siblings have independent weights and clean passports without debts, profile access or descendants',()=>{
 const e=fixture(),parent=e.parent;
 parent.mind.openDebts.push({memo:'TEST_DO_NOT_SHARE'});
 const p=parent.mind.W1[0][0];miss(e);
 const b=e.active.get('Browser').agent,l=e.active.get('Learning').agent;
 assert.notEqual(b.passport.thing_id,l.passport.thing_id);
 assert.equal(b.passport.parent_id,parent.passport.thing_id);assert.equal(b.passport.generation,1);
 assert.equal(b.passport.lineage_id,l.passport.lineage_id);assert.equal(b.statePath,null);
 assert.ok(!JSON.stringify(b.mind.serialize()).includes('TEST_DO_NOT_SHARE'));
 b.mind.W1[0][0]=77;assert.equal(parent.mind.W1[0][0],p);assert.equal(l.mind.W1[0][0],p);
 assert.throws(()=>b.forkForEvaluation());assert.throws(()=>l.forkSpecialist('Browser'));
 assert.throws(()=>parent.forkForEvaluation().forkSpecialist('Credential'));
 assert.throws(()=>parent.forkSpecialist('Shell'));assert.equal(parent.passport.learning_updates,0);
 assert.equal(b.passport.learning_updates,1);e.receive('task-running',false);assert.equal(e.active.size,0);
});
test('observe is silent, off and quarantine retire immediately, frozen evidence stays unchanged',()=>{
 const e=fixture('observe');miss(e);assert.equal(e.takeHint(),'');assert.equal(e.history.at(-1).code,'proposal');
 e.parent.mode='off';step(e);assert.equal(e.active.size,0);assert.equal(e.takeHint(),'');
 const f=fixture('active',{adaptive:()=>false});miss(f);assert.equal(f.active.get('Browser').agent.passport.learning_updates,0);
 f.parent.guardian.quarantined=true;assert.equal(f.takeHint(),'');assert.equal(f.active.size,0);
 const g=fixture('off');miss(g);g.receive('defender-signal','echo');assert.equal(g.history.length,0);
});
test('one intervention per task, independent verdict, trials exclude unknown, duplicate and unsafe results',()=>{
 const e=fixture();miss(e);assert.match(e.takeHint(),/Inspect/);assert.equal(e.takeHint(),'');
 step(e,true,false);assert.equal(e.stats.Browser.pass,0);step(e,true,true);assert.equal(e.stats.Browser.pass,1);
 miss(e);assert.equal(e.takeHint(),'');e.receive('ecology-proof',true);e.receive('ecology-proof',false);
 assert.deepEqual(e.stats.hint,{pass:1,fail:0});assert.equal(e.stats.Learning.pass,1);
 const f=fixture('active',{draw:()=>99});miss(f);assert.equal(f.takeHint(),'');f.receive('ecology-proof',false);
 assert.deepEqual(f.stats.control,{pass:0,fail:1});
 for(const code of ['modelBlocked',null,'echo']){
   const g=fixture();miss(g);g.takeHint();if(code)g.receive('defender-signal',code);
   g.receive('ecology-proof',code?true:null);g.receive('task-running',false);assert.equal(g.stats.hint.pass+g.stats.hint.fail,0);
 }
});
test('actual trial history changes allocation and brings the verifier in earlier',()=>{
 let roll=0;const e=fixture('protector',{draw:()=>roll});
 for(let n=0;n<16;n++){
   roll=n%2?99:0;e.receive('task-running',true);miss(e);
   assert.equal(!!e.takeHint(),!roll);e.receive('ecology-proof',!!roll);e.receive('task-running',false);
 }
 assert.equal(e.chance(),25);roll=35;e.receive('task-running',true);step(e);assert.ok(e.active.has('Learning'));
 step(e);assert.equal(e.takeHint(),'');assert.equal(e.history.at(-1).code,'control');
});
test('bounded turns, lifetime, role population and task births. History stays bounded',()=>{
 let now=0;const e=fixture('active',{clock:()=>now});step(e);e.receive('defender-signal','redirect');
 assert.equal(e.active.size,4);now+=lifetime;e.sync();assert.equal(e.active.size,0);
 for(let n=0;n<100;n++)step(e);assert.equal(e.born,8);assert.ok([...e.active.keys()].every(k=>k==='Learning'));now+=lifetime;e.sync();assert.equal(e.active.size,0);
 assert.ok(e.history.some(f=>f.code==='budget'));assert.equal(e.takeHint(),'');
 for(let n=0;n<60;n++){e.receive('task-running',false);e.receive('task-running',true);}
 assert.equal(e.history.length,historySize);
});
test('browser churn leaves two emergency assignments for a vault incident',()=>{
 const e=fixture();
 for(let k=0;k<100;k++)step(e);
 assert.equal(e.born,6);e.receive('defender-signal','echo');
 assert.ok(e.active.has('Credential')&&e.active.has('Process'));assert.equal(e.born,8);
});
test('service cooldown lengthens after repeated timeouts only in active protection and only for its own ticket',()=>{
 for(const mode of ['protector','observe','off']){
  let now=0;const e=fixture(mode,{clock:()=>now});
  const h=new ServiceHealth(()=>{},()=>now,(code,key)=>e.serviceEvent(code,key));
  h.begin('first')('timeout');h.begin('other')('timeout');h.begin('other')('ok');
  assert.equal(e.stats.Process.pass,0);
  h.begin('first')('timeout');assert.throws(()=>h.begin('first'),/cooling/);
  now=15001;h.begin('first')('timeout');const hold=h.states.get('first').until-now;
  assert.equal(hold,mode==='protector'?45000:30000);now+=hold+1;h.begin('first')('ok');
  assert.equal(e.active.has('Process'),false);assert.doesNotMatch(JSON.stringify(e.status()),/"first"|"other"/);
 }
});
test('pause, clear and reloading use aggregate storage only, invalid and untrusted inputs cannot create specialists',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'ecology-'));
 try{
  const e=fixture('active',{directory});
  for(const v of ['CANARY','__proto__','constructor',{name:'echo'}])e.receive('defender-signal',v);
  e.receive('habitat-step',{action:'click_anything',ok:false});assert.equal(e.active.size,0);
  e.receive('habitat-step',{action:'read_page',ok:false,secret:'CANARY',url:'CANARY'});
  step(e);e.takeHint();step(e,true,true);e.receive('ecology-proof',true);await e.pause(true);
  assert.equal(e.active.size,0);assert.doesNotMatch(JSON.stringify(e.status()),/CANARY/);
  const s=await fs.readFile(e.file,'utf8');assert.doesNotMatch(s,/CANARY|pip-|lineage|url|parent/);
  const f=await new DefenderEcology(e.parent,{directory}).load();assert.equal(f.paused,true);
  assert.deepEqual(f.stats,e.stats);assert.deepEqual(f.history,[]);await f.forget();await f.pause(false);
  const g=await new DefenderEcology(e.parent,{directory}).load();assert.equal(g.paused,false);assert.equal(g.stats.hint.pass,0);
 }finally{await fs.rm(directory,{recursive:true,force:true});}
});

test('results are separate by model signature, adapter and task type, with bounded private storage',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'ecology-'));
 try{
  const e=fixture('active',{directory});
  const original='http://private.example/SECRET|model-123|adapter-1';
  e.context(original,'browser');miss(e);e.takeHint();e.receive('ecology-proof',true);
  e.receive('task-running',false);assert.equal(e.stats.hint.pass,1);
  assert.equal(e.stats.inspect.pass+e.stats.alternate.pass,1);
  e.receive('task-running',true);e.context(original+'other','browser');assert.equal(e.stats.hint.pass,0);
  e.context(original,'analysis');assert.equal(e.stats.hint.pass,0);
  e.context(original,'browser');assert.equal(e.stats.hint.pass,1);
  await e.pending;
  const f=await new DefenderEcology(e.parent,{directory,adaptive:()=>true}).load();
  f.receive('task-running',true);f.context(original,'browser');assert.equal(f.stats.hint.pass,1);
  assert.doesNotMatch(await fs.readFile(e.file,'utf8'),/private|SECRET|model-123|adapter-1/);
  for(let i=0;i<18;i++)f.context(original+i,'browser');
  assert.equal(f.groups.size,12);
 }finally{await fs.rm(directory,{recursive:true,force:true});}
});
test('a retired proposal cannot earn credit and imported free text is excluded from frames',()=>{
 const e=fixture();e.parent.passport.lineage_id='PRIVATE-CANARY';
 miss(e);e.retire('Browser','expired');assert.equal(e.takeHint(),'');
 e.receive('ecology-proof',true);assert.equal(e.stats.hint.pass,0);
 assert.doesNotMatch(JSON.stringify(e.status()),/PRIVATE-CANARY/);
});
