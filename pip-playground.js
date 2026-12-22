'use strict';
// Host-only physics and independent examiner. The learner is only told the
// state it can observe and the buttons it can use. No camera or device access.
const {World}=require('./pip-world');
const {randomInt}=require('node:crypto');
const random=seed=>n=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return Math.floor(seed/4294967296*n);};
function shuffle(a,draw){
 const b=[...a];for(let i=b.length-1;i>0;i--){const j=draw(i+1);[b[i],b[j]]=[b[j],b[i]];}return b;
}
function make(seed){
 const draw=random(seed),n=10+draw(5),key='relay'+seed;
 const labels=shuffle(Array.from({length:n*2},(_,i)=>'s'+i),draw);
 const buttons=shuffle(['a','b','c','d'],draw);
 // Each signal has a location and a polarity. A state-dependent switch
 // changes polarity. Direct jumps are allowed only on the matching circuit.
 const switchAt=draw(n),jump=shuffle(Array.from({length:n},(_,i)=>i),draw);
 const step=(s,a)=>{
  const pos=labels.indexOf(s),x=pos%n,pol=+(pos>=n);
  if(pos<0||!buttons.includes(a))throw Error('Unknown port');
  switch(buttons.indexOf(a)){
   case 0:return labels[(x+1)%n+pol*n];
   case 1:return labels[(x+n-1)%n+pol*n];
   case 2:return labels[x===switchAt?x+(1-pol)*n:pos];
   case 3:return labels[pol?jump[x]+n:x];
  }
 };
 const controls=buttons.slice().sort();
 let newOrder=shuffle(controls,draw);
 while(newOrder.some((a,i)=>a===controls[i]))newOrder=shuffle(controls,draw);
 const changed=(s,a)=>step(s,newOrder[controls.indexOf(a)]);
 // Test all ordered cross-circuit goals with distinct locations. The start
 // and target pairs are never supplied during exploration.
 const tasks=labels.slice(0,n).flatMap((s,i)=>labels.slice(n).filter((_,j)=>i!==j).map(t=>[s,t]));
 return {labels,controls,key,step,changed,tasks};
}
function score(w,brain,step){
 return w.tasks.map(([start,goal])=>{
  const plan=brain.plan(start,goal);
  return !!plan&&plan.reduce(step,start)===goal;
 });
}
const sum=a=>a.filter(Boolean).length;
function learn(w,mind,budget,draw,coordinated=false){
 let s=w.labels[draw(w.labels.length)];const trace=[];
 for(let i=0;i<budget;i++){
  const a=coordinated?mind.assign([s],draw)[0]?.via:mind.explore(s,draw);
  if(!a)break;
  const t=w.step(s,a),result=mind.observe(s,a,t);
  trace.push([s,a,t,+result.new]);s=t;
 }
 return trace;
}
function play(previous,seed=randomInt(1,2147483647),coordinate=true){
 const again=!!previous&&!previous.complete;
 const w=make(again?previous.seed:seed);
 const parent=again?World.load(previous.memory):new World(w.key,w.controls);
 if(parent.key!==w.key||parent.buttons.join()!==w.controls.join())throw Error('Invalid world checkpoint');
 const generation=again?previous.generation+1:1;
 const draw=random((again?previous.seed:seed)^generation*7919);
 const before=sum(score(w,parent,w.step)),budget=24;
 const clones=Array.from({length:3},()=>parent.fork());
 // The coordinator only knows results reported at the last completed round.
 // Each clone builds a private map from its own actual moves. The previous
 // reservation-only algorithm is retained for paired evaluation.
 const reserved=new Set(),logs=clones.map(()=>[]);
 const actors=clones.map(()=>{const rand=random(draw(2147483646)+1);return {rand,s:w.labels[rand(w.labels.length)]};});
 const board=parent.fork(),auction=random((again?previous.seed:seed)^generation*1031);
 let probesMade=0,duplicates=0,travel=0,idle=0;
 for(let i=0;i<budget;i++){
  const order=shuffle([0,1,2],draw);
  const jobs=coordinate?board.assign(actors.map(x=>x.s),auction):null;
  const reports=[];
  for(const k of order){
   const {s,rand}=actors[k],agent=clones[k],job=jobs?.[k];
   const a=coordinate?job?.via:agent.explore(s,rand,reserved);
   if(!a){idle++;logs[k].push([s,null,s,0]);continue;}
   const t=w.step(s,a),observed=agent.observe(s,a,t);
   if(job?job.distance===0:observed.new){
    probesMade++;
    if(reserved.has(s+':'+a))duplicates++;
    reserved.add(s+':'+a);
   }else travel++;
   reports.push([s,a,t]);
   logs[k].push([s,a,t,+(board.predict(s,a)===undefined),job?.state,job?.control]);actors[k].s=t;
  }
  for(const report of reports)board.observe(...report);
 }
 const minds=clones.map(c=>score(w,c,w.step)),merged=parent.unite(clones);
 const joined=score(w,merged,w.step);
 const combined=joined.filter((ok,i)=>ok&&minds.every(r=>!r[i])).length;
 const discovery=joined.findIndex((ok,i)=>ok&&minds.every(r=>!r[i]));
 let route=[];
 if(discovery!==-1){
  const [start,end]=w.tasks[discovery];let s=start;
  for(const a of merged.plan(start,end)){
   const t=merged.predict(s,a);
   const owners=clones.map((c,i)=>c.predict(s,a)===t?i+1:null).filter(Boolean);
   route.push({s,a,t,owners});s=t;
  }
 }
 const soloSeed=draw(2147483646)+1;
 const solo=parent.fork();learn(w,solo,budget*clones.length,random(soloSeed));
 const matched=parent.fork();matched.order=board.order?.slice();learn(w,matched,budget*clones.length,random(soloSeed),true);
 // Obtain a small calibration set. Verify only on other initial states.
 const sample=merged.probes(shuffle(w.labels,draw),5);
 const probes=sample.flatMap(s=>w.controls.map(a=>[s,a,w.changed(s,a)]));
 const surprise=probes.filter(([s,a,t])=>merged.predict(s,a)!=null&&merged.predict(s,a)!==t).length;
 const adapted=surprise?merged.calibrate(probes):null;
 const exam={tasks:w.tasks.filter(([s])=>!sample.includes(s))};
 const original=sum(score(exam,merged,w.changed)),after=adapted?sum(score(exam,adapted,w.changed)):original;
 const total=w.labels.length*w.controls.length;
 const result={seed:again?previous.seed:seed,generation,before,goals:joined.length,clones:minds.map(sum),united:sum(joined),combined,
  oldSolo:sum(score(w,solo,w.step)),solo:sum(score(w,matched,w.step)),moves:logs.map(l=>l.filter(x=>x[1]).length),steps:budget,probesMade,duplicates,travel,idle,probeCount:probes.length,surprise,
  remap:{before:original,after,goals:exam.tasks.length,verified:!!adapted&&after>original&&after===exam.tasks.length},
  known:merged.edges.size,total,complete:merged.edges.size===total,route,memory:merged.snapshot(),logs};
 if(result.remap.verified)result.alternate=adapted.snapshot();
 return result;
}
module.exports={play,make,score};