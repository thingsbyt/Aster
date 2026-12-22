'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {PipHabitat}=require('../unit-pip-habitat'),{DefenderEcology}=require('../defender-ecology');
const {signal,extract}=require('../defender-signals'),{promoted,hydrate}=require('../defender-adaptation');
const {search,footprint}=require('../defender-structure'),O=require('./studio/originals.cjs');
const url='https://example.com/PRIVATE-CANARY';
const missing=(name='sandbox_read',args={path:'PRIVATE-CANARY'})=>signal(name,args,'Unknown M-730A',{ok:false,page:url});
const files=()=>signal('sandbox_list',{},'{}',{ok:true});
const read=(path='PRIVATE-CANARY')=>signal('sandbox_read',{path},{path,text:'Dispatch RUMELI-426'},{ok:true});
function setup(mode='protector',params={}){
 const parent=new PipHabitat(null,{mode});
 return new DefenderEcology(parent,{adaptive:()=>true,draw:()=>0,...params});
}
function start(e,kind='general',instance='masked-model'){
 e.receive('task-running',false);e.receive('task-running',true);e.context(instance,kind);
 return e.experiment(()=>{});
}
function exercise(e,success=true){
 const c=start(e),cue=c.observe(missing());
 c.observe(files());
 if(success)c.observe(read());
 c.finish(success);
 return {cue,c};
}
test('No activity on healthy work. First unfamiliar double miss creates two real isolated copies and one cue',()=>{
 const e=setup(),c=start(e),fork=e.parent.forkSpecialist.bind(e.parent),clones=[];
 e.parent.forkSpecialist=(...a)=>{const child=fork(...a);clones.push(child);return child;};
 for(let i=0;i<12;i++)assert.equal(c.observe(files()),'');
 assert.equal(e.born,0);assert.equal(c.observe(missing()),'');
 assert.match(c.observe(missing()),/file listing/);
 assert.equal(clones.length,2);assert.notEqual(clones[0].mind,clones[1].mind);
 assert.notEqual(clones[0].passport.thing_id,clones[1].passport.thing_id);
 for(const a of clones){
  assert.equal(a.statePath,null);assert.equal(a.passport.parent_id,e.parent.passport.thing_id);
  assert.throws(()=>a.forkSpecialist('Learning'));assert.equal(a.mind.ablations.freezePlasticity,true);
 }
 assert.equal(c.observe(missing()),'');assert.equal(e.active.size,0);assert.equal(e.born,2);
 assert.doesNotMatch(JSON.stringify(c.snapshot()),/PRIVATE|RUMELI|730A/);
});
test('Scope, task check, trial, baseline, promotion, reversal and cooling are distinct',()=>{
 const e=setup();let c=start(e);
 c.observe(missing());c.observe(files());c.observe(read('different'));c.finish(true);
 assert.equal(e.stats.routes.length,0);c=start(e);c.observe(missing());c.observe(files());c.observe(read());c.finish(false);
 assert.equal(e.stats.routes.length,0);
 assert.equal(exercise(e).cue,'');assert.equal(exercise(e).cue,'');
 const r=e.stats.routes[0];assert.equal(r.seen,2);assert.deepEqual(r.trial,[0,0]);assert.equal(promoted(r),false);
 for(let i=0;i<6;i++){
  e.draw=()=>0;assert.match(exercise(e).cue,/file listing/);
  e.draw=()=>99;assert.equal(exercise(e,false).cue,'');
 }
 assert.deepEqual(r.trial,[6,0]);assert.deepEqual(r.control,[0,6]);assert(promoted(r));
 e.draw=()=>0;exercise(e,false);exercise(e,false);
 assert(!promoted(r));assert.equal(r.cool,4);
 for(let i=0;i<4;i++)assert.equal(exercise(e).cue,'');
 assert.equal(r.cool,0);assert.match(exercise(e).cue,/file listing/);
});
test('Learns an unseen ordered diagnostic sequence from observations. Challenge rejects redoing probes.',()=>{
 const e=setup();
 const absent=()=>signal('record_evidence',{url},'No matching span',{ok:false});
 const recorded=()=>signal('record_evidence',{url},{sourceType:'source_page',url,excerpt:'PRIVATE',ref:'EV-13'},{ok:true});
 for(let k=0;k<2;k++){
  const c=start(e,'research');
  c.observe(absent());
  for(const name of ['view_page','read_article','read_page'])c.observe(signal(name,{},{url,text:'PRIVATE'},{ok:true,page:url}));
  c.observe(recorded());c.finish(true);
 }
 const c=start(e,'research'),msg=c.observe(absent());
 assert.match(msg,/inspect the current view then read the article then read the page/);
 assert.equal(c.snapshot().workers.length,3);
 assert.doesNotMatch(JSON.stringify(e.stats.routes),/PRIVATE|[Hh]ttps|matching span/);
 c.observe(recorded());c.observe(absent());c.finish(true);assert.deepEqual(e.stats.routes[0].trial,[0,1]);
 assert.equal(start(e,'coding').observe(absent()),'');assert.equal(start(e,'research','other-adapter').observe(absent()),'');
});
test('The challenge worker vetoes a recovered sequence already tried on this case',()=>{
 const e=setup(),c=start(e);c.observe(missing());c.observe(files());
 // A competing candidate becomes available after a first miss.
 e.stats.routes.push(...hydrate([{kind:'file',path:['files'],seen:3}]));
 assert.equal(c.observe(missing()),'');assert.match(c.snapshot().workers.at(-1).detail,/Already tried/);
});
test('Adaptive off, pause, study-only, observe, credential isolation and recall obey the existing boundaries',async()=>{
 for(const e of [setup('off'),setup('protector',{adaptive:()=>false})])assert.equal(start(e),null);
 const observing=setup('observe');exercise(observing);exercise(observing);assert.equal(exercise(observing).cue,'');
 const watch=setup();await watch.guide('study');exercise(watch);exercise(watch);assert.equal(exercise(watch).cue,'');
 for(const stop of [async e=>e.pause(true),async e=>e.forget(),async e=>e.receive('defender-signal','echo'),async e=>e.receive('task-running',false),async e=>{e.parent.guardian.quarantined=true;}]){
  const e=setup(),c=start(e);c.observe(missing());c.observe(files());await stop(e);
  c.observe(read());c.finish(true);assert.equal(e.stats.routes.length,0);
 }
});
test('Unsafe, stale, interrupted, malformed, or unconfirmed observations never promote a recovery',()=>{
 for(const s of [{tainted:true},{aborted:true},{steered:true},{denied:true},signal('read_page',{},'captcha required',{ok:false}),signal('read_page',{},'403 Forbidden',{ok:false})]){
  const e=setup(),c=start(e);c.observe(missing());c.observe(files());c.observe(s);c.observe(read());c.finish(true);assert.equal(e.stats.routes.length,0);
 }
 for(const n of [1,20]){
  const e=setup(),c=start(e);c.observe(missing());for(let i=0;i<n;i++)c.observe(files());c.observe(read());c.finish(n===1?null:true);
  assert.equal(e.stats.routes.length,0);
 }
 assert.deepEqual(hydrate([{kind:'file',path:['PRIVATE']},{kind:'shape',path:['files']},{kind:'file',path:['constructor']},{kind:'__proto__',path:['files']}]),[]);
});
test('Durable bounded numeric records, isolated by task, with a real forget path',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-controller-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const e=setup('protector',{directory:dir});exercise(e);exercise(e);await e.pending;
 const data=await fs.readFile(e.file,'utf8');assert.doesNotMatch(data,/PRIVATE|RUMELI|masked-model|730A/);assert(data.length<6000);
 const next=await new DefenderEcology(e.parent,{directory:dir,adaptive:()=>true,draw:()=>0}).load();
 assert.match(exercise(next).cue,/file listing/);await next.forget();assert.equal(exercise(next).cue,'');await next.pending;
});
test('Recovery signals are small and same-target proof is required across domains',()=>{
 const p={code:'x = 1\nassert x == 6'},q={code:'x = 6\nassert x == 6'};
 const miss=missing('sandbox_run_python',p),pass=signal('sandbox_run_python',q,{exitCode:0},{ok:true,verified:true});
 assert.equal(miss.scope,pass.scope);assert(pass.proved);
 assert.notEqual(miss.scope,missing('sandbox_run_python',{code:'assert True'}).scope);
 assert.equal(signal('sandbox_run_python',q,{exitCode:1},{ok:true,verified:true}).proved,false);
 assert.equal(signal('preview_test_key',{name:'x',key:'up',expression:'distance'},{},{ok:true,verified:false}).failed,true);
 assert.equal(signal('draft_edit',{name:'k'},{},{ok:true,changed:false}).proved,false);
 assert.equal(signal('draft_preview',{name:'k'},{},{ok:true,flat:true}).proved,false);
 assert.equal(signal('record_evidence',{url},{ref:'EV-34',excerpt:'x',url:'https://example.net/',sourceType:'source_page'},{ok:true}).proved,false);
 assert.equal(signal('read_page',{},{url,text:'snippet',sourceType:'search_results'},{ok:true,page:url}).proved,false);
 assert.equal(extract('ID RUMELI-426','RUMELI-426'),true);
 for(const claim of ['RUMELI','426','ID','LI-426','RUMELI-422'])assert.equal(extract('ID RUMELI-426',claim),false);
});

