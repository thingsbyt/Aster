'use strict';
// Sensitivity to order, a permuted experience control, and a test that
// freezes memory before a disjoint final block. No task IDs reach solve.
const G=require('../pip-grid'),C=require('../pip-grid-course'),tasks=require('./arc-training.json');
const {random}=require('../pip-discovery');
const shuffled=(items,rng)=>{
 const a=items.slice();
 for(let i=a.length-1;i>0;i--){const j=rng(i+1);[a[i],a[j]]=[a[j],a[i]];}
 return a;
};
const ids=Object.keys(tasks).sort();
// A demonstration-only lesson is independent of memory. Cache the candidate
// once per task, then apply each one only after the task has been scored.
const demo=new Map(ids.map(id=>[id,G.study(null,tasks[id].train,C.studyBudget).memory.lessons[0]]));
function compare(seed){
 const rng=random(seed);
 const order=shuffled(ids,rng),frozen={n:0,cold:0,warm:0,permuted:0};
 const counts={n:0,cold:0,warm:0,permuted:0,gains:0,losses:0};
 let m=G.empty(),lock;
 function score(t,m){
  const programs=shuffled(m.lessons,rng);
  const perm={v:1,lessons:m.lessons.map(([sig],i)=>[sig,...programs[i].slice(1)])};
  return [null,m,perm].map(state=>Number(C.grade(t,C.run(t,state))));
 }
 for(const id of order){
  const t=tasks[id];
  const [a,b,c]=score(t,m);
  counts.n++;counts.cold+=a;counts.warm+=b;counts.permuted+=c;
  counts.gains+=!a&&b;counts.losses+=a&&!b;
  if(lock){
   const [x,y,z]=score(t,lock);
   frozen.n++;frozen.cold+=x;frozen.warm+=y;frozen.permuted+=z;
  }
  const next=demo.get(id);
  if(next)m={v:1,lessons:[next,...m.lessons].slice(0,64)};
  if(counts.n===200)lock=JSON.parse(JSON.stringify(m));
 }
 return {seed,counts,frozen};
}
const reports=Array.from({length:8},(_,i)=>compare(1031+i*1117));
console.log(JSON.stringify({budget:C.budget,reports},null,2));
