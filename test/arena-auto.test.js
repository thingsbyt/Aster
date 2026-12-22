'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Genesis}=require('../genesis-lab'),{Station}=require('../genesis-control');
const {Workflows,attach}=require('../arena-workflows'),{Team}=require('../arena-team');
const {Growth,improves,sections}=require('../arena-study'),M=require('../arena-mentor');
const E=require('../arena-evolution'),deck=require('../arena-practice.json');
const {topology}=require('../arena-canopy'),{course}=require('../arena-autonomous');
const C=require('../arena-coordination');
const trace=(...names)=>names.map(name=>({name,ok:true,private:'fictional name'}));
function setup(){
 let policy={learn:true,act:true};
 const s=new Station({lab:new Genesis({policy:()=>policy}),policy:()=>policy,key:()=>'local',busy:()=>false,port:{},event(){}});
 s.screenAdvice=()=>true;return {s,policy};
}
test('first study needs neither a task nor a model and observes quiet timer, user pause and task preemption',async()=>{
 const {s}=setup();let now=0,started=0,stopped=0;
 s.growth={train:async()=>{started++;s.school.touch();},stop:()=>stopped++};
 const school=s.teach({clock:()=>now});
 now=7999;await school.tick();assert.equal(started,0);
 now++;await school.tick();assert.equal(started,1);assert.equal(stopped,1);
 await school.configure(false);now+=9000;await school.tick();assert.equal(started,1);
 await school.configure(true);now+=9000;await school.tick();assert.equal(started,2);
 school.close();now+=9000;await school.tick();assert.equal(started,2);
});
test('a fixed benchmark win cannot replace a fresh tie and new gains cannot hide regressions',()=>{
 const a={first:10,top4:13},sum={accepted:true,chosen:{first:12,top4:13}},before={first:1,top4:3};
 assert.equal(improves(sum,a,before,before),false);
 assert.equal(improves(sum,a,before,{first:2,top4:2}),false);
 assert.equal(improves(sum,a,before,{first:2,top4:3}),true);
 assert.equal(improves(sum,{first:13,top4:13},before,{first:2,top4:3}),false);
});
test('curiosity favours a changing skill over a plateau, retries one full miss and rotates',()=>{
 const r={id:sections().build[0].id,before:0,after:0,source:'Exploration'};
 assert.ok(M.priority([{before:2},r],1)>M.priority([r,r],1));
 const g={state:{lessons:[r]}};
 assert.equal(M.choose(g,[],null,()=>0).retry,true);g.state.lessons.push(r);
 assert.equal(M.choose(g,[],null,()=>0).retry,undefined);
});
test('connections and archive come from numerical practice alone',()=>{
 const p=E.evolve(deck.train),map=topology(p.tree);
 assert.ok(p.archive.length>0&&p.archive.length<=5);
 assert.ok(p.archive.every(x=>E.valid(x.program)&&x.unique>0));
 assert.equal(map.nodes.length,E.nodes(p.tree));assert.equal(map.depth,E.depth(p.tree));
 assert.deepEqual(topology(E.single[3]).sources,new Set([3]));
 assert.ok(E.valid(E.evolve(deck.train,()=>{},p.archive).tree));
});
test('offline live study pauses, reloads and completes, with identical saved results',()=>{
 let raw;const store={getItem:()=>raw,setItem:(k,v)=>raw=v},open=()=>course(deck,store,()=>{},E);
 let a=open();a.step();a.step();a.toggle();
 let b=open();assert.equal(b.frame().read,16);assert.equal(b.step().read,16);b.toggle();
 for(let n=0;n<145&&b.frame().phase;n++)b.step();
 const v=b.frame();assert.equal(v.phase,null);assert.equal(v.history.length,6);
 assert.equal(v.read,132);assert.equal(v.result.chosen.total,44);assert.deepEqual(open().frame().result,v.result);
});
test('practice priorities exclude blind topics, seen hashes survive and a compatible older retirement stays retired',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'growth-v1-'));
 t.after(()=>fs.rm(folder,{force:true,recursive:true}));
 const open=()=>new Growth({folder,encoderFactory:()=>null}).load();
 const g=await open();await g.train();
 for(const row of sections().blind)assert.equal(g.state.gaps[row.id],undefined);
 const data={...g.state,version:'b64283569316b993002f3ee51b7c061f9d7ebe632fe277f6120afb9de7c5254a',seen:[C.hash('unique')],retired:true};
 await fs.writeFile(g.file,JSON.stringify({data,digest:C.hash(data)}));
 const copy=await open();assert.equal(copy.state.retired,true);assert.equal(copy.active(),false);assert.deepEqual(copy.state.seen,data.seen);
 await fs.writeFile(g.file,JSON.stringify({data,digest:'bad'}));assert.equal((await open()).state,null);
});
test('learn unseen action transitions, separate keys, break on unknown and withdraw on a failed job',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'paths-'));
 t.after(()=>fs.rm(folder,{force:true,recursive:true}));
 const w=new Workflows({folder});
 const row=trace('draft_edit','draft_preview','preview_test_click');
 for(let i=0;i<3;i++)await w.learn('first',row,true);
 await w.learn('first',row,true,true);
 assert.equal(w.suggest('first',row.slice(0,2)),undefined);
 await w.learn('first',row,true);
 assert.match(w.suggest('first',row.slice(0,2)),/click/);
 assert.equal(w.suggest('other',row.slice(0,2)),undefined);
 assert.equal(w.suggest('first',trace('draft_preview','unknown')),undefined);
 assert.doesNotMatch(await fs.readFile(w.file,'utf8'),/fictional name|first/);
 const copy=await new Workflows({folder}).load();
 assert.deepEqual(copy.snapshot('first'),w.snapshot('first'));assert.equal(copy.snapshot('first').checks,2);
 await copy.learn('first',row,false,true);assert.equal(copy.snapshot('first').count,0);
 await copy.clear();assert.equal((await new Workflows({folder}).load()).snapshot('first').runs,0);
});
test('Station checks mode, screen, epoch, intervention and user reset before suggesting',async()=>{
 const {s,policy}=setup();s.teach({});const g=new Growth({});M.attach(s,g);
 const w=await attach(s,g,{},null),act=trace('read_page','record_evidence');
 for(let i=0;i<4;i++)await w.learn('local',act,true);
 w.coin=()=>1;const job=s.task({key:'local'});policy.act=false;
 assert.equal(job.pattern(act.slice(0,1)),undefined);
 policy.act=true;s.screenAdvice=()=>false;assert.equal(job.pattern(act.slice(0,1)),undefined);
 s.screenAdvice=()=>true;assert.ok(job.pattern(act.slice(0,1)));assert.equal(job.pattern(act.slice(0,1)),undefined);
 const next=s.task({key:'local'});await g.clear();assert.equal(next.pattern(act.slice(0,1)),undefined);
 assert.equal(g.snapshot().skills.count,0);s.school.close();
});
test('independent routes can teach a shortcut, while tied paired outcomes put the suggestion to rest',async()=>{
 const w=new Workflows({coin:()=>1});
 const a=trace('sandbox_list','sandbox_search'),b=trace('sandbox_list','sandbox_read','sandbox_search');
 for(const row of [a,a,b,b])await w.learn('test',row,true);
 assert.match(w.suggest('test',a.slice(0,1)),/shorter/);
 for(let i=0;i<6;i++){
  const p=w.plan('test',a.slice(0,1));assert.equal(p.show,i%2===0);
  await w.learn('test',a,true,p.show,p.id);
 }
 assert.equal(w.suggest('test',a.slice(0,1)),undefined);
 assert.ok(w.snapshot('test').rest>=1);
});
test('worker search matches serial retrieval with offsets, joins, fails back and cancels',async()=>{
 const {retrieve}=require('../knowledge-search');
 const rows=Array.from({length:1100},(_,i)=>({id:String(i),title:'text '+i,content:'cold '.repeat(150)+(i%23?'rain':'sun')}));
 const q={query:'rain',alternatives:['sun'],mode:'lexical'};
 const expected=await retrieve(rows,q),events=[];
 const team=new Team({cores:3,notify:v=>events.push(v)});
 assert.deepEqual(await retrieve(rows,{...q,team}),expected);
 assert.equal(events[0].running,true);assert.equal(events[1].failed,false);assert.equal(team.active,null);
 assert.doesNotMatch(JSON.stringify(events),/cold|rain/);
 const bad=new Team({cores:3,factory:()=>{throw Error('no worker');}});
 assert.deepEqual(await retrieve(rows,{...q,team:bad}),expected);
 assert.equal([...bad.history.values()][0].rest,2);
 const abort=new AbortController(),stop=new Team({cores:3,notify:v=>{if(v.running)abort.abort();}});
 await assert.rejects(retrieve(rows,{...q,team:stop,signal:abort.signal}));
 assert.equal(stop.active,null);
});

