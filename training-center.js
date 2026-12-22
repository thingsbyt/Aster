'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {atomic}=require('./aster-shield');
const {hash}=require('./arena-coordination');
const Discovery=require('./pip-field-host');
const Cycle=require('./pip-cycle');
const Designer=require('./pip-designer');
const Practice=require('./pip-practice'),Analogies=require('./pip-analogies');
const {local,DAY,skills}=require('./defender-school');
const plan=require('./training-plan'),E=require('./evidence-reader'),M=require('./arena-mentor');
const {ensure,integer,validId}=plan;
const blank=()=>({v:1,history:[],queue:[],muted:[],weights:null,started:false,pending:null});
const stages=['Planning','Preparing','Fitting','Reading','Combining','Testing','Coverage','Transfer','Designing','Challenge','Comparing','Rehearsing','Saving','Choosing','Scoring'];
const check=r=>r&&['before','after','total','gains','losses'].every(k=>integer(r[k],0,100000))&&
 r.before<=r.total&&r.after<=r.total&&r.after-r.before===r.gains-r.losses;
function validState(d){
 return d?.v===1&&Designer.valid(d.designer)&&Cycle.valid(d.cycle)&&(d.discovery===undefined||require('./pip-field').valid(d.discovery))&&(d.transfer===undefined||Practice.valid(d.transfer))&&(d.limit==null||integer(d.limit,1,2880))&&[d.queue,d.muted].every(a=>Array.isArray(a)&&a.length<=96&&a.every(validId))&&
  (d.weights===null||E.usable(d.weights))&&typeof d.started==='boolean'&&
  Array.isArray(d.history)&&d.history.length<=300&&[...d.history,...(d.pending?[d.pending]:[])].every(r=>
   r&&validId(r.id)&&Number.isSafeInteger(r.at)&&['kept','held','stopped','failed','tested','running','reverted','suggested'].includes(r.status)&&
   ['Aster','You','Model'].includes(r.by)&&Array.isArray(r.path)&&r.path.length<=32&&r.path.every(x=>stages.includes(x.name)&&integer(x.ms,0,1e7))&&
   Array.isArray(r.checks)&&r.checks.length<=3&&r.checks.every(check));
}
function counts(a,b,total){
 return {before:a,after:b,total,gains:Math.max(0,b-a),losses:Math.max(0,a-b),netOnly:true};
}
const docsOnly=id=>['handbook','passages'].includes(id);
const jobs=()=>[...plan.topics.keys()].map(x=>'mentor/'+x).concat(skills.map(x=>'pair/'+x));
function describe(id){
 const kind=id.split('/')[0];
 return ({
  handbook:'Compare combinations of readers on public help questions. Check first choices on separate topics.',
  passages:'Learn where to position a 520-character excerpt. Check two groups of articles the learner never saw. Source order stays fixed.',
  mentor:'The local model writes six questions. Train on three and test three others. Compare against the current reader and the shared checks.',
  pair:'Try two approaches on the same private practice fixture. The host checks the outcome. A single win cannot qualify a strategy.',
  worksheet:'Generate a working example. Compare with and without it on new amounts and units. A winning example also faces longer problems.'
 })[kind];
}
class Center{
 constructor(s,g,folder,config){
  this.s=s;this.g=g;this.school=s.school;this.cfg=config;this.d=blank();this.io=Promise.resolve();
  this.file=folder&&path.join(folder,'training-center-v1.json');this.epoch=0;this.uses=0;this.changed=0;
  this.school.idle=config.schedule.quietSeconds*1000;
  this.school.seedIdle=config.schedule.startupSeconds*1000;
  this.school.deadline=config.schedule.maxSeconds*1000;
  this.cycle=new Cycle.Cycle(this,Discovery.practice);
 }
 async init(){
  if(!this.file)return this;
  try{
   const raw=await fs.readFile(this.file,'utf8');ensure(raw.length<1500000);
   const {data,digest}=JSON.parse(raw);ensure(hash(data)===digest&&validState(data));this.d=data;
   const available=new Set(this.catalog().map(x=>x.id));
   const pins=data.queue.filter(id=>available.has(id));
   const changed=pins.length!==data.queue.length||data.history.length>this.cfg.journalSize;
   this.d.queue=pins;this.d.history=this.d.history.slice(-this.cfg.journalSize);
   if(data.pending){
    this.append({...data.pending,status:'stopped',note:'Interrupted before a complete record. No training credit recorded.'});
    this.d.pending=null;await this.save();
   }else if(changed)await this.save();
  }catch(e){if(e.code!=='ENOENT'){this.error='Training journal unavailable. Automatic practice stopped.';this.d=blank();}}
  return this;
 }
 save(){
  const data=structuredClone(this.d);ensure(validState(data));
  const task=this.io.catch(()=>{}).then(async()=>{
   if(this.file){
    const raw=JSON.stringify({data,digest:hash(data)});
    ensure(raw.length<1500000);
    await atomic(this.file,raw);
   }
  });
  this.io=task;
  return task.catch(e=>{this.error='Could not save the training journal. Training stopped.';throw e;});
 }
 append(record){this.d.history=[...this.d.history,record].slice(-this.cfg.journalSize);}
 rows(){
  const choices=plan.recommendations(this.s,this.cfg,this.d.history);
  const ids=this.cfg.startup.filter(id=>id==='handbook'?!this.g.state:!this.d.started);
  const pending=this.d.queue.filter(id=>!id.startsWith('mentor/')||this.g.state&&!this.g.state.retired);
  const queue=[...ids,...pending];
  const rows=queue.map(id=>({id,title:plan.label(id),detail:ids.includes(id)?'Scheduled by the local startup file.':'You put this lesson first.',reason:ids.includes(id)?'startup':'pinned'}));
  const live=choices.filter(x=>!queue.includes(x.id));
  return rows.concat(live).filter((x,i,a)=>!this.d.muted.includes(x.id)&&a.findIndex(y=>y.id===x.id)===i)
    .slice(0,this.cfg.shortlist).map(x=>({...x,method:describe(x.id)}));
 }
 catalog(){
  return [...this.cfg.startup,...jobs()].filter(id=>docsOnly(id)||this.cfg.activities.includes(id.split('/')[0]))
    .filter(id=>id!=='handbook'||!this.g.state)
    .map(id=>({id,title:plan.label(id),method:describe(id),keywords:id.startsWith('mentor/')?String(plan.topics.get(id.split('/')[1])?.aliases||'').slice(0,420):''}));
 }
 get limit(){return Object.hasOwn(this.d,'limit')?this.d.limit:this.cfg.schedule.dailyLessons;}
 active(){return !!(this.cfg.startup.includes('passages')&&this.d.weights&&!this.error&&this.g.enabled()&&this.s.policy().act&&!this.d.muted.includes('passages'));}
 observeTitles(rows){Discovery.observeTitles(this,rows);}
 titleSuggestion(rows,query){return Discovery.resolve(this,rows,query);}
 refine(hits,rows,query){
  if(!this.active()||typeof query!=='string'||!query.trim())return hits;
  const docs=new Map(rows.map(r=>[r.id,r.content]));
  const next=hits.map(h=>E.apply(h,docs.get(h.id),query,this.d.weights));
  this.uses++;this.changed+=Number(next.some((x,i)=>x!==hits[i]));return next;
 }
 snapshot(){
  const info=this.school.info(),rows=this.rows(),now=this.school.clock();
  const next=rows[0],ready=local(this.s.port.route)&&!!this.school.enabled(),daily=this.limit;
  const startup=!!next&&docsOnly(next.id);
  const enabled=this.g.enabled();
  let status=this.error||(!enabled?'Learning paused':!info.automatic?'Idle study off':
   this.s.busy()?'Your task goes first':!next?'Waiting for evidence':
   !startup&&!ready?'Connect a local model':!startup&&daily!=null&&info.spent>=daily?'Daily limit reached':
   this.school.after>now?this.school.note:'Waiting for idle time');
  if(!this.error&&this.live)status=this.live.stage;
  if(!this.live&&!this.error&&info.automatic&&enabled&&next&&!startup&&
   this.cfg.schedule.explorations!=null&&info.spent>=this.cfg.schedule.explorations&&!this.d.queue.length&&!info.next&&!this.g.request?.()&&!this.s.rehearsal?.request(this.s))
   status='Waiting for fresh experience';
  const due=Math.max(this.school.after,this.school.since+(startup?this.school.seedIdle:this.school.idle));
  return {trainingBlock:this.cycle.gate()?.[1]||'',discovery:Discovery.snapshot(this),transfer:Practice.summary(this.d.transfer),maze:this.d.maze||null,mazeScores:this.d.mazeScores||[],world:this.d.world||null,worlds:this.d.worlds||[],playground:!!this.cfg.playground,brain:this.brain?.(),nickname:this.nickname?.()||'Pip',evolution:this.s.lab.growth(this.s.key()),version:this.cfg.version,enabled,model:ready,mode:this.s.policy().mode,canApply:info.canApply,
   status,automatic:info.automatic,stopped:!!this.school.stopped,spent:info.spent,cap:daily,wait:Math.ceil(Math.max(0,due-now)/1000),
   next:rows,catalog:this.catalog(),history:this.d.history.slice().reverse(),muted:this.d.muted,queue:this.d.queue,
   live:this.live?.questions?{...this.live,questions:{practice:this.live.questions.practice}}:this.live||null,busy:!!(this.s.busy()||this.s.current||this.g.current),error:this.error,
   suggestion:this.suggestion||null,modelProposals:this.cfg.modelProposals,
   passage:{active:this.active(),stored:!!this.d.weights,uses:this.uses,changed:this.changed,
    factors:this.d.weights?E.features.map((name,i)=>({name,value:this.d.weights[i]})):[]},
   handbook:{learned:this.g.state?.associations?.length||0,active:this.g.active(),retired:!!this.g.state?.retired,trained:!!this.g.state,uses:this.g.used},
   paths:this.g.skills?.(),scores:this.g.rehearsal?.(),schedule:this.cfg.schedule,gate:this.cfg.promotion};
 }
 send(){this.s.send('center-changed',true);}
 mark(stage,done=0,total=0,reading=null){
  if(!this.live||!stages.includes(stage))return;
  const r=this.live;
  if(r.stage!==stage&&r.path.length<32)r.path.push({name:stage,ms:Math.min(1e7,Math.max(0,this.school.clock()-r.at))});
  r.reading=reading;r.stage=stage;r.done=Number(done)||0;r.total=Number(total)||0;
  const practice=stage==='Reading'&&!r.done?r.questions?.practice:null;
  this.s.send('center-progress',{stage,done:r.done,total:r.total,at:r.at,reading,...(practice?{practice}:{} )});
 }
 async clear(){
  this.cycle.reset();
  this.abort();this.design=null;this.epoch++;this.d=blank();this.live=null;this.error='';this.suggestion=null;this.uses=0;this.changed=0;this.fieldUses=0;this.fieldIssue=false;this.fieldShapes=null;
  await this.save();this.send();
 }
 abort(){Designer.cancel(this);this.fieldStop?.();if(this.live){this.job?.ab.abort();this.g.stop();}}
 async command(cmd,value){
  if(cmd==='status')return this.snapshot();
  if(cmd==='field-designer'){
   await Designer.set(this,value);return this.snapshot();
  }
  if((cmd==='field-cycle'||cmd==='field-enable'||cmd==='auto')&&value===false||cmd==='field-undo')Designer.cancel(this);
  if(cmd==='field-cycle'){
   await this.cycle.set(value);return this.snapshot();
  }
  if(cmd==='stop'){
   const cycling=this.fieldCycling;
   this.abort();if(cycling)await this.cycle.set(false);
   return this.snapshot();
  }
  if(cmd==='auto'){
   ensure(typeof value==='boolean');
   if(!value){if(!this.fieldCycling)this.abort();this.fieldShapes=null;}
   await this.school.configure(value);this.send();return this.snapshot();
  }
  if(this.error)throw Error(this.error);
  if(['discovery','field-undo','field-enable','field-probe'].includes(cmd))return Discovery.command(this,cmd,value);
  if(cmd==='transfer'){
   ensure(this.cfg.playground&&this.g.enabled()&&this.s.policy().learn&&!this.school.stopped&&!this.school.closed&&
    !this.s.busy()&&!this.live&&!this.s.current&&!this.g.current&&!this.worldJob);
   this.d.transfer=Practice.round(this.d.transfer,{at:this.school.clock()});
   this.worldJob=this.save();try{await this.worldJob;}finally{this.worldJob=null;}
   this.send();return this.snapshot();
  }
  if(cmd==='infer')return {inference:this.infer(value)};
  if(cmd==='maze'){
   ensure(this.cfg.playground&&this.g.enabled()&&this.s.policy().learn&&!this.live&&!this.worldJob&&!this.s.busy()&&!this.s.current&&!this.g.current&&integer(value,0,4294967295));
   this.rehearseMaze(value,false);await this.save();this.send();return this.snapshot();
  }
  if(cmd==='explore'){
   await this.explore(false);return this.snapshot();
  }
  if(cmd==='design')return require('./experiment-design').draft(this,value);
  if(cmd==='discard'){this.design=null;return this.snapshot();}
  if(cmd==='experiment'){
   const experiment=require('./experiment-design').take(this,value);
   await this.launch({id:experiment.id,experiment});return this.snapshot();
  }
  if(cmd==='suggest'||cmd==='now'||cmd==='teach'){
   const teach=cmd==='teach';
   if(teach){
    ensure(plan.allowed(value,['id','example'])&&validId(value.id)&&value.id.startsWith('mentor/')&&
      typeof value.example==='string'&&value.example.trim().length>=10&&value.example.length<=180&&
      !/[<>{}\x00-\x1f]|https?:|www\./i.test(value.example)&&this.s.screenAdvice(value.example));
   }
   const id=teach?value.id:cmd==='now'?value:this.rows()[0]?.id;
   ensure(validId(id)&&!this.d.muted.includes(id));
   ensure(this.catalog().some(x=>x.id===id)||this.rows().some(x=>x.id===id));
   await this.launch({id,suggest:cmd==='suggest',example:teach?value.example.trim():undefined});
   return this.snapshot();
  }
  if(this.live)throw Error('Stop the lesson first.');
  if(cmd==='limit'){
   ensure(value===null||integer(value,1,2880));this.d.limit=value;
  }else if(cmd==='revert'){
   ensure(value==='passages'&&!!this.d.weights);
   this.d.weights=null;this.d.started=true;this.d.queue=this.d.queue.filter(id=>id!==value);
   this.append({at:this.school.clock(),id:value,by:'You',status:'reverted',path:[],checks:[],note:'Restored original excerpt placement.'});
  }else if(cmd==='restore-help'){
   ensure(this.g.state&&!this.g.current);
   await this.g.retire();this.d.queue=this.d.queue.filter(id=>!id.startsWith('mentor/'));
   this.append({at:this.school.clock(),id:'handbook',by:'You',status:'reverted',path:[],checks:[],note:'Restored original handbook ranking.'});
  }else{
   ensure(validId(value)&&['pin','mute','resume','unpin'].includes(cmd));
   if(cmd==='pin')ensure(this.catalog().some(x=>x.id===value)||this.rows().some(x=>x.id===value));
   this.d.queue=this.d.queue.filter(x=>x!==value);
   if(cmd==='pin')this.d.queue.unshift(value);
   if(cmd!=='unpin')this.d.muted=this.d.muted.filter(x=>x!==value);
   if(cmd==='mute')this.d.muted.push(value);
  }
  await this.save();this.send();return this.snapshot();
 }
 infer(args){
  const active=!this.error&&this.g.enabled()&&this.s.policy().learn&&this.s.policy().act&&!this.school.stopped;
  return Analogies.infer(active&&this.d.transfer?this.d.transfer.memory:Analogies.empty(),args?.examples,args?.inputs,Practice.budget);
 }
 async worksheet(rows){
  // Observe one checked local calculation at most. Never interrupt, replace
  // or rescore the caller's answer if this optional learner is unavailable.
  if(this.error||this.live||this.worldJob||!this.g.enabled()||!this.s.policy().learn||this.school.stopped||this.school.closed)return;
  const old=this.d.transfer||Practice.initial();
  const next=Practice.distill(old,rows);
  if(next===old)return;
  this.d.transfer=next;await this.save();this.send();
 }
 rehearseMaze(seed,automatic){
  // Reproduce independently from a seed. Never accept scores, plans or
  // observations from the renderer. One bounded, local checkpoint.
  const R=require('./pip-relations'),host=R.environment(seed),trial=seed^0xf45a;
  const cold=R.finish(new R.Session(host,trial));
  if(!cold.done||!cold.evidence?.required)return;
  const memory=cold.brain.snapshot();
  const warm=R.finish(new R.Session(host,trial,memory));
  const alone=R.finish(new R.Session(R.environment(seed,false),trial));
  const score={seed,at:this.school.clock(),automatic,cold:cold.moves,warm:warm.done?warm.moves:null,
   solo:alone.done,verified:warm.done&&warm.evidence?.required===true&&warm.moves<cold.moves&&!alone.done};
  this.d.mazeScores=[score,...(this.d.mazeScores||[])].slice(0,32);
  if(score.verified)this.d.maze={...score,memory};
 }
 async explore(automatic){
  const {s,g,school:h}=this;
  ensure(this.cfg.playground&&!this.error&&!this.worldJob&&!this.live&&!h.closed&&!h.stopped&&
    !s.current&&!g.current&&!s.busy()&&g.enabled()&&s.policy().learn);
  const previous=this.d.world,epoch=this.epoch;
  const result=require('./pip-playground').play(previous);
  const {memory,alternate,logs,route,...score}=result;
  const stamp={...score,automatic,at:h.clock()};
  if(automatic&&result.generation===1)this.rehearseMaze(result.seed,true);
  if(automatic)this.d.transfer=Practice.round(this.d.transfer,{at:stamp.at,automatic:true});
  if(previous?.complete){
   this.d.archive=[{memory:previous.memory,alternate:previous.alternate},...(this.d.archive||[])].slice(0,8);
  }
  this.d.world={...result,automatic,at:stamp.at};
  this.d.worlds=[stamp,...(this.d.worlds||[])].slice(0,40);
  this.worldJob=this.save();
  try{await this.worldJob;}finally{this.worldJob=null;}
  if(epoch===this.epoch)this.send();
 }
 async tick(){
  const {s,school:h,cfg}=this;
  if(this.error||this.live||this.worldJob||s.current||s.busy()||!s.lab.self.automatic||!this.g.enabled()||!h.canSeed())return;
  const now=h.clock(),info=h.info(),choices=this.rows(),first=choices[0];
  if(now<h.after)return;
  if(this.d.designer?.enabled&&await Designer.run(this,Discovery.practice))return;
  if(cfg.playground&&!this.worldJob&&now-h.since>=h.idle&&
     (!this.d.world||now-this.d.world.at>=cfg.schedule.cooldownSeconds*1000)){
   await this.explore(true);
   // After an explicit cycle choice the local timer owns discovery.
   // In particular a paused cycle cannot be restarted by an idle lesson.
   if(!this.d.cycle&&!this.error&&this.d.discovery?.enabled!==false&&!s.busy()&&!this.worldJob&&s.lab.self.automatic&&!h.stopped&&!h.closed&&h.clock()-h.since>=h.idle)
    await Discovery.practice(this,true);
   if(this.error||this.live||s.current||s.busy()||!s.lab.self.automatic||!this.g.enabled()||!h.canSeed())return;
  }
  if(!first)return;
  const startup=docsOnly(first.id);
  if(now-h.since<(startup?h.seedIdle:h.idle))return;
  if(!startup){
   if(!local(s.port.route)||!h.enabled()||this.limit!=null&&info.spent>=this.limit)return;
   if(!this.d.queue.length&&!info.next&&!s.rehearsal?.request(s)&&!this.g.request?.()&&cfg.schedule.explorations!=null&&info.spent>=cfg.schedule.explorations)return;
  }
  return this.launch({id:first.id,auto:true,startup});
 }
 async launch({id,auto=false,startup=false,suggest=false,example,experiment}){
  const {s,g,school:h,cfg}=this;
  const useModel=suggest||!docsOnly(id);
  if(this.live||this.worldJob||h.closed||h.stopped||s.current||g.current||s.busy()||s.lab.error||!g.enabled())throw Error('Wait for an idle app with learning enabled.');
  if(useModel&&(!local(s.port.route)||!h.enabled()))throw Error('Connect a local tool model first.');
  if(suggest&&!cfg.modelProposals)throw Error('Model suggestions are disabled.');
  if(!suggest&&id.startsWith('mentor/')&&(!g.state||g.state.retired))throw Error('Train the handbook reader first.');
  const key=s.key(),route=s.port.route,epoch=this.epoch,version=h.version;
  const ab=new AbortController(),signal=ab.signal;
  const job={mode:'center',auto,ab,status:{mode:'center',auto,done:0,total:1}};
  const available=()=>!signal.aborted&&this.epoch===epoch&&s.current===job&&s.key()===key&&!s.busy()&&
    !h.stopped&&!h.closed&&g.enabled()&&(!useModel||s.port.route===route&&h.enabled())&&(!auto||s.lab.self.automatic&&version===h.version);
  const verify=()=>{if(!available())throw Error('Interrupted');};
  const started=h.clock(),deadline=setTimeout(()=>ab.abort(),h.deadline);
  const choices=this.rows(),availableChoices=choices.filter(x=>!docsOnly(x.id));
  const options=auto?plan.automaticChoices(availableChoices,this.d.history,cfg.shortlist):availableChoices;
  const context=choices.find(x=>x.id===id);
  const row={id,at:started,by:auto?'Aster':'You',automatic:auto,status:'running',checks:[],path:[],
    note:context?.detail||'You selected this practice.',stage:'',method:describe(id)};
  const port={route,fetch:async(url,init)=>{
   verify();const sample=await h.probe(route);verify();
   if(!sample?.free)throw Error('Busy model');
   if(auto&&sample.slots>=2&&route.dialect==='qwen4'){
    const body=JSON.parse(init.body);body.id_slot=1;init={...init,body:JSON.stringify(body)};
   }
   return s.port.fetch(url,init);
  }};
  row.title=plan.label(id);row.trigger=row.note;
  if(experiment){row.experiment=true;row.proposal=experiment.proposal;row.trigger='You proposed this experiment and approved the local model’s plan.';}
  this.live=row;this.job=job;s.current=job;this.mark('Planning');this.send();
  job.done=Promise.resolve().then(async()=>{
   let outcome,reason,weights;
   try{
    if(useModel){
     const sample=await h.probe(route);verify();
     if(!sample?.free)throw Error('Busy model');
    }
    if(auto&&!startup){
     s.lab.self.attempts=s.lab.self.attempts.filter(x=>x>started-DAY).concat(started).slice(-2880);
     s.lab.save();await s.lab.pending;verify();if(s.lab.error)throw Error('Journal unavailable');
    }
    this.d.pending=structuredClone(row);await this.save();verify();
    if(suggest||auto&&useModel&&cfg.modelProposals&&!this.d.queue.length&&options.length>1){
     this.suggestion=null;this.mark('Choosing');
     try{
      const proposed=await plan.recommend(port,options,signal);verify();
      row.proposal=proposed;this.suggestion=proposed;
      row.by='Model';row.id=id=proposed.lesson;row.method=describe(id);
      row.title=plan.label(id);row.trigger=row.note=options.find(x=>x.id===id).detail;
      this.d.pending=structuredClone(row);await this.save();verify();
      this.send();
     }catch(e){
      verify();row.rejected=true;
      if(suggest)throw Error('Rejected suggestion');
     }
    }
    verify();
    if(suggest){row.status='suggested';row.note='Validated proposal. No training or deployment yet.';}
    else if(id==='passages'){
     const result=await E.study({signal,emit:(...a)=>this.mark(...a),prior:this.d.weights,
      seed:this.d.history.filter(x=>x.id===id&&x.checks.length).length,gate:cfg.promotion});
     verify();row.checks=result.checks;row.training=result.training;row.weights=result.weights;row.samples=result.illustrations;
     row.status=result.kept?'kept':'held';weights=result.kept?result.weights:null;
     row.note=result.kept?'Both independent checks gained enough correct passages without losing any.':'At least one check lost a result or had too few new wins. Original behavior retained.';
    }else if(id==='handbook'){
     outcome=await g.train({auto,signal});verify();
     const a=outcome.original,b=outcome.chosen;
     row.checks=[{...counts(a.first,b.first,a.total),gains:outcome.diff.wins,losses:outcome.diff.losses,netOnly:false}];
     row.training=g.state.train;row.status=outcome.accepted?'kept':'held';
     row.note=outcome.accepted?'The new mix passed the handbook checks.':'No reliable gain on the separate handbook checks.';
    }else if(id.startsWith('mentor/')){
     const topic=id.split('/')[1];
     if(experiment){
      const lesson=experiment.lesson;
      ensure(lesson.id===topic&&g.state===experiment.state);
      row.questions={practice:lesson.train,check:lesson.hold};this.send();
      await g.train({signal,lesson});
     }else await M.teach(g,{port,focus:topic,screen:s.screenAdvice,signal,example,source:auto?'Exploration':'Your choice',
      onCases:questions=>{row.questions=questions;this.send();}});
     verify();const r=g.state.lessons.at(-1);
     row.checks=[counts(r.before,r.after,3)];row.status=r.kept?'kept':'held';row.training=example?4:3;
     if(g.audit){
      const a=g.audit;
      row.audit=structuredClone(a);
      Object.assign(row.checks[0],{gains:a.wins,losses:a.losses,netOnly:false});
      row.note=({ceiling:'Already correct on every check. There was no room to improve.',
       flat:'No increase in correct first choices on new questions.',
       loss:'The change would push a correct article down on at least one check.',
       prior:'This would undo progress from an earlier lesson.',
       reference:'The proposed reader failed the shared handbook checks.',
       coverage:'Held back because another topic lost a correct first choice or top-four result.',
       gain:'More correct first choices. Earlier skills and the reference checks held.'})[a.reason];
     }else row.note=r.kept?'New questions improved and the reference checks held.':'No verified gain on both checks.';
     if(auto)g.consumedEvidence?.();
    }else if(id==='worksheet'){
     const req=s.rehearsal?.request(s);if(!req)throw Error('No current calculation gap');
     await s.rehearsal.run(s,req,port,signal,available);verify();
     const r=s.rehearsal.view(key);row.checks=[counts(r.before,r.after,5)];
     if(r.transfer)row.checks.push(counts(r.transfer.before,r.transfer.after,r.transfer.total));
     row.status=r.eligible?'kept':'held';row.note=r.eligible?'Both calculation rounds passed.':'The example has not cleared both calculation rounds.';
    }else{
     this.mark('Comparing',0,2);
     if(experiment)require('./experiment-design').checkPair(s,experiment);
     const r=await s.lab.pair({key,port,focus:id.split('/')[1],signal,automatic:auto,validRoute:available,
      onProgress:p=>this.mark('Comparing',p.done,2)});
     verify();row.trialId=r.id;row.trialStage=r.stage;row.checks=[counts(Number(!!(r.last&1)),Number(!!(r.last&2)),1)];
     row.status=r.stage==='pilot'?'kept':r.stage==='retired'?'held':'tested';row.note=r.why;
    }
    this.mark('Saving');
   }catch(e){
    row.status=available()?'failed':'stopped';row.checks=[];weights=null;
    row.note=e.message==='Busy model'?'The model was busy. No result scored.':row.rejected?'The local model did not return a valid lesson. No change applied.':
     row.status==='stopped'?'Interrupted. No score recorded.':'The lesson could not be verified. No credit awarded.';
    if(!auto&&row.status==='failed')reason=row.note;
   }finally{
    clearTimeout(deadline);
    try{
     if(epoch===this.epoch){
      if(id==='passages'&&row.checks.length){this.d.started=true;if(weights)this.d.weights=weights;}
      if(!suggest&&!['stopped','failed'].includes(row.status))this.d.queue=this.d.queue.filter(x=>x!==id);
      row.duration=Math.max(0,h.clock()-started);
      this.d.pending=null;this.append(structuredClone(row));await this.save();
      if(auto&&(!startup||row.status==='failed'))h.defer(row.status==='failed'?'Cooling down after an incomplete lesson':'Resting between lessons',cfg.schedule.cooldownSeconds*1000);
     }
    }finally{
     if(s.current===job)s.current=null;
     if(this.job===job){this.job=null;this.live=null;}
     if(!auto)h.touch();
     this.send();s.send('genesis-idle',true);s.send('education',h.info());
    }
   }
   if(reason)throw Error(reason);
  });
  await job.done;
 }
}
async function attach(s,g,wiki,folder,raw){
 const cfg=plan.config(raw??await fs.readFile(path.join(__dirname,'training-startup.json'),'utf8'));
 const c=await new Center(s,g,folder,cfg).init();
 s.center=c;
 const notify=g.notify,forget=g.forgetExtras;
 g.notify=v=>{if(v.phase){
  const p=v.phase;
  c.mark(p.stage,p.done,p.total,p.stage==='Reading'&&p.topic&&Number.isInteger(p.first)?{topic:p.topic,correct:p.first}:null);
 }notify(v);};
 g.forgetExtras=async()=>{await Promise.all([forget?.(),c.clear()]);};
 wiki.center=c;
 return c;
}
module.exports={Center,attach,validState,describe};
