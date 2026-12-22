'use strict';
const {course}=require('./genesis-course');
const {sampler,streamEvents}=require('./genesis-speed');
// A lease never survives restart. Saved questions can get a new lease after an idle check.
// Production work has priority over practice. Scores are committed per full pair.
class Station{
 constructor({lab,port,key,policy,focus,project,busy,event}){
  Object.assign(this,{lab,port,key,policy,focus,project,busy,event});
  this.current=null;this.report=null;this.previous=null;this.history=[];this.seq=0;
 }
 teach(options){
  const {School}=require('./defender-school');
  this.school=new School(this,options);
  return this.school;
 }
 async inherit(habitat){
  const p=habitat?.curiosityProposal;
  if(!this.school||this.school.stopped||!this.lab.self.automatic||!p?.id||!this.port.route||this.port.route.pref.chatOnly||!this.policy().learn)return;
  const ticket=this.lab.start(this.key(),'other');
  if(await this.lab.notice(ticket,require('./defender-school').prior(p),p.id)&&habitat.curiosityProposal?.id===p.id){
   await habitat.fileObservation(p.id);this.send('education',this.school.info());
  }
 }
 send(type,value){try{this.event(type,value);}catch{}}
 async snapshot(includeProject=true){
  const key=this.key(),profile=this.policy(),focus=this.focus(),test=this.current;
  const project=includeProject?await Promise.resolve().then(this.project).catch(()=>null):null;
  return {profile,project,education:this.school?.info(),study:this.lab.snapshot(key,focus),focus,connected:!!this.port.route&&!this.port.route.pref?.chatOnly,
    busy:this.busy(),run:test?.status||null,last:this.history.slice(-10),report:this.report?.key===key?this.report.value:null,
    previous:this.previous?.key===key?this.previous.value:null};
 }
 cancel(){this.current?.ab.abort();}
 async yieldToTask(){
  this.school?.touch();
  const c=this.current;if(!c)return;
  c.ab.abort();await c.done.catch(()=>{});
 }
 reset(){this.school?.touch();this.cancel();this.lab.clear();this.report=null;this.previous=null;this.history=[];this.partner=null;}
 task({key,resume,fetchMetrics,send}){
  this.history=[];
  const w=this.workflows,epoch=w?.epoch;
  const eligible=()=>w&&epoch===w.epoch&&this.school&&!this.school.stopped&&this.policy().learn&&
   this.lab.self.automatic&&this.key()===key&&!this.lab.error&&!resume;
  let shown=false,assigned;
  const pulse=(role,info)=>{const item={role,...info};this.history=[...this.history,item].slice(-10);this.send('genesis-pulse',item);};
  return {lab:this.lab,key,resume,managed:!!this.school&&this.lab.self.automatic,
    example:study=>{
      if(!study||study.id||study.topic!=='math'||!eligible()||!this.policy().act||this.rehearsal?.request(this))return;
      const note=this.rehearsal?.advice(key);
      if(note&&this.screenAdvice?.(note))return note;
    },
    pattern:actions=>{
      if(!eligible()||assigned||!this.policy().act)return;
      try{
       const choice=w.plan(key,actions);
       if(!choice||!this.screenAdvice?.(choice.cue))return;
       assigned=choice.id;
       if(choice.show){shown=true;return choice.cue;}
      }catch{return;}
    },
    educate:async({study,proposal,proof,miss,actions,interrupted,habitat,patternOK})=>{
      if(!this.school||!study||!this.lab.self.automatic||this.key()!==key)return;
      if(patternOK&&eligible()&&!study.id&&!interrupted)await w.learn(key,actions,proof,shown,assigned);
      const note=require('./defender-school').lesson({family:study.topic,proposal,proof,miss,actions,interrupted});
      if(!note)return;
      if(await this.lab.notice(study,note,proposal?.id)){
        if(proposal&&habitat.curiosityProposal?.id===proposal.id)await habitat.fileObservation(proposal.id);
        this.send('education',this.school.info());
      }
    },metrics:sampler(fetchMetrics),output:streamEvents(send),
    timing:info=>{
      const r=this.history.at(-1);if(r?.role!=='director')return;
      Object.assign(r,info);this.send('genesis-timing',{...r});
    },
    pulse:x=>pulse('director',x),frame:x=>pulse('witness',x),check:phase=>pulse('defender',{phase})};
 }
 run(mode,n){
  if(this.current||this.busy())throw Error('Wait for current work to finish.');
  const route=this.port.route;
  if(!route||route.pref?.chatOnly)throw Error('Connect a tool-capable model first.');
  if(mode==='learn'){
   if(!this.policy().learn||![1,3,6,12].includes(n))throw Error('Enable Adaptive and choose a practice budget.');
  }else if(mode!=='course'||![8,100].includes(n))throw Error('Invalid test budget.');
  this.school?.touch();
  const key=this.key(),ab=new AbortController(),signal=ab.signal,focus=this.focus();
  const c={ab,mode,status:{mode,done:0,total:mode==='learn'?n*2:n}};
  this.current=c;
  const update=x=>{c.status={...c.status,...x};this.send('genesis-progress',c.status);};
  const validRoute=()=>this.key()===key&&this.port.route===route&&!this.busy();
  c.done=Promise.resolve().then(async()=>{
   update({});
   if(mode==='course'){
     const value=await course({port:this.port,size:n,signal,notify:update});
     signal.throwIfAborted();if(!validRoute())throw Error('Profile changed during evaluation.');
     this.previous=this.report?.key===key&&this.report.value.total===n?this.report:null;this.report={key,value};
     return 'Course complete. '+value.passed+' of '+value.total+' checks passed.';
   }
   let count=0;
   for(let i=0;i<n;i++){
    signal.throwIfAborted();
    if(!validRoute()||!this.policy().learn)throw Error('Learning or profile changed.');
    const next=this.lab.snapshot(key,focus).next;if(!next)break;
    update({topic:next.topic,done:i*2,cue:next.cue});
    const r=await this.lab.pair({port:this.port,key,focus,signal,validRoute,
      onProgress:p=>update({done:i*2+p.done,arm:p.arm})});
    count++;update({done:count*2,stage:r.stage});
    if(this.lab.error)throw Error('The local journal could not be saved. Learning paused.');
   }
   return count?'Completed '+count+' paired comparisons.':'No more candidates for this focus.';
  }).finally(()=>{if(this.current===c)this.current=null;this.school?.touch();this.send('genesis-idle',true);});
  return c.done;
 }
}
module.exports={Station};