test('recorded training re-derives the learned connection and fork results recompute from action receipts',async()=>{
 const proof=require('./arena-job-results.json'),w=new Workflows({coin:()=>1});
 for(const r of proof.train)await w.learn('run',trace(...r.steps),r.correct);
 // Failed attempts with no completed tool are excluded. A failed tool breaks a chain.
 assert.deepEqual(w.snapshot('run').path,proof.before.path);
 assert.equal(proof.forks.length/2+proof.missed.length,proof.runs.length/2);
 for(const r of proof.forks.filter(x=>x.mode==='treated')){
  const other=proof.forks.find(x=>x.i===r.i&&x.mode==='plain');
  assert.ok(other&&r.correct&&other.correct&&r.shown&&!other.shown);
 }
 const sum=arm=>proof.forks.filter(x=>x.mode===arm).reduce((n,x)=>n+x.steps.length,0);
 assert.equal(sum('treated'),15);assert.equal(sum('plain'),19);
 for(const k of ['solo','team'])assert.equal(proof.timings.map(x=>x[k]).sort((a,b)=>a-b)[2],proof.benchmark[k]);
});

test('Learn and grow during idle time uses the persisted school setting and respects an off restart',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-idle-setting-'));
 t.after(()=>fs.rm(folder,{force:true,recursive:true}));
 let time=1000,calls=0;
 async function open(){
  const policy=()=>({learn:true,act:false});
  const lab=await new Genesis({folder,policy}).load();
  const station=new Station({lab,policy,key:()=>'test',busy:()=>false,event(){},port:{}});
  const growth=new Growth({});
  M.attach(station,growth);
  growth.train=async()=>{calls++;};
  const school=station.teach({clock:()=>time});
  return {school,growth};
 }
 const a=await open();
 await a.school.configure(false);a.school.close();
 const b=await open();assert.equal(b.growth.snapshot().schedule.on,false);
 time+=150000;await b.school.tick();assert.equal(calls,0);await b.school.configure(true);b.school.close();
 const c=await open();assert.equal(c.growth.snapshot().schedule.on,true);
 time+=8001;await c.school.tick();assert.equal(calls,1);c.school.close();
});

