'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
const {station}=require('../scripts/measure-center.cjs');
const {validState}=require('../training-center');
async function fixture(t){
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-cycle-'));
 const app=[];let now=Date.now(),calls=0;
 const start=async()=>{
  const a=await station({folder,now:()=>now,port:{fetch:async()=>{calls++;throw Error('Model access');}},
   probe:async()=>{calls++;throw Error('No server checks');}});
  app.push(a);return a;
 };
 t.after(async()=>{
  for(const {s,c} of app){
   s.school.close();await c.cycle.job;await c.io.catch(()=>{});
  }
  await fs.rm(folder,{recursive:true,force:true});
 });
 return {...await start(),start,advance:ms=>now+=ms,calls:()=>calls};
}
async function settle(c){
 const until=Date.now()+20000;
 while((!c.d.cycle?.total||c.cycle.job)&&!c.fieldIssue&&Date.now()<until)await wait(25);
 assert.ok(c.d.cycle.total&&!c.fieldIssue);
}
test('one switch starts a local round, sleeps, persists opt-in, restores on boot and supports undo',async t=>{
 const {s,c,start,calls}=await fixture(t);
 await c.command('auto',false);
 await c.command('limit',1);
 s.lab.self.attempts.push(s.school.clock());
 assert.equal(c.snapshot().discovery.cycle.enabled,false);
 assert.equal(c.snapshot().discovery.cycle.configured,false);
 assert.equal(c.cycle.timer,null);
 await assert.rejects(c.command('field-cycle',{enabled:true}));
 const first=await c.command('field-cycle',true);
 assert.equal(first.automatic,false);
 assert.equal(first.discovery.cycle.configured,true);
 assert.equal(first.discovery.cycle.state,'queued');
 c.fieldShapes=[[3,4],[7,8],[5,6],[6,9]];
 await settle(c);
 const one=c.snapshot().discovery,plan=JSON.parse(JSON.stringify(c.d.discovery.plan));
 assert.equal(one.cycle.state,'cooling');
 assert.equal(one.round,1);assert.equal(one.cycle.total,1);
 assert.equal(one.history[0].auto,true);assert.equal(one.observed,0);
 assert.equal(one.spatial.seen,8);
 assert.equal(await c.cycle.tick(),false);
 assert.equal(c.snapshot().spent,1);assert.equal(c.snapshot().automatic,false);
 s.school.close();assert.equal(c.cycle.timer,null);
 const restored=await start();
 assert.equal(restored.c.snapshot().discovery.cycle.enabled,true);
 restored.s.school.wake();
 assert.ok(restored.c.cycle.timer);
 assert.equal(await restored.c.cycle.tick(),true);
 assert.equal(restored.c.snapshot().discovery.cycle.total,2);
 assert.equal(restored.c.snapshot().discovery.round,2);
 assert.equal(calls(),0);
 const undone=await restored.c.command('field-undo');
 assert.equal(undone.discovery.cycle.enabled,false);
 assert.equal(undone.discovery.enabled,false);
 assert.equal(undone.discovery.round,1);
 assert.deepEqual(JSON.parse(JSON.stringify(restored.c.d.discovery.plan)),plan);
 const paused=await start();
 assert.equal(paused.c.snapshot().discovery.cycle.enabled,false);
 assert.equal(paused.c.snapshot().discovery.cycle.total,2);
 assert.equal(paused.c.snapshot().discovery.enabled,false);
 await paused.c.command('field-cycle',true);
 assert.ok(paused.c.snapshot().discovery.enabled);
 await paused.c.command('field-enable',false);
 assert.equal(paused.c.snapshot().discovery.cycle.enabled,false);
});
test('foreground, master policy, stop, forgetting and closing invalidate unfinished rounds',async t=>{
 const {s,c,advance}=await fixture(t);
 const policy=s.policy;
 s.policy=()=>({learn:false,act:false});
 await assert.rejects(c.command('field-cycle',true));assert.ok(!c.cycle.timer);
 s.policy=policy;
 const {canSeed}=s.school;s.school.canSeed=()=>false;
 await assert.rejects(c.command('field-cycle',true));
 s.school.canSeed=canSeed;
 await c.command('field-cycle',true);
 const active=c.cycle.tick();
 assert.ok(c.fieldCycling);assert.equal(c.cycle.status().state,'training');
 assert.equal(await c.cycle.tick(),false);
 await assert.rejects(c.command('discovery'));
 s.busy=()=>true;s.school.touch();
 assert.equal(await active,false);
 assert.equal(c.cycle.status().state,'waiting');
 assert.equal(c.cycle.status().total,0);assert.equal(c.d.discovery,undefined);
 advance(20000);assert.equal(await c.cycle.tick(),false);
 s.busy=()=>false;
 s.policy=()=>({learn:false});assert.equal(await c.cycle.tick(),false);
 assert.equal(c.cycle.status().state,'paused');
 s.policy=policy;
 const stopped=c.cycle.tick();
 await c.command('stop');
 assert.equal(await stopped,false);
 assert.equal(c.cycle.enabled,false);
 await c.command('field-cycle',true);
 const forgotten=c.cycle.tick();await c.clear();
 assert.equal(await forgotten,false);assert.equal(c.cycle.timer,null);
 assert.equal(c.d.cycle,undefined);
 await c.command('field-cycle',true);
 const closing=c.cycle.tick();s.school.close();
 assert.equal(await closing,false);
 assert.equal(c.cycle.timer,null);assert.equal(c.d.discovery,undefined);
});
test('pausing interrupts immediately, survives reload and idle school cannot override the pause',async t=>{
 const {s,c,advance,start}=await fixture(t);
 await c.command('field-cycle',true);const running=c.cycle.tick();
 await c.command('field-cycle',false);
 assert.equal(await running,false);assert.ok(!c.cycle.timer);
 assert.equal(c.cycle.status().configured,true);
 c.observeTitles(Array(5).fill({title:'four words in title'}));assert.ok(!c.fieldShapes);
 advance(210000);await s.school.tick();
 assert.equal(c.snapshot().discovery.round,0);
 assert.ok(c.d.world);
 assert.equal((await start()).c.cycle.enabled,false);
 await c.command('field-cycle',true);s.school.emergency();await c.io;
 assert.equal((await start()).c.cycle.enabled,false);
 await assert.rejects(c.command('field-cycle',true));
});
test('short local rounds back off, malformed preferences fail and a failed save cannot start practice',async t=>{
 const {s,c,advance}=await fixture(t);
 for(const bad of [{enabled:1,total:0,startedAt:0},{enabled:true,total:-1,startedAt:0},{enabled:true,total:0,startedAt:1.5}])
  assert.equal(validState({...c.d,cycle:bad}),false);
 await c.command('field-cycle',true);
 c.cycle.practice=async()=>{throw Error('Worker refused');};
 for(const delay of [10000,20000,40000]){
  assert.equal(await c.cycle.tick(),false);
  const view=c.cycle.status();
  assert.equal(view.state,'retry');assert.equal(view.total,0);
  assert.equal(view.nextAt-s.school.clock(),delay);
  advance(delay);
 }
 c.cycle.practice=async()=>{advance(3400);return true;};
 assert.ok(await c.cycle.tick());
 assert.equal(c.cycle.status().nextAt-s.school.clock(),10200);
 await c.command('field-cycle',false);
 c.save=async()=>{throw Error('Full disk');};
 await assert.rejects(c.command('field-cycle',true));
 assert.equal(c.cycle.enabled,false);assert.equal(c.cycle.timer,null);
});
