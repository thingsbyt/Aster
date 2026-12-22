'use strict';
// Explicit, model-free practice. This timer never starts the idle school,
// touches its model budget or reads a document. Timers and worker leases
// are process-local. Only the preference and completed count survive.
const rest=5000,check=2500;
function valid(value){
 return value===undefined||!!value&&typeof value.enabled==='boolean'&&
  Number.isSafeInteger(value.total)&&value.total>=0&&
  Number.isSafeInteger(value.startedAt)&&value.startedAt>=0;
}
class Cycle{
 constructor(center,practice){
  this.c=center;this.practice=practice;this.nextAt=0;this.failures=0;
  this.writing=0;this.job=null;this.timer=null;this.coolUntil=0;this.previous='';
 }
 get enabled(){return this.c.d.cycle?.enabled===true;}
 gate(){
  const {s,g,school:h,cfg,error}=this.c;
  if(error||s.lab.error)return ['error','Training stopped because the journal is unavailable.'];
  if(h.closed)return ['paused','Aster is closing.'];
  if(h.stopped)return ['paused','Emergency stop is active.'];
  if(!cfg.playground||!g.enabled()||!s.policy().learn)return ['paused','Enable adaptive learning in Defender.'];
  if(!h.canSeed())return ['paused','Local practice is unavailable in this session.'];
 }
 status(){
  const c=this.c,r=c.d.cycle,now=c.school.clock();
  const result=(state,reason,nextAt=0)=>({enabled:this.enabled,configured:!!r,state,total:r?.total||0,startedAt:r?.startedAt||0,nextAt,reason});
  if(!this.enabled)return result('off',r?'Continuous training is paused.':'Continuous training is off.');
  const blocked=this.gate();
  if(blocked)return result(...blocked);
  if(c.d.discovery?.enabled===false)return result('paused','Discovery is paused.');
  if(c.s.busy())return result('waiting','Your task goes first. Practice resumes when Aster is free.');
  if(this.job||c.fieldCycling)return result('training','Testing one local round.');
  if(c.live||c.g.current||c.s.current||c.worldJob||c.school.checking||c.school.seeding)
   return result('waiting','Waiting for the other lesson to finish.');
  if(this.writing)return result('queued','Saving your training preference.');
  if(this.coolUntil>now){
   if(this.failures)return result('retry','The last round could not be checked. Retrying after a break.',this.coolUntil);
   return result('cooling','Resting between rounds to leave the computer responsive.',this.coolUntil);
  }
  return result('queued','Preparing the next local round.',this.nextAt);
 }
 clear(){
  clearTimeout(this.timer);this.timer=null;this.nextAt=0;
 }
 reset(){
  this.clear();this.failures=0;this.coolUntil=0;this.previous='';
 }
 wake(delay=100){
  if(!this.enabled||this.timer||this.job||this.writing||this.c.school.closed)return;
  const now=this.c.school.clock();
  const wait=Math.min(300000,Math.max(delay,this.coolUntil-now));
  this.nextAt=now+wait;
  this.timer=setTimeout(()=>{this.tick().catch(()=>{this.c.fieldIssue=true;this.wake(60000);});},wait);
  this.timer.unref?.();
 }
 async set(value){
  if(typeof value!=='boolean')throw Error('Choose whether to train continuously.');
  const c=this.c;
  if(value){
   const blocked=this.gate();
   if(blocked)throw Error(blocked[1]);
  }
  if(this.enabled===value)return;
  this.clear();
  const old=c.d.cycle,discovery=c.d.discovery;
  const setting={enabled:value,total:old?.total||0,startedAt:value?c.school.clock():old?.startedAt||0};
  c.d.cycle=setting;
  c.fieldShapes=null;
  if(!value&&c.fieldAutomatic)c.fieldStop?.();
  // The UI calls this "Resume discovery and train" when discovery is off.
  if(value&&discovery?.enabled===false)c.d.discovery={...discovery,enabled:true};
  this.writing++;
  try{
   await c.save();
   if(!value)await this.job;
  }catch(error){
   if(c.d.cycle===setting){
    c.d.cycle={...setting,enabled:false};
    if(value&&discovery?.enabled===false)c.d.discovery=discovery;
   }
   throw error;
  }finally{
   this.writing--;this.wake();c.send();
  }
 }
 async tick(){
  if(!this.enabled||this.job||this.writing)return false;
  this.clear();
  const c=this.c,view=this.status();
  if(view.state!=='queued'){
   if(view.reason!==this.previous){this.previous=view.reason;c.send();}
   if(view.state!=='error')this.wake(check);
   return false;
  }
  const setting=c.d.cycle,epoch=c.epoch,started=c.school.clock(),version=c.school.version;
  this.previous='';
  let ok=false,failed=false;
  try{
   this.job=this.practice(c,true,setting);
   ok=await this.job;
   failed=!ok&&c.fieldIssue;
  }catch{failed=true;c.fieldIssue=true;}
  finally{
   this.job=null;
   if(c.epoch===epoch&&c.d.cycle===setting&&this.enabled){
    const now=c.school.clock();
    if(ok)this.failures=0;
    else if(failed&&version===c.school.version)this.failures=Math.min(6,this.failures+1);
    // A single worker. Rest at least three times the measured run time
    // to aim for <=25% of a core, with exponential backoff on errors.
    const delay=this.failures?Math.min(300000,rest*2**this.failures):Math.max(rest,3*(now-started));
    this.coolUntil=now+delay;
    c.send();
   }
   this.wake();
  }
  return ok;
 }
}
module.exports={Cycle,valid};
