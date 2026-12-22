'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {station}=require('../scripts/measure-center.cjs');
const P=require('../training-plan'),E=require('../evidence-reader'),M=require('../arena-mentor');
const startup=require('../training-startup.json');
const config=changes=>JSON.stringify({...startup,...changes});
const fixture=async (t,opts={})=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-training-check-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 let now=Date.now();
 const env={folder,now:()=>now,...opts};
 return {...await station(env),env,advance:ms=>{now+=ms;}};
};
const model=fetch=>({route:{model:'fixture',endpoint:'http://127.0.0.1:8081/v1',dialect:'qwen4'},fetch});
const response=content=>new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',
 {headers:{'Content-Type':'text/event-stream'}});
const prompts=['How do I put another subscription beside my existing sources?',
 'Can I enable another publisher to bring in articles?',
 'Where are the headlines from my subscribed publications?',
 'Where can I manage a news subscription I created?',
 'Can I turn off updates for a single publication?',
 'How do I add my local magazine to the news reader?'];
const lesson='mentor/feeds';
const proposal={version:1,lesson,reason:'gap'};
test('startup config enforces version, safe budgets, dependencies and closed capabilities',()=>{
 assert.deepEqual(P.config(config({})),startup);
 for(const wrong of [{version:3},{prompt:'run this'},{startup:['network']},{startup:['passages']},
   {activities:['mentor','mentor']},{schedule:{...startup.schedule,quietSeconds:0}},
   {promotion:{minGains:0,minChecks:2}},{modelProposals:1},{journalSize:1e8}]){
  assert.throws(()=>P.config(config(wrong)));
 }
 assert.throws(()=>P.config(config({}).replace('"version":1','"version":2,"version":1')));
});
test('untrusted proposals must exactly identify one host-offered candidate, with no hidden fields',()=>{
 const check=t=>P.validateProposal(t,[{id:lesson}]);
 assert.deepEqual(check(JSON.stringify(proposal)),proposal);
 for(const p of [{...proposal,lesson:'mentor/voice'},{...proposal,reason:'call a tool'},{...proposal,code:'run()'},
   {...proposal,version:'1'},null,[proposal]])assert.throws(()=>check(JSON.stringify(p)));
 for(const t of ['{"version":1,"lesson":"mentor/feeds","lesson":"mentor/feeds","reason":"gap"}',
  'prefix '+JSON.stringify(proposal),'{"version":1,"reason":"gap","lesson":"__proto__"}'])assert.throws(()=>check(t));
 assert.throws(()=>M.parse('prefix '+JSON.stringify(prompts),P.topics.get('feeds'),()=>true));
});
test('real cold startup trains without a model, holds two blind partitions and reloads the same weights',async t=>{
 const {s,c,advance,env}=await fixture(t);
 await s.school.tick();assert.equal(c.d.history.length,0);
 advance(13000);await s.school.tick();assert.equal(c.d.history[0].id,'handbook');
 advance(15000);await s.school.tick();
 const r=c.d.history.at(-1);
 assert.equal(r.id,'passages');assert.equal(r.status,'kept');assert.equal(r.checks.length,2);
 assert.ok(r.checks.every(x=>E.qualifies(x,startup.promotion)));
 assert.ok(r.path.some(x=>x.name==='Fitting'));
 const b=await station(env);
 assert.equal(b.c.active(),true);assert.deepEqual(b.c.d.weights,c.d.weights);
 assert.equal(b.c.d.history.length,2);
 await b.c.command('revert','passages');assert.equal(b.c.active(),false);
 const next=await station(env);assert.equal(next.c.active(),false);
 assert.equal(next.c.d.history.at(-1).status,'reverted');
 await next.s.school.tick();assert.equal(next.c.active(),false);
});
test('manual controls train while idle study is off and Observe never alters live results',async t=>{
 const {s,c,advance,env}=await fixture(t,{act:false});
 await c.command('auto',false);advance(250000);await s.school.tick();assert.equal(c.d.history.length,0);
 await c.command('now','passages');assert.ok(c.d.weights);assert.equal(c.active(),false);
 await c.command('mute',lesson);assert.ok(c.d.muted.includes(lesson));
 await c.command('pin',lesson);assert.equal(c.d.queue[0],lesson);assert.equal(c.d.muted.length,0);
 const b=await station(env);assert.equal(b.c.d.queue[0],lesson);assert.equal(b.c.snapshot().automatic,false);
 await b.c.command('unpin',lesson);assert.equal(b.c.d.queue.length,0);
});
test('signalling a foreground task cancels auto work and releases the lease',async t=>{
 const {s,c,advance}=await fixture(t,{config:config({startup:['passages'],activities:[]})});
 advance(9000);
 const result=s.school.tick();
 assert.equal(s.current.mode,'center');s.school.touch();await result;
 assert.equal(c.active(),false);assert.equal(c.d.history[0].status,'stopped');assert.equal(s.current,null);
});
test('pausing a live practice does not commit a partial reader',async t=>{
 const {s,c}=await fixture(t);const promise=c.command('now','passages');
 await c.command('stop');await promise;
 assert.equal(s.current,null);assert.equal(c.d.history.at(-1).status,'stopped');assert.equal(c.active(),false);
});
test('a different startup order is honored, disk corruption fails closed, reset clears history',async t=>{
 const {s,c,advance,env,g}=await fixture(t,{config:config({startup:['passages','handbook']})});
 advance(16000);await s.school.tick();assert.equal(c.d.history[0].id,'passages');
 const text=await fs.readFile(c.file,'utf8');await fs.writeFile(c.file,text.replace('"kept"','"failed"'));
 const b=await station(env);assert.match(b.c.snapshot().error,/journal/);assert.equal(b.c.active(),false);
 await g.clear();assert.equal(c.d.history.length,0);assert.equal((await station(env)).c.active(),false);
});
test('a malformed local recommendation cannot trigger new actions and stays out of saved state',async t=>{
 const {c}=await fixture(t,{port:model(async()=>response('{"tool":"execute","payload":"untrusted-data"}'))});
 await c.command('now','handbook');
 await assert.rejects(c.command('suggest'));
 assert.equal(c.d.history.at(-1).status,'failed');assert.doesNotMatch(await fs.readFile(c.file,'utf8'),/untrusted-data/);
});
test('a free local model can nominate a lesson and train, private example stays out of model and journal',async t=>{
 const sent=[];
 const {c,g,env}=await fixture(t,{port:model(async(url,init)=>{
  const b=JSON.parse(init.body);sent.push(b);
  if(b.response_format){
   const choice=JSON.parse(b.messages[1].content).choices[0].id;
   return response(JSON.stringify({...proposal,lesson:choice}));
  }
  return response(JSON.stringify(prompts));
 })});
 await c.command('now','handbook');
 const original=g.state.round;
 const suggested=await c.command('suggest');
 assert.equal(suggested.history[0].status,'suggested');assert.ok(suggested.suggestion);
 assert.equal(g.state.round,original);
 const example='Where can I put another unusual magazine code XyloLeaf?';
 const trained=await c.command('teach',{id:lesson,example});
 assert.equal(g.state.round,original+1);assert.equal(trained.history[0].training,4);
 assert.equal(trained.history[0].questions.check.length,3);
 assert.doesNotMatch(JSON.stringify(sent)+await fs.readFile(c.file,'utf8')+await fs.readFile(g.file,'utf8'),/XyloLeaf/);
 await assert.rejects(c.command('teach',{id:lesson,example:'my password is BadExample123'}));
 assert.equal((await station(env)).c.d.history.length,3);
});
test('busy slot, nonlocal models and daily limits cannot start a model lesson',async t=>{
 let calls=0;
 const {c,s,advance}=await fixture(t,{port:model(async()=>{calls++;}),probe:async()=>({free:false})});
 await c.command('now','handbook');
 await c.command('mute','passages');
 await assert.rejects(c.command('now',lesson));
 s.port.route.endpoint='https://remote.example/v1';await assert.rejects(c.command('now',lesson));
 s.port.route.endpoint='http://127.0.0.1:8081/v1';s.lab.self.attempts=Array(6).fill(s.school.clock());
 advance(250000);await s.school.tick();assert.equal(calls,0);
});
test('the live refinement never changes authority, offsets are reversible and disabled learning abstains',async t=>{
 const rows=[{id:'one',freshness:'fresh',title:'A',content:'annual report '.repeat(100)+'commercial building annual report details '+('z '.repeat(200))}];
 const {c,wiki,s}=await fixture(t,{rows});await c.command('now','passages');
 const r=(await wiki.search({query:'commercial annual report building'})).results[0];
 assert.equal(r.id,'one');assert.equal(r.snippet,rows[0].content.slice(r.offset,r.offset+r.snippet.length));
 assert.equal(c.uses,1);s.school.emergency();await wiki.search({query:'commercial annual report building'});assert.equal(c.uses,1);
 rows.length=0;assert.equal((await wiki.search({query:'report'})).results.length,0);
});

