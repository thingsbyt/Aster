'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {atomic}=require('./atomic-write'),Core=require('./pip-core');

// This learner sees only workflow measurements. It never receives a prompt,
// a role, the contents of a handoff or an authority to execute work.
const orders=['risk','unlock'],features=['links','draft','parallel'];
const host={features,capabilities:{priority:orders}};
const limit=192;
const signals=mask=>features.filter((_,bit)=>mask&(1<<bit));
const integer=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const count=n=>integer(n,4096)?n:0;
const checked=1,failed=2,unknown=0;

// Numeric rows are the entire wire format. Rebuilding from the same bounded
// window keeps the observations and all predictions reproducible on restart.
// [context, applied order or 0, grade, done, planned, repairs, blocks,
//  unresolved/reported conflicts, checks, elapsed seconds]
function valid(r){
 if(!Array.isArray(r)||r.length!==10||!integer(r[0],7)||!integer(r[1],2)||!integer(r[2],2)||
    !r.slice(3,9).every(v=>integer(v,4096))||!integer(r[9],604800)||!r[4]||r[3]>r[4])return false;
 if(r[2]===checked&&(!r[8]||r[3]!==r[4]||r[6]))return false;
 return !r[1]||(r[2]!==unknown&&r[4]>1&&r[8]>0);
}
function replay(rows){
 const core=Core.bind(Core.create(host),host);
 for(const [mask,order,grade,done,total,repairs,blocks,conflicts,checks] of rows){
  core.sense('handoffs',done===total&&!blocks);
  core.sense('without_repair',!repairs);
  core.sense('without_conflict',!conflicts);
  core.sense('checked',checks>0);
  if(grade!==unknown)core.sense('accepted',grade===checked);
  if(order){
   const arm=orders[order-1],ok=grade===checked;
   core.learn('priority',signals(mask),[arm],ok);
   core.sense(arm+'_'+mask,ok);
  }
 }
 return core;
}
function select(core,mask){
 const bank=core.curiosity();
 const arms=orders.map(order=>({order,...(bank.find(r=>r.name===order+'_'+mask)||{n:0,p:.5,priority:1})}));
 const seen=arms[0].n+arms[1].n;
 // Keep both options measurable while the learner is collecting validation
 // data. An accepted controller gets priority over exploratory estimates.
 const [proven]=core.recommend('priority',signals(mask));
 if(proven&&orders.includes(proven))return proven;
 const rare=arms.find(a=>!a.n||a.n*6<seen);
 if(rare)return rare.order;
 const value=a=>a.p+.35*Math.sqrt(Math.log(1+seen)/(1+a.n))+.08*a.priority;
 return value(arms[1])>value(arms[0])?'unlock':'risk';
}
function guidance(rows,mask){
 // All templates express coordination methods. No application-specific
 // assignments or inferred user content enter the model through this path.
 // A routine clarification also counts as a conflict. Don't let that hide
 // the latest unresolved preview. A missing final verification can mean
 // unavailable review or an unsaved draft, so never infer a specific defect.
 const unresolved=r=>r[8]>0&&r[2]!==checked&&r[3]===r[4]&&!r[6];
 // The rejected draft itself can change the next context. Carry a recent
 // retry lesson across that change, without transferring order credit.
 const last=rows.at(-1);
 const transfer=last&&last[0]!==mask&&last[8]>1&&unresolved(last);
 const same=(transfer?rows:rows.filter(r=>r[0]===mask)).slice(-12);
 if(!same.length)return '';
 const latest=same.at(-1);
 if(unresolved(latest)){
  const repeated=latest[8]>1;
  const n=same.filter(r=>unresolved(r)&&(!repeated||r[8]>1)).length;
  return 'Pip observed '+n+' of '+same.length+(transfer?' recent':' similar')+' team runs ending without verification after '+
   (repeated?'repeated preview checks. Agree on shared boundaries early. Compare the combined result against each acceptance criterion and identify what changed before retrying.':
    'a preview check. Define an observable test for each requirement and distinguish missing evidence from a failed test.');
 }
 const issues=[
  [r=>r[7]>0,'reported conflicts or needed clarification','Exchange a small interface example before combining work.'],
  [r=>r[3]<r[4]||r[6]>0,'had missing handoffs','Name an owner for each interface and reassign uncovered work.'],
  [r=>r[5]>0,'needed revision','Check how the parts fit early, before committing to the full deliverable.'],
  [r=>r[8]===0||r[2]===unknown,'lacked independent verification','Define a check the coordinator can run for each acceptance criterion.'],
  [r=>r[2]===failed,'ended in failure','Test the highest-risk assumption first and inspect failures before retrying.']
 ];
 const [n,issue,tip]=issues.map(([test,title,advice])=>[same.filter(test).length,title,advice]).sort((a,b)=>b[0]-a[0])[0];
 return n?'Pip observed that '+n+' of '+same.length+' similar team runs '+issue+'. '+tip:
  'Pip observed '+same.length+' similar team '+(same.length===1?'run':'runs')+' passing host checks. Verify this result independently.';
}

