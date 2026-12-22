'use strict';
// A single task can contribute at most one observation. No arguments, error
// text, targets, replies or generated instructions are part of a learned route.
const evolution=require('./controller-evolution');
const {fisher}=require('./strategy-lab');
const tests={
 evidence:'same source clipped',source:'same page read',preview:'same preview clean',
 interaction:'same interaction changed',python:'same test passed',edit:'same draft changed',
 file:'same file read',shape:'full geometry accepted',layout:'full layout accepted'
};
const labels={
 page:'read the page',article:'read the article',view:'inspect the current view',pdf:'read the PDF',
 draft:'read the draft',find:'locate the target',errors:'inspect errors',state:'measure state',
 files:'check the file listing',read:'read the file',inspect:'inspect the preview',
 decimal:'parse exact numbers',vector:'order named axes',tuple:'unwrap a single vector'
};
// Suggestions are read-only. The solver cannot dispatch these operations.
// Only the normal task controller can request tools under the current policy.
const available={
 evidence:['page','article','pdf','view'],source:['view','article','page'],
 preview:['errors','draft','find','state'],interaction:['state','errors','draft','inspect'],
 python:['read','files','draft','find'],edit:['draft','find'],file:['files'],
 shape:['decimal','vector','tuple'],layout:['decimal','vector','tuple']
};
const count=x=>Number.isSafeInteger(x)&&x>=0&&x<=128?x:0;
const pair=x=>[count(x?.[0]),count(x?.[1])];
const total=a=>a[0]+a[1];
const routeText=path=>path.map(step=>labels[step]).join(' then ');
const okPath=(kind,path)=>Array.isArray(path)&&path.length>0&&path.length<=3&&new Set(path).size===path.length&&path.every(s=>typeof s==='string'&&Object.hasOwn(labels,s)&&available[kind].includes(s));
// Counts are scoped by parent, model and task family. They only break ties
// between safe observations. They never grant authority or promote a route.
function curiosity(raw){
 const out={};
 for(const [kind,steps] of Object.entries(available))for(const step of steps){
  const k=kind+'.'+step;
  if(count(raw?.[k]))out[k]=Math.min(4,count(raw[k]));
 }
 return out;
}
// Retain only aggregate counts and the last comparison at a policy change.
function history(r){
 const h=r?.history;
 if(!h||!['preferred','withdrawn','rest'].includes(h.change))return {};
 return {history:{change:h.change,trial:pair(h.trial),control:pair(h.control),
  offers:count(h.offers),gains:count(h.gains),losses:count(h.losses)}};
}
function transition(r,change,was){
 const prior=r.history;
 r.history={change,trial:[...r.trial],control:[...r.control],offers:prior?.offers||0,
  gains:Math.min(128,(prior?.gains||0)+Number(change==='preferred')),
  losses:Math.min(128,(prior?.losses||0)+Number(was&&change!=='preferred'))};
}
function hydrate(rows){
 if(!Array.isArray(rows))return [];
 const out=[];
 for(const r of rows.slice(-32)){
  if(!r||typeof r.kind!=='string'||!Object.hasOwn(tests,r.kind)||!okPath(r.kind,r.path)||out.some(x=>same(x,r.kind,r.path)))continue;
  out.push({kind:r.kind,path:[...r.path],seen:count(r.seen),trial:pair(r.trial),control:pair(r.control),miss:count(r.miss),cool:Math.min(4,count(r.cool)),...history(r)});
 }
 return out;
}
function same(r,kind,path){return r.kind===kind&&r.path.join('.')===path.join('.');}
function row(rows,kind,path){
 let i=rows.findIndex(r=>same(r,kind,path));
 const r=i<0?{kind,path:path.slice(),seen:0,trial:[0,0],control:[0,0],miss:0,cool:0}:rows.splice(i,1)[0];
 rows.push(r);if(rows.length>32)rows.shift();return r;
}
function promoted(r){
 const a=r.control,b=r.trial;
 return !r.cool&&r.seen>=2&&total(a)>=6&&total(b)>=6&&b[0]/total(b)-a[0]/total(a)>=.20&&
  fisher({passes:a[0],n:total(a)},{passes:b[0],n:total(b)})<=.05;
}
function rate(r){
 // A frequent recovery may just be an easy problem. Rank the *extra*
 // benefit against unaided attempts, leaving room for less tested paths.
 const smoothed=a=>(1+a[0])/(2+total(a));
 return (promoted(r)?2:0)+smoothed(r.trial)-smoothed(r.control)+
  .22/Math.sqrt(1+Math.min(total(r.trial),total(r.control)))+.012*Math.min(6,r.seen)-.035*r.path.length;
}
function record(rows,c,pass){
 // Random assignment is scored as assigned, even when the model ignores
 // a suggestion. Observed paths are separate hypotheses, never trial wins.
 for(const r of rows)if(r.kind===c.kind&&r.cool>0)r.cool--;
 let verdict='';
 if(c.arm){
  const r=row(rows,c.kind,c.proposed),was=promoted(r);
  if(total(r.trial)+total(r.control)>=96)for(const a of [r.trial,r.control])for(let i=0;i<2;i++)a[i]=Math.floor(a[i]/2);
  r[c.arm][pass?0:1]++;
  if(c.arm==='trial')r.miss=pass?0:r.miss+1;
  if(was&&c.arm==='trial'&&c.sent&&r.history)r.history.offers=Math.min(128,r.history.offers+1);
  const noGain=total(r.trial)>=8&&total(r.control)>=8&&
   r.trial[0]*total(r.control)<=r.control[0]*total(r.trial);
  if(r.miss>=2||noGain){
   transition(r,noGain?'rest':'withdrawn',was);
   r.cool=4;r.miss=0;r.trial=[0,0];r.control=[0,0];
   verdict=noGain?'No advantage over usual recovery. Resting this method.':'Two misses. Withheld for the next four comparable cases.';
  }else if(promoted(r)){
   if(!was)transition(r,'preferred',false);
   verdict='Preferred after comparison.';
  }else if(was){transition(r,'withdrawn',true);verdict='Preference withdrawn.';}
  else verdict=[['With guidance',r.trial],['Without guidance',r.control]].map(([label,a])=>label+' - '+(total(a)?a[0]+' of '+total(a)+' passed.':'no tests yet.')).join(' ');
 }
 if(pass&&c.observed&&okPath(c.kind,c.observed)){
  const r=row(rows,c.kind,c.observed);
  r.seen=Math.min(128,r.seen+1);
  if(!verdict)verdict='Observed '+r.seen+' time(s). '+(r.seen>=2?'Eligible for a comparison.':'Awaiting replication.');
 }
 return verdict;
}
function abstain(s){
 return !!(s?.blocked||s?.steered||s?.tainted||s?.denied||s?.aborted);
}
class Cycle{
 constructor({rows,gate,draw,fork,save,emit,misses={},population=null}){
  this.population=population;this.features=0;
  Object.assign(this,{rows,gate,draw,fork,save,emit,misses});
  this.open=null;this.view=null;this.closed=false;this.steps=0;this.forks=0;this.probes=0;
 }
 valid(){
  if(this.closed)return false;
  const policy=this.gate();
  if(!policy.learn||policy.unsafe){this.cancel();return false;}
  return true;
 }
 cancel(){
  if(this.closed)return;
  this.closed=true;this.open=null;
  if(this.view)this.broadcast('Recalled','Discarded the pending experiment. No score.','review');
 }
 broadcast(status,detail,state='pending'){
  this.view={...this.view,status,detail,state};
  this.emit?.(this.snapshot());
 }
 snapshot(){return this.view?structuredClone(this.view):null;}
 // Identical, disposable copies of the local policy operate on different
 // hypotheses. The parent retains the only handles to storage and tools.
 split(jobs,misses){
  const workers=[],outputs=[];
  for(const job of jobs){
   if(this.forks>=3||!this.valid())break;
   const agent=this.fork();if(!agent)break;
   this.forks++;
   const signal={step:1,maxSteps:1,lastActionFailed:true,consecutiveFailures:misses,noEffectSteps:misses,
    repeatRatio:Math.min(1,misses/3),verificationBlocked:job.test,verifiedMomentum:job.support?1:0};
   const guess=agent.stepTurn(signal,{hasOpenPage:false,measurableProgress:false});
   const vote=job.run(!!guess.stuckActive);
   const id=String(agent.passport.thing_id);
   workers.push({name:job.name,id:/^pip-[a-f0-9]{8}-[a-f0-9]{3}$/.test(id)?id:'local',
     generation:agent.passport.generation,detail:vote.detail});
   outputs.push(vote.value);
  }
  if(workers.length)this.view={workers};
  return outputs;
 }
 observe(s){
  if(!this.valid())return '';
  if(abstain(s)){this.cancel();return '';}
  const c=this.open;
  // The same event vocabulary is used for every task. Freeze the pre-failure
  // observations before trying any recovery. Neither labels nor payloads are features.
  if(!c&&s.ok&&s.step){
   const n=Object.keys(labels).indexOf(s.step);
   if(n>=0)this.features|=1<<n;
  }
  if(c&&++this.steps>12&&!c.resolved){c.expired=true;return '';}
  // A different reader proving the same source is itself a recovery.
  // Never attribute an unrelated page or a retry of the failed operation.
  const sameKind=c&&s.kind===c.kind;
  const eligibleStep=c&&(!sameKind||s.scope===c.scope&&s.proved&&s.operation!==c.initial);
  if(eligibleStep&&!c.resolved&&s.step&&s.ok&&available[c.kind].includes(s.step)&&!c.path.includes(s.step)&&c.path.length<3)c.path.push(s.step);
  if(typeof s.kind!=='string'||!Object.hasOwn(tests,s.kind)||s.scope==null)return '';
  if(!c){
   if(!s.failed)return '';
   this.open={kind:s.kind,scope:s.scope,initial:s.operation,misses:0,path:[],resolved:false,
    context:this.features|(+!!s.empty<<16)|(+!!s.regressed<<17)|(+!!s.ok<<18)};
  }
  const item=this.open;
  if(s.kind!==item.kind||s.scope!==item.scope)return '';
  if(s.proved&&!s.failed){
   if(!item.resolved){
    item.resolved=true;item.observed=item.path.slice();
    if(this.view)this.broadcast('Recheck passed',tests[item.kind]+'. Waiting for the final task checks.');
   }
   return '';
  }
  if(!s.failed)return '';
  if(item.resolved){item.regression=true;item.resolved=false;item.path=[];item.observed=null;}
  item.misses++;
  if(this.population&&!item.asked&&!item.assignment&&this.gate().act){
   const alphabet=available[item.kind];
   const choice=evolution.select(this.population[item.kind],item.context,this.draw,
    [item.initial,...item.path].map(x=>alphabet.indexOf(x)));
   if(choice){
    item.assignment=choice;item.asked=true;
    if(choice.arm==='baseline'){
      item.arm='control';
      this.broadcast('Independent comparison','No optional guidance on this attempt.');
      return '';
    }
    const path=[...choice.plan].map(i=>alphabet[+i]);
    if(!okPath(item.kind,path)){this.cancel();return '';}
    item.arm='adaptive';
    const detail=routeText(path)+'. Recheck the original outcome.';
    this.broadcast(choice.depth?'Learned coordination / depth '+choice.depth:'Testing a new combination',detail);
    return 'An optional recovery based on past observations, only if still permitted and useful. '+detail+' Keep the user constraints. Never repeat an uncertain action.';
   }
  }
  const pool=this.rows.filter(r=>r.kind===item.kind&&!r.cool&&r.seen>=2&&r.path[0]!==item.initial).sort((a,b)=>rate(b)-rate(a));
  if(item.asked||(!pool.length&&item.misses<2&&!s.regressed&&!s.empty))return '';
  item.asked=true;
  const tried=item.path.slice();
  const resting=new Set(this.rows.filter(r=>r.kind===item.kind&&r.cool&&r.path.length===1).map(r=>r.path[0]));
  const candidates=available[item.kind].filter(p=>!tried.includes(p)&&p!==s.operation&&!resting.has(p));
  const jobs=[
   {name:'Recall',support:!!pool.length,run:()=>({value:pool[0],detail:pool.length?routeText(pool[0].path)+' preceded '+pool[0].seen+' verified recoveries.':'No replicated recovery here.'})},
   {name:'Explore',test:true,run:stuck=>{
    const options=stuck?candidates.slice().reverse():candidates.slice();
    const cost=p=>this.misses[item.kind+'.'+p]||0;
    const p=options.sort((a,b)=>cost(a)-cost(b))[0];
    return {value:p,detail:p?'Untested option - '+labels[p]+'.':'Every permitted probe has been tried.'};
   }}
  ];
  if(pool.length||s.regressed)jobs.push({name:'Challenge',test:true,run:()=>{
   const veto=pool.length&&pool[0].path.every(p=>tried.includes(p));
   return {value:!!veto,detail:veto?'Already tried here. Reject repetition.':'Require proof - '+tests[item.kind]+'.'};
  }});
  const [learned,probe,veto]=this.split(jobs,item.misses);
  if(!this.view)return '';
  const act=this.gate().act;
  const selected=!veto&&learned&&this.view.workers.length===jobs.length?learned:null;
  if(selected&&act){
   item.proposed=selected.path.slice();
   item.arm=this.draw(100)<(promoted(selected)?80:50)?'trial':'control';
  }
  const choice=item.arm==='trial'?item.proposed:probe?[probe]:[];
  const canOffer=act&&item.arm!=='control'&&choice.length>0&&this.view.workers.length===jobs.length;
  const status=!act?'Observing':item.arm==='control'?'Baseline':!canOffer?'No new probe':item.arm==='trial'?(promoted(selected)?'Preferred route':'Testing route'):'New hypothesis';
  if(canOffer&&!item.arm)item.explore=probe;
  const skipped=candidates.filter(p=>p!==probe&&this.misses[item.kind+'.'+p]>0);
  this.view.reason=(s.regressed?'An earlier check regressed. ':item.misses>1?'The same check failed again. ':'A familiar check failed. ')+
   (pool.length?'A recovery worked '+pool[0].seen+' times. Testing whether guidance helps.':
    skipped.length&&canOffer?'A previous check did not resolve it. Trying a different observation.':'No repeated success yet. Looking for another way to verify.');
  this.view.attempts=item.misses;
  this.view.question=tests[item.kind];
  const detail=(canOffer?routeText(choice)+'. ':'')+'Check again for proof - '+tests[item.kind]+'.';
  this.broadcast(status,detail);
  return canOffer?'Director recovery hypothesis. If already permitted, '+routeText(choice)+'. Change one assumption and check the original failure again. Evidence needed - '+tests[item.kind]+'. No repeat of blocked or declined actions.':'';
 }
 finish(proof){
  if(!this.valid())return;
  const c=this.open;this.closed=true;this.open=null;
  if(!c)return;
  if(typeof proof!=='boolean'||c.expired||c.arm&&!this.gate().act){
   if(this.view)this.broadcast('No score','The observation was incomplete or ineligible.','review');
   return;
  }
  const pass=proof&&c.resolved&&!c.regression;
  const cooling=this.rows.some(r=>r.kind===c.kind&&r.cool>0);
  let result=c.assignment?'':record(this.rows,c,pass);
  if(this.population&&available[c.kind]?.length>=2){
   const alphabet=available[c.kind],attempt=c.observed||c.path;
   const scored=evolution.outcome(this.population[c.kind],c.assignment,pass);
   if(okPath(c.kind,attempt)){
    const pop=this.population[c.kind]??=evolution.clean(null,alphabet.length);
    const plan=attempt.map(x=>alphabet.indexOf(x)).join('');
    const resultNote=evolution.observe(pop,c.context,plan,pass,c.sent?c.assignment:null,alphabet.length);
    if(resultNote)result=resultNote;
    this.save();
   }else if(scored)this.save();
  }
  // Only count a suggested observation actually made. A failed overall
  // delivery cannot discredit a successful local recheck.
  const probed=c.explore&&c.path.includes(c.explore)&&this.gate().act;
  if(probed){
   const k=c.kind+'.'+c.explore;
   if(pass)delete this.misses[k];
   else if(!c.resolved){
    this.misses[k]=Math.min(4,(this.misses[k]||0)+1);
    result='This observation did not resolve the check. Prefer a less tried option next time.';
   }
  }
  if(result||cooling||probed)this.save();
  if(this.view||result)this.broadcast(pass?'Verified recovery':'Unresolved',result||'No recovery credited.',pass?'seen':'review');
 }
}
module.exports={features:[...Object.keys(labels),'reserved14','reserved15','empty','regressed','success'],Cycle,curiosity,hydrate,promoted,tests,available,routeText};
