'use strict';
// Wall-clock test of the desktop school and continuous timer with an opt-in
// loopback model and disposable profile. No access to the user's journal.
const {station,loopback}=require('./measure-center.cjs');
const {idleSample}=require('../defender-school');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const wait=require('node:timers/promises').setTimeout;
async function test(){
 if(!process.argv.includes('--live'))throw Error('Use --live for an isolated real-time check on 127.0.0.1:8081.');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-idle-live-'));
 let a;
 try{
  const {port,probe}=await loopback();
  async function availability(route){
   if(port.route!==route)return null;
   const url=route.endpoint+'/telemetry';
   const t=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(450)}).then(r=>r.ok?r.json():null).catch(()=>null);
   if(t?.model?.loaded===false||t?.model?.id&&t.model.id!==route.model)return null;
   return t?idleSample(t):probe();
  }
  const open=()=>station({folder,port,probe:availability});
  a=await open();
  const {s,c}=a;
  await c.command('field-designer',true);
  const start=Date.now();
  s.school.wake();
  let last=-1;
  while(Date.now()-start<185000){
   const completed=c.d.cycle.total;
   if(last!==completed){
    console.log({seconds:Math.round((Date.now()-start)/1000),completed,proposed:c.d.designer.total,attempts:s.lab.self.attempts.length});
    last=completed;
   }
   if(c.d.designer.total||c.d.designer.errors||c.error)break;
   await wait(500);
  }
  const until=Date.now()+20000;
  while((c.designerJob||c.cycle.job||s.current||c.worldJob)&&Date.now()<until)await wait(250);
  s.school.close();await c.cycle.job;await c.io;
  console.log(JSON.stringify({elapsedSeconds:(Date.now()-start)/1000,rounds:c.d.cycle.total,modelTrials:c.d.designer.total,
   modelAttempts:s.lab.self.attempts.length,lastError:c.d.designer.lastError,retained:c.d.designer.kept,fieldIssue:!!c.fieldIssue,error:c.error||null}));
  assert.ok(!c.fieldIssue&&!c.error&&c.d.cycle.total>=2);
  assert.ok(s.lab.self.attempts.length&&c.d.designer.total>0);
  a=await open();
  assert.deepEqual(a.c.d.designer,c.d.designer);
  assert.deepEqual(a.c.d.discovery,JSON.parse(JSON.stringify(c.d.discovery)));
  assert.ok(a.c.cycle.enabled);console.log('Both learners restored.');
 }finally{a?.s.school.close();await a?.c.cycle.job;await a?.c.io;await fs.rm(folder,{recursive:true,force:true});}
}
test().catch(e=>{console.error(e);process.exitCode=1;});
