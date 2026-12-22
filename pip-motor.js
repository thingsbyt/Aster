(function(){
'use strict';
// A bounded system-identification experiment. Commands and observations are
// 2D displacements. Fit a local linear inverse from paired interventions,
// validate on new oblique movements, then monitor prediction error online.
const node=typeof module!=='undefined'&&module.exports;
const {rng}=node?require('./pip-lesson'):globalThis.PipLesson;
const length=x=>Math.hypot(...x),minus=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const apply=(m,[x,y])=>[m[0]*x+m[1]*y,m[2]*x+m[3]*y];
function inverse([a,b,c,d]){
 const det=a*d-b*c;
 return Math.abs(det)<1e-5?null:[d/det,-b/det,-c/det,a/det];
}
function fit(samples){
 let xx=0,xy=0,yy=0,ax=0,ay=0,bx=0,by=0;
 for(const [[x,y],[a,b]] of samples){
  xx+=x*x;xy+=x*y;yy+=y*y;ax+=a*x;ay+=a*y;bx+=b*x;by+=b*y;
 }
 const inv=inverse([xx,xy,xy,yy]);if(!inv)return null;
 const m=[...apply(inv,[ax,ay]),...apply(inv,[bx,by])];
 return inverse(m)&&m.every(x=>Number.isFinite(x)&&Math.abs(x)<=5)?m:null;
}
class Motor{
 constructor(prior=null){
  this.trusted=null;this.candidate=null;this.samples=[];this.checked=0;this.withdrawals=0;this.blocked=false;
  if(prior&&Array.isArray(prior)&&prior.length===4&&prior.every(x=>Number.isFinite(x)&&Math.abs(x)<=5)&&inverse(prior))this.candidate=prior.slice();
 }
 command(delta){
  if(this.blocked)return null;
  if(!this.trusted){
   if(!this.candidate)return [[9,0],[-9,0],[0,9],[0,-9]][this.samples.length];
   return [[6,-5],[-6,5]][this.checked];
  }
  const u=apply(inverse(this.trusted),delta),k=Math.min(1,23/Math.max(.001,length(u)));
  return u.map(v=>v*k);
 }
 observe(u,v,clipped=false){
  const model=this.trusted||this.candidate;
  if(model){
   if(!clipped&&length(minus(apply(model,u),v))<.55){
    if(!this.trusted&&++this.checked>=2){this.trusted=model;this.candidate=null}
    return;
   }
   this.withdrawals++;this.trusted=null;this.candidate=null;this.checked=0;this.samples=[];
   if(this.withdrawals>=3)this.blocked=true;
  }else{
   if(clipped){this.blocked=true;return}
   this.samples.push([u,v]);
   if(this.samples.length===4){
    this.candidate=fit(this.samples);
    if(!this.candidate||this.samples.some(([x,y])=>length(minus(apply(this.candidate,x),y))>=.55))this.blocked=true;
   }
  }
 }
}
// Host only. Two separate ranges for source and destination prevent overlap.
// The goal comes from a highlighted item, never a hidden screen read.
function desk(seed){
 const draw=rng(seed);
 function device(){
  const a=(draw(280)+40)*Math.PI/180,c=Math.cos(a),s=Math.sin(a),x=(70+draw(76))/100,y=(70+draw(76))/100*(draw(2)?-1:1);
  return [c*x,-s*y,s*x,c*y];
 }
 const x=draw(3),y=draw(3),centers=[159,278,397];
 let m=device(),held=false,done=false,position=[400,270],errors=0;
 const left=[168,centers[x]],right=[632,centers[y]];
 return {
  x,y,left,right,get at(){return position.slice()},get held(){return held},get done(){return done},get errors(){return errors},
  swap(){m=device()},
  target(){return (held?right:left).slice()},
  step(u){
   const before=position,[dx,dy]=apply(m,u),raw=[before[0]+dx,before[1]+dy];
   position=[Math.min(790,Math.max(10,raw[0])),Math.min(510,Math.max(10,raw[1]))];
   return {v:minus(position,before),clipped:length(minus(raw,position))>0};
  },
  click(){
   const [x,y]=minus(position,held?right:left);
   if(Math.abs(x)>110||Math.abs(y)>39){errors++;return false}
   if(held){held=false;done=true}else held=true;return true;
  }
 };
}
class Task{
 constructor(host,memory=null){this.host=host;this.motor=new Motor(memory);this.moves=0;this.probes=0;this.failed=false}
 step(){
  const {host:h,motor:m}=this;
  if(h.done||this.failed)return null;
  if(++this.moves>120||m.blocked){this.failed=true;return null}
  const delta=minus(h.target(),h.at);
  if(length(delta)<4&&m.trusted){
   if(!h.click())this.failed=true;
   return h.done?'drop':'pick';
  }
  const checking=!m.trusted,validating=!!m.candidate,u=m.command(delta);
  const {v,clipped}=h.step(u),lost=m.withdrawals;
  m.observe(u,v,clipped);
  if(checking)this.probes++;
  return lost!==m.withdrawals?'withdraw':validating?'check':checking?'probe':h.held?'drag':'approach';
 }
}
const api={Motor,Task,desk};
if(node)module.exports=api;else globalThis.PipMotor=api;
})();