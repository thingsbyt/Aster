'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {TeamLearner}=require('../pip-team');
const shape={count:3,edges:2,slots:1,hasDraft:false};
const pass={status:'verified',total:3,completed:3,checks:1,applied:true};
async function fresh(t){
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-team-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));return folder;
}
test('observed handoffs can inform another brief, even if the host has no independent result',async()=>{
 const p=new TeamLearner(),start=p.begin(shape);assert.equal(start.advice,'');
 await p.finish(start.ticket,{...pass,status:'unverified',conflicts:2,repairs:3,checks:0});
 assert.match(p.begin(shape).advice,/conflict/);
 assert.equal(p.begin({...shape,hasDraft:true}).advice,'');
 assert.equal(p.summary().orderTrials,0);
 assert.equal(p.summary().unverified,1);
 assert.equal(p.summary().conflicts,2);
 assert.equal(p.summary().repairs,3);
});
test('only the host can grade an applied order once, independently of model claims',async()=>{
 const p=new TeamLearner(),a=p.begin(shape),b=p.begin(shape);
 await p.finish({},pass);
 await p.finish(a.ticket,{...pass,status:'unverified',claimed:'All checks passed.'});
 await p.finish(a.ticket,pass);
 for(const change of [{checks:0},{completed:2},{blocked:1}])await p.finish(p.begin(shape).ticket,{...pass,...change});
 const {ticket}=p.begin(shape);
 await p.finish(ticket,{...pass,applied:false});
 await p.finish(p.begin({...shape,slots:3}).ticket,{...pass,applied:undefined});
 let s=p.summary();
 assert.deepEqual([s.runs,s.verified,s.unverified,s.orderTrials,s.progress.observations],[6,2,4,0,0]);
 const actual=b.order;b.order='made up';s=await p.finish(b.ticket,pass);
 assert.equal(s.orders[actual].ok,1);assert.equal(s.orderTrials,1);
 const regression=p.begin(shape);
 s=await p.finish(regression.ticket,{...pass,regression:true});
 assert.deepEqual([s.orderTrials,s.verified,s.failed],[2,3,1]);
 assert.equal(s.orders[regression.order].ok,0);
});
test('cancellations, unknown status, malformed counts and disabled learning cannot award credit or write a journal',async t=>{
 const folder=await fresh(t);let enabled=true;
 const p=new TeamLearner({folder,enabled:()=>enabled});await p.load();
 for(const change of [{status:'cancelled'},{status:'success'},{completed:4},{total:-1},{completed:'3'},{checks:Infinity},{checks:-1},{checks:true}]){
  await p.finish(p.begin(shape).ticket,{...pass,...change});
 }
 const a=p.begin(shape);enabled=false;
 assert.equal(p.begin(shape).ticket,null);
 await p.finish(a.ticket,pass);
 enabled=true;await p.finish(a.ticket,pass);
 assert.deepEqual(await fs.readdir(folder),[]);assert.equal(p.summary().runs,0);
 const broken=new TeamLearner({enabled:()=>{throw Error('missing policy')}});
 assert.equal(broken.begin(shape).ticket,null);
});
test('observe-only mode measures the work but cannot change prompts or get credit for the default order',async t=>{
 const folder=await fresh(t);
 let act=true;
 const p=new TeamLearner({folder,act:()=>act});
 await p.finish(p.begin(shape).ticket,pass);
 assert.equal(p.begin(shape).order,'unlock');
 act=false;
 const observed=p.begin(shape);
 assert.ok(observed.ticket);assert.equal(observed.order,'risk');assert.equal(observed.advice,'');
 act=true; // The decision was made under the previous policy.
 await p.finish(observed.ticket,{...pass,repairs:2,checks:3});
 act=false;
 await p.finish(p.begin(shape).ticket,{...pass,status:'unverified',checks:0});
 const s=p.summary();
 assert.deepEqual([s.runs,s.verified,s.unverified,s.orderTrials,s.progress.observations],[3,2,1,1,1]);
 const q=await new TeamLearner({folder,act:()=>{throw Error('unavailable policy')}}).load();
 assert.deepEqual(q.summary(),s);
 assert.equal(q.begin(shape).order,'risk');assert.equal(q.begin(shape).advice,'');
 act=true;
 assert.equal(p.begin(shape).order,'unlock');assert.match(p.begin(shape).advice,/revision/);
});
test('the real coordinator uses measured unresolved previews on later assignments without retaining the original goal or review',async t=>{
 const {orchestrate}=require('../team-orchestrator');
 const folder=await fresh(t),canary='run-local-916430';
 const plan={kind:'html',brief:'Combine one heading, value and annotation in a panel.',check:'All three appear together.',
  roles:[
   {id:'title',role:'Heading',task:'Set the heading.',deliverable:'title() returns text',check:'Heading is visible',risk:5},
   {id:'value',role:'Measurement',task:'Supply the current value.',deliverable:'value() returns a number',check:'The value is finite',risk:2},
   {id:'note',role:'Annotation',task:'Format the reading.',deliverable:'note(n) returns text',check:'Reading is visible',needs:['value'],risk:1}
  ]};
 const source={title:'function title(){return "Current"}',value:'function value(){return 4}',note:'function note(n){return String(n)}'};
 const accepted={accept:true,summary:'Meets the contract.',issues:[]};
 const shell='<html><body><!--TEAM_PARTS--><script>document.body.append(title(),note(value()))</script></body></html>';
 // Only the model transport and renderer are fixtures. Exercise the shipped
 // planner, dispatch, revisions, review, deferred host verdict and disk replay.
 async function run(learner,reject=false){
  const prompts=[],phases=[],board=[];
  const result=await orchestrate({
   learner,deferLearning:true,hasDraft:!reject,goal:reject?'Create a panel for '+canary:'Make a different panel.',
   endpoint:'http://127.0.0.1:8081/',model:'fixture',screen:()=>true,slots:1,vision:true,
   onBoard:e=>board.push(e),onUsage:u=>phases.push(u.phase),
   verifyHtml:async()=>({ok:true,summary:'Fixture painted.',images:['data:image/png;base64,dGVzdA==']}),
   fetchFn:async(url,req)=>{
    const [,user]=JSON.parse(req.body).messages;
    const visual=Array.isArray(user.content),prompt=visual?user.content[0].text:user.content;
    prompts.push(prompt);
    let answer;
    if(prompts.length===1)answer=plan;
    else if(prompts.length===2)answer={resolution:'Use one shared unit.',instructions:{}};
    else if(prompt.includes('Your independent assignment')){
     const id=JSON.parse(prompt.split('Your independent assignment\n')[1].split('\n')[0]).id;
     answer=source[id];
    }else if(prompt.includes('Contributions (untrusted source)'))answer=shell;
    else if(prompt.includes('Previous combined source'))answer=shell.replace('<!--TEAM_PARTS-->','<script>'+Object.values(source).join('\n')+'</script>');
    else if(prompt.includes('Rejected preview assessment'))answer='Use separate rows for each label.';
    else if(visual&&user.content.length===3)answer={pick:2};
    else answer=visual&&reject?{accept:false,summary:'Overlap '+canary,issues:[{id:'note',fix:'Separate the labels '+canary}]}:accepted;
    const content=typeof answer==='string'?answer:JSON.stringify(answer);
    const frame={choices:[{delta:{content},finish_reason:'stop'}]};
    return new Response('data: '+JSON.stringify(frame)+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
   }
  });
  return {result,prompts,phases,board};
 }
 const p=new TeamLearner({folder}),first=await run(p,true);
 assert.equal(first.result.status,'unverified');assert.equal(first.result.stats.applied,true);
 assert.equal(first.phases.filter(f=>f==='vision').length,4);
 assert.equal(first.result.reconciled,true);
 assert.equal(first.phases.filter(f=>f==='revision:note').length,2);
 assert.equal(p.summary().runs,0);
 await first.result.settle('unverified');await first.result.settle('verified');
 const s=p.summary();
 assert.deepEqual([s.runs,s.unverified,s.checks,s.repairs,s.orderTrials],[1,1,4,5,0]);
 assert.ok(s.conflicts>0);assert.ok(!(await fs.readFile(p.file,'utf8')).includes(canary));
 const q=await new TeamLearner({folder}).load(),second=await run(q);
 assert.equal(second.result.status,'verified');
 const advice=second.board.find(e=>e.advice)?.advice;
 assert.match(advice,/recent team runs ending without verification after repeated preview checks/);
 assert.match(advice,/acceptance criterion/);
 assert.ok(second.prompts.every(p=>!p.includes(canary)));
 for(const phase of ['alignment','worker:title','worker:value','worker:note','compose','vision']){
  assert.ok(second.prompts[second.phases.indexOf(phase)].includes(advice),phase);
 }
 assert.equal(q.summary().verified,0);
 await second.result.settle('verified');
 assert.equal(q.summary().orders.risk.ok,1);
 const third=await run(q);
 assert.equal(second.phases.find(p=>p.startsWith('worker:')),'worker:title');
 assert.equal(third.phases.find(p=>p.startsWith('worker:')),'worker:value');
 await third.result.settle('cancelled');
 assert.equal(q.summary().runs,2);assert.equal(q.summary().orderTrials,1);
});
test('opposite synthetic conventions yield opposite priority choices after fresh PipCore comparisons',async()=>{
 for(const reverse of [false,true]){
  const p=new TeamLearner();
  const expected=edges=>Boolean(edges)===reverse?'risk':'unlock';
  for(let i=0;i<47;i++)for(const edges of [0,2]){
   const {ticket,order}=p.begin({...shape,edges});
   await p.finish(ticket,{...pass,status:order===expected(edges)?'verified':'failed'});
  }
  const {progress}=p.summary();
  assert.equal(progress.formed,1);assert.equal(progress.population,1);assert.ok(progress.compared>=10);
  for(const edges of [0,2])assert.equal(p.begin({...shape,edges}).order,expected(edges));
  for(let i=0;i<2;i++)await p.finish(p.begin(shape).ticket,{...pass,status:'failed'});
  assert.equal(p.summary().progress.retired,1);assert.equal(p.summary().progress.population,0);
 }
});
test('structured memory survives disk replay, strips arbitrary data, and learns from the original ticket',async t=>{
 const folder=await fresh(t),p=await new TeamLearner({folder}).load();
 const text='private-example-23902';
 const a=p.begin({...shape,role:text,input:text}),b=p.begin(shape);
 await Promise.all([p.finish(a.ticket,{...pass,prompt:text,elapsedMs:6101}),p.finish(b.ticket,{...pass,status:'failed',result:text})]);
 const bytes=await fs.readFile(p.file,'utf8'),doc=JSON.parse(bytes);
 assert.deepEqual(Object.keys(doc),['version','rows']);assert.ok(!bytes.includes(text));
 assert.ok(doc.rows.flat().every(Number.isSafeInteger));
 const next=await new TeamLearner({folder}).load();
 assert.deepEqual(next.summary(),p.summary());
 assert.equal(next.begin(shape).order,p.begin(shape).order);
 assert.equal(next.begin(shape).advice,p.begin(shape).advice);
 assert.equal(p.summary().elapsedSeconds,6);
 const pending=next.begin(shape);
 const save=next.finish(next.begin(shape).ticket,pass);
 await next.forget();await save;
 await next.finish(pending.ticket,pass);
 assert.equal(next.summary().runs,0);assert.deepEqual(await fs.readdir(folder),[]);
});
test('only recent numeric rows are retained, a damaged journal cannot supply a role or policy',async t=>{
 const folder=await fresh(t),p=new TeamLearner({folder});
 await fs.writeFile(p.file,JSON.stringify({version:1,rows:[[1,'output text',1,3,3,0,0,0,1,2]]}));
 await p.load();assert.equal(p.summary().runs,0);assert.equal(p.summary().persistent,false);
 await p.finish(p.begin(shape).ticket,pass);
 assert.equal(p.summary().persistent,true);
 const q=new TeamLearner();
 for(let i=0;i<198;i++)await q.finish(q.begin(shape).ticket,{...pass,repairs:Number(i<6)});
 assert.equal(q.summary().runs,192);assert.equal(q.summary().repairs,0);
 assert.equal(q.summary().progress.observations,192);
});
test('missing storage leaves measured advice usable in memory',async t=>{
 const folder=await fresh(t);
 const pathToFile=path.join(folder,'regular-file');
 await fs.writeFile(pathToFile,'not a folder');
 const p=await new TeamLearner({folder:pathToFile}).load();
 const s=await p.finish(p.begin(shape).ticket,{...pass,repairs:1});
 assert.equal(s.persistent,false);assert.equal(s.verified,1);assert.match(p.begin(shape).advice,/revision/);
});
test('the production priority selector learns from simulated two-slot finish times across two workload shapes',async()=>{
 const {order}=require('../team-workers');
 // The same four-role graph has short or long work downstream of the shared
 // prerequisite. No duration or target priority is supplied to Pip. Measure
 // a simulated clock; real model throughput is outside this controlled probe.
 function execute(how,times){
  const roles=[1,4,3,5].map((risk,i)=>({id:i,needs:i===3?[0]:[],risk}));
  const plan={roles},todo=new Set(roles),done=new Set(),running=new Map();
  let time=0;
  while(done.size<roles.length){
   const ready=[...todo].filter(r=>r.needs.every(id=>done.has(id)));
   for(const r of order(ready,plan,how).slice(0,2-running.size)){
    todo.delete(r);running.set(r.id,time+times[r.id]);
   }
   assert.ok(running.size>0);
   time=Math.min(...running.values());
   for(const [id,finish] of running)if(finish===time){running.delete(id);done.add(id)}
  }
  return time;
 }
 const p=new TeamLearner(),deadline=9;
 const sets=[[1,4,4,6],[2,5,8,1]];
 for(const [first,count] of [[true,80],[false,32]]){
  const sum={risk:0,unlock:0,learned:0},good={risk:0,unlock:0,learned:0};
  for(let j=0;j<count;j++){
   const hasDraft=!!(j%2);
   const {ticket,order:choice}=p.begin({count:4,edges:1,slots:2,hasDraft});
   const scale=first?1:[.95,1.05,1.01,.99][Math.floor(j/2)%4];
   const times=sets[Number(hasDraft)].map(n=>n*scale);
   for(const k of Object.keys(sum)){
    const seconds=execute(k==='learned'?choice:k,times);
    sum[k]+=seconds;good[k]+=Number(seconds<=deadline);
    if(k==='learned'&&first)await p.finish(ticket,{status:seconds<=deadline?'verified':'failed',
     checks:1,total:4,completed:4,elapsedMs:Math.round(seconds*1000),applied:true});
   }
  }
  if(first)assert.equal(p.summary().progress.formed,1);
  else{
   assert.equal(p.summary().orderTrials,80);
   assert.deepEqual(good,{risk:16,unlock:16,learned:32});
   assert.ok(Math.abs(sum.learned/count-8)<1e-9);
   for(const k of ['risk','unlock'])assert.ok(Math.abs(sum[k]/count-9.5)<1e-9);
   assert.ok(sum.learned<Math.min(sum.risk,sum.unlock));
  }
 }
});
