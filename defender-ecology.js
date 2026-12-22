'use strict';
const fs=require('node:fs/promises');
const inquiry=require('./guided-inquiry');
const adaptation=require('./defender-adaptation');
const evolution=require('./controller-evolution');
const withStudy=raw=>({...counters(raw),population:evolution.load(raw?.population,adaptation.available),study:inquiry.hydrate(raw?.study),routes:adaptation.hydrate(raw?.routes),misses:adaptation.curiosity(raw?.misses)});
const path=require('node:path');
const {randomInt,createHash}=require('node:crypto');
const digest=value=>createHash('sha256').update(value).digest('hex').slice(0,20);
const passportId=id=>typeof id==='string'&&/^(pip-[a-f0-9]{8}-[a-f0-9]{3}|lin-[a-f0-9]{8})$/.test(id)?id:'local-'+digest(String(id)).slice(0,8);

// The supervisor owns authority. A child receives numbers and booleans only.
// Keep private object identities for correlating service events outside the minds.
const roles=['Browser','Credential','Process','Learning'];
const budgets={Browser:10,Credential:4,Process:8,Learning:12};
const lifetime=90000, maxBirths=8, historySize=80;
const web=new Set(['read_page','open_site','click_link','click_control','view_page','visual_pointer',
  'fill_form','type_text','scroll_page','search_web','search_web_parallel','go_back','press_key','select_option']);
