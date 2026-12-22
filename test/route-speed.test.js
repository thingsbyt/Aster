'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const O=require('./studio/originals.cjs'),E=require('./studio/engine.cjs'),F=require('./studio/feedback.cjs');
const createAsk=require('./studio/model.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {ChatStore}=require('../chat-store.js');
const tower=()=>({id:'galata_tower',category:'building',design:'Galata Tower',poses:[[0,0,0,0,1]],route:[],speed:0});
const boat=(speed=5)=>({id:'ferry',category:'boat',design:'Passenger ferry',poses:[[2,0,0]],route:[[2,0],[2,12]],speed});
const normalize=a=>O.manifest({assets:[a]}).assets[0];
function harness(assets,repair,layout){
 const controller=new AbortController(),state={layouts:[],repairs:[],stages:[],modeled:[],built:[],messages:[],controller};
 const opts={mode:'build',originals:true,model:'test',direct:true,web:false,refs:[],brief:'Build a 3D district in Istanbul with Galata Tower and a moving ferry.'};
 const env={signal:controller.signal,stage:s=>state.stages.push(s),log:(r,t)=>state.messages.push(t),preview(){},closeView(){},record(){},
 async ask(sys,msg,pics,limit){
  if(sys.includes('scene director')){
   state.layouts.push(msg);
   return layout?layout(state.layouts.length,sys,msg,pics,limit):JSON.stringify({assets});
  }
  if(sys.includes('Correct only invalid')){
   state.repairs.push({msg:JSON.parse(msg),pics});
   return typeof repair==='function'?repair(controller):JSON.stringify(repair);
  }
  if(sys.includes('3D artist')){
   state.modeled.push(JSON.parse(msg).subject.id);
   return JSON.stringify({parts:[{shape:'box',color:'#888888',at:[0,.5,0],size:[state.modeled.length,1,1]}]});
  }
  const c=JSON.parse(msg).checks[0];
  return JSON.stringify({reviews:[{id:c.id,observed:'A grounded solid',defect:'',another:false}]});
 },
 async build(p){state.built.push(p);return {checks:p.assets.map(a=>({id:a.id,bottom:0})),count:p.assets.length};},
 async frame(i,a,id,n){return {image:'frame'+[i,a,id,n].join('/'),contrast:90};}
 };
 state.run=()=>E.run(opts,env);
 return state;
}
test('Fixed objects can specify zero, omit speed or animate in place',()=>{
 for(const speed of [0,undefined,null,1.2,-50,'N/A','0',false,{},[3]])for(const route of [[],undefined])
  assert.equal(normalize({...tower(),speed,route}).speed,0);
});
test('Moving speeds preserve the documented inclusive range, plausible units and existing default',()=>{
 for(const [value,n] of [[.01,.01],[70,70],['1.25',1.25],['.2 m/s',.2],[' 2.4 m/s ',2.4],[null,1.2]])
  assert.equal(normalize(boat(value)).speed,n);
 const a=boat();delete a.speed;assert.equal(normalize(a).speed,1.2);
 for(const bad of [0,-1,70.01,.009,Infinity,NaN,'12 km/h','4 mph','3m/s extra',false,[],[1],{},'0x22',''])
  assert.throws(()=>normalize(boat(bad)),{code:'ASTER_ROUTE_SPEED',asset:'ferry'});
});
test('Path validation remains active, even for zero speed',()=>{
 for(const route of [[[0,0]],[[0,0],[0,0]],[[0,0],[2,3],[0,0]],false])assert.throws(()=>normalize({...boat(0),route}));
 assert.throws(()=>normalize({...boat(),poses:[[0,0,0],[1,0,0]]}),/moving instance/);
});
test('Istanbul regression passes planning, modeling, assembly and mock review on the first attempt',async()=>{
 const h=harness([tower(),boat()]);const res=await h.run();
 assert.equal(h.layouts.length,1);assert.equal(h.repairs.length,0);
 assert.deepEqual(h.stages,['layout','modeling','export','vision']);
 assert.deepEqual(h.modeled,['galata_tower','ferry']);
 assert.equal(res.passes[0].status,'Model review complete');
 assert.deepEqual(O.assemble(h.built[0]).places.map(a=>a.speed),[0,5]);
 const prior=structuredClone(h.built[0]);prior.assets[0].speed=1.2;
 assert.deepEqual(O.validate(prior),h.built[0]);
});
test('One small speed request repairs multiple movers without a second plan or a geometry change',async()=>{
 const h=harness([tower(),boat(0),{...boat(100),id:'cat',category:'animal'},{...boat(5),id:'taxi'}],{speeds:{ferry:4.25,cat:1.5}});
 await h.run();
 assert.equal(h.layouts.length,1);assert.equal(h.repairs.length,1);
 assert.deepEqual(h.repairs[0].msg.subjects.map(s=>s.id),['ferry','cat']);
 assert.deepEqual(h.repairs[0].pics,[]);assert.ok(h.stages.includes('speed'));
 assert.deepEqual(h.built[0].assets.map(s=>s.speed),[0,4.25,1.5,5]);
 assert.deepEqual(h.built[0].assets[1].route,boat().route);
});
test('Unsafe or incomplete repair cannot change layout or trigger export',async()=>{
 for(const reply of [{},{speeds:{ferry:0}},{speeds:{ferry:1,tower:1}},{speeds:{ferry:2},assets:[]},{speeds:[]},{speeds:{toString:3}},()=>'{bad']){
  const h=harness([tower(),boat(0)],reply);
  await assert.rejects(h.run(),{code:'ASTER_ROUTE_SPEED',asset:'ferry'});
  assert.equal(h.layouts.length,1);assert.equal(h.repairs.length,1);assert.equal(h.built.length,0);assert.equal(h.modeled.length,0);
 }
});
test('Stop during correction cancels further work',async()=>{
 const h=harness([boat(-1)],c=>{c.abort();return '{"speeds":{"ferry":4}}';});
 await assert.rejects(h.run(),{name:'AbortError'});assert.equal(h.built.length,0);
});
test('Long safe identifiers are shortened deterministically without losing designs or routes',async()=>{
 const ids=['mosque_minaret_kucuk_ayasofya','mosque_minaret_kucuk_ayasofya_b'];
 const assets=ids.map((id,i)=>({...boat(i+1),id}));
 const a=harness(assets),b=harness(assets);await a.run();await b.run();
 assert.equal(a.layouts.length,1);assert.deepEqual(a.modeled,b.modeled);assert.notEqual(...a.modeled);
 assert.ok(a.modeled.every(s=>s.length===24));assert.deepEqual(a.built[0].assets.map(s=>s.speed),[1,2]);
 const duplicate=harness([assets[0],assets[0]]);await assert.rejects(duplicate.run(),/unique asset/);
 const unsafe=harness([{...assets[0],id:ids[0]+'/etc'}]);await assert.rejects(unsafe.run(),/Invalid id/);
});
function limited(){
 return createAsk({port:()=>({route:{endpoint:'http://127.0.0.1:8081/v1',model:'test'},fetch:async()=>({ok:true,json:async()=>({choices:[{finish_reason:'length',message:{content:'{"assets":['}}]})})}),busy:()=>false,scrub:s=>s},new AbortController().signal,()=>{});
}
test('Truncated model output gets exactly one compact retry and keeps the request',async()=>{
 const ask=limited();
 const h=harness([],null,(i,...args)=>i===1?ask(...args):JSON.stringify({assets:[tower(),boat()]}));
 await h.run();assert.equal(h.layouts.length,2);assert.ok(h.layouts[1].startsWith(h.layouts[0]));assert.match(h.layouts[1],/compactly/);
 const k=harness([],null,(_, ...args)=>ask(...args));await assert.rejects(k.run(),{code:'ASTER_OUTPUT_LIMIT'});
 assert.equal(k.layouts.length,2);assert.equal(k.built.length,0);
 const err=harness([],null,()=>{throw Error('Model HTTP 502')});await assert.rejects(err.run(),/HTTP 502/);assert.equal(err.layouts.length,1);
});
test('Wait timer is cleared on success and failure, and quiet during cancellation',async t=>{
 t.mock.timers.enable({apis:['Date','setInterval']});
 const c=new AbortController(),seen=[];
 const run=F.waitForReply(async()=>{t.mock.timers.tick(15000);c.abort();t.mock.timers.tick(15000);return 42;},n=>seen.push(n),c.signal);
 assert.equal(await run,42);assert.deepEqual(seen,[15]);
 await assert.rejects(F.waitForReply(async()=>{t.mock.timers.tick(15000);throw Error('cancel');},n=>seen.push(n)),/cancel/);
 t.mock.timers.tick(15000);assert.deepEqual(seen,[15,15]);
});
test('Failure status survives reopening the chat without saving raw model data',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-speed-test-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const a=new ChatStore(dir);await a.load();const id=a.data.activeId;
 await a.startTask(id,'Check a ferry.');
 const f=F.feedback('build');f.enter('speed');assert.match(f.waiting(30),/Route speed correction.*30s/);
 const e=O.speedError('ferry');e.message='sensitive reply text';
 const {report,summary}=f.failure(e);await a.saveOversight(id,report);
 await a.taskAction(id,'studio_failure',false,summary);await a.finishTask(id,'failed');
 const b=new ChatStore(dir);await b.load();const task=b.data.chats.find(c=>c.id===id).task;
 assert.equal(task.status,'failed');assert.deepEqual(task.oversight,report);
 assert.match(summary,/ferry/);assert.match(summary,/Blender export did not start/);
 assert.doesNotMatch(JSON.stringify(task),/sensitive reply text/);
 f.enter('export');f.enter('vision');assert.doesNotMatch(f.failure(e).summary,/did not start/);
 assert.match(f.failure({code:'ASTER_OUTPUT_LIMIT'}).summary,/reply limit/);
});