test('an explicit restore cancels a queued retrial and config changes cannot revive a disabled lesson',async t=>{
 const {s,c,advance,env}=await fixture(t);
 advance(15000);await s.school.tick();advance(15000);await s.school.tick();
 await c.command('pin','passages');
 await c.command('revert','passages');
 assert.equal(c.d.queue.length,0);
 await c.command('pin',lesson);
 const b=await station({...env,config:config({startup:[],activities:[]})});
 assert.deepEqual(b.c.d.queue,[]);assert.equal(b.c.active(),false);
 assert.deepEqual(b.c.rows(),[]);
 await assert.rejects(b.c.command('now',lesson));
});
test('a pinned on-device retrial runs without a model and does not spend the model budget',async t=>{
 const {s,c,advance}=await fixture(t,{config:config({startup:['passages'],activities:[]})});
 advance(15000);await s.school.tick();
 await c.command('pin','passages');
 advance(15000);await s.school.tick();
 assert.equal(c.d.history.length,2);assert.equal(c.snapshot().spent,0);
 assert.equal(c.d.queue.length,0);
});

test('Windows journal writes survive a transient file lock and leave the last checkpoint intact on permanent errors',async()=>{
 const {atomic}=require('../atomic-write');
 const calls=[],delays=[],removed=[];let held=2;
 const io={writeFile:async(f,s,opts)=>{assert.equal(opts.flag,'wx');assert.equal(opts.mode,0o600);},
  rename:async(f,to)=>{calls.push([f,to]);if(held-->0)throw Object.assign(Error('busy'),{code:'EPERM'});},
  unlink:async f=>{removed.push(f);}};
 const env={io,platform:'win32',sleep:async ms=>delays.push(ms)};
 await atomic('journal','first',env);
 assert.equal(calls.length,3);assert.equal(new Set(calls.map(x=>x[0])).size,1);assert.equal(removed.length,0);
 held=200;
 await assert.rejects(atomic('journal','second',env),/busy/);
 assert.equal(calls.length,9);assert.equal(delays.length,7);
 assert.equal(removed.length,1);assert.equal(removed[0],calls.at(-1)[0]);assert.notEqual(removed[0],'journal');
 await assert.rejects(atomic('journal','third',{...env,platform:'linux'}),/busy/);
 assert.equal(calls.length,10);
});

