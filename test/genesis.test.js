'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Genesis,stats,state}=require('../genesis-lab'),{Station}=require('../genesis-control');
const {course}=require('../genesis-course'),{ChatStore}=require('../chat-store');
const {outline,resume}=require('../genesis-project');
const {witness,verdict,pixels}=require('../genesis-witness');
const speed=require('../genesis-speed');
const {inspect}=require('../defender-commitment');
const temp=async t=>{const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-genesis-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));return folder;};
const policy=()=>({learn:true,act:true}),key='private-profile-abc',port={route:{pref:{}}};
const pair=(base=false,alt=true,update={})=>async({seed,suite})=>({seed,suite,rows:['baseline','alternative'].map((arm,i)=>({pair:1,steps:2,tokens:120,ms:100,pass:i?alt:base,arm,...(i?update:{})}))});
const practice=(lab,run=pair(),focus='math')=>lab.pair({key,port,run,focus});
async function seedPilot(lab){for(let i=0;i<12;i++)await practice(lab);}
test('two independent stages, canary, rollback and restart without a prompt or model identifier',async t=>{
 const folder=await temp(t),create=()=>new Genesis({folder,policy,rand:()=>1}).load(),lab=await create();
 const seeds=new Set();
 for(let i=1;i<=12;i++){
  const e=await practice(lab);seeds.add(e.seed);
  assert.equal(e.stage,i<6?'exploring':i<12?'confirming':'pilot');
  if(i<12)assert.equal(lab.start(key,'math').cue,'');
 }
 assert.equal(seeds.size,12);assert.equal(lab.snapshot(key).experiments[0].held.n,6);
 assert.equal(lab.start('different-model','math').cue,'');
 const again=await create();
 const treatment=again.start(key,'math');assert.ok(treatment.cue);
 again.rand=()=>0;assert.equal(again.start(key,'math').cue,'');again.rand=()=>2;
 again.finish(treatment,{pass:false,miss:'answer',message:'private-prompt'});
 again.finish(again.start(key,'math'),{pass:null,miss:'tool'});
 assert.ok(again.start(key,'math').cue);
 again.finish(again.start(key,'math'),{pass:false,miss:'tool'});
 assert.equal(again.start(key,'math').cue,'');await again.pending;
 const reloaded=await create(),snap=reloaded.snapshot(key,'math');
 assert.equal(snap.experiments[0].stage,'retired');assert.equal(snap.stats.unknown,1);
 assert.notEqual(snap.next.cue,treatment.cue);
 const text=await fs.readFile(lab.file,'utf8');
 for(const s of [key,treatment.cue,'private-prompt'])assert.ok(!text.includes(s));
});
test('repeated ties, high cost, losses and failure to replicate cause retirement',async()=>{
 for(const run of [pair(true,true),pair(false,true,{tokens:168}),pair(false,true,{ms:136}),pair(true,false)]){
  const lab=new Genesis({policy});for(let i=0;i<6;i++)await practice(lab,run);
  assert.equal(lab.snapshot(key).experiments[0].stage,'retired');
 }
 const lab=new Genesis({policy});
 for(let i=0;i<12;i++)await practice(lab,i<8?pair():pair(true,true));
 assert.equal(lab.snapshot(key).experiments[0].stage,'retired');
});
test('bad protocol, timeout, interrupted pair or switched connection cannot promote a tactic',async()=>{
 const lab=new Genesis({policy});
 for(const run of [pair(false,true,{reason:'timeout'}),pair(false,true,{steps:0}),pair(false,true,{reason:'request or protocol error'}),pair(false,true,{arm:'baseline'}),async opts=>{lab.pause();return pair()(opts);}])
  await assert.rejects(practice(lab,run));
 await assert.rejects(lab.pair({key,port,focus:'source',run:pair(),validRoute:()=>false}));
 assert.equal(lab.snapshot(key).experiments.length,0);
});
test('learning pause, observer mode, erased records, bounded history and corruption',async t=>{
 const folder=await temp(t);let enabled=true;
 const lab=new Genesis({folder,policy:()=>({learn:enabled,act:false})});
 await seedPilot(lab);assert.equal(lab.start(key,'math').cue,'');
 const token=lab.start(key,'math');lab.pause();lab.finish(token,{pass:true});
 assert.equal(lab.snapshot(key).stats.runs,0);enabled=false;
 await assert.rejects(practice(lab));assert.equal(lab.start(key,'math'),null);
 lab.clear();await lab.pending;assert.equal((await new Genesis({folder}).load()).snapshot(key).experiments.length,0);
 await fs.writeFile(lab.file,'{"invalid":true}');
 const broken=await new Genesis({folder,policy}).load();assert.equal(broken.error,true);
 await assert.rejects(practice(broken));assert.equal(broken.start(key,'math'),null);
 const bounded=new Genesis({policy});
 for(let i=0;i<135;i++)bounded.finish(bounded.start(key,'seats'),{pass:i>100,miss:'tool'});
 assert.equal(bounded.snapshot(key).stats.runs,120);assert.equal(bounded.snapshot(key).recent.length,24);
});
test('misses influence the next idea and profile separation is stable',()=>{
 const lab=new Genesis({policy});lab.finish(lab.start(key,'seats'),{pass:false,miss:'answer'});
 assert.equal(lab.snapshot(key).next.topic,'seats');assert.equal(lab.snapshot(key,'source').next.topic,'source');
 assert.equal(lab.snapshot(key+'2').stats.runs,0);
 assert.equal(stats([{pass:null,ms:99999},{pass:true,ms:0,calls:0,hits:0}]).ms,0);
});
test('exclusive practice lease yields to live work and never resumes in the background',async()=>{
 const lab=new Genesis({policy});let count=0,ready;const waiter=new Promise(r=>ready=r);
 lab.pair=({signal})=>new Promise((resolve,reject)=>{count++;ready();signal.addEventListener('abort',()=>reject(signal.reason));});
 const s=new Station({lab,port,policy,focus:()=> 'math',key:()=>key,busy:()=>false,project:()=>null,event:()=>{}});
 const first=s.run('learn',6);await waiter;
 assert.throws(()=>s.run('course',8),/Wait/);
 await s.yieldToTask();await assert.rejects(first,/aborted/);
 assert.equal(count,1);assert.equal(s.current,null);
 for(const n of [-1,99,NaN,'12'])assert.throws(()=>s.run('learn',n));
 assert.throws(()=>s.run('course',13));
});
test('cancelled and invalid evaluations have no partial report',async()=>{
 const c=new AbortController();
 await assert.rejects(course({size:8,port,signal:c.signal,pair:async a=>{c.abort();return pair()(a);}}),/aborted/);
 await assert.rejects(course({size:8,port,signal:new AbortController().signal,pair:pair(false,true,{reason:'protocol'})}),/No score/);
});
test('project links compare exact bytes and revisions and ignore embedded instructions',()=>{
 const html='<script src="piece.js"></script>',d={name:'world.html',text:html,version:2};
 const chat={task:{goal:'Build an interactive HTML game. Verify it visually.',plan:[{status:'pending'}]},
  draft:d,drafts:{other:{name:'piece.js',text:'private-data',version:1}},
  sandboxFiles:[{name:d.name,data:Buffer.from(html).toString('base64')}],
  verifiedVersions:[{draftName:d.name,version:2,text:html,status:'working'}]};
 const out=outline(chat);assert.equal(out.nodes[0].state,'working');assert.ok(out.nodes[0].saved);
 assert.deepEqual(out.nodes[0].refs,[1]);assert.equal(out.open,1);assert.match(out.advice,/dependent/);
 d.text+=' ';const changed=outline(chat);assert.equal(changed.nodes[0].state,'unchecked');assert.ok(!changed.nodes[0].saved);
 const r=resume(chat,'alright. continue');assert.match(r.checks,/interactive verify visually/);assert.doesNotMatch(r.note,/private-data|world.html/);
 for(const input of ['continue and publish','stop','what happened?','continue with a new goal'])assert.equal(resume(chat,input),null);
});
test('chat edits survive an I/O failure, a cold record edit, a restart and two continuations',async t=>{
 const folder=await temp(t),store=await new ChatStore(folder).load(),id=store.data.activeId,other=(await store.create()).id;
 await store.startTask(id,'Build an interactive HTML game and verify it.');
 await store.setTaskPlan(id,[{title:'Test',check:'click',status:'pending'}]);
 await Promise.all([store.taskAction(id,'read_page',true,'ok'),store.saveHistory(other,[{role:'user',content:'cold'}])]);
 const actual=store.file;store.file=folder;
 await assert.rejects(store.saveHistory(other,[{role:'user',content:'discard me'}]));
 store.file=actual;assert.equal((await store.get(other)).history[0].content,'cold');
 const resumed=await store.resumeState(id,'continue');assert.equal(resumed.resume.contract.interactive,true);
 await store.startTask(id,'continue','',resumed.resume.contract);
 await store.finishTask(id,'stopped');
 const copy=await new ChatStore(folder).load();
 assert.equal((await copy.get(other)).history[0].content,'cold');
 assert.equal((await copy.projectMap(id)).open,1);assert.equal((await copy.taskState(id)).task.status,'stopped');
 assert.equal((await copy.resumeState(id,'resume')).resume.contract.check,true);
 assert.equal((await fs.readdir(folder)).filter(x=>x.endsWith('.tmp')).length,0);
});
test('sampler avoids duplicate waits, consumes a result once, ignores stale data and backs off',async()=>{
 let now=0,resolve,hits=0;
 const poll=speed.sampler(()=>{hits++;return new Promise(r=>resolve=r);},{clock:()=>now,wait:2});
 assert.equal(await poll(),null);assert.equal(await poll(),null);assert.equal(hits,1);
 resolve({slots:2});await new Promise(setImmediate);
 assert.deepEqual(await poll(),{slots:2});assert.equal(await poll(),null);
 now=500;await poll();resolve({slots:5});await new Promise(setImmediate);now=2500;
 assert.equal(await poll(),null);resolve(null);await new Promise(setImmediate);await poll();assert.equal(hits,3);
});
test('stream aggregation preserves exact output and ordering across event boundaries',()=>{
 const sent=[],send=speed.streamEvents((...x)=>sent.push(x));
 for(const ch of 'thought')send('thinking',ch);
 for(const ch of 'hello world')send('response-stream',ch);
 send('status','ready');send('response-stream','!');send.flush();
 assert.deepEqual(sent,[['thinking','t'],['thinking','hought'],['response-stream','h'],['response-stream','ello world'],['status','ready'],['response-stream','!']]);
});
test('overload changes only mechanical turns with no explicit high effort or recovery',()=>{
 const settings={load:'queue',mechanical:true,effort:'high',budget:8192};
 assert.equal(speed.schedule(settings),1024);
 for(const x of [{mechanical:false},{explicit:true},{blocked:true},{effort:'low'},{load:'normal'}])assert.equal(speed.schedule({...settings,...x}),null);
 assert.equal(speed.schedule({...settings,budget:500}),500);
 const q={promptTokens:20,window:100};assert.equal(speed.pressure(q,{queued:1}),'queue');
 assert.equal(speed.pressure(q,{gpuUsed:99,gpuTotal:100}),'vram');assert.equal(speed.pressure({...q,promptTokens:74}),'context');
 assert.ok(speed.arithmetic('calculate (3.5 + 2) * 7'));
 for(const goal of ['what is 45','calculate 34% tax','calculate 1+2 and write a page','2+3'])assert.equal(speed.arithmetic(goal),false);
});
test('a second frame can disprove a blank, unavailable evidence stays unknown, changed capture is discarded',async()=>{
 const gray=Buffer.alloc(400,220),mixed=Buffer.from(gray);mixed.fill(0,0,16);
 let samples=0,valid=true;
 const wc={getURL:()=> 'fieldwork-preview://project/game.html',isDestroyed:()=>false,
  executeJavaScriptInIsolatedWorld:async()=>({ready:true,text:true,surfaces:1,controls:2,overflow:false}),
  capturePage:async()=>{const bytes=samples++?mixed:gray;return {isEmpty:()=>false,resize:()=>({toBitmap:()=>bytes})};}};
 const result=await witness(wc,()=>valid,0);
 assert.equal(samples,2);assert.equal(result.state,'painted');assert.equal(result.controls,2);
 assert.equal(verdict({ready:true},pixels(gray)).state,'flat');assert.equal(verdict({},pixels(gray)).state,'unknown');
 wc.capturePage=()=>{valid=false;return null;};assert.equal((await witness(wc,()=>true&&valid)).state,'unknown');
 const input='Build a 3D game';const actions=[{ok:true,name:'draft_start_new',draftChanged:true},{ok:true,name:'draft_preview',flat:true}];
 assert.equal(inspect({input,actions}).phase,'verify');
 assert.ok(!inspect({input,actions,seen:new Set(['verify'])}).canRetry);
 assert.ok(!inspect({input,actions,restricted:true}).canRetry);
});

