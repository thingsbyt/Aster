'use strict';
// Trusted examiner. Only shuffled numerical interventions cross into the solver.
// Sources, transfer tasks and their answers are deliberately outside its module.
const Brain=require('./pip-analogies');
const {rng,permute}=require('./pip-lesson');
const {randomInt}=require('node:crypto');
const ensure=ok=>{if(!ok)throw Error('Invalid transfer journal');};
const budget=4000,cap=24;
const source=[
 ['Document viewer','page, step, last page',(p,s,end)=>Math.min(p+s,end)],
 ['Inventory','stock, demand, reserve',(s,d,r)=>Math.max(r,s-d)],
 ['Time log','jobs, minutes per job, overhead',(q,p,c)=>q*p+c],
 ['Meter','end, start, multiplier',(e,s,k)=>(e-s)*k],
 ['Loading dock','space, bins, units per bin',(s,n,u)=>Math.min(s,n*u)],
 ['Shared batch','stock, held back, groups',(n,r,k)=>(n-r)/k]
];
const destination=[
 ['Charging','charge, rate, duration, capacity',(p,r,t,end)=>Math.min(end,p+r*t)],
 ['Travel','balance, rides, cost, minimum',(b,q,p,m)=>Math.max(m,b-q*p)],
 ['Booking','hours, rate, fee, guests',(h,r,f,g)=>(h*r+f)/g],
 ['Machining','finish, start, units, waste',(f,s,n,w)=>(f-s)*n-w],
 ['Delivery','capacity, crates, items, damaged',(v,n,q,d)=>Math.min(v,n*q)-d],
 ['Scheduling','hours, meetings, breaks, teams',(h,m,b,t)=>(h-m-b)/t],
 ['Calendar','start, weeks, days per week, limit, delay',(s,w,d,l,t)=>Math.min(l,s+w*d)-t],
 ['Packing','boxes, mass, padding, vehicle limit, vehicles',(n,m,p,l,v)=>Math.min(n*m+p,l)*v],
 ['Production','output, rate, hours, storage, existing orders',(n,r,h,c,o)=>Math.min(c,n+r*h)-o]
];
function dataset(task,seed,draw=rng(seed)){
 const [title,labels,step]=task,n=step.length;
 const columns=permute(Array.from({length:n},(_,i)=>i),draw);
 const randomRow=()=>columns.map(()=>1+draw(1<<draw(7)));
 const sample=xs=>[...columns.map(i=>xs[i]),step(...xs)];
 // Intervention at an otherwise identical state. No access to simulator
 // variables, the output equation, or its argument order in the solver.
 const rows=[];
 for(let round=0;round<3;round++){
  const state=randomRow();rows.push(sample(state));
  for(let j=0;j<n;j++){
   const next=state.slice();next[j]=1+draw(80);rows.push(sample(next));
  }
 }
 // Scan each dimension under strong contrast to distinguish gates and
 // plateaus from a truly irrelevant control. Same interventions for both arms.
 for(let j=0;j<n;j++){
  const x=columns.map(()=>1+draw(5));rows.push(sample(x));
  x[j]=100+draw(500);rows.push(sample(x));
 }
 for(let i=0;i<12;i++)rows.push(sample(randomRow()));
 const exam=[],seen=new Set(rows.map(r=>r.slice(0,-1).join(',')));
 for(let tries=0;tries<500&&exam.length<18;tries++){
  const row=sample(randomRow()),key=row.slice(0,-1).join(',');
  if(!seen.has(key)&&row.every(Number.isFinite)){seen.add(key);exam.push(row);}
 }
 ensure(exam.length===18);
 return {title,columns:columns.map(i=>labels.split(', ')[i]),rows,exam,encode:raw=>columns.map(i=>raw[i])};
}
function inspect(memory,task,b=budget){
 const result=Brain.solve(memory,task.rows,b);
 const {rule}=result,pass=Brain.verify(result,task.exam);
 const before=task.exam[0],inputs=before.slice(0,-1);
 return {result,pass,info:{formula:rule?Brain.run(rule,null,true):null,
   inherited:rule?.parent?Brain.formula(rule.parent):null,attempts:result.attempts,
   found:rule?.found||0,value:Brain.predict(result,inputs),pass,matched:task.exam.filter(r=>Brain.near(Brain.predict(result,r.slice(0,-1)),r.at(-1))).length}};
}
const initial=()=>({memory:Brain.empty(),history:[],worksheets:0});
function validRoute(r){
 const bounded=(n,hi)=>Number.isSafeInteger(n)&&n>=0&&n<=hi;
 if(!r||!bounded(r.capacity,30)||!r.capacity||!bounded(r.total,24)||![r.trained,r.invalid,r.base].every(v=>bounded(v,r.total)))return false;
 const t=r.trace;
 return t===null?r.trained===0:r.trained>0&&!!t&&bounded(t.x,r.capacity)&&bounded(t.y,r.capacity)&&
  Array.isArray(t.steps)&&t.steps.length>=2&&t.steps.length<=24&&t.steps.at(-1)?.y===t.y&&
  t.steps.every(s=>s&&(s.i===0||s.i===1)&&bounded(s.y,r.capacity));
}
function valid(t){
 return t&&Brain.valid(t.memory)&&Array.isArray(t.history)&&t.history.length<=cap&&
  Number.isSafeInteger(t.worksheets)&&t.worksheets>=0&&t.worksheets<=1e6&&
  t.history.every(r=>r&&Number.isSafeInteger(r.at)&&Number.isInteger(r.seed)&&r.seed>0&&r.seed<=2147483647&&
   Number.isInteger(r.a)&&source[r.a]&&Number.isInteger(r.b)&&destination[r.b]&&
   r.from===source[r.a][0]&&[destination[r.b][0],destination[r.b][0]+' variant'].includes(r.to)&&
   ['reuse','compose','search'].includes(r.mode)&&validRoute(r.route)&&
   Array.isArray(r.columns)&&r.columns.length>=4&&r.columns.length<=6&&r.columns.every(x=>typeof x==='string'&&x.length<80)&&
   Array.isArray(r.inputs)&&r.inputs.length===r.columns.length&&r.inputs.every(Number.isFinite)&&Number.isFinite(r.expected)&&
   r.checks===18&&Number.isInteger(r.examples)&&r.examples<=80&&r.examples>0&&
   r.outcome===(r.trained?.pass?(r.base?.pass?'tie':'gain'):(r.base?.pass?'loss':'miss'))&&typeof r.automatic==='boolean'&&
   [r.base,r.trained].every(p=>p&&Number.isInteger(p.attempts)&&p.attempts<=budget&&p.attempts>=0&&typeof p.pass==='boolean'&&
    Number.isInteger(p.matched)&&p.matched>=0&&p.matched<=r.checks&&p.pass===(p.matched===r.checks)&&
    (p.inherited===null||typeof p.inherited==='string'&&p.inherited.length<=150)&&
    (p.value===null||Number.isFinite(p.value))&&
    (p.formula===null||typeof p.formula==='string'&&p.formula.length<=150)));
}
// Prioritize gaps while ensuring untested environments get sampled.
// Direct trial outcomes, never the names or expected equations, drive selection.
function choose(history,tasks,field,draw){
 const stats=tasks.map((_,i)=>{
  const past=history.filter(r=>r[field]===i);
  const fail=past.filter(x=>field==='a'?!x.acquired:!x.trained.pass).length;
  return {i,priority:(!past.length?3:0)+(1+fail)/(1+past.length)+1/Math.sqrt(past.length+1)+draw(100)/500};
 });
 return stats.sort((a,b)=>b.priority-a.priority)[0].i;
}
// A separate task requires combining two learned control effects. Real
// transitions are available only in the examiner. No correct path or goal
// enters fitting. Every hypothetical step must survive independent replay.
function reservoir(memory,seed){
 const draw=rng(seed^0x9c31),capacity=15+draw(12);
 const switches=permute([
  {task:['Valve','level, rate, time, capacity',(x,q,t,c)=>Math.min(x+q*t,c)],args:[2+draw(3),1+draw(2),capacity]},
  {task:['Pump','level, rate, time, minimum',(x,q,t,c)=>Math.max(x-q*t,c)],args:[1+draw(4),1+draw(2),0]}
 ],draw);
 const tasks=switches.map(s=>dataset(s.task,seed,draw));
 const inputs=(x,i)=>tasks[i].encode([x,...switches[i].args]);
 const actual=(x,i)=>switches[i].task[2](x,...switches[i].args);
 // Select reachable goals uniformly from a host-generated pool. Paths
 // requiring fewer than two changes are excluded equally for both arms.
 const pairs=[];
 for(let i=0;i<24;i++){
  const x=draw(capacity+1);let y=x;
  for(let k=0;k<6;k++)y=actual(y,draw(2));
  if(x!==y&&actual(x,0)!==y&&actual(x,1)!==y&&!pairs.some(p=>p[0]===x&&p[1]===y))pairs.push([x,y]);
 }
 function score(bank){
  const models=tasks.map(t=>{const v=inspect(bank,t);return v.pass?v.result:null;});
  let solved=0,invalid=0,trace=null;
  for(const [x,y] of pairs){
   const steps=Brain.plan(models,inputs,x,y);
   if(!steps)continue;
   let s=x;
   if(!steps.every(t=>(s=actual(s,t.i))===t.y)||s!==y){invalid++;continue;}
   solved++;
   if(!trace||steps.length>trace.steps.length)trace={x,y,steps};
  }
  return {solved,invalid,trace};
 }
 const a=score(Brain.empty()),b=score(memory);
 return {total:pairs.length,base:a.solved,trained:b.solved,invalid:b.invalid,trace:b.trace,capacity};
}
// Extend a simulator by a sampled mechanism without supplying its
// wiring to the learner. These are exercises, never real task credit.
function variation(task,draw){
 const [title,labels,op]=task;
 if(op.length>=6)return task;
 const transform=[(x,y)=>x+y,(x,y)=>x-y,(x,y)=>x*y,(x,y)=>x/y,Math.min,Math.max][draw(6)];
 const apply=(...x)=>{const value=x.pop();return transform(op(...x),value)};
 Object.defineProperty(apply,'length',{value:op.length+1});
 return [title+' variant',labels+', extra input',apply];
}
function round(saved=initial(),{seed=randomInt(1,2147483647),at=Date.now(),automatic=false}={}){
 ensure(valid(saved));
 const draw=rng(seed),a=choose(saved.history,source,'a',draw),b=choose(saved.history,destination,'b',draw);
 const from=dataset(source[a],seed,draw);
 const extend=saved.history.length>=destination.length&&draw(2)===1;
 const to=dataset(extend?variation(destination[b],draw):destination[b],seed,draw);
 const started=saved.memory.rules.length;
 const lesson=inspect(saved.memory,from);
 let memory=Brain.retain(saved.memory,lesson.result,from.exam);
 // Freeze the learner, compare with and without accumulated knowledge.
 // The attempted target can only become a source for FUTURE trials.
 const baseline=inspect(Brain.empty(),to),trained=inspect(memory,to);
 const outcome=trained.pass?(baseline.pass?'tie':'gain'):(baseline.pass?'loss':'miss');
 const reuse=trained.result.rule?.parent;
 const mode=!reuse?'search':reuse===trained.result.rule.code?'reuse':'compose';
 const item={at,automatic,seed,a,b,mode,from:from.title,to:to.title,columns:to.columns,started,
  acquired:lesson.pass?lesson.info.formula:null,inputs:to.exam[0].slice(0,-1),expected:to.exam[0].at(-1),
  examples:to.rows.length,checks:to.exam.length,base:baseline.info,trained:trained.info,outcome};
 // If an old hypothesis displaced a demonstrably better solution, consolidate
 // the verified control instead. Never give a failed prediction credit.
 memory=Brain.retain(memory,trained.result,to.exam,baseline.result);
 if(!trained.pass&&baseline.pass)memory=Brain.retain(memory,baseline.result,to.exam);
 item.after=memory.rules.length;
 item.route=reservoir(memory,seed);
 const state={memory,history:[item,...saved.history].slice(0,cap),worksheets:saved.worksheets};
 ensure(valid(state));return state;
}
function summary(t=initial()){
 ensure(valid(t));
 const rules=t.memory.rules.map(r=>({formula:Brain.formula(r.code),proofs:r.proofs,gains:r.gains,losses:r.losses,active:Brain.library(t.memory).includes(r.code)}));
 const count=k=>t.history.filter(x=>x.outcome===k).length;
 return {rules,worksheets:t.worksheets,history:t.history,gains:count('gain'),losses:count('loss'),budget};
}
// Replay an already checked dimensionless calculation using new random values.
// Neither literals, identifiers, original results nor user text enter persistent
// memory. A formula is an environment for interventions, not a label to copy.
function distill(saved=initial(),rows,seed=randomInt(1,2147483647)){
 const {worksheet}=require('./quantity-worksheet'),draw=rng(seed);
 for(const row of rows){
  if(row.unit!=='1'||typeof row.expression!=='string'||!/^[-+*/.() 0-9]+$/.test(row.expression))continue;
  const parts=row.expression.split(/(\d+(?:\.\d*)?|\.\d+)/g),n=(parts.length-1)/2;
  if(n<3||n>5)continue;
  try{
   const examples=Array.from({length:22},()=>{
    const x=Array.from({length:n},()=>1+draw(99));
    const expression=parts.map((s,i)=>i%2?x[(i-1)/2]:s).join('');
    return [...x,worksheet({steps:[{name:'r1',expression,unit:'1'}]})[0].value];
   });
   if(new Set(examples.map(row=>row.slice(0,-1).join(','))).size!==examples.length)continue;
   const result=Brain.solve(saved.memory,examples.slice(0,12),budget);
   const exam=examples.slice(12);
   if(!Brain.verify(result,exam)||!result.rule||result.rule.cols.length!==n)continue;
   const memory=Brain.retain(saved.memory,result,exam);
   return {...saved,memory,worksheets:Math.min(saved.worksheets+1,1e6)};
  }catch{/* A singular or unsupported intervention is not evidence. */}
 }
 return saved;
}
module.exports={reservoir,initial,valid,round,summary,distill,dataset,inspect,source,destination,budget};
