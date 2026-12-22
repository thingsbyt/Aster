'use strict';
const {Worker}=require('node:worker_threads'),{randomInt}=require('node:crypto');
const Field=require('./pip-field'),Resolver=require('./pip-resolver');
const D=require('./pip-discovery'),Designer=require('./pip-designer');
function ready(c){
 return c.cfg.playground&&!c.error&&c.g.enabled()&&c.s.policy().learn&&!c.school.closed&&!c.school.stopped&&
  !c.s.busy()&&!c.s.current&&!c.g.current&&!c.live&&!c.s.lab.error;
}
// The only observation retained between a scoped local search and its next
// lesson is a small set of coarse word lengths in process memory. No title,
// query, IDs, source contents, inferred grades or URLs enter workerData.
function observeTitles(c,rows){
 if(!c.cfg.playground||c.error||c.s.lab.error||!c.g.enabled()||!c.s.policy().learn||
    c.school.stopped||c.school.closed||!c.s.lab.self.automatic||c.d.cycle||c.d.discovery?.enabled===false)return;
 const shapes=[];
 for(const row of rows.slice(0,32)){
  if(typeof row.title!=='string'||row.title.length>180)continue;
  const words=row.title.match(/[\p{L}\p{N}]+/gu);
  if(words?.length>=2&&words.length<=6)shapes.push(words.map(w=>Math.max(3,Math.min(12,Math.round(w.length/2)*2))));
 }
 if(shapes.length>=4)c.fieldShapes=shapes;
}
async function practice(c,auto=false,cycle=null,proposal=null){
 const authorized=()=>cycle?auto&&cycle.enabled&&cycle===c.d.cycle&&c.school.canSeed():!auto||c.s.lab.self.automatic;
 if(!ready(c)||c.worldJob||c.d.discovery?.enabled===false||!authorized())throw Error('Discovery practice unavailable');
 const epoch=c.epoch,at=c.school.clock(),version=c.school.version,prior=c.d.discovery;
 const shapes=auto&&!cycle?c.fieldShapes:null;
 if(auto&&!cycle)c.fieldShapes=null;
 const worker=new Worker(require.resolve('./pip-field-worker'),{workerData:{operation:'discovery',previous:c.d.discovery,
  seed:randomInt(1,2147483647),auto,cycle:!!cycle,at,shapes,recipe:proposal?.plan.recipe},resourceLimits:{maxOldGenerationSizeMb:128,stackSizeMb:4}});
 const task=new Promise((resolve,reject)=>{
  worker.once('message',resolve);
  worker.once('error',reject);
  worker.once('exit',code=>code&&!cancelled?reject(Error('Stopped worker')):resolve(null));
 });
 let cancelled=false;
 const cancel=()=>{cancelled=true;void worker.terminate();};
 const timer=setTimeout(()=>{c.fieldIssue=true;cancel();},12000);
 c.fieldAutomatic=auto;c.fieldCycling=!!cycle;
 c.fieldStop=cancel;c.worldJob=task;c.send();
 try{
  const state=await task;
  if(cancelled||epoch!==c.epoch||!ready(c)||!authorized()||auto&&version!==c.school.version)return false;
  if(!Field.valid(state))throw Error('Failed to validate discovery results');
  if(proposal){
   if(!proposal.ok())return false;
   c.d.designer=Designer.record(proposal.d,proposal.plan,state.explore,prior?.explore,c.school.clock(),proposal.nextAt);
  }
  c.d.discovery=state;c.fieldIssue=false;
  if(cycle)cycle.total++;
  try{await c.save();}catch(e){
   if(c.d.discovery===state)c.d.discovery=prior;
   if(proposal&&c.epoch===epoch)c.d.designer=proposal.d;
   if(cycle)cycle.total--;
   throw e;
  }
  return true;
 }catch{
  if(!cancelled&&epoch===c.epoch)c.fieldIssue=true;return false;
 }finally{
  clearTimeout(timer);c.fieldStop=null;c.fieldAutomatic=false;c.fieldCycling=false;c.worldJob=null;void worker.terminate();c.send();
 }
}
function snapshot(c){
 const state=Field.summary(c.d.discovery);
 // Read only coarse, local input counters. No transcript, image, lesson
 // text or source identity belongs in the training display or its worker.
 const inputs=[];
 try{
  for(const r of c.curiosity?.()||[]){
   if(r.name!=='vision'||inputs.some(x=>x.name===r.name)||
    !Number.isSafeInteger(r.n)||r.n<1||!Number.isSafeInteger(r.ok)||r.ok<0||r.ok>r.n||
    typeof r.last!=='boolean'||![r.p,r.error].every(v=>Number.isFinite(v)&&v>=0&&v<=1))continue;
   const {name,n,ok,p,error,last}=r;
   inputs.push({name,label:'visual check',n,ok,p,error,last});
  }
 }catch{} // An unavailable live channel does not invalidate a saved lesson.
 return {...state,inputs,designer:Designer.snapshot(c),cycle:c.cycle?.status(),running:!!c.fieldStop,issue:!!c.fieldIssue,uses:c.fieldUses||0,
  active:!!(c.cfg.playground&&state.enabled&&c.d.discovery?.resolver&&!c.error&&!c.s.lab.error&&c.g.enabled()&&c.s.policy().act&&c.s.policy().learn&&!c.school.stopped&&!c.school.closed)};
}
function resolve(c,rows,q){
 const b=c.d.discovery;
 if(!c.cfg?.playground||!b?.enabled||!b.resolver||c.error||c.s.lab?.error||!c.s.policy().act||!c.s.policy().learn||!c.g.enabled()||c.school.stopped||c.school.closed)return;
 try{
  let hit=Resolver.resolve(b.resolver,rows,q);
  if(!hit&&b.applications?.length&&b.applications.length<=16){
   // A tentative suggestion is available only when ordinary search and
   // the existing trained resolver both abstain. Never settle a conflict.
   for(const gate of b.applications){
    if(!b.explore?.skills.some(rule=>JSON.stringify(rule)===JSON.stringify(gate.memory.program)))continue;
    const suggestion=Resolver.resolve(gate,rows,q);
    if(!suggestion)continue;
    const exact=D.judge(q,rows.map(r=>r.title))(gate.memory.program);
    if(!exact.exact||rows[exact.index]!==suggestion)continue;
    if(hit&&hit!==suggestion)return;
    hit=suggestion;
   }
  }
  if(hit)c.fieldUses=(c.fieldUses||0)+1;
  return hit;
 }catch{return;}
}
async function command(c,cmd,value){
 if(cmd==='discovery'){
  await practice(c);return c.snapshot();
 }
 if(cmd==='field-probe'){
  const {query,choices}=value||{};
  if(!Array.isArray(choices)||choices.length>32)throw Error('Invalid choices');
  const b=c.d.discovery||Field.bank();
  // Pure local probe. The caller cannot submit grades, rules or permissions.
  return {fresh:D.match(D.empty(),query,choices),trained:Field.match(b,query,choices)};
 }
 if((cmd==='field-enable'&&value===false||cmd==='field-undo'&&c.d.discovery?.undo)&&c.cycle?.enabled){
  await c.cycle.set(false);
  await c.cycle.job;
 }
 if(c.worldJob||c.live)throw Error('Wait for practice to finish');
 const b=structuredClone(c.d.discovery||Field.bank());
 if(cmd==='field-enable'&&typeof value==='boolean')b.enabled=value;
 else if(cmd==='field-undo'&&b.undo){
  b.memory=b.undo.memory;b.resolver=b.undo.resolver;b.spatial=b.undo.spatial;b.plan=b.undo.plan;b.explore=b.undo.explore;b.applications=b.undo.applications;b.undo=null;
  b.history=b.history.slice(1);b.enabled=false;
 }else throw Error('Unknown discovery action');
 if(!b.enabled)c.fieldShapes=null;
 c.d.discovery=b;await c.save();c.send();return c.snapshot();
}
module.exports={practice,snapshot,resolve,command,observeTitles};
