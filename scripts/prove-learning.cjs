'use strict';
// Isolated, deterministic mechanism test. No network, existing profile, saved
// weights, vendor URLs, embedded scores or forced winner in the learner.
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {PipHabitat}=require('../unit-pip-habitat');
const {DefenderEcology}=require('../defender-ecology');
const {signal}=require('../defender-signals');
const {promoted}=require('../defender-adaptation');
const {progress}=require('../skill-progress');
const {digest}=require('../strategy-lab');
const {verification}=require('../outcome-policy');
async function prove(seed=7343){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-policy-'));
 const initialSeed=seed,random=()=>((seed=seed*16807%2147483647)/2147483647);
 try{
  const open=async()=>{
   const parent=await new PipHabitat(dir,{mode:'protector'}).load();
   await parent.save();
   return new DefenderEcology(parent,{directory:dir,adaptive:()=>true,draw:n=>Math.floor(random()*n)}).load();
  };
  let e=await open(),draw=null;
  const model='ephemeral-eval',family='web_research',fingerprint=digest(model);
  const start=()=>{
   e.receive('task-running',false);e.receive('task-running',true);e.context(model,family);
   return e.experiment(()=>{});
  };
  function sample(i,{discover=false,broken=false,freeze=false}={}){
   const c=start(),page='https://fixture.invalid/LOCAL-CANARY-'+i;
   if(draw!==null)c.draw=()=>draw;
   const expected='REF'+Math.floor(1000000*random()),source='Reference '+expected;
   const cue=c.observe(signal('read_article',{}, {url:page,text:'',quality:'empty'},{ok:true,page}));
   const arm=c.open.arm,workers=c.forks;
   if(cue)c.open.sent=true;
   // This scripted reader tries the page on discovery. Later it follows a
   // page-reading recommendation or retries the empty extraction. The two
   // choices are deliberately distinguishable to test credit assignment.
   const usePage=discover||cue.includes('read the page');
   const body=usePage&&!broken?source:'';
   if(body)c.observe(signal('read_page',{}, {url:page,text:body},{ok:true,page}));
   const received=body.split(' ')[1];
   const pass=received===expected;
   const host=verification('Research the requested reference',family,{status:'completed',actions:[
    {name:usePage?'read_page':'read_article',ok:true},{name:'record_evidence',ok:pass}]});
   if(freeze)c.cancel();else c.finish(host);
   return {pass,workers,arm,preferred:c.snapshot()?.status==='Preferred route',offered:!!cue};
  }
  const first=sample(1,{discover:true});sample(2,{discover:true});
  assert.equal(first.arm,undefined);assert.equal(e.stats.routes[0].seen,2);
  const counts={trial:[0,0],control:[0,0]};
  // Balanced crossover with random order in each pair, no forced outcomes.
  for(let i=0;i<6;i++){
   const order=random()<.5?[24,72]:[72,24];
   for(const x of order){draw=x;const a=sample(i*100+x);counts[a.arm][+!a.pass]++;assert.equal(a.workers,3);}
  }
  assert(promoted(e.stats.routes[0]));
  await e.pending;
  const proof=progress({ecology:e}).defender.routes[0];
  const before=JSON.stringify(e.stats.routes);
  e=await open();draw=67;
  const after=sample(2001,{freeze:true});
  assert.equal(JSON.stringify(e.stats.routes),before);
  assert.equal(after.arm,'trial'); // 67 would have been held out at 50%.
  const held={guided:0,baseline:0,n:12};
  for(let i=0;i<held.n;i++){
   draw=0;held.guided+=+sample(3000+i,{freeze:true}).pass;
   draw=99;held.baseline+=+sample(3000+i,{freeze:true}).pass;
  }
  assert.equal(JSON.stringify(e.stats.routes),before);
  draw=0;sample(501,{broken:true});sample(502,{broken:true});
  const rollback=progress({ecology:e}).defender.routes[0];
  assert.equal(rollback.state,'paused');assert.equal(rollback.history.losses,1);
  assert.equal(e.stats.routes[0].cool,4);await e.pending;
  assert(!JSON.stringify(await fs.readFile(e.file,'utf8')).includes('LOCAL-CANARY'));
  const contexts=[true,false].map((fresh,i)=>({fresh,profileKey:digest('setup-'+i).slice(0,16),
   context:{taskKind:'general',slots:1,profileKey:digest('setup-'+i).slice(0,16)}}));
  const director=[];
  // Invoke production policy at the active stage inside this fixture only.
  // One data channel is one revision behind. Reverse it for the other setup.
  const choose=ctx=>e.parent.director.selectPosture(ctx,{mode:'protector',turchinStage:4});
  const read=(decision,fresh,expected)=>{
   const direct=expected-Number(fresh),rechecked=expected-Number(!fresh);
   return decision.knobs.empiricalEarlyArm?rechecked:direct;
  };
  for(const {context,fresh} of contexts){
   const initial=choose(context).appliedLabel;
   for(let i=0;i<18;i++){
    const decision=choose(context),expected=1+Math.floor(random()*1e6);
    const result=read(decision,fresh,expected);
    const hostProof=verification('Read current revision','general',{status:'completed',
     actions:[{name:'revision',ok:result===expected,verified:result===expected}]});
    e.parent.director.recordOutcome(decision,{hostProof,status:'completed',elapsedSec:1});
   }
   director.push({initial,trained:choose(context).appliedLabel,scored:18});
  }
  await e.parent.save();e=await open();
  for(const [i,{context,fresh}] of contexts.entries()){
   const row=director[i],d=choose(context);
   row.reopened=d.appliedLabel;assert.equal(row.reopened,row.trained);
   row.clean=0;row.cold=0;row.n=12;
   for(let j=0;j<row.n;j++){
    const expected=Math.floor(random()*1e6);
    row.clean+=+(read(d,fresh,expected)===expected);
    row.cold+=+(read(choose({...context,profileKey:digest('cold').slice(0,16)}),fresh,expected)===expected);
   }
   assert.equal(row.clean,row.n);
  }
  assert.notEqual(director[0].trained,director[1].trained);
  const contrasts=progress({habitat:e.parent,fingerprint}).director.groups.filter(g=>g.contrast).length;
  assert(contrasts>0);
  return {seed:initialSeed,defender:{counts,preferred:proof.state,reopened:after.arm,held,regression:rollback.state,
    withdrawals:rollback.history.losses},director,contrasts};
 }finally{await fs.rm(dir,{force:true,recursive:true});}
}
module.exports={prove};
if(require.main===module)prove().then(report=>console.log(JSON.stringify(report,null,2))).catch(err=>{console.error(err);process.exitCode=1;});
