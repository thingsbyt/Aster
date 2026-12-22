(function(){
'use strict';
// Learner interface: a vector of opaque local observations, one binary
// environmental reading, and a list of anonymous possible interventions.
// No terrain, object types, distances, action names, release rule or hints.
const node=typeof module!=='undefined'&&module.exports;
const {permute,rng}=node?require('./pip-lesson'):globalThis.PipLesson;
const {build}=node?require('./pip-maze'):globalThis.PipMaze;
const sig=(s,a,c)=>s+':'+a+':'+Number(c);
const key=r=>r.pos.join('/')+':'+Number(r.on);
class Learner{
 constructor(actions,seed,prior){
  this.actions=actions.slice();this.draw=rng(seed);
  this.facts=new Map(prior?.facts||[]);this.direct=new Map(prior?.direct||[]);
  this.triggers=new Map(prior?.triggers||[]);this.growth=new Map(prior?.growth||[]);
  this.goal=prior?.goal??null;this.traces=prior?.traces?.slice()||[];
  this.newFacts=0;this.disagreements=0;this.mismatch=new Set(prior?.mismatch||[]);
 }
 snapshot(){
  return {facts:[...this.facts],direct:[...this.direct],triggers:[...this.triggers],growth:[...this.growth],
   goal:this.goal,traces:this.traces.slice(-4),mismatch:[...this.mismatch]};
 }
 predict(r,i,a){
  const direct=this.direct.get(key(r)+':'+i+':'+a);
  if(direct)return direct;
  const id=sig(r.pos[i],a,r.on);
  if(this.mismatch.has(id))return null;
  const t=this.facts.get(id);if(t===undefined)return null;
  const pos=r.pos.slice();pos[i]=t;
  const extra=this.growth.get(id+':'+r.pos.length);
  if(extra)pos.push(...extra);
  return {pos,on:pos.some(x=>(this.triggers.get(x)||0)>0)};
 }
 observe(r,i,a,next,won){
  const s=r.pos[i],t=next.pos[i],id=sig(s,a,r.on);
  const pred=this.predict(r,i,a);
  if(pred&&key(pred)!==key(next))this.disagreements++;
  this.direct.set(key(r)+':'+i+':'+a,next);
  if(!this.facts.has(id))this.newFacts++;
  else if(this.facts.get(id)!==t)this.mismatch.add(id);
  this.facts.set(id,t);
  if(next.pos.length>r.pos.length)this.growth.set(id+':'+r.pos.length,next.pos.slice(r.pos.length));
  // Infer support for a shared reading from isolated interventions. A
  // positive observation followed by removal gives two pieces of evidence.
  if(r.on!==next.on&&s!==t){
   const site=next.on?t:s;
   this.triggers.set(site,(this.triggers.get(site)||0)+1);
  }
  if(won)this.goal=t;
 }
 // Joint search. Move one entity at a time. Prefer short routes to an
 // unmeasured effect until a known route to a reward exists.
 choose(start){
  const seen=new Set([key(start)]),q=[{r:start,lead:null,d:0}];
  for(let j=0;j<q.length&&j<5000;j++){
   const {r,lead,d}=q[j];
   const indices=permute(r.pos.map((_,i)=>i),this.draw);
   for(const i of indices)for(const a of permute(this.actions,this.draw)){
    const v=this.predict(r,i,a),first=lead||{i,a};
    if(!v){if(!this.goal)return {...first,why:d?'travel':'test'};continue}
    if(this.goal&&v.pos.includes(this.goal))return {...first,why:'route',remaining:d+1};
    const k=key(v);if(!seen.has(k)){seen.add(k);q.push({r:v,lead:first,d:d+1})}
   }
  }
  return null;
 }
}
// Everything below this line belongs to the simulator or examiner.
function environment(seed,allow=true){
 const h=build(seed,7,5,false,true),draw=rng(seed^0x720ffa);
 const possible=h.tags.filter((_,i)=>i>0&&i<h.n-2&&i!==h.n-1-h.width);
 const site=possible[draw(possible.length)],codes=permute(['v','p','r','s','k'],draw);
 const actions=permute(codes,draw);
 function observe(pos){return {pos,on:pos.includes(site)}}
 function apply(r,i,a){
  const pos=r.pos.slice(),j=codes.indexOf(a);
  if(j===4){if(allow&&pos.length<2)pos.push(pos[i])}
  else{
   const t=h.move(pos[i],j);
   if(t!==h.goal||pos.includes(site))pos[i]=t;
  }
  return observe(pos);
 }
 return {...h,actions,site,allow,observe,apply,dir:a=>codes.indexOf(a),initial:observe([h.start])};
}
class Session{
 constructor(host,seed,prior=null){
  this.host=host;this.brain=new Learner(host.actions,seed,prior);this.state=host.initial;
  this.done=false;this.stuck=false;this.moves=0;this.bumps=0;this.history=[];this.evidence=null;
 }
 step(){
  if(this.done||this.stuck)return null;
  const prev=this.state,job=this.brain.choose(prev);
  if(!job||this.moves>=2500){this.stuck=true;return null}
  const {i,a}=job,next=this.host.apply(prev,i,a),s=prev.pos[i],t=next.pos[i];
  this.done=next.pos.includes(this.host.goal);
  this.brain.observe(prev,i,a,next,this.done);
  const fork=next.pos.length>prev.pos.length;
  const row={...job,s,t,prev,next,fork,done:this.done};
  this.state=next;this.moves++;if(s===t&&!fork)this.bumps++;
  this.history.push(row);
  if(this.done){
   // Counterfactual evaluation after success. Remove the other entity and
   // repeat exactly the final intervention from the same personal state.
   const solo=this.host.observe([s]),control=this.host.apply(solo,0,a);
   const again=this.host.apply(prev,i,a);
   const moved=this.host.observe(prev.pos.map((v,k)=>i===k?v:this.host.start));
   const movedResult=this.host.apply(moved,i,a);
   this.evidence={s,a,t,alone:control.pos[0],others:prev.pos.filter((_,k)=>k!==i),
    relocated:movedResult.pos[i],required:control.pos[0]!==t&&again.pos[i]===t&&movedResult.pos[i]!==t,signal:prev.on,soloSignal:solo.on};
   this.brain.observe(solo,0,a,control,false);
   this.brain.observe(moved,i,a,movedResult,false);
   this.brain.traces.push(this.evidence);
  }
  return row;
 }
}
function finish(x){while(!x.stuck&&!x.done)x.step();return x}
const api={Learner,environment,Session,finish};
if(node)module.exports=api;else globalThis.PipRelations=api;
})();