test('Unknown combinations of schema mismatches, learned fast path and strict fail closed',()=>{
 const e=setup(),bad={parts:[{shape:'beam',at:{z:1,y:'0.5',x:0},size:[['1','2','3']],color:'#556677'}]};
 const before=structuredClone(bad);
 for(let i=0;i<3;i++){
  const c=start(e,'studio'),a=search(c,'shape',bad,O.body);
  assert.deepEqual(a.parts[0].at,[0,.5,1]);assert.deepEqual(a.parts[0].size,[1,2,3]);
  assert.deepEqual(before,bad);
  if(i===2){assert.equal(c.probes,1);assert.equal(c.forks,0);}
  else assert.equal(c.forks,3);
  c.finish(true);
 }
 for(const val of ['1.2m','0xf','Infinity','1e400','',true,['1','2'],999999]){
  const c=start(e,'studio'),v=structuredClone(bad);v.parts[0].at.y=val;assert.equal(search(c,'shape',v,O.body),null);
 }
 assert.equal(search(start(setup('observe')),'shape',bad,O.body),null);
 assert.equal(search(start(e,'studio'),'command',bad,O.body),null);
 const m={assets:[{id:'a',category:'prop',design:'local',poses:[{z:'1',x:0,y:0}]}]};
 assert.equal(search(start(e,'studio'),'layout',m,O.manifest).assets[0].poses[0][2],1);
});
test('Rejecting all local hypotheses preserves the original output and the model retry count',async()=>{
 const E=require('./studio/engine.cjs');
 for(const valid of [true,false]){
  const c=start(setup(),'studio');let requests=0,asked=0;
  const output=await E.run({mode:'build',brief:'Build a prop in Blender',direct:true,web:false,originals:true,model:'test',refs:[]},{
   experiment:c,signal:new AbortController().signal,log(){},preview(){},record(){},closeView(){},
   async ask(sys,msg){
    if(sys.includes('scene director'))return JSON.stringify({assets:[{id:'post',category:'prop',design:'A short marker',at:[0,0,0]}]});
    if(sys.includes('3D artist')){
     requests++;return JSON.stringify({parts:[{shape:'box',size:[1,1,1],at:requests===1?{x:0,y:valid?'0.5':'10 feet',z:0}:[0,.5,0],color:'#765432'}]});
    }
    asked++;return JSON.stringify({reviews:[{id:JSON.parse(msg).checks[0].id,observed:'grounded',another:false,defect:''}]});
   },build:async()=>({checks:[{id:'post',bottom:0,triangles:12}],count:1}),
   frame:async(i,a,id,n)=>({image:'view'+[i,a,id,n].join('/'),contrast:100})
  });
  assert.equal(requests,valid?1:2);assert(asked>=2);assert.equal(output.passes.length,1);
  assert.deepEqual(output.passes[0].plan.assets[0].parts[0].at,[0,.5,0]);
 }
});
test('Blender dimensions challenge the original footprint, with guards on axes and scale',()=>{
 const water={id:'inlet',category:'water',poses:[[0,0,0,0,1]],design:'Approximately 1800 m east-west and 600 m north-south.'};
 const measured={metersXYZ:[2150,.133,601]};
 assert.match(footprint(water,measured)[0],/2150.*1800/);
 for(const a of [{...water,poses:[[0,0,0,90,1]]},{...water,category:'boat'},{...water,design:'Lots of water'}])assert.deepEqual(footprint(a,measured),[]);
});
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control'),{readCompletion}=require('../stream');
async function replay(e,answer='RUMELI-426',faults=1){
 const sent=[],saved=[],steps=[],states=[];
 const control=new RunControl(),call=(action,n)=>({index:0,id:'task'+n,function:{name:'sandbox',arguments:JSON.stringify({action,...(action==='read'?{path:'quay.txt'}:{})})}});
 const script=[...Array(faults).fill('read'),'list','read'];
 const fetchFn=async(_url,request)=>{
  sent.push(JSON.parse(request.body));const n=sent.length;assert(n<=script.length+2);
  const delta=n>script.length?{content:answer}:{tool_calls:[call(script[n-1],n)]};
  const s=JSON.stringify({choices:[{delta,finish_reason:n>script.length?'stop':'tool_calls'}]});
  return new Response('data: '+s+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
 };
 e.receive('task-running',true);
 const result=await runUnitAgent({endpoint:'http://127.0.0.1:8081/v1',model:'fixture',modelContext:131072,modelOutputLimit:4096,thinking:'none',maxSteps:7,control,activeSignal:control.signal,history:[],
  getSlots:()=>1,profileJson:'{}',getViewUrl:()=>'',readCompletion,fetchFn,event:(k,v)=>{e.receive(k,v);if(k==='oversight'&&v.experiment)states.push(v.experiment);},
  ecologyContext:(s,k)=>e.context('local',k),experiment:emit=>e.experiment(emit),ecologyHint:()=>e.takeHint(),
  ecologyProof:x=>e.receive('ecology-proof',x),saveUnitMetrics:async()=>{},saveHistory:async a=>saved.push(a),
  runLegacyTool:async name=>{
   steps.push(name);if(name==='sandbox_list')return JSON.stringify({files:[{path:'quay.txt',bytes:24}]});
   if(steps.length<=faults)throw Error('Unresolved local object, revision M17.');
   return JSON.stringify({path:'quay.txt',text:'Dispatch ID RUMELI-426'});
  }},'Use the sandbox to read quay.txt and return only the dispatch ID inside.');
 e.receive('task-running',false);
 return {steps,result,sent,states,saved};
}
test('Real task loop recovers a file, learns, advises after one miss, and omits suggestions from saved context',async()=>{
 const e=setup();
 for(let i=0;i<3;i++){
  const r=await replay(e);
  assert.equal(r.result.trace.status,'completed');
  assert.deepEqual(r.steps,['sandbox_read','sandbox_list','sandbox_read']);
  assert.equal(r.sent.length,4);assert.equal(e.stats.routes[0]?.seen,i+1);
  assert.equal(JSON.stringify(r.sent[1]).includes('Director recovery hypothesis'),i===2);
  assert.doesNotMatch(JSON.stringify(r.saved),/Director recovery hypothesis/);
  if(i===2)assert.equal(r.states.at(-1).workers.length,3);
 }
 const negative=await replay(e,'RUMELI-999');
 assert.deepEqual(e.stats.routes[0].trial,[1,1]);assert.equal(negative.states.at(-1).status,'Unresolved');
});
test('Real task loop forks on the second unfamiliar failure, with no extra model calls',async()=>{
 const r=await replay(setup(),'RUMELI-426',2);
 assert.equal(r.sent.length,5);assert.match(JSON.stringify(r.sent[2]),/Director recovery hypothesis/);
 assert.equal(r.states.at(-1).workers.length,2);
});

test('Exact value checks bind the label and cited file, reject alternatives, wrong IDs or extra prose',()=>{
 const {exactField}=require('../defender-signals'),q='Give me the dispatch ID in north.txt';
 const testValue=(s,t='Dispatch ID BAY-614')=>exactField(t,s,q,'north.txt');
 for(const text of ['**BAY-614**','The dispatch ID inside north.txt is:\n\n**BAY-614**','The dispatch ID is **BAY-614**.'])assert.equal(testValue(text),'BAY-614');
 for(const text of ['The dispatch ID in wrong.txt is BAY-614','The other code is BAY-614','BAY-614 or BAY-652','BAY-614 INVALID','BAY-615'])assert.equal(testValue(text),'');
 assert.equal(testValue('The dispatch ID is BAY-614','Dispatch ID BAY-614\nDispatch ID BAY-155'),'');
});
test('A fork budget cannot crowd out credential or process containment',()=>{
 const e=setup(),c=start(e);e.born=6;
 c.observe(missing());assert.equal(c.observe(missing()),'');assert.equal(c.forks,0);
 e.receive('defender-signal','redirect');assert(e.active.has('Credential'));assert(e.active.has('Process'));assert.equal(e.born,8);
});
test('Retained knowledge has a fixed capacity and no argument or code payloads',()=>{
 const possible=[];
 for(const a of ['errors','draft','find','state'])for(const b of ['errors','draft','find','state'])for(const d of ['errors','draft','find','state']){
  const path=[a,b,d];if(new Set(path).size===3)possible.push({kind:'preview',path,seen:3,opaque:'PRIVATE-CANARY'});
 }
 const rows=hydrate([...possible,...possible.map(r=>({...r,kind:'interaction',path:r.path.map(s=>s==='find'?'inspect':s)}))]);
 assert.equal(rows.length,32);assert.doesNotMatch(JSON.stringify(rows),/PRIVATE|opaque/);
 assert.equal(hydrate([{kind:['edit'],path:['draft']}]).length,0);
});
test('Functional learning spans distinct classes of host checks, independent of any renderer or model text',()=>{
 const cases=[
  ['python','read'],['edit','find'],['preview','state'],['interaction','errors'],['source','view'],['evidence','article']
 ];
 for(const [kind,step] of cases){
  const e=setup();
  for(let i=0;i<3;i++){
   const c=start(e,'bucket');
   const cue=c.observe({kind,scope:'work',failed:true});
   assert.equal(!!cue,i===2);
   c.observe({ok:true,step});c.observe({kind,scope:'work',proved:true});c.finish(true);
  }
  assert.deepEqual(e.stats.routes[0].path,[step]);assert.equal(e.stats.routes[0].seen,3);
 }
});

