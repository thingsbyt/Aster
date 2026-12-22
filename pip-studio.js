'use strict';
// A single run joins desk state, permission-checked tools, and local outcome
// memory. No model text is treated as proof or copied to the outcome ledger.
const {OutcomeLearner}=require('./pip-outcomes');
const {routeSkills,catalog}=require('./pip-skills');
const {contract}=require('./genesis-project');
const {buildRequest}=require('./defender-commitment');

const families=['build','research','analysis','browse','general','team'];
const reasons=['none','unknown','unverified','missing','stalled','error','timeout','limit','blocked','permission','approval','privacy','payment','manual','cancelled','stopped','unavailable'];
const strategies=['inspect','change','verify','resume'];
const codes=['team','partial','planning','output','budget','page_read','draft_read','preview_check','answer','loop','delivery','plan','empty','cut','preview','tool','evidence','visual','browser'];
const statuses=['completed','incomplete','failed','stopped'];
const errors=new Map([['Permission denied','permission'],['Timed out','timeout'],['Target not found','missing'],['Cancelled','cancelled'],['Human verification required','manual'],['Blocked','blocked'],['Connection failed','unavailable']]);
const count=n=>Number.isSafeInteger(n)&&n>0?Math.min(n,1000000):0;
const pick=(xs,x,fallback)=>xs.includes(x)?x:fallback;
function family(goal,team,build){
 if(team)return 'team';
 if(build||buildRequest(goal))return 'build';
 if(/\b(research|sources?|cite|references?|investigate|evidence|articles?)\b/i.test(goal))return 'research';
 if(/\b(?:https?:|browse|website|visit|search|online|shop|booking|web)\b/i.test(goal))return 'browse';
 if(/\b(analy[sz]\w*|review|calculate|summari[sz]\w*|compare|audit|data)\b/i.test(goal))return 'analysis';
 return 'general';
}
function project(data){
 const view={code:pick(codes,data?.code,''),family:pick(families,data?.family,'general'),verified:data?.verified===true,reason:pick(reasons,data?.reason,'unknown'),
  advised:data?.advised===true,skills:count(data?.skills),strategy:pick(strategies,data?.strategy,''),team:data?.team===true};
 for(const key of ['actions','errors','checks','passed','recoveries','reviews','slots'])view[key]=count(data?.[key]);
 return view;
}
class PipStudio{
 constructor(options){
  this.learner=options.learner||new OutcomeLearner(options);
  this.screen=options.screen;this.current=null;
 }
 async load(){await this.learner.load();return this}
 async forget(){if(this.current)this.current.ticket=null;await this.learner.forget()}
 begin({id,goal='',skills=[],slots,hasDraft,team,build,pins,assist=true,eligible=true}){
  const category=family(goal,team,build),started=Date.now();
  const {ticket,advice}=this.learner.begin({family:category,slots,hasDraft,eligible});
  let routed=assist?routeSkills({goal,skills,pins,screen:this.screen,auto:!!ticket&&this.learner.summary().active}):{text:'',ids:[]};
  const workflow=!team&&!pins?.length&&routed.ids.length===1?this.learner.workflow?.(ticket,routed.text)||0:0;
  if(workflow<0)routed={text:'',ids:[]};
  const data=project({family:category,slots,reason:'none',skills:routed.ids.length,advised:assist&&!!advice,team});
  const used=new Set();
  let lastError='',done=null,read=null,sent=false;
  const run=this.current={id,data,ticket,advice:assist?advice:'',skills:routed.text,
   recovery:(reader,mode)=>!!assist&&this.current===run&&!done&&this.learner.recovery(run.ticket,reader,mode),
   action:(ok,verified,error)=>{
    if(this.current!==run||done)return;
    data.actions++;
    if(!ok){data.errors++;lastError=errors.get(error)||'error'}
    if(typeof verified==='boolean'){
     data.checks++;
     if(ok&&verified)data.passed++;
    }
   },
   reflect:sample=>{
    if(this.current!==run||done||!sample)return;
    if(sample.kind==='advised'&&sample.code==='workflow'){sent=true;return;}
    if(sample.kind==='retrieval'){
     // Only one switch can count per run. Preserve the learned intervention
     // over a later model-driven switch, and otherwise retain a miss.
     if(!read||sample.early===true||!read.early&&!sample.ok)
      read={from:sample.from,ok:sample.ok,mode:sample.mode,early:sample.early===true};
     return;
    }
    if(sample.kind==='review')data.reviews++;
    if(sample.kind==='recovery'){data.recoveries++;if(sample.code==='team')data.team=true}
    if(strategies.includes(sample.strategy)){
     data.strategy=sample.strategy;if(sample.kind==='recovery')used.add(sample.strategy);
    }
    if(sample.kind==='blocked'||sample.kind==='recovery'||sample.kind==='review')data.code=pick(codes,sample.code,'');
    if(sample.kind==='blocked')data.reason=pick(reasons,sample.reason,'blocked');
   },
   trace:(trace,teamResult=false)=>{
    if(this.current!==run||done)return;
    if(trace?.pipExcluded)eligible=false;
    const pass=count(trace?.verifications?.passed),fail=count(trace?.verifications?.failed);
    data.passed=Math.max(data.passed,pass);
    data.checks=Math.max(data.checks,pass+fail);
    data.team||=teamResult;
    // Outcome policy can compare a worksheet or Python fact against the
    // final answer even when no individual tool emitted a verification flag.
    if(!teamResult&&trace?.status==='completed'&&trace.pipVerified===true&&!data.passed){
     data.passed=1;data.checks++;
    }
    // team-desktop returns completed only after an isolated preview and save.
    data.verified=trace?.status==='completed'&&data.passed>0&&(teamResult||trace?.pipVerified===true);
   },
   finish:(status,failure,cancelled=false)=>{
    if(done)return done;
    if(this.current===run)this.current=null;
    if(status==='stopped'&&!cancelled&&data.reason!=='none')status='incomplete';
    if(status==='stopped'){data.reason='stopped';data.code='';}
    else if(status!=='completed'&&data.reason==='none')
     data.reason=errors.get(failure)||lastError||(status==='paused_for_review'?'approval':status==='failed'?'error':'unverified');
    if(status!=='completed'||data.reason!=='none')data.verified=false;
    if(!data.verified&&data.reason==='none')data.reason='unverified';
    let skill=0;
    if(workflow&&!data.team&&!cancelled&&!failure&&status!=='stopped'){
     if(workflow<0&&data.actions>0)skill=workflow;
     else if(sent&&data.verified)skill=-workflow;
     else if(sent&&status==='incomplete'&&data.actions>=2&&!data.errors&&data.reason==='stalled'&&
       ['planning','loop'].includes(data.code))skill=workflow;
    }
    const result={...data,skill,status:pick(statuses,status,'incomplete'),elapsedMs:Math.max(0,Date.now()-started),
     strategies:[...used],read,eligible:eligible&&(data.actions>0||data.checks>0||data.reviews>0||data.team||status!=='completed')};
    done=(async()=>{
     try{await this.learner.finish(run.ticket,result)}catch{this.degraded=true}
     return project(data);
    })();
    return done;
   }
  };
  return run;
 }
 action(id,...args){if(this.current?.id===id)this.current.action(...args)}
 // Project on demand rather than cloning every chat, attachment and draft.
 snapshot({chats,activeId,running,skills,slots,toolMode,team,mode,decisions}){
  const clean=(s,max=180)=>{
   if(typeof s!=='string'||!s.trim())return '';
   try{if(s.length<=50000&&this.screen(s)===true&&this.screen(s.slice(0,max))===true)return s.slice(0,max)}catch{}
   return '';
  };
  const tasks=[];
  for(const chat of chats){
   const t=chat.task;if(!t)continue;
   const live=t.status==='running'&&running&&chat.id===activeId;
   let status=live?'running':t.status==='running'?'interrupted':pick(statuses,t.status,'incomplete');
   const report=live&&this.current?.id===chat.id?this.current.data:t.pipWork;
   const recent=Array.isArray(t.actions)?t.actions:[];
   const data=project(report||{actions:recent.length,errors:recent.filter(a=>!a.ok).length,reason:t.status==='paused_for_review'?'approval':'unknown'});
   if(status==='stopped'&&report&&data.reason!=='stopped')status='incomplete';
   if(status!=='completed'||data.passed<1)data.verified=false;
   const raw=t.reviewGoal||t.goal,goal=clean(raw,1200);
   const plan=Array.isArray(t.plan)?t.plan.slice(0,8).map(x=>({
    title:clean(x?.title)||'Step unavailable',status:pick(['done','in_progress','blocked','pending'],x?.status,'pending'),check:clean(x?.check,300)})):[];
   tasks.push({id:chat.id,title:clean(chat.title,88)||'Local task',goal:goal||'Open the chat to review this request.',
    build:!t.studioReadOnly&&!!contract(t)?.build,canQuote:!!goal&&goal===t.goal&&!t.directions?.length&&!t.studioReadOnly,
    updated:clean(t.ended||t.started||chat.updated,32),status,plan,...data,
    draft:clean(chat.draft?.name,100),files:count(chat.sandboxFiles?.length),sources:count(chat.evidence?.length),
    recent:recent.slice(-8).map(a=>({name:/^[a-z][a-z0-9_]{0,64}$/.test(a.name)?clean(a.name,65):'tool',ok:!!a.ok}))});
  }
  tasks.sort((a,b)=>b.updated.localeCompare(a.updated));
  return {tasks,chatId:activeId,running:!!running,slots:count(slots),toolMode:!!toolMode,team,mode,decisions,
   skills:catalog(skills,this.screen),learning:{...this.learner.summary(),degraded:!!this.degraded}};
 }
}
module.exports={PipStudio};
