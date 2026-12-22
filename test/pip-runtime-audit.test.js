'use strict';
// Exercise desktop policy, both schedulers and real worker checkpoints in a
// disposable profile. No Electron window, personal profile or model service.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {setTimeout:wait}=require('node:timers/promises');
const {StrategyLab}=require('../strategy-lab'),{PipHabitat}=require('../unit-pip-habitat');
const {DefenderEcology}=require('../defender-ecology'),{Companion}=require('../defender-companion');
const {Genesis}=require('../genesis-lab'),{Station}=require('../genesis-control');
const {Growth}=require('../arena-study'),{LocalWiki}=require('../local-wiki');
const {attach,validState}=require('../training-center'),{hash}=require('../arena-coordination');
const capsule=require('../pip-capsule');
const vm=require('node:vm');

test('desktop build includes the credential guard, training configuration and local grid data',async()=>{
 const {files}=require('../package.json').build;
 for(const file of ['credential-weights.json','training-startup.json','scripts/arc-training.json']){
  assert.ok(files.some(glob=>path.matchesGlob(file,glob)),file+' missing from desktop build');
  await fs.access(path.resolve(__dirname,'..',file));
 }
});

async function profile(t){
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-pip-runtime-'));
 const instances=[];
 let modelCalls=0;
 const denied=async()=>{modelCalls++;throw Error('Unexpected model access');};
 async function boot(){
  const habitat=await new PipHabitat(folder).load(),lab=await new StrategyLab(folder).load();
  const ecology=await new DefenderEcology(habitat,{directory:folder,
   adaptive:()=>lab.data.mode==='adaptive'&&!lab.unavailable}).load();
  const policy=()=>({learn:ecology.learning,act:ecology.intervene,mode:ecology.paused?'paused':habitat.mode});
  const companion=await new Companion({directory:folder,policy}).load();
  const memory=await new Genesis({folder,policy}).load();
  const s=new Station({lab:memory,port:{fetch:denied},key:()=>'offline',policy,focus:()=>companion.focus,
   event:()=>{},busy:()=>false});
  let offset=0;
  const h=s.teach({probe:denied,enabled:()=>false,canSeed:()=>!habitat.guardian.quarantined,
   clock:()=>Date.now()+offset});
  const g=await new Growth({folder,enabled:()=>policy().learn&&!h.stopped,act:()=>policy().act,
   encoderFactory:()=>null}).load();
  const wiki=new LocalWiki({file:path.join(folder,'empty-wiki.json'),library:{list:()=>[]}});
  require('../arena-mentor').attach(s,g);
  await require('../arena-workflows').attach(s,g,wiki,folder);
  const c=await attach(s,g,wiki,folder);
  c.brain=()=>capsule.summary(companion,ecology);
  c.curiosity=()=>capsule.curiosity(companion);
  const close=async()=>{
   h.close();c.abort();g.stop();
   await Promise.allSettled([c.cycle.job,s.current?.done,c.io,memory.pending,companion.pending,ecology.pending]);
  };
  instances.push(close);
  return {s,h,c,g,ecology,habitat,lab,close,advance:ms=>offset+=ms};
 }
 t.after(async()=>{
  for(const close of instances)await close();
  await fs.rm(folder,{recursive:true,force:true});
  assert.equal(modelCalls,0);
 });
 return boot;
}
async function completed(c,n){
 const until=Date.now()+30000;
 while((c.d.cycle.total<n||c.cycle.job)&&!c.error&&!c.fieldIssue&&Date.now()<until)await wait(25);
 assert.equal(c.d.cycle.total,n,c.error||JSON.stringify(c.cycle.status()));
 assert.ok(!c.fieldIssue&&!c.error);
 const {data,digest}=JSON.parse(await fs.readFile(c.file,'utf8'));
 assert.equal(hash(data),digest);
 assert.ok(validState(data));
 assert.equal(data.cycle.total,n);
 assert.equal(data.discovery.memory.round,n);
 assert.equal(data.discovery.explore.round,n);
 assert.equal(data.discovery.plan.forecast.round,n);
 assert.equal(data.discovery.spatial.seen,n*8);
 return data;
}
test('real timers repeat, save every learner and resume on a new desktop boot without idle model study',async t=>{
 const boot=await profile(t),a=await boot();
 assert.equal(a.habitat.mode,'observe');
 assert.equal(a.lab.data.mode,'adaptive');
 assert.ok(a.ecology.learning&&!a.ecology.intervene);
 a.h.wake();
 await a.c.command('auto',false);
 await a.c.command('field-cycle',true);
 const first=await completed(a.c,1);
 assert.equal(a.c.cycle.status().state,'cooling');
 const second=await completed(a.c,2);
 assert.deepEqual(second.discovery.undo.memory,first.discovery.memory);
 assert.deepEqual(second.discovery.undo.explore,first.discovery.explore);
 await a.close();
 const b=await boot();
 assert.equal(b.c.snapshot().automatic,false);
 assert.deepEqual(b.c.d.discovery,second.discovery);
 b.h.wake();
 const third=await completed(b.c,3);
 assert.deepEqual(third.discovery.undo.plan,second.discovery.plan);
 assert.equal(b.c.snapshot().spent,0);
 assert.equal(b.c.snapshot().discovery.active,false);
 await b.c.command('field-cycle',false);
 await b.close();
 const stopped=await boot();
 stopped.h.wake();
 assert.equal(stopped.c.cycle.timer,null);
 assert.equal(stopped.c.snapshot().discovery.round,3);
});