test('conflicting local numeric evidence cannot create a fictitious research failure or claim success',()=>{
 const {verification}=require('../outcome-policy');
 const {calculationEvidence}=require('../strategy-lab');
 const facts=[{category:'python_result',value:'773.48',text:'773.48'}];
 const d={status:'completed',actions:[{name:'sandbox_run_python',ok:true}],facts,matchedNumber:true,matchedMethods:['sandbox_run_python']};
 assert.equal(verification('Find the final result','web_research',d),null);
 assert.equal(verification('Find the final result','web_research',{...d,executionFailed:true}),false);
 assert.equal(verification('Find the final result','web_research',{...d,actions:[...d.actions,{name:'read_article',ok:true}]}),false);
 assert.equal(verification('Calculate the total','other',d),true);
});
test('handbook uses the actual names of related settings without matching a question',async()=>{
 const a=require('../aster-tools'),desk=a.createDesk({});
 const markup=await fs.readFile(path.join(__dirname,'../index.html'),'utf8');
 for(const id of ['self-study','arena','lab']){
  const r=JSON.parse(await desk.call('handbook',{action:'read',id}));
  for(const x of r.settings){
   assert.ok(markup.includes(x.label));assert.ok(a.handbookNote().includes(x.label));
  }
  assert.equal(r.settings[0].label,'Learn and grow during idle time');
 }
});

