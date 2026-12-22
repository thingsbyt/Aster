'use strict';
// One model turn during a quiet interval. The model can propose data, never
// execute a tool, rate its own work, or see the learner's hidden audit stream.
const R=require('./pip-recipe');
const {local,DAY}=require('./defender-school');
const {readCompletion}=require('./stream');
const cap=24;
const time=x=>R.n(x,0,1e14);
const scoreKeys=['before','after','tests','losses','cost','kept'];
const won=r=>r.kept||r.controls.some(q=>q.kept);
const graded=x=>x.tests===16&&R.n(x.before,0,16)&&R.n(x.after,0,16)&&R.n(x.losses,0,x.before)&&
 R.n(x.cost,0,40)&&typeof x.kept==='boolean'&&(!x.kept||x.after===16&&x.before<=12&&!x.cost&&!x.losses);
const validRow=x=>R.own(x,['at','plan','controls',...scoreKeys])&&time(x.at)&&R.proposal(x.plan)&&graded(x)&&
 Array.isArray(x.controls)&&x.controls.length<=3&&Array.from(x.controls).every((c,i)=>R.own(c,['change',...scoreKeys])&&
  c.change===x.plan.recipe.changes[i]&&graded(c)&&(!c.kept||i===x.controls.length-1))&&
 (x.kept||x.plan.recipe.changes.length===1?x.controls.length===0:x.controls.length===x.plan.recipe.changes.length||x.controls.at(-1)?.kept===true);