test('startup study, discovery and a foreground interruption respect the same desktop permissions',async t=>{
 const boot=await profile(t),{s,h,c,ecology,habitat,advance}=await boot();
 assert.equal(c.cfg.playground,true);
 assert.ok(c.snapshot().automatic);
 s.port.route={endpoint:'http://127.0.0.1:1234/v1',model:'fixture',pref:{chatOnly:false}};
 assert.equal(c.snapshot().model,false,'A local URL alone cannot enable model study');
 s.port.route=null;
 await c.command('field-cycle',true);
 advance(h.seedIdle+1);
 const launch=h.tick();
 assert.equal(h.checking,true);
 assert.equal(c.cycle.status().state,'waiting');
 assert.equal(await c.cycle.tick(),false);
 await launch;
 assert.equal(c.d.history.at(-1).id,'handbook');
 assert.ok(['kept','held'].includes(c.d.history.at(-1).status));
 assert.equal(c.d.cycle.total,0);
 const trial=c.cycle.tick();
 assert.ok(c.fieldCycling&&c.worldJob);
 await h.tick();
 assert.equal(c.live,null);
 assert.equal(s.current,null);
 await s.yieldToTask();
 assert.equal(await trial,false);
 assert.equal(c.d.cycle.total,0);
 assert.equal(c.d.discovery,undefined);
 advance(30000);
 ecology.paused=true;
 assert.equal(await c.cycle.tick(),false);
 assert.equal(c.cycle.status().state,'paused');
 ecology.paused=false;
 habitat.guardian.quarantined=true;
 assert.equal(await c.cycle.tick(),false);
 assert.equal(c.cycle.status().state,'paused');
 habitat.guardian.quarantined=false;
 assert.equal(await c.cycle.tick(),true);
 await completed(c,1);
});

// Use the shipping renderer, preload and IPC handler. Stub only Electron,
// the model transport and the renderer's timer to simulate two offline minutes.
async function connection({s,habitat}){
 const read=name=>fs.readFile(path.join(__dirname,'..',name),'utf8');
 const part=(source,from,to)=>{
  const a=source.indexOf(from),b=source.indexOf(to,a+1);
  assert.ok(a>=0&&b>a,'Missing desktop entry point '+from);
  return source.slice(a,b);
 };
 let handler,attempts=0,retry;
 const main=await read('main.js');
 const host={genesis:s,unitPip:habitat,controller:null,benchController:null,modelChanging:false,transferBusy:false,
  trusted:()=>{},ipcMain:{handle:(name,fn)=>{assert.equal(name,'connect');handler=fn;}},
  modelPort:{connect:async()=>{attempts++;throw Error('Offline');}},
  store:{setEndpoint:async()=>{}},unitSystemPrompts:new Set(),event:()=>{},evaluateCriticAvailability:()=>({})};
 s.busy=()=>!!(host.controller||host.modelChanging||host.benchController);
 vm.runInNewContext(part(main,'async function yieldStudy()','function syncPractice()')+
  part(main,"ipcMain.handle('connect',","ipcMain.handle('browse',"),host);
 const window={},electron={
  contextBridge:{exposeInMainWorld:(name,api)=>{window[name]=api;}},
  ipcRenderer:{invoke:(name,...args)=>{assert.equal(name,'connect');return handler({},...args);}}
 };
 vm.runInNewContext(await read('preload.js'),{require:name=>{assert.equal(name,'electron');return electron;}});
 const ui={window,taskRunning:false,$:()=>({value:'offline',classList:{remove:()=>{}}}),
  setTimeout:(fn,ms)=>{assert.equal(ms,15000);retry=fn;return fn;},clearTimeout:()=>{retry=null;}};
 vm.runInNewContext(part(await read('renderer.js'),'let connectionRetry=',"$('connect').onclick="),ui);
 await ui.connectModel(true);
 return {host,ui,connect:window.fieldwork.connect,attempts:()=>attempts,retry:()=>{
  const fire=retry;retry=null;assert.equal(typeof fire,'function');return fire();
 }};
}
test('offline model retries leave the idle clock and local lessons intact, successful changes invalidate prior work',async t=>{
 const boot=await profile(t),a=await boot(),{h,c,advance}=a;
 const since=h.since,version=h.version;
 const r=await connection(a);
 r.host.transferBusy=true;
 await assert.rejects(r.connect('during-profile-transfer',true),/Wait until/);
 r.host.transferBusy=false;
 assert.equal(r.attempts(),1);
 assert.equal(h.version,version);
 r.ui.taskRunning=true;
 await r.retry();
 assert.equal(r.attempts(),1);
 r.ui.taskRunning=false;
 for(let i=0;i<8;i++){
  advance(15000);
  await r.retry();
  const tick=h.tick();
  if(i===0){
   assert.ok(h.checking);
   const count=r.attempts();
   await r.retry();
   assert.equal(r.attempts(),count);
  }
  await tick;
  assert.equal(h.since,since);
  assert.equal(h.version,version);
 }
 assert.equal(r.attempts(),9);
 assert.ok(c.d.world&&c.d.discovery.history[0].auto);
 await c.command('field-cycle',true);
 const running=c.cycle.tick();
 assert.ok(c.fieldCycling);
 await r.retry();
 assert.equal(r.attempts(),9);
 assert.equal(h.version,version);
 await assert.rejects(r.connect('manual'),/Offline/);
 assert.equal(await running,false);
 assert.equal(h.version,version+1);
 assert.equal(c.d.cycle.total,0);
 r.host.modelPort.connect=async(_,verify)=>{r.host.controller={};verify();};
 await assert.rejects(r.connect('race',true),/task started/);
 r.host.controller=null;
 assert.equal(h.version,version+1);
 r.host.modelPort.connect=async(_,verify)=>{verify();return {endpoint:'local',model:'fixture'};};
 await r.connect('recovered',true);
 assert.equal(h.version,version+2);
 assert.equal(r.host.model,'fixture');
});
