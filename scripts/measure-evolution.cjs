'use strict';
// Tests use synthetic observations and a hidden, randomized mapping between
// contexts and the reader that has the current value. No live tools or profiles.
const crypto=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {PipHabitat}=require('../unit-pip-habitat'),{DefenderEcology}=require('../defender-ecology');
const {available,routeText}=require('../defender-adaptation'),evo=require('../controller-evolution');
const {DirectorBandit}=require('../unit-director');
const assert=require('node:assert/strict');
function generator(seed){
 let x=seed;
 return n=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return Math.floor(x/4294967296*n);};
}
function shuffle(array,random){
 const a=array.slice();
 for(let i=a.length-1;i>0;i--){const j=random(i+1);[a[j],a[i]]=[a[i],a[j]];}
 return a;
}
function stageCheck(){
 const d=new DirectorBandit(),applied=new Set();
 const ready=()=>d.evaluateStage4Readiness({stage3Met:true,chainValid:true});
 for(let i=0;i<10;i++){
  const choice=d.selectPosture({taskKind:i%2?'coding':'general',slots:1},{mode:'protector',turchinStage:3});
  applied.add(choice.appliedPosture);d.recordOutcome(choice,{hostProof:true,status:'completed',elapsedSec:2});
 }
 const shadow=ready();assert.ok(!shadow.ready&&applied.size===1&&shadow.shadowRecommendations>=4);
 for(let i=0;i<16;i++){
  const choice=d.selectPosture({taskKind:'coding',hasSandboxWork:true,slots:2,supervise:true},{mode:'protector',turchinStage:3,draw:()=>i%2});
  d.recordOutcome(choice,{hostProof:!!choice.knobs.empiricalEarlyArm,auditEligible:true,status:'completed',elapsedSec:2});
 }
 assert.ok(ready().ready);
 return {shadowOnly:shadow.ready,recommendations:shadow.shadowRecommendations,distinctApplied:applied.size,measuredContrast:ready().ready};
}
async function measure(seed=80415){
 const random=generator(seed),dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-branch-'));
 try{
  const parent=await new PipHabitat(dir,{mode:'protector'}).load();
  await parent.save();
  const open=async()=>new DefenderEcology(parent,{directory:dir,adaptive:()=>true,draw:random}).load();
  let e=await open();
  const begin=()=>{
   e.receive('task-running',false);e.receive('task-running',true);
   e.context('isolated-exercise','general');
   const c=e.experiment(()=>{});assert.ok(c);return c;
  };
  const names=available.evidence;
  const order=shuffle(names,random);
  const past=[null,...shuffle(['files','find','inspect','state','draft'],random).slice(0,3)];
  const events=[],hashes=new Set(),contexts=new Map();
  let attempts=0;
  // The test harness controls the hidden data. The controller can observe
  // only the prefix of operations and the result of the one attempted read.
  function trial(context,action,{held=false,regressed=false}={}){
   const c=begin(),scope='unit-scope-'+(++attempts);
   if(held||regressed)c.draw=n=>n-1;
   if(held)c.observe({ok:true,step:'errors'}); // Previously unseen, irrelevant operation.
   if(past[context])c.observe({ok:true,step:past[context]});
   const note=c.observe({kind:'evidence',failed:true,ok:false,scope});
   const plan=c.open.assignment;contexts.set(context,c.open.context);
   if(note)c.open.sent=true;
   if(!action){
    assert.equal(plan?.arm,'guided');
    action=names[+plan.plan];
    assert.ok(note.includes(routeText([action])));
   }
   const current=crypto.createHash('sha256').update(seed+'|'+attempts).digest('hex').slice(0,15);
   assert.ok(!hashes.has(current));hashes.add(current);
   const revisions=Object.fromEntries(names.map(n=>[n,n===order[context]&&!regressed?current:'previous']));
   const ok=revisions[action]===current;
   c.observe({ok:true,step:action});
   c.observe({kind:'evidence',scope,ok,proved:ok,failed:!ok});
   if(held)c.cancel();else c.finish(ok);
   return ok;
  }
  // Passive enrollment. The environment exercises all currently available
  // readers. No good or bad controller, policy graph, feature bit, or ranking
  // is provided as input to the learner.
  for(let k=2;k<=names.length;k++){
   parent.mode='observe';
   const orderOfTests=[];
   for(let context=0;context<k;context++)for(const action of order.slice(0,k))orderOfTests.push({context,action});
   for(let i=0;i<10;i++)for(const t of shuffle(orderOfTests,random))trial(t.context,t.action);
   const report=evo.report(e.stats.population);
   events.push({exposed:k,attempts,depth:report.depth,formed:report.formed});
  }
  const trained=evo.report(e.stats.population),before=JSON.stringify(e.stats.population);
  assert.ok(trained.depth>=2);
  await e.pending;
  const stored=await fs.readFile(e.file,'utf8');
  assert.doesNotMatch(stored,/unit-scope|isolated-exercise/);
  e=await open();parent.mode='protector';const c=begin();c.cancel();
  assert.equal(JSON.stringify(e.stats.population),before);
  const original=e.stats.population.evidence.population.at(-1);
  const held={n:0,selected:0,fixed:0,prior:0};
  for(let i=0;i<80;i++){
   const context=i%names.length;held.n++;held.selected+=Number(trial(context,null,{held:true}));
   held.fixed+=Number(order[0]===order[context]);
   const mask=contexts.get(context);
   const previous=e.stats.population.evidence.population.at(-2);
   held.prior+=Number(names[+evo.choose(previous,mask)]===order[context]);
  }
  assert.equal(JSON.stringify(e.stats.population),before);
  assert.ok(held.selected>held.fixed&&held.selected>held.prior);
  for(let i=0;i<2;i++)trial(0,null,{regressed:true});
  assert.equal(e.stats.population.evidence.retired,1);
  const fallback=evo.report(e.stats.population);
  assert.ok(fallback.depth<evo.depth(original));await e.pending;
  await e.forget();assert.equal(evo.report(e.stats.population).formed,0);
  return {seed,events,trained,held,reloaded:true,afterLosses:fallback.depth,cleared:true};
 }finally{await fs.rm(dir,{force:true,recursive:true});}
}
// All contexts and all actions are present from the start. No staircase.
// With 50% independent flips, the outcome has no relation to the action.
// Measure agreement with the hidden mapping only where there is real signal.
function stress(noise,runs=30,start=1){
 let agreed=0,everFormed=0,depths={},fixed=0;
 for(let seed=start;seed<start+runs;seed++){
  const random=generator(seed),r=evo.clean(null,4);
  const order=shuffle([0,1,2,3],random),features=shuffle([1,2,4,8,16,32,64,128],random);
  for(let j=0;j<25;j++)for(const v of shuffle(Array.from({length:16},(_,i)=>i),random)){
   const x=v>>2,a=v%4;
   const observation=(order[x]===a)!==(random(4294967296)/4294967296<noise);
   evo.observe(r,features[x],String(a),observation,null,4);
  }
  const p=r.population.at(-1),d=evo.depth(p);
  depths[d]=(depths[d]||0)+1;
  everFormed+=Number(r.formed>0);
  for(let x=0;x<4;x++){
   const predicted=p?Number(evo.choose(p,features[x]|512)):0;
   agreed+=Number(predicted===order[x]);fixed+=Number(order[x]===0);
  }
 }
 return {noise,runs,start,observationsPerRun:400,everFormed,depths,
   held:noise<0.5?{matchedHiddenChoice:agreed,fixed,n:4*runs}:null};
}
module.exports={measure,stageCheck,stress};
if(require.main===module)(async()=>{
 const trials=[];
 for(const seed of [80415,15001,20261215,482991])trials.push(await measure(seed));
 console.log(JSON.stringify({scope:'Synthetic controller replay with randomized capability ordering, fresh identifiers, an unseen operation on held-out tasks and scripted outcomes. No live model.',director:stageCheck(),trials,stress:[0,0.05,0.1,0.2,0.5].map(k=>stress(k)),independentNull:stress(0.5,500,10001)},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
