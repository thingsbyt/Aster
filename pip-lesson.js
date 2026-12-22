(function(){
'use strict';
// Trusted, resettable private simulators only. The learner sees anonymous
// observations. A held-out goal is never an input to discovery or validation.
const node=typeof module!=='undefined'&&module.exports;
const {World}=node?require('./pip-world'):globalThis.PipWorld;
const {Trial}=node?require('./pip-transfer'):globalThis.PipTransfer;
const permute=(items,draw)=>{
 const a=items.slice();for(let i=a.length-1;i>0;i--){const j=draw(i+1);[a[i],a[j]]=[a[j],a[i]]}return a;
};
const rng=seed=>n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/4294967296*n)};
function collect(host,draw,count){
 const w=new World('sample',host.buttons),states=[host.start],rows=[];
 const queue=[],arrival=new Map(),returns=new Map();
 function add(s){
  const order=permute(host.buttons,draw);
  for(const a of order)queue.push([s,a]);
 }
 add(host.start);
 // Reset to already reached states. Sample different interventions from
 // the same starting point and repeat two in reverse order to check stability.
 let s=host.start;
 for(let step=0;step<count&&queue.length;step++){
  // Prefer frontier states, leaving likely reversals for later. Estimate
  // reversibility from paired effects, without any direction vocabulary.
  let j=-1,best=-Infinity;
  for(let i=0;i<queue.length;i++){
   const [s0,a0]=queue[i],prev=arrival.get(s0),back=prev&&returns.get(prev+':'+a0)||0;
   const known=host.buttons.filter(op=>w.predict(s0,op)!==undefined).length;
   const value=(step<host.buttons.length&&s0===host.start?10:0)+Number(s0===s)*.2-known-back*1.8+draw(1000)/10000;
   if(value>best){best=value;j=i}
  }
  const [from,a]=queue.splice(j,1)[0],t=host.read(from,a);
  w.observe(from,a,t);rows.push([from,a,t]);
  if(!states.includes(t)){states.push(t);add(t);arrival.set(t,a)}
  if(from!==t)for(const b of host.buttons)if(w.predict(t,b)===from){
   for(const k of [a+':'+b,b+':'+a])returns.set(k,(returns.get(k)||0)+1);
  }
  s=step<host.buttons.length-1?host.start:t;
 }
 const pair=rows.slice(0,2);
 const repeated=pair.slice().reverse().map(([s,a,t])=>host.read(s,a)===t);
 return {w,rows,stable:repeated.every(Boolean),contrast:pair[0][2]!==pair[1][2],pair};
}
function train(memories,host,draw,explore=18){
 const {w,rows,stable,contrast,pair}=collect(host,draw,explore);
 const trial=new Trial(stable?memories:[],w,draw);
 if(!stable)trial.reject('repeat changed');
 const predictions=[];
 for(const [s,a,predicted] of trial.challenge){
  const t=host.read(s,a);
  trial.record(s,a,t);predictions.push({s,a,predicted,t});rows.push([s,a,t]);
 }
 // Even on abstention, let both baselines spend the same four clicks.
 if(!trial.challenge.length){
  const states=[...new Set(rows.flatMap(([s,,t])=>[s,t]))];
  const unknown=states.flatMap(s=>host.buttons.filter(a=>w.predict(s,a)===undefined).map(a=>[s,a]));
  for(const [s,a] of permute(unknown,draw).slice(0,4)){
   const t=host.read(s,a);trial.record(s,a,t);rows.push([s,a,t]);
  }
 }
 return {trial,rows,proof:{stable,contrast,pair,predictions,observations:rows.length+2,models:trial.result.models,
  candidates:trial.result.compatible,projected:trial.result.guesses.length,checks:trial.passed}};
}
function exam(session,host,goals){
 const {trial,proof}=session,rows=[],totals=[0,0],results={extra:0,lost:0,failed:0};
 const check=(s,goal,p,monitor)=>{
  if(!p)return false;
  for(const a of p){
   const t=host.read(s,a);
   // No exam answers are added to either map. A contradiction is a one-way
   // kill switch for this analogy. Do not keep executing a bad route.
   if(monitor&&trial.extra&&trial.extra.predict(s,a)!==t){trial.reject('route contradicted');results.failed++;return false}
   s=t;
  }
  return s===goal;
 };
 for(const [start,goal] of goals){
  const base=trial.known.plan(start,goal),plan=trial.plan(start,goal);
  const a=check(start,goal,base,false),b=check(start,goal,plan,true);
  totals[0]+=+a;totals[1]+=+b;
  if(b&&!a)results.extra++;if(a&&!b)results.lost++;
  rows.push({start,goal,base,plan,ok:[a,b]});
 }
 return {rows,report:{...proof,...results,total:rows.length,base:totals[0],withMap:totals[1],status:trial.state,reason:trial.reason}};
}
const api={permute,rng,collect,train,exam};
if(node)module.exports=api;else globalThis.PipLesson=api;
})();