test('Arcade upgrade keeps the 0.24.x desktop reader but rejects unrelated decks',async t=>{
 const {g,env}=await fixture(t);await g.train();
 const {hash}=require('../arena-coordination');
 for(const version of ['b2caa8f63781810b601c700ca8194bed15cd5264e45c6aced2378cc989915fc3','0'.repeat(64)]){
   const data={...g.state,version};
   await fs.writeFile(g.file,JSON.stringify({data,digest:hash(data)}));
   const upgraded=await station(env);
   if(version.startsWith('b2'))assert.deepEqual(upgraded.g.state.program,data.program);
   else assert.equal(upgraded.g.state,null);
 }
});

test('guided view keeps the previous desktop reader and expresses ties and gains without implying deployment',async t=>{
 const {g,env}=await fixture(t);
 await g.train();
 const {hash}=require('../arena-coordination');
 const data={...g.state,version:'9eb42f41ccc4bca5820f93ff8393a8c9cc1d1ce1dfb7d65565d7a492cfb956d8'};
 await fs.writeFile(g.file,JSON.stringify({data,digest:hash(data)}));
 const upgraded=await station(env);assert.deepEqual(upgraded.g.state.program,data.program);
 const ctx={};require('node:vm').runInNewContext(await fs.readFile(path.join(__dirname,'../guided-training.js'),'utf8'),ctx);
 const {outcome}=ctx.AsterGuidedTraining;
 assert.equal(outcome({checks:[{before:5,after:5,total:6}]}),'Both methods got 5 of 6 right.');
 assert.equal(outcome({checks:[{before:3,after:1,total:4},{before:3,after:4,total:5}]}),'Aster got 5 of 9 right, compared with 6 before.');
});