class TeamLearner{
 constructor({folder,enabled=true,act=true}={}){
  this.file=folder?path.join(folder,'pip-team-v1.json'):null;
  this.act=act;this.policy=enabled;this.queue=Promise.resolve();this.persistent=false;
  this.clear();
 }
 get enabled(){
  try{return (typeof this.policy==='function'?this.policy():this.policy)===true}catch{return false}
 }
 clear(){
  this.tickets=new WeakMap();this.rows=[];this.core=replay([]);
 }
 async load(){
  await this.queue;
  if(!this.file)return this;
  const epoch=this.tickets;
  try{
   const st=await fs.lstat(this.file);
   if(!st.isFile()||st.size>65536)throw Error('Unexpected team memory');
   const data=JSON.parse(await fs.readFile(this.file,'utf8'));
   if(data?.version!==1||!Array.isArray(data.rows)||data.rows.length>limit||!data.rows.every(valid))throw Error('Invalid team memory');
   if(epoch===this.tickets){this.clear();this.rows=data.rows;this.core=replay(this.rows);this.persistent=true}
  }catch(e){if(epoch===this.tickets)this.persistent=e.code==='ENOENT'}
  return this;
 }
 begin({count:jobs,slots,edges,hasDraft}={}){
  if(!this.enabled||!count(jobs))return {ticket:null,order:'risk',advice:''};
  const capacity=count(slots);
  const mask=Number(count(edges)>0)|(Number(hasDraft===true)<<1)|(Number(capacity>1)<<2);
  let apply=false;try{apply=(typeof this.act==='function'?this.act():this.act)===true}catch{}
  const order=apply?select(this.core,mask):'risk',ticket=Object.freeze({});
  this.tickets.set(ticket,{mask,order,jobs,capacity,apply});
  return {ticket,order,advice:apply?guidance(this.rows,mask):''};
 }
 async finish(ticket,result={}){
  const observed=this.tickets.get(ticket);
  // An opaque one-shot ticket binds later feedback to the original choice,
  // even if other tasks finished or the public recommendation was modified.
  if(!observed)return this.summary();
  this.tickets.delete(ticket);
  if(!this.enabled||!['verified','failed','unverified'].includes(result?.status))return this.summary();
  const {mask,order,jobs,capacity}=observed;
  const {total=jobs,completed,checks=0,blocked=0,conflicts=0,repairs=0}=result;
  if(![total,completed,checks,blocked,conflicts,repairs].every(v=>integer(v,4096))||!total||completed>total)return this.summary();
  const grade=result.status==='failed'||result.regression===true?failed:
    result.status==='verified'&&completed===total&&checks>0&&!blocked?checked:unknown;
  // Only an actual difference in dispatch order should be compared. The
  // caller can disqualify a tied ordering, forced dependency or user override.
  const applied=result.applied===undefined?capacity>0&&jobs>capacity:result.applied===true;
  const tried=observed.apply&&jobs>1&&total>1&&applied&&checks>0&&grade!==unknown;
  const seconds=integer(result.elapsedMs,604800000)?Math.round(result.elapsedMs/1000):0;
  this.rows.push([mask,tried?orders.indexOf(order)+1:0,grade,completed,total,repairs,blocked,conflicts,checks,seconds]);
  if(this.rows.length>limit)this.rows.shift();
  this.core=replay(this.rows);
  if(this.file){
   const snapshot=JSON.stringify({version:1,rows:this.rows}),epoch=this.tickets;
   this.queue=this.queue.then(async()=>{
    if(epoch!==this.tickets)return;
    await fs.mkdir(path.dirname(this.file),{recursive:true});
    await atomic(this.file,snapshot);this.persistent=true;
   }).catch(()=>{this.persistent=false});
   await this.queue;
  }
  return this.summary();
 }
 summary(){
  const s={enabled:this.enabled,persistent:this.persistent,window:limit,runs:this.rows.length,
   verified:0,failed:0,unverified:0,completed:0,total:0,checks:0,repairs:0,blocked:0,conflicts:0,elapsedSeconds:0,
   orderTrials:0,orders:{risk:{n:0,ok:0},unlock:{n:0,ok:0}},
   progress:this.core.progress(),curiosity:this.core.curiosity()};
  for(const [,arm,grade,completed,total,repairs,blocked,conflicts,checks,seconds] of this.rows){
   s[['unverified','verified','failed'][grade]]++;
   s.completed+=completed;s.total+=total;s.repairs+=repairs;s.blocked+=blocked;
   s.conflicts+=conflicts;s.checks+=checks;s.elapsedSeconds+=seconds;
   if(arm){s.orderTrials++;const a=s.orders[orders[arm-1]];a.n++;a.ok+=Number(grade===checked)}
  }
  return s;
 }
 async forget(){
  this.clear();
  if(!this.file)return;
  const work=this.queue.then(()=>fs.rm(this.file,{force:true}));
  this.queue=work.catch(()=>{this.persistent=false});
  await work;
 }
 reset(){return this.forget()}
}
module.exports={TeamLearner};