const empty=()=>({enabled:false,total:0,kept:0,recent:[],nextAt:0,errors:0,lastError:''});
function valid(d){
 return d===undefined||R.own(d,Object.keys(empty()))&&typeof d.enabled==='boolean'&&R.n(d.total,0,1e9)&&
  R.n(d.kept,0,d.total)&&R.n(d.errors,0,5)&&['','repeat','unavailable','invalid','busy','interrupted'].includes(d.lastError)&&
  time(d.nextAt)&&Array.isArray(d.recent)&&d.recent.length===Math.min(cap,d.total)&&Array.from(d.recent).every(validRow)&&
  d.recent.filter(won).length<=d.kept;
}
function explain(row){
 const {at,plan,before,after,tests,losses,cost,kept}=row;
 const {title,reflection,hypothesis,predicted}=plan;
 const controls=row.controls.map(({change,before,after,tests,kept})=>({question:change,before,after,tests,kept}));
 const reason=!kept&&won(row)?'The full proposal did not qualify. An isolated test earned a specialist for '+row.controls.at(-1).change+'.':kept?'Passed on fresh cases and preserved the ordinary checks.':
  cost||losses?'A previous success regressed.':before>12?'Too little room for a four-case gain.':
  after<16?'The hypothesis fell short on fresh cases.':'No new specialist passed the retention gate.';
 return {at,title,reflection,hypothesis,question:R.question(plan.recipe),predicted,before,after,tests,losses,cost,kept:won(row),fullKept:kept,controls,reason};
}
function gate(c){
 const {s,school:h,cfg}=c,d=c.d.designer,now=h.clock();
 const res=(state,reason,nextAt=0)=>({state,reason,nextAt});
 if(!d?.enabled)return res('off','Let your local model design experiments while Aster is idle.');
 if(c.error||s.lab.error)return res('paused','Training journal unavailable.');
 if(h.closed||h.stopped||!s.policy().learn||!c.g.enabled()||!h.canSeed())return res('paused','Check adaptive learning and the emergency stop.');
 if(!cfg.playground||!cfg.modelProposals)return res('paused','Model proposals disabled.');
 if(!c.cycle.enabled||c.d.discovery?.enabled===false)return res('paused','Resume continuous training to run model experiments.');
 if(!s.lab.self.automatic)return res('paused','Resume idle study to run model experiments.');
 if(!local(s.port.route)||!h.enabled())return res('waiting','Connect a local tool model in this session. Continuous practice can run without one.');
 if(c.designerJob)return c.designerJob.testing?res('testing','Checking the model proposal against fresh examples.'):res('designing','Local model reviewing results and proposing a new experiment.');
 if(s.busy()||c.live||s.current||c.g.current||c.worldJob||c.cycle.writing)return res('waiting','Waiting for the current task or lesson.');
 const spent=s.lab.self.attempts.filter(x=>x>now-DAY).length;
 if(c.limit!=null&&spent>=c.limit||cfg.schedule.explorations!=null&&spent>=cfg.schedule.explorations)return res('paused','Daily model practice limit reached.');
 if(c.d.queue.length)return res('waiting','Your queued lessons go first.');
 const nextAt=Math.max(h.since+h.idle,h.after,d.nextAt);
 if(nextAt>now){
  if(d.lastError&&d.nextAt>now)return res('retry',({
   invalid:'The proposal failed validation. Retrying after a break.',repeat:'The model repeated a recent experiment. Requesting a different one after a break.',
   busy:'The server was busy. Waiting for a free slot.',unavailable:'The local model did not finish. Retrying after a break.',
   interrupted:'The trial was interrupted. No learning credit.'
  })[d.lastError],nextAt);
  return now<h.since+h.idle?res('waiting','Waiting for quiet time. Your work takes priority.',nextAt):res('cooling','Resting between model lessons. Local practice continues.',nextAt);
 }
 return res('ready','Waiting for the idle scheduler to check model capacity.',nextAt);
}
function snapshot(c){
 const d=c.d.designer||empty();
 return {enabled:d.enabled,...gate(c),total:d.total,kept:d.kept,
  variety:new Set(d.recent.map(x=>R.code(x.plan.recipe))).size,recent:d.recent.map(explain)};
}
async function set(c,on){
 if(typeof on!=='boolean')throw Error('Choose whether the local model may propose experiments.');
 if(on){
  if(!c.cfg.modelProposals||!c.cfg.playground||c.cycle.gate())throw Error('Enable local training first.');
  if(!c.s.lab.self.automatic)await c.school.configure(true);
  await c.cycle.set(true);
 }else cancel(c);
 const prev=c.d.designer||empty();
 if(prev.enabled!==on){
  c.d.designer={...prev,enabled:on};
  try{await c.save();}catch(e){c.d.designer={...prev,enabled:false};throw e;}
 }
 if(!on)await c.designerJob?.done;
 c.send();
}
function cancel(c){
 const job=c.designerJob;
 if(job){job.ab.abort();if(job.testing)c.fieldStop?.();}
}
function evidence(c){
 const d=c.d.designer,b=c.d.discovery;
 // Exclude freeform model text, private examples and all host data from
 // future prompts. Only generated operation names and scores travel back.
 return {
  leastTried:Object.keys(R.transforms).map((op,index)=>{
   const count=d.recent.filter(x=>x.plan.recipe.changes.includes(op)).length;
   const last=d.recent.findIndex(x=>x.plan.recipe.changes.includes(op));
   return {op,count,last:last<0?cap:last,tie:(index+d.total+d.errors)%Object.keys(R.transforms).length};
  }).sort((a,b)=>a.count-b.count||b.last-a.last||a.tie-b.tie).slice(0,5).map(x=>x.op),
  recentExperiments:d.recent.slice(0,8).map(({plan,before,after,tests,losses,cost,kept,controls})=>({
   ...plan.recipe,predicted:plan.predicted,before,after,tests,losses,ordinaryRegressions:cost,kept,isolated:controls.map(({change,before,after,kept})=>({change,before,after,kept}))
  })),
  recentIndependentPractice:(b?.explore?.recent||[]).filter(x=>x.source!=='model').slice(0,5).map(({gene,inverse,before,after,kept})=>({
   changes:[...gene].map(k=>Object.keys(R.transforms).find(t=>R.transforms[t]===k)),inverse,before,after,kept
  })),
  previousAttempt:d.lastError||'ok',round:d.total+1
 };
}
async function request(c,route,signal){
 const messages=[{role:'system',content:R.system},{role:'user',content:JSON.stringify(evidence(c))}];
 const res=await c.s.port.fetch(route.endpoint+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},signal,redirect:'error',
  body:JSON.stringify({model:route.model,messages,stream:true,temperature:.75,reasoning_effort:'none',max_tokens:480,response_format:{type:'json_object'}})});
 if(!res.ok)throw Error('unavailable');
 let size=0;
 const count=t=>{size+=typeof t==='string'?t.length:1;if(size>8192)throw Error('invalid');};
 const msg=await readCompletion(res,count,count,count);signal.throwIfAborted();
 if(msg.tool_calls?.length||msg.finish_reason==='length'||typeof msg.content!=='string'||msg.content.length>1800)throw Error('invalid');
 let plan;
 try{plan=JSON.parse(msg.content);}catch{throw Error('invalid');}
 if(!R.proposal(plan))throw Error('invalid');
 const recent=c.d.designer.recent;
 if(recent.some(x=>R.code(x.plan.recipe)===R.code(plan.recipe))||
   recent.slice(0,3).some(x=>R.gene(x.plan.recipe)===R.gene(plan.recipe)&&x.plan.recipe.inverse===plan.recipe.inverse))throw Error('repeat');
 return plan;
}
function record(d,plan,explore,prior,now,nextAt){
 const tested=explore.round-(prior?.round||0);
 if(tested<1||tested>4)throw Error('invalid');
 const [last,...rest]=explore.recent.slice(0,tested).reverse();
 const controls=rest.map(({source,gene,inverse,before,after,tests,losses,cost,kept},i)=>{
  const change=plan.recipe.changes[i];
  if(source!=='model'||gene!==R.transforms[change]||inverse!==plan.recipe.inverse)throw Error('invalid');
  return {change,before,after,tests,losses,cost,kept};
 });
 if(!R.proposal(plan)||last.source!=='model'||R.gene(plan.recipe)!==last.gene||plan.recipe.inverse!==last.inverse)throw Error('invalid');
 const {before,after,tests,losses,cost,kept}=last;
 const item={at:now,plan,controls,before,after,tests,losses,cost,kept};
 if(!validRow(item))throw Error('invalid');
 return {...d,total:d.total+1,kept:d.kept+Number(won(item)),recent:[item,...d.recent].slice(0,cap),nextAt,errors:0,lastError:''};
}
async function run(c,practice){
 if(gate(c).state!=='ready')return false;
 const {s,school:h}=c,route=s.port.route,epoch=c.epoch,version=h.version,d=c.d.designer,cycle=c.d.cycle;
 const job={mode:'center',auto:true,ab:new AbortController(),status:{mode:'center',auto:true,done:0,total:1}};
 const {signal}=job.ab,delay=c.cfg.schedule.cooldownSeconds*1000;
 const ok=()=>!signal.aborted&&epoch===c.epoch&&h.version===version&&c.d.designer===d&&d.enabled&&
  c.d.cycle===cycle&&cycle.enabled&&s.lab.self.automatic&&!s.lab.error&&!s.busy()&&!h.closed&&!h.stopped&&
  c.g.enabled()&&s.policy().learn&&h.canSeed()&&h.enabled()&&s.port.route===route&&local(route)&&!c.error;
 const check=()=>{if(!ok()||s.current!==job)throw Error('interrupted');};
 s.current=job;c.designerJob=job;
 const timeout=setTimeout(()=>job.ab.abort(),h.deadline);
 job.done=Promise.resolve().then(async()=>{
  let spent=false;
  try{
   const sample=await h.probe(route);check();
   if(!sample?.free)throw Error('busy');
   const now=h.clock();
   s.lab.self.attempts=s.lab.self.attempts.filter(x=>x>now-DAY).concat(now).slice(-2880);
   s.lab.save();spent=true;await s.lab.pending;check();
   const plan=await request(c,route,signal);check();
   // Atomically hand off the lease to the standard, cancellable practice
   // worker. Both the report and the learned bank share one journal write.
   job.testing=true;s.current=null;
   const nextAt=h.clock()+2*delay;
   if(!await practice(c,true,cycle,{plan,d,ok,nextAt}))throw Error('interrupted');
   h.defer('Resting between model lessons',delay);
  }catch(e){
   if(c.epoch===epoch&&d===c.d.designer&&version===h.version&&!h.closed&&!h.stopped&&!c.error&&!s.lab.error){
    const why=signal.aborted?'interrupted':['invalid','repeat','busy','interrupted'].includes(e.message)?e.message:'unavailable';
    const errors=why==='busy'?d.errors:Math.min(d.errors+1,5);
    const backoff=why==='busy'?30000:Math.min(1800000,delay*2**Math.max(0,errors-1));
    c.d.designer={...d,errors,lastError:why,nextAt:h.clock()+backoff};
    if(spent)h.defer('Waiting after a model experiment',delay);
    await c.save();
   }
  }finally{
   clearTimeout(timeout);
   if(s.current===job)s.current=null;
   if(c.designerJob===job)c.designerJob=null;
   c.send();s.send('genesis-idle',true);s.send('education',h.info());
  }
 });
 c.send();await job.done;return true;
}
module.exports={run,gate,valid,snapshot,cancel,set,record,evidence};
