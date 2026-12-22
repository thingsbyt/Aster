'use strict';
// Opt-in loopback integration. Synthetic inputs in a disposable profile.
// Only the idle clock is advanced. The lease, budget, model, learner,
// independent audit, worker and storage paths all run normally.
const {station,loopback}=require('./measure-center.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
async function main(){
 if(!process.argv.includes('--live'))throw Error('Use --live to test the model on 127.0.0.1:8081.');
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-model-lessons-'));
 let now=Date.now(),a;
 try{
  const {port,probe}=await loopback();
  const count=Number(process.argv[process.argv.indexOf('--live')+1]||4);
  assert.ok(Number.isInteger(count)&&count>=1&&count<=20);
  const init=()=>station({folder,port,probe,now:()=>now});
  a=await init();
  const {s,c}=a;
  await c.command('field-designer',true);
  c.cycle.clear();
  const results=[];
  for(let i=0;i<count;i++){
   now+=Math.max(480000,(c.d.designer.nextAt||0)-now+100);
   const before=c.d.designer.total;
   assert.equal(c.snapshot().discovery.designer.state,'ready');
   await s.school.tick();
   const d=c.snapshot().discovery.designer;
   const result=d.total>before?d.recent[0]:{rejection:c.d.designer.lastError};
   results.push(result);console.log(JSON.stringify(result));
   if(c.d.designer.lastError==='busy')break;
  }
  const d=c.snapshot().discovery.designer;
  const summary={model:port.route.model,attempts:c.snapshot().spent,clock:'simulated idle intervals',completed:d.total,kept:d.kept,variety:d.variety,results};
  s.school.close();await c.io;
  a=await init();
  assert.deepEqual(a.c.d.designer,c.d.designer);
  assert.deepEqual(a.c.snapshot().discovery.designer.recent,d.recent);
  assert.ok(a.c.cycle.enabled);
  assert.equal(a.c.d.discovery?.explore?.round||0,d.total+d.recent.reduce((sum,r)=>sum+r.controls.length,0));
  console.log('Restart verified',JSON.stringify({...summary,results:undefined}));
  assert.ok(d.total>0);
  // Relative offsets avoid mistaking the simulated clock for wall time.
  for(const row of results)if(row.at){row.offsetFromEndMs=now-row.at;delete row.at;}
  if(process.argv.includes('--save'))await fs.writeFile(path.join(__dirname,'results','designer.json'),JSON.stringify(summary,null,2)+'\n');
 }finally{a?.s.school.close();await fs.rm(folder,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