test('teacher examples execute under dimension checks and lose on regression, ties, bad arithmetic or non-data',()=>{
 const R=require('../arena-rehearsal'),r=require('./arena-job-results.json').rehearsal;
 assert.ok(R.check(r));assert.deepEqual(R.grade(r.sample,r.demo),r.demo);
 assert.equal(R.grade(r.sample,[{...r.demo[0],expression:'unknown + 8'},...r.demo.slice(1)]),null);
 assert.equal(R.grade(r.sample,r.demo.map(x=>({...x,unit:'s'}))),null);
 assert.equal(R.check({...r,sample:{...r.sample,values:[1,2,3]}}),false);
 assert.equal(R.passed({...r,before:4,after:5}),false);
 assert.equal(R.passed({...r,before:3,after:3}),false);
 assert.equal(R.passed({...r,pairs:[{base:true,candidate:false},...r.pairs.slice(1)]}),false);
});
test('retained worked examples survive restart, stay in scope, and can be forgotten',async t=>{
 const R=require('../arena-rehearsal'),r=require('./arena-job-results.json').rehearsal;
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-practice-'));
 t.after(()=>fs.rm(folder,{force:true,recursive:true}));
 const open=()=>new R.Rehearsal(folder).load(),first=await open();
 const {s,policy}=setup();s.teach({});
 const record=()=>s.lab.finish(s.lab.start('local','math'),{pass:false,miss:'tool',ms:31});
 assert.equal(first.request(s),undefined);record();
 const transfer=require('./arena-job-results.json').transfer.results.map(({unit})=>({unit,base:false,example:true}));
 const data={...r,transfer,...first.request(s)};
 await fs.writeFile(first.file,JSON.stringify({data,digest:C.hash(data)}));
 const w=await attach(s,new Growth({}),{},folder);s.workflows=w;
 const second=s.rehearsal,task=s.task({key:'local'}),study={topic:'math'};
 assert.equal(second.view('local').kept,true);assert.equal(second.advice('other'),undefined);
 assert.equal(second.request(s),undefined);
 policy.act=false;assert.equal(task.example(study),undefined);
 policy.act=true;assert.ok(task.example(study));assert.equal(task.example({topic:'build'}),undefined);
 record();assert.ok(second.request(s));assert.equal(task.example(study),undefined);
 await second.clear();assert.equal((await open()).view('local'),undefined);s.school.close();
});
test('actual negative transfer, a tie, and absence of a challenge keep a lesson out of live work',async()=>{
 const {Rehearsal,check}=require('../arena-rehearsal'),{improves,challenge}=require('../arena-transfer');
 const {native,transfer}=require('./arena-job-results.json');
 const r=new Rehearsal();r.data={...native,key:C.hash('local')};
 assert.equal(r.advice('local'),undefined);
 r.data.transfer=transfer.results.map(({unit,base,example})=>({unit,base,example}));
 assert.ok(check(r.data));assert.equal(r.view('local').eligible,false);assert.equal(r.advice('local'),undefined);
 assert.equal(improves(r.data.transfer.map(x=>({...x,example:x.base}))),false);
 const loss=r.data.transfer.map((x,i)=>({...x,base:i===0,example:i!==0}));
 assert.equal(improves(loss),false);
 assert.equal(check({...r.data,transfer:loss.slice(1)}),false);
 await assert.rejects(challenge({route:{endpoint:'https://remote.invalid/v1'}},'test',new AbortController().signal),/local/);
});
test('local comparison will not run remotely and cancellation leaves no score',async()=>{
 const {trial}=require('../arena-rehearsal');
 await assert.rejects(trial({port:{route:{endpoint:'https://remote.invalid/v1'}}}),/local/);
 const abort=new AbortController();abort.abort();
 await assert.rejects(trial({port:{route:{endpoint:'http://127.0.0.1:8081/v1',pref:{}}},signal:abort.signal}),/abort/i);
});
