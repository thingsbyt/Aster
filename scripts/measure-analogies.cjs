'use strict';
// Independent transfer benchmark. Titles, labels, answers, generators and
// random seeds never enter Pip. No target can update the memory in this run.
const A=require('../pip-analogies'),P=require('../pip-practice');
const assert=require('node:assert/strict');
const related=[
 ['Payroll','hours, rate, bonus, deduction',(h,r,b,d)=>h*r+b-d],
 ['Fulfillment','capacity, pallets, cartons, stock',(a,b,c,d)=>Math.min(a,b*c)+d],
 ['Fuel','end, start, volume, rate',(e,s,q,r)=>(e-s)*q*r],
 ['Rations','initial, reserve, crew, used',(i,r,n,u)=>(i-r)/n-u],
 ['Shift','old, elapsed, closing, offset',(o,t,c,d)=>Math.min(o+t,c)+d],
 ['Storage','stock, reserved, minimum, extra',(s,d,r,x)=>Math.max(s-d,r)+x]
];
const other=[
 ['Product of sums','a, b, c, d',(a,b,c,d)=>(a+b)*(c+d)],
 ['Four factors','a, b, c, d',(a,b,c,d)=>a*b*c*d],
 ['Sum','a, b, c, d',(a,b,c,d)=>a+b+c+d],
 ['Split ratio','a, b, c, d',(a,b,c,d)=>(a-b)/(c+d)]
];
// Harder, five-column tests introduced after fixing interference on the
// four-column suite. Keep the development set results separate.
const harder=[
 ['Staffing','slots, workers, shifts, spare, target',(s,w,h,p,t)=>Math.min(s,w*h+p)-t],
 ['Dispatch','open, incoming, time, speed, backorders',(n,r,t,k,b)=>Math.max(n,r+t*k)-b],
 ['Allocation','received, held, groups, offset, cost',(a,b,c,d,e)=>((a-b)/c+d)*e],
 ['Tracking','end, start, gain, bias, limit',(a,b,c,d,e)=>Math.min((a-b)*c+d,e)],
 ['Stacks','per shelf, count, overflow, broken, sites',(a,b,c,d,e)=>(a*b+c-d)/e],
 ['Floor','surplus, use, reserve, travel, hours',(a,b,c,d,e)=>Math.max(a-b,c)+d*e],
 ['Cross ratio','a, b, c, d, e',(a,b,c,d,e)=>(a+b)/(c+d)*e],
 ['Weights','a, b, c, d, e',(a,b,c,d,e)=>(a+b)*(c+d)+e],
 ['Means','a, b, c, d, e',(a,b,c,d,e)=>a/b+c/d+e],
 ['Spread','a, b, c, d, e',(a,b,c,d,e)=>Math.max(a,b)-Math.min(c,d)+e]
];
const alternative=[(a,b,c)=>Math.max(a,b+c),(a,b,c)=>Math.min(a,b/c),(a,b,c)=>a/(b+c),
 (a,b,c)=>a-b/c,(a,b,c)=>a*b*c,(a,b,c)=>Math.min(a,Math.min(b,c))].map((f,i)=>['Other '+i,'a, b, c',f]);