test('exact integer review agrees with the worksheet and answer, otherwise full review stays on',()=>{
 const ok=(expression,value,answer=String(value))=>speed.exactInteger('Calculate '+expression,[{expression,value,unit:'1'}],answer);
 assert.ok(ok('(2 + 3) * 7',35));assert.ok(ok('12 / 2 - 9',-3));assert.ok(ok('23 - 4 * 5',3,'Result 3'));
 for(const [expr,v,out] of [['2 + 2',5],['8 / 3',2],['2 + 2',4,'4 kg'],['2 + 2',4,'4.2'],['2 + 2',4,'5'],['3.5 + 3.5',7],['5 / 0',0],['9 2 + 4',96],['1 + 2!',3],['(2+2',4]])assert.equal(ok(expr,v,out),false,expr);
 assert.equal(speed.exactInteger('calculate 2*3',[{expression:'3+3',value:6,unit:'1'}],'6'),false);
 assert.equal(speed.exactInteger('calculate 2*3',[{expression:'2*3',value:6,unit:'kg'}],'6'),false);
});
test('first streamed result and total request time are measured separately and missing samples stay missing',()=>{
 let t=0;const watch=speed.stopwatch(()=>t);
 t=57;watch.chunk('');t=77;watch.chunk('first');t=95;watch.chunk('last');
 assert.deepEqual(watch.finish({completion_tokens:8}),{first:77,elapsed:95,output:8});
 assert.equal(speed.stopwatch().finish().first,null);
});

test('course examples are distinct and practice rejects repeated content even across retired strategies',async()=>{
 const {caseId}=require('../agent-benchmark');
 for(const [index,topic] of ['math','source','seats'].entries()){
  const lab=new Genesis({policy,rand:()=>0});
  const used=new Set(Array.from({length:16},(_,i)=>caseId(topic,5100000+100*i+index)));
  assert.equal(used.size,16);
  for(let i=0;i<13;i++){
   const r=await practice(lab,pair(true,true),topic),id=caseId(topic,r.seed);
   assert.ok(!used.has(id));used.add(id);
   if(i===5)assert.match(r.why,/required 2 wins/);
  }
 }
});
