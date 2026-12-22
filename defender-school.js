'use strict';
// Curiosity is a source of hypotheses, never of executable instructions.
// Store closed labels and counters only. Raw proposals never enter prompts here.
const DAY=86400000,AGE=14*DAY,CAP=6,IDLE=120000,DEADLINE=120000;
const skills=['math','source','seats','build','browser'];
const names={math:'worksheet calculations',source:'checking sources',seats:'seat selection',build:'resuming builds',browser:'reading page state',other:'an unclassified workflow'};
const reasons={recovery:'A difficult step recovered.',miss:'A completed task missed a check.',restart:'An earlier session left a lesson.',revision:'A preview or revision needed another check.',evidence:'A source check recovered.',interruption:'A build resumed after an interruption.'};
const keyOK=k=>skills.includes(k)||k==='other';
const time=n=>Number.isSafeInteger(n)&&n>=0&&n<1e14;
const count=x=>Number.isInteger(x)&&x>=0&&x<1e7?x:0;
function clean(notes){
 const out=[];
 for(const n of Array.isArray(notes)?notes.slice(-6):[]){
  if(!keyOK(n?.topic)||!Object.hasOwn(reasons,n.why)||!time(n.at)||out.some(x=>x.topic===n.topic))continue;
  out.push({topic:n.topic,why:n.why,at:n.at,count:count(n.count),miss:count(n.miss),queued:n.queued===true,
    tries:Math.min(3,count(n.tries)),last:time(n.last)?n.last:0});
 }
 return out;
}
function settings(d){
 return {automatic:d?.automatic!==false,attempts:(Array.isArray(d?.attempts)?d.attempts:[]).filter(time).slice(-2880),
   imported:typeof d?.imported==='string'&&/^[a-f0-9]{24}$/.test(d.imported)?d.imported:''};
}
function lesson({family,proposal,proof,miss,actions=[],interrupted=false}){
 if(!proposal&&proof!==false)return null;
 let topic=skills.includes(family)?family:'other';
 const used=k=>actions.some(a=>a.ok&&a.name===k);
 if(topic==='other'){
  if(used('calculate_quantities'))topic='math';
  else if(used('draft_start_new')||used('draft_preview'))topic='build';
  else if(used('record_evidence')||used('read_sources_together'))topic='source';
  else if(used('click_control')||used('read_page'))topic='browser';
 }
 const why=proof===false?(miss==='revision'||miss==='test'?'revision':'miss'):
  topic==='build'&&interrupted?'interruption':topic==='source'?'evidence':'recovery';
 return {topic,why,failed:proof===false};
}
function prior(p){
 // The legacy inbox cannot prove which model or action caused recovery.
 // Use it to pick a subject only. Never carry a score across profiles.
 const tags=Array.isArray(p?.tags)?p.tags:[];
 return {topic:tags.includes('offline-build')?'build':p?.domains?.length?'source':'other',why:'restart',failed:false};
}
function record(g,n,now){
 if(!n||!keyOK(n.topic)||!Object.hasOwn(reasons,n.why))return false;
 const before=g.notes.find(x=>x.topic===n.topic);
 const old=before&&now-before.at<AGE?before:null;
 const item={topic:n.topic,why:n.why,at:now,count:(old?.count||0)+1,miss:(old?.miss||0)+Number(!!n.failed),
   queued:n.topic!=='other',tries:0,last:old?.last||0};
 g.notes=[item,...g.notes.filter(o=>o.topic!==n.topic)];
 return true;
}
function pending(g,now,stage){
 return g.notes.filter(n=>n.queued&&n.tries<3&&skills.includes(n.topic)&&now-n.at<AGE&&n.at<=now&&
  !g.experiments.some(e=>e.topic===n.topic&&stage(e)==='pilot'))
  .sort((a,b)=>a.last-b.last||b.miss-a.miss||b.at-a.at);
}
function idleSample(raw,now=Date.now()){
 const w=raw?.work;
 if(raw?.instance?.state&&raw.instance.state!=='ready'||raw?.model?.loaded===false)return null;
 if(raw?.sampled_at!=null&&(!Number.isFinite(raw.sampled_at)||Math.abs(now-raw.sampled_at*1000)>30000))return null;
 if(w&&Number.isInteger(w.active)&&Number.isInteger(w.queued)){
  const clear=['waiting','occupied_slots','outside_slots','requests_omitted'].every(k=>w[k]==null||w[k]===0);
  const slotsIdle=w.slots==null||Array.isArray(w.slots)&&w.slots.every(s=>s?.state==='idle'&&s.request_id==null);
  return w.active===0&&w.queued===0&&clear&&slotsIdle&&(!w.requests||Array.isArray(w.requests)&&w.requests.length===0)?
    {free:true,slots:w.slots_effective}:{free:false};
 }
 if(Array.isArray(raw)&&raw.length&&raw.every(s=>typeof s?.is_processing==='boolean'))
   return {free:raw.every(s=>!s.is_processing),slots:raw.length};
 return null;
}
function local(route){
 try{const u=new URL(route.endpoint);return !route.pref?.chatOnly&&['http:','https:'].includes(u.protocol)&&
   !u.username&&!u.password&&['127.0.0.1','localhost','[::1]'].includes(u.hostname);}catch{return false;}
}
// No idle timer owns the model until the read-only server probe succeeds.
// A timer always revalidates the current route, policy, user idle time and job.
class School{
 constructor(station,{probe,clock=Date.now,enabled=()=>true,idle=IDLE,deadline=DEADLINE,canSeed=enabled,seedIdle=8000}){
  Object.assign(this,{station,probe,clock,enabled,idle,deadline,canSeed,seedIdle});
  this.since=clock();this.after=0;this.checking=false;this.note='';this.version=0;this.closed=false;
 }
 wake(){
  if(this.timer||this.closed)return;
  this.station.center?.cycle?.wake();
  this.first=setTimeout(()=>this.tick().catch(()=>this.defer('Practice unavailable',300000)),this.seedIdle+100);
  this.first.unref?.();
  this.timer=setInterval(()=>this.tick().catch(()=>this.defer('Unavailable',300000)),15000);
  this.timer.unref?.();
 }
 close(){this.closed=true;clearTimeout(this.first);clearInterval(this.timer);this.timer=null;this.station.center?.cycle?.clear();this.touch();}
 emergency(){
  this.stopped=true;this.touch();
  const cycle=this.station.center?.cycle;
  if(cycle?.enabled)void cycle.set(false).catch(()=>{});
 }
 touch(){
  this.since=this.clock();this.version++;
  if(this.station.center?.fieldAutomatic)this.station.center.abort();
  if(this.seeding)this.station.growth?.stop();
  if(this.station.current?.auto)this.station.current.ab.abort();
 }
 defer(note,ms){this.note=note;this.after=this.clock()+ms;}
 info(){
  const s=this.station,now=this.clock(),self=s.lab.self,policy=s.policy(),journal=s.lab.education(s.key(),now);
  const spent=self.attempts.filter(x=>x>now-DAY).length;
  const item=journal.queue[0];
  let status;
  if(s.lab.error)status='Journal unavailable';
  else if(this.stopped)status='Emergency stop. Resume to study again.';
  else if(!self.automatic)status='Automatic study paused';
  else if(!policy.learn)status=policy.mode==='paused'?'Defender learning paused':policy.mode==='off'?'Defender is off':'Waiting for Adaptive learning';
  else if(this.seeding)status='Studying local examples';
  else if(s.growth?.state?.retired&&!item)status='Original ranking restored';
  else if(s.growth&&!s.growth.state&&now<this.after)status=this.note;
  else if(s.growth&&!s.growth.state)status=s.busy()?'Your task goes first':'Preparing local study';
  else if(s.current?.auto)status='Practicing on fictional examples';
  else if(!item&&!s.growth?.request?.()&&!s.growth?.canExplore?.())status='Waiting for something worth testing';
  else if(!local(s.port.route)||!this.enabled())status='Waiting for a local tool model';
  else if(s.current||s.busy())status='Your task goes first';
  else if(!s.center&&spent>=CAP)status='Daily practice budget reached';
  else if(now<this.after)status=this.note;
  else if(now-this.since<this.idle)status='Waiting for two quiet minutes';
  else status='Checking for a free model';
  if(s.center&&!s.center.error&&policy.learn&&self.automatic&&!this.stopped){
   if(s.center.live)status='Training center / '+s.center.live.stage;
   else if(!s.center.d.started&&s.center.cfg.startup.includes('passages')&&s.growth.state&&!s.center.d.muted.includes('passages'))status='Preparing local excerpt practice';
   else if(s.center.limit!=null&&spent>=s.center.limit)status='Daily practice budget reached';
   else if(now-this.since<this.idle&&status==='Waiting for two quiet minutes')status='Waiting for idle time';
  }
  return {automatic:self.automatic&&!this.stopped,status:s.center?.error||status,spent,cap:s.center?s.center.limit:CAP,items:journal.items,next:item||null,canApply:!!(policy.learn&&policy.act)};
 }
 async configure(on){
  if(typeof on!=='boolean')throw Error('Choose automatic or manual study.');
  const s=this.station;this.touch();this.stopped=false;
  if(!on&&s.center)s.center.fieldShapes=null;
  s.lab.self.automatic=on;s.lab.save();await s.lab.pending;
  if(s.lab.error)throw Error('Could not save study preferences.');
  this.after=0;this.note='';s.send('education',this.info());return this.info();
 }
 async tick(){
  const s=this.station;
  if(this.closed||this.stopped||this.checking||s.current||s.busy()||!s.lab.self.automatic||s.lab.error||
     !s.policy().learn||this.clock()<this.after||s.growth?.current)return;
  if(s.center){
   this.checking=true;
   try{return await s.center.tick();}finally{this.checking=false;}
  }
  // The public course runs without a chat model. It has no lease on the model.
  if(s.growth&&!s.growth.state&&typeof s.growth.train==='function'){
   if(!this.canSeed()||this.clock()-this.since<this.seedIdle)return;
   this.checking=true;this.seeding=true;
   const version=this.version;
   try{
    await s.growth.train({auto:true});
   }catch{
    if(version===this.version)this.defer('Local study will retry after a break',300000);
   }finally{
    this.seeding=false;this.checking=false;
    s.send('education',this.info());
   }
   return;
  }
  if(!local(s.port.route)||!this.enabled()||this.clock()-this.since<this.idle)return;
  const now=this.clock(),info=this.info();
  const exercise=s.rehearsal?.request(s);
  const observed=s.growth?.request?.();
  // Keep four of the six daily slots for new experience and the existing school.
  const explore=!observed&&!info.next&&info.spent<2&&s.growth?.canExplore?.();
  const teach=!exercise&&(explore||(observed&&(!info.next||info.spent%2===1)));
  const job=exercise?{topic:'math'}:teach?{topic:'other'}:info.next;
  if(!job||info.spent>=CAP)return;
  this.checking=true;
  const version=this.version,key=s.key(),route=s.port.route;
  const valid=()=>!this.closed&&version===this.version&&s.lab.self.automatic&&s.policy().learn&&
    !s.lab.error&&!s.busy()&&route===s.port.route&&key===s.key()&&this.enabled();
  try{
   const sample=await this.probe(route);
   if(!valid()||s.current||s.growth?.current)return;
   if(!sample?.free){
    this.defer(sample?'The model is serving other work':'No reliable idle signal. Manual practice available.',sample?60000:300000);
    s.send('education',this.info());return;
   }
   const ab=new AbortController(),signal=ab.signal;
   const mode=exercise?'rehearsal':teach?'mentor':'learn';
   const lease={ab,auto:true,mode,status:{auto:true,mode,topic:job.topic,done:0,total:exercise?5:teach?1:2}};
   s.current=lease;
   let expired=false,occupied=false;
   const limit=setTimeout(()=>{expired=true;ab.abort();},this.deadline);
   const progress=p=>{lease.status={...lease.status,done:p.done,arm:p.arm};s.send('genesis-progress',lease.status);};
   const usable=()=>valid()&&!signal.aborted&&s.current===lease;
   // Recheck the server between generations. Use the second slot where the
   // local transport supports it, leaving the foreground slot's cache alone.
   const port={route,fetch:async(url,init)=>{
    if(!usable())throw Error('Stopped');
    const check=await this.probe(route);
    if(!usable()||!check?.free){occupied=true;ab.abort();throw Error('Busy');}
    if(check.slots>=2&&route.dialect==='qwen4'){
      const body=JSON.parse(init.body);body.id_slot=1;init={...init,body:JSON.stringify(body)};
    }
    return s.port.fetch(url,init);
   }};
   lease.done=Promise.resolve().then(async()=>{
    let result=null;
    try{
     signal.throwIfAborted();
     s.lab.self.attempts=[...s.lab.self.attempts.filter(x=>x>now-DAY),now].slice(-CAP);
     s.lab.save();await s.lab.pending;
     if(!usable())return;
     progress({done:0});
     result=exercise?await s.rehearsal.run(s,exercise,port,signal,usable):teach?await s.growth.autoLesson(port,signal,!!explore):
      await s.lab.pair({key,port,focus:job.topic,signal,onProgress:progress,validRoute:usable,automatic:true});
     if(!usable())return;
     this.defer('Resting between comparisons',180000);
    }catch{
     if(expired||(!signal.aborted&&valid())){
      if(valid()&&!teach&&!exercise)s.lab.failedPractice(key,job.topic);
      this.defer('Practice was inconclusive. Cooling down.',600000);
     }else if(occupied)this.defer('The model is serving other work',60000);
    }finally{
     clearTimeout(limit);if(s.current===lease)s.current=null;
     s.send('genesis-idle',true);s.send('education',this.info());
    }
    return result;
   });
   return await lease.done;
  }finally{this.checking=false;}
 }
}
module.exports={School,clean,settings,lesson,prior,record,pending,idleSample,local,skills,names,reasons,AGE,DAY,CAP};