function study(tasks){
 let bank=A.empty();
 for(let j=0;j<3;j++)for(const [i,task] of tasks.entries()){
  const sim=P.dataset(task,1070871+7*i+1009*j);
  const result=A.solve(bank,sim.rows,P.budget);
  bank=A.retain(bank,result,sim.exam);
 }
 return JSON.parse(JSON.stringify(bank));
}
const counter=()=>({n:0,fresh:0,prior:0,otherHistory:0,fresh6x:0,wins:0,losses:0,both:0,neither:0,wrong:0,abstain:0});
function benchmark(reps=32){
 const prior=study(P.source),unrelated=study(alternative);
 const snapshot=JSON.stringify(prior);
 const out={reps,budget:P.budget,source:prior.rules.map(x=>x.code),otherSource:unrelated.rules.map(x=>x.code),
  related:counter(),other:counter(),overall:counter(),harder:counter(),tasks:{},changed:{trials:0,retained:0},
  planning:{worlds:reps,goals:0,fresh:0,prior:0,invalid:0}};
 for(const [ix,task] of [...related,...other,...harder].entries()){
  const hard=ix>=related.length+other.length;
  const group=ix<related.length?out.related:out.other;
  const record=out.tasks[task[0]]=counter();
  for(let j=0;j<reps;j++){
   const data=P.dataset(task,373631+ix*701+j*33073);
   const rows=new Set(data.rows.map(x=>x.slice(0,-1).join(',')));
   assert.ok(data.exam.every(x=>!rows.has(x.slice(0,-1).join(','))));
   const f=P.inspect(A.empty(),data),p=P.inspect(prior,data),h=P.inspect(unrelated,data),wide=P.inspect(A.empty(),data,24000);
   assert.ok([f,p,h].every(x=>x.info.attempts<=P.budget));
   for(const stats of (hard?[out.harder,record]:[out.overall,group,record])){
    stats.n++;stats.fresh+=+f.pass;stats.prior+=+p.pass;stats.otherHistory+=+h.pass;stats.fresh6x+=+wide.pass;
    stats[p.pass?f.pass?'both':'wins':f.pass?'losses':'neither']++;
    if(!p.pass)stats[data.exam.some(r=>{const y=A.predict(p.result,r.slice(0,-1));return y!==null&&!A.near(y,r.at(-1));})?'wrong':'abstain']++;
   }
   if(p.pass){
    const changed=data.exam.map(r=>[...r.slice(0,-1),r.at(-1)+19]);
    const trial=A.retain(prior,p.result,changed);
    out.changed.trials++;
    if(trial.rules.some(r=>r.proofs>(prior.rules.find(z=>z.code===r.code)?.proofs||0)))out.changed.retained++;
   }
  }
 }
 for(let j=0;j<reps;j++){
  const sim=P.reservoir(prior,656101+j*9091);
  out.planning.goals+=sim.total;out.planning.fresh+=sim.base;out.planning.prior+=sim.trained;out.planning.invalid+=sim.invalid;
 }
 assert.equal(JSON.stringify(prior),snapshot);assert.equal(out.changed.retained,0);
 return out;
}
// Recreate the interactive inference pathway on the same five-input cases.
// Each copy holds out the same suffix. One additional query is kept hidden.
function guarded(reps=32){
 const m=study(P.source),out={n:0,fresh:0,prior:0,rescued:0,wins:0,losses:0,incorrect:0,abstained:0};
 for(const [ix,task] of harder.entries())for(let j=0;j<reps;j++){
  const data=P.dataset(task,373631+(ix+related.length+other.length)*701+j*33073);
  const fit=[...new Map(data.rows.map(r=>[r.slice(0,-1).join(','),r])).values()];
  const count=Math.floor(fit.length/3);
  assert.ok(count<18);
  const rows=[...fit,...data.exam.slice(0,count)],query=data.exam.at(-1),inputs=query.slice(0,-1);
  const a=A.infer(A.empty(),rows,inputs),b=A.infer(m,rows,inputs);
  assert.equal(a.fitRows,fit.length);assert.equal(b.fitRows,fit.length);
  const fresh=A.near(a.value,query.at(-1)),prior=A.near(b.value,query.at(-1));
  out.n++;out.fresh+=+fresh;out.prior+=+prior;
  if(prior&&b.source==='fresh fallback')out.rescued++;
  if(prior&&!fresh)out.wins++;if(!prior&&fresh)out.losses++;
  if(b.status==='unknown')out.abstained++;else if(!prior)out.incorrect++;
 }
 return out;
}
module.exports={benchmark,study,guarded};
if(require.main===module)console.log(JSON.stringify(process.argv.includes('--guard')?guarded():benchmark(),null,2));