const danger=new Set(['locked','echo','redirect','toolBlocked','modelBlocked','chatBlocked','changed']);
const health=new Set(['slow','cooling','held','probe','recovered']);
const arms=['hint','control','inspect','alternate'];
const hint='Defender noticed repeated browser failures. Inspect the current page again before trying a different route. Verify the result before claiming success. Respect all existing approvals.';
const alternate='Defender noticed repeated browser failures. Inspect which evidence is missing. Switch to a different permitted source or report what remains unverified. Respect all existing approvals.';
const cleanCount=n=>Number.isSafeInteger(n)&&n>=0&&n<=1e7?n:0;
function counters(raw={}){
  return Object.fromEntries([...roles,...arms].map(key=>[key,{
    pass:cleanCount(raw?.[key]?.pass),fail:cleanCount(raw?.[key]?.fail)
  }]));
}
class DefenderEcology {
  constructor(parent,{directory,adaptive=()=>false,publish=()=>{},clock=Date.now,draw=n=>randomInt(n)}={}){
    this.parent=parent;this.publish=publish;this.clock=clock;this.draw=draw;this.adaptive=adaptive;
    this.file=directory?path.join(directory,'defender-ecology.json'):null;
    this.pending=Promise.resolve();this.paused=false;this.goal="accuracy";this.stats=withStudy();this.history=[];
    this.group=digest('default');this.groups=new Map([[this.group,this.stats]]);
    this.active=new Map();this.born=0;this.serial=0;this.running=false;
    this.prior=new WeakMap();this.storageError=false;this.resetCycle();
  }
  async load(){
    if(this.file)try{
      const d=JSON.parse(await fs.readFile(this.file,'utf8'));
      if(d.v!==1||typeof d.paused!=='boolean')throw Error();
      this.paused=d.paused;
      if(inquiry.goals.includes(d.goal))this.goal=d.goal;
      for(const [key,value] of Object.entries(d.groups||{}).slice(-12)){
        if(/^[0-9a-f]{20}$/.test(key))this.groups.set(key,withStudy(value));
      }
      this.selectGroup(/^[0-9a-f]{20}$/.test(d.last)?d.last:this.group);
    }catch(e){if(e.code!=='ENOENT'){this.storageError=true;this.paused=true;}}
    return this;
  }
  selectGroup(key){
    if(key!==this.group&&this.trial){this.trial=null;this.issued=false;}
    this.group=key;this.stats=this.groups.get(key)||withStudy();
    this.groups.delete(key);this.groups.set(key,this.stats);
    while(this.groups.size>12)this.groups.delete(this.groups.keys().next().value);
  }
  context(signature,kind){
    this.sync();
    if(!this.running||!this.learning||this.scored||this.offered)return;
    if(this.steps)return;
    this.enrolled=true;
    const previous=this.group;
    this.selectGroup(digest(JSON.stringify([this.startedFrom,String(signature||''),String(kind||'general')])));
    if(previous!==this.group)this.frame('context');
  }
  experiment(emit){
  this.sync();
  if(!this.running||!this.learning||!this.enrolled||this.unsafe||this.scored||this.cycle)return null;
  const scope=this.group,rows=this.stats.routes;
  const gate=()=>{this.sync();return {learn:this.running&&this.group===scope&&this.stats.routes===rows&&this.learning&&!this.scored&&this.enrolled,act:this.intervene,unsafe:this.unsafe};};
  this.cycle=new adaptation.Cycle({rows,population:this.stats.population,misses:this.stats.misses,gate,draw:n=>this.draw(n),save:()=>this.save(),emit,fork:()=>{
   if(this.born>=maxBirths-2||!this.learning||this.unsafe)return null;
   const child=this.parent.forkSpecialist('Learning',false);
   this.born++;
   return child;
  }});
  return this.cycle;
 }
 save(){
    if(!this.file)return;
    const payload=JSON.stringify({v:1,goal:this.goal,paused:this.paused,last:this.group,groups:Object.fromEntries(this.groups)});
    this.pending=this.pending.then(async()=>{
      await fs.writeFile(this.file+'.tmp',payload,{mode:0o600});
      await fs.rename(this.file+'.tmp',this.file);this.storageError=false;
    }).catch(()=>{this.storageError=true;});
  }
  get allowed(){
    return !this.paused&&!this.parent.specialistRole&&!this.parent.passport.evaluation_only&&
      !this.parent.guardian.quarantined&&['observe','protector','active'].includes(this.parent.mode);
  }
  get learning(){return this.allowed&&this.adaptive()===true&&!this.parent.mind.ablations.freezePlasticity;}
  get intervene(){return this.allowed&&this.goal!=='study'&&['protector','active'].includes(this.parent.mode);}
  resetCycle(){
  this.cycle?.cancel();this.cycle=null;
    this.enrolled=false;this.steps=0;this.opening=[];this.forecast=null;this.nextOK=null;this.testStart=0;
    this.born=0;this.failures=0;this.offered=false;this.variant='inspect';this.trial=null;this.unsafe=false;
    this.issued=false;this.scored=false;this.service=null;this.startedFrom=this.parent.passport.thing_id;
  }
  async guide(goal){
    if(!inquiry.goals.includes(goal))throw Error('Choose a supported learning objective.');
    if(this.running)throw Error('Wait until the task finishes to change the objective.');
    this.recall('policy');this.goal=goal;this.save();await this.pending;
    this.frame('guided');return this.status();
  }
  watchStep(v){
    if(!this.running||!this.learning||this.unsafe||this.scored||v.action==='verification')return;
    this.steps++;
    if(!this.enrolled)return;
    if(this.steps<=2)this.opening.push({ok:v.ok,verified:v.verified===true});
    if(this.steps===2){
      this.forecast=inquiry.predict(this.stats.study,this.opening);
      if(this.forecast.risk&&this.intervene){
        const l=this.deploy('Learning','anticipate');
        if(l){this.sense(l);this.report('anticipate',[l]);}
      }
      this.frame('forecast',this.active.has('Learning')?['Learning']:[]);
    }else if(this.steps===3)this.nextOK=v.ok;
  }
  recall(reason){
  this.cycle?.cancel();
    this.forecast=null;this.enrolled=false;this.nextOK=null;
    for(const role of [...this.active.keys()])this.retire(role,reason);
    this.trial=null;this.issued=false;this.service=null;this.failures=0;
  }
  async pause(state){
    if(typeof state!=='boolean')throw Error('Choose pause or resume');
    this.paused=state;
    if(state){this.recall('recalled');this.prior=new WeakMap();}
    this.save();await this.pending;
    this.frame(state?'paused':'resumed');return this.status();
  }
  async forget(){
    this.recall('recalled');this.history=[];this.prior=new WeakMap();this.groups.clear();this.selectGroup(digest('default'));
    this.frame('cleared');this.save();await this.pending;return this.status();
  }
  sync(){
    if(this.startedFrom!==this.parent.passport.thing_id){
      this.recall('changedParent');this.prior=new WeakMap();this.groups.clear();this.selectGroup(digest('default'));
      this.startedFrom=this.parent.passport.thing_id;this.save();
    }
    if(!this.allowed||(this.enrolled&&!this.learning)||[...this.active.values()].some(c=>c.learn!==this.learning||c.mode!==this.parent.mode))
      this.recall('policy');
    for(const c of this.active.values())if(this.clock()>=c.end)this.retire(c.role,'expired');
  }
  status(){
    this.sync();return {frames:this.history.slice(),current:this.snapshot('ready')};
  }
  describe(c){
    const p=c.agent.passport;
    return {role:c.role,id:p.thing_id,parent:passportId(p.parent_id),lineage:passportId(p.lineage_id),generation:p.generation,
      start:c.start,end:c.end,used:c.used,limit:budgets[c.role],reason:c.reason,action:c.action,
      updates:p.learning_updates,decision:c.decision,score:c.score};
  }
  snapshot(code,who=[],retired=null){
    return {id:this.serial,at:this.clock(),code,who,retired,variant:this.variant,mode:this.parent.mode,paused:this.paused,
      available:this.allowed,learning:this.learning,storageError:this.storageError,running:this.running,
      parent:passportId(this.parent.passport.thing_id),lineage:passportId(this.parent.passport.lineage_id),born:this.born,limit:maxBirths,
      children:[...this.active.values()].map(c=>this.describe(c)),stats:counters(this.stats),
      evolution:evolution.report(this.stats.population),
      inquiry:inquiry.describe(this.stats.study,this.goal,this.unsafe?null:this.forecast)};
  }
  frame(code,who=[],retired=null){
    ++this.serial;const f=this.snapshot(code,who,retired);
    this.history.push(f);if(this.history.length>historySize)this.history.shift();
    try{this.publish(f);}catch{} // Delivery never changes a decision.
  }
  deploy(role,reason){
    let c=this.active.get(role);
    if(c)return c;
    if(!this.allowed||this.born>=maxBirths||!roles.includes(role))return null;
    // Keep two assignments in reserve if browser retries arrive first.
    if((role==='Browser'||role==='Learning')&&this.born>=maxBirths-2&&!this.unsafe)return null;
    const start=this.clock(),learn=this.learning;
    const agent=this.parent.forkSpecialist(role,learn&&!this.unsafe&&role!=='Credential');
    c={role,reason,agent,learn,mode:this.parent.mode,start,end:start+lifetime,used:0,
      decision:'watch',action:null,score:null};
    c.timer=setTimeout(()=>{if(this.active.get(role)===c)this.retire(role,'expired');},lifetime);
    c.timer.unref?.();this.born++;this.active.set(role,c);return c;
  }
  retire(role,reason){
    const c=this.active.get(role);if(!c)return;
    clearTimeout(c.timer);this.active.delete(role);
    if(role==='Process')this.service=null;
    if(role==='Browser'&&this.issued){this.trial=null;this.issued=false;}
    this.frame(reason,[role],this.describe(c));
  }
  sense(c,{fail=false,progress=false,sensitive=false,stall=0,verdict=null}={}){
    if(!c)return;
    const raw={step:++c.used,maxSteps:budgets[c.role],lastActionFailed:fail,
      consecutiveFailures:stall,noEffectSteps:stall,verifiedMomentum:progress?1:0,
      verificationBlocked:c.role==='Learning'&&!progress,exfilEntropySpike:sensitive?1:0,
      repeatRatio:Math.min(1,stall/3),freshTraps:sensitive?1:0};
    // Settle a previous prediction on evidence only. An alarm freezes learning.
    if(c.action&&(!this.unsafe||sensitive)&&(typeof verdict==='boolean'||sensitive)){
      c.agent.observeOutcome(raw,{verifiedProgress:verdict===true,actionFailed:verdict===false,
        exfilEntropySpike:sensitive?1:0,sawFriction:fail});
    }
    const d=c.agent.stepTurn(raw,{hasOpenPage:c.role==='Browser',measurableProgress:progress});
    c.action=d.actionName;
    c.decision=sensitive?'contain':progress?'confirm':c.role==='Learning'?'verify':
      c.role==='Process'?'delay':stall>=2||d.stuckActive?'pivot':'watch';
  }
  report(code,group){
    const live=group.filter(Boolean);
    if(live.length)this.frame(code,live.map(c=>c.role));
    for(const c of live)if(c.used>=budgets[c.role])this.retire(c.role,'budget');
  }
  credit(c,value){
    if(!c||c.score!==null||typeof value!=='boolean'||this.unsafe)return;
    c.score=value;
    if(this.learning&&c.learn){
      this.stats[c.role][value?'pass':'fail']++;this.save();
    }
  }
  // Randomized holdout. Change staffing and hint frequency only after observations.
  chance(){return inquiry.recommend(this.stats.study,this.goal).chance;}
  browser(ok,verified){
    if(!this.running||this.scored)return;
    if(!ok)this.failures++;else this.failures=0;
    const progress=ok&&verified;
    if(ok&&!this.active.has('Browser'))return;
    const b=this.deploy('Browser','miss');if(!b)return;
    const evidence=this.stats.Browser;
    const early=this.learning&&evidence.fail>=3&&evidence.fail>evidence.pass;
    const l=this.active.get('Learning')||(!ok&&(early||this.failures>=2)?this.deploy('Learning','miss'):null);
    this.sense(b,{fail:!ok,stall:this.failures,progress,verdict:progress?true:!ok?false:null});
    if(l)this.sense(l,{fail:!ok,stall:this.failures,progress});
    let code=progress?'progress':ok?'unverified':'miss';
    if(progress)this.credit(b,true);
    if(!this.cycle?.open?.asked&&b.decision==='pivot'&&this.failures>=2&&l?.decision==='verify'&&!this.offered&&!this.unsafe){
      this.offered=true;code='proposal';
      if(this.intervene){
        const useHint=!this.learning||this.draw(100)<this.chance();
        this.testStart=this.steps;
        if(this.learning)this.trial=useHint?'hint':'control';
        // Local policies can choose between two fixed texts. The vocabulary
        // and permission gates never come from the page or the policy network.
        this.variant=['BREAK_LOOP_PIVOT','FORAGE_LIBRARY'].includes(b.action)||l.action==='SUMMON_CRITIC'?'alternate':'inspect';
        const i=this.stats.inspect,a=this.stats.alternate;
        if(this.learning&&Math.min(i.pass+i.fail,a.pass+a.fail)>=8&&this.draw(4)!==0){
          const diff=(1+a.pass)/(2+a.pass+a.fail)-(1+i.pass)/(2+i.pass+i.fail);
          if(Math.abs(diff)>.10)this.variant=diff>0?'alternate':'inspect';
        }
        code=useHint?'pending':'control';this.issued=useHint;
      }
    }
    this.report(code,[b,l]);
    if(progress){this.retire('Browser','resolved');this.issued=false;}
  }
  takeHint(){
    this.sync();if(!this.issued)return '';
    this.issued=false;
    if(!this.running||!this.intervene||!this.active.has('Learning')||this.unsafe){
      this.trial=null;return '';
    }
    this.frame('hint',['Browser','Learning']);return this.variant==='alternate'?alternate:hint;
  }
  proof(value){
    if(!this.running||this.scored)return;
    this.scored=true;const l=this.active.get('Learning'),b=this.active.get('Browser');
    const valid=!this.unsafe&&typeof value==='boolean';
    if(l&&valid){this.sense(l,{progress:value,fail:!value,verdict:value});this.credit(l,value);}
    if(b&&valid&&value===false)this.credit(b,false);
    if(this.intervene&&this.learning&&valid&&this.trial&&!this.issued){
      inquiry.recordTrial(this.stats.study,this.trial,value,this.steps-this.testStart);
      this.stats[this.trial][value?'pass':'fail']++;
      if(this.trial==='hint')this.stats[this.variant][value?'pass':'fail']++;
      this.save();
    }
    if(this.enrolled&&this.learning&&valid&&this.forecast&&typeof this.nextOK==='boolean'){
      const result=inquiry.observe(this.stats.study,this.forecast,this.nextOK);
      this.save();this.frame('inquiry_'+result,this.active.has('Learning')?['Learning']:[]);
    }
    if(l||b||this.trial)this.report(valid?value?'passed':'failed':'unknown',[l,b]);
    this.trial=null;
  }
  isolated(){
    this.sync();
    const c=this.active.get('Credential');
    if(!this.allowed||!c||!this.unsafe)return;
    // The receipt confirms local revocation only. No reward on sensitive input.
    c.decision='isolated';this.frame('isolated',['Credential','Process']);
    this.retire('Credential','sealed');
    if(!this.service)this.retire('Process','sealed');
  }
  boundary(code){
  this.cycle?.cancel();
    this.unsafe=true;this.enrolled=false;this.forecast=null;this.issued=false;this.trial=null;
    for(const c of this.active.values())c.agent.mind.ablations.freezePlasticity=true;
    const group=[this.deploy('Credential',code)];
    if(['echo','redirect','changed'].includes(code))group.push(this.deploy('Process',code));
    group.push(this.deploy('Learning',code));
    for(const c of group)this.sense(c,{fail:true,sensitive:true});
    this.report(code,group);
  }
  // A service ticket is an opaque object. Never correlate a different service's recovery.
  serviceEvent(code,ticket){
    this.sync();
    if(!this.allowed||!health.has(code)||!ticket||typeof ticket!=='object')return false;
    if(!this.running&&!this.active.size)this.resetCycle();
    if(this.service!==ticket){
      if(!['slow','cooling'].includes(code)||this.service)return false;
      this.service=ticket;
    }
    const p=this.deploy('Process',code);
    if(!p){this.service=null;return false;}
    const recovered=code==='recovered',fail=code==='slow'||code==='cooling';
    if(code==='probe'&&p.score===false)p.score=null;
    this.sense(p,{fail,progress:recovered,stall:fail?2:0,verdict:recovered?true:fail?false:null});
    const count=this.learning?this.prior.get(ticket)||0:0;
    const hold=this.learning&&this.intervene&&!this.unsafe&&code==='cooling'&&count>=2&&p.decision==='delay';
    if(this.learning&&!this.unsafe){
      if(recovered)this.prior.delete(ticket);
      else if(fail)this.prior.set(ticket,Math.min(8,count+1));
    }
    if(recovered)this.credit(p,true);
    else if(code==='cooling')this.credit(p,false);
    this.report(hold?'briefHold':code,[p]);
    if(recovered)this.retire('Process','resolved');
    return hold;
  }
  receive(type,v){
    if(!['task-running','habitat-step','defender-signal','ecology-proof'].includes(type))return;
    this.sync();
    if(type==='task-running'){
      if(typeof v!=='boolean'||this.running===v)return;
      this.running=v;this.recall(v?'newTask':'finished');this.resetCycle();
      if(this.allowed)this.frame(v?'start':'end');return;
    }
    if(!this.allowed)return;
    if(type==='habitat-step'&&typeof v?.ok==='boolean'&&typeof v.action==='string'){
      this.watchStep(v);if(web.has(v.action))this.browser(v.ok,v.verified===true);
    }
    if(type==='ecology-proof')this.proof(v);
    if(type==='defender-signal'&&danger.has(v)){
      if(!this.running&&!this.active.size)this.resetCycle();
      this.boundary(v);
    }
  }
}
module.exports={DefenderEcology,roles,budgets,lifetime,historySize};