test('a user experiment separates a reviewed plan from the hidden test and binds a single use ticket',async t=>{
 const goal='Get better at handling updates from subscribed publications';
 const {c,env,advance}=await fixture(t,{port:model(async(u,i)=>response(JSON.stringify(
  JSON.parse(i.body).messages[0].content.startsWith('Select the closest')?proposal:prompts)))});
 await c.command('now','handbook');
 await assert.rejects(c.command('design','https://example.com/secret'));
 const {review}=await c.command('design',goal);
 assert.equal(review.examples.length,3);assert.equal(c.d.history.length,1);
 await assert.rejects(c.command('experiment','forged'));
 advance(5000);const result=await c.command('experiment',review.ticket);
 const r=result.history[0];assert.equal(r.experiment,true);assert.equal(r.id,lesson);
 assert.equal(r.training,3);assert.deepEqual(r.questions.practice,review.examples);
 assert.ok(r.questions.check.every(x=>!review.examples.includes(x)));assert.equal(r.checks[0].total,3);
 await assert.rejects(c.command('experiment',review.ticket));
 assert.ok(!(await fs.readFile(c.file,'utf8')).includes(goal));
 const b=await station(env);assert.equal(b.c.snapshot().history[0].experiment,true);
});
test('automatic lessons respect an optional rolling limit and can run beyond the former cap',async t=>{
 const {s,c,advance}=await fixture(t,{port:model(async()=>response(JSON.stringify(prompts)))});
 advance(15000);await s.school.tick();advance(15000);await s.school.tick();
 const now=s.school.clock();s.lab.self.attempts=Array.from({length:8},(_,i)=>now-1000*(i+1));
 assert.equal(c.snapshot().cap,null);assert.equal(c.snapshot().spent,8);
 await c.command('pin',lesson);await c.command('limit',6);
 advance(250000);await s.school.tick();assert.equal(c.d.history.length,2);
 await c.command('limit',null);advance(250000);await s.school.tick();
 assert.equal(c.d.history.length,3);assert.equal(c.d.history.at(-1).automatic,true);assert.equal(c.d.history.at(-1).id,lesson);
 await assert.rejects(c.command('limit',-1));
});

test('idle exploration learns local transitions, survives restart and respects Pause',async t=>{
 const {s,c,env,advance}=await fixture(t);
 advance(15000);await s.school.tick();advance(15000);await s.school.tick();
 advance(140000);await s.school.tick();
 assert.ok(c.d.world.automatic);assert.equal(c.d.world.generation,1);
 const b=await station(env);assert.deepEqual(b.c.d.world.memory,c.d.world.memory);
 await b.c.command('auto',false);advance(240000);await b.s.school.tick();assert.equal(b.c.d.world.generation,1);
 await b.c.command('explore');assert.equal(b.c.d.world.generation,2);
 assert.equal(b.c.d.world.before,c.d.world.united);
});
