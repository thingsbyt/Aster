'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {prepare,execute}=require('./studio/chat.cjs'),{route}=require('./studio/intent.cjs'),R=require('./studio/receipts.cjs');
const {RunControl}=require('../run-control'),{ChatStore}=require('../chat-store'),P=require('./studio/plans.cjs'),K=require('./studio/kit.cjs');
const research=require('./studio/research.cjs');
test('chat recognizes creation without a tool picker',()=>{
 for(const s of ['i want a city (istanbul)','make a 3D city','use blender to create a city','build a small 3d model of a boat','create a walkable district','create a Three.js city','can you build a castle in blender?','turn this into a 3D asset','research Istanbul then build a walkable neighborhood','/blender a ferry'])assert.equal(route(s)?.mode,'build',s);
 assert.equal(route('model this',{images:1})?.mode,'build');
 assert.equal(route('model this'),null);
 assert.equal(route('/blender demo').mode,'demo');
 assert.equal(route('/enhance Istanbul at night').mode,'enhance');
 assert.equal(route('enhance my prompt: create a 3D street').mode,'enhance');
});
test('instructions, negation and unrelated jobs stay in regular chat',()=>{
 for(const s of ['how do i tell it to use blender?','Can I use Blender to build an asset?','what is a 3d model?','build a 3d city without blender','please don’t use Blender, make a 3D city','do not build a 3d model','build a city in 2D','i want a city guide','write a story about a city','write a prompt to create a 3D model','gimme prompt','create a 3D game','build a 3D printer','i want a city budget','install Blender','use blender','I was trying to create a 3d city','my 3d model is broken','generate a 3D logo','I want to integrate blender abilities into Aster','i want you to create a city map','i need a 3D animation','why did you use Blender?','create a 3d scene, code only','write a script to build a 3D city','can you help me learn Blender?','a 3D model','i want a 3d printing tutorial'])assert.equal(route(s),null,s);
 assert.equal(prepare('',[{kind:'text',text:'Build a 3D model'}],{},[]),null);
});
test('prior build belongs to this chat only, and a new subject breaks implicit followup',()=>{
 const last={key:'2222333344445555'},history=[{role:'assistant',content:'Built.\nBuild '+last.key}];
 for(const s of ['make it night','add a boat','now change the color','recheck','make it sunset','remove the street lamps'])assert.equal(route(s,{last,history})?.prior,true,s);
 for(const s of ['add a reminder','make it a poem','add to my calendar','add a bookmark','write a prompt','how many lights?','add a shopping list'])assert.equal(route(s,{last,history}),null,s);
 assert.equal(route('build a new 3d world',{last,history})?.prior,false);
 assert.equal(route('make it night',{history}),null);
 assert.equal(route('make it night',{last,history:history.concat({role:'assistant',content:'hello'})}),null);
 assert.equal(route('go build it',{history:[{role:'assistant',content:'\x60\x60\x60text\nBuild a 3D neighborhood in Istanbul\n\x60\x60\x60'}]}).brief.trim(),'Build a 3D neighborhood in Istanbul');
});
test('public lookup uses only generic labels, approved read URLs and readable evidence',async()=>{
 const secret='never_transmit_this';
 for(const s of ['no web research','private','offline','never browse','do not search','local only'])assert.equal(route('Build a 3D car, '+s).web,false);
 const logs=[],saved=[];
 const facts=await research.gather(research.subject('Istanbul '+secret),{check:()=>{},signal:new AbortController().signal,record:e=>saved.push(e),tool:async(n,a)=>{
  logs.push([n,a]);
  return n==='search_web_parallel'?JSON.stringify({searches:[{links:[{href:'file:///x'},{href:'https://example.org/a'},{href:'https://example.org/b'},{href:'https://example.com/c'}]}]}):JSON.stringify({pages:[{readable:true,url:'https://example.org/a',text:'Istanbul architecture includes the Galata tower near the waterfront.'},{url:'https://example.com/c',text:'Istanbul',readable:false}]});
 }});
 assert.deepEqual(logs[1][1].urls,['https://example.org/a','https://example.com/c']);assert.ok(!JSON.stringify(logs).includes(secret));assert.equal(facts.length,1);assert.deepEqual(facts,saved);
});
function env(t){
 const documents=fs.mkdtempSync(path.join(os.tmpdir(),'aster081-'));t.after(()=>fs.rmSync(documents,{recursive:true,force:true}));
 const plan={title:'Lantern',layout:'exhibit',assets:[{id:'light',kind:'lamp'}]},calls=[],directions=[],progress=[];
 const A={documents,control:new RunControl(),chatId:'fixture',attached:[],check:()=>{},log:(...m)=>progress.push(m),port:()=>({route:{}}),scrub:s=>s,preview(){},direction:x=>directions.push(x),hasBlender:()=>true,
 ask:async(sys,input,pics)=>{
  calls.push([sys,input,pics]);
  if(sys.includes('art director of Aster'))return JSON.stringify(plan);
  if(sys.includes('Review only'))return JSON.stringify({reviews:JSON.parse(input).checks.map(c=>({id:c.id,observed:'Visible base and glass visible in the center',defect:'',another:false}))});
  return 'Make a brass lantern with a broad base';
 },
 createHost:(docs,signal,log,ready)=>({
  closeView(){},record(){},
  async build(p,pass){
   const folder=path.join(docs,'Aster Studio','2026-12-14-12345678-123','v'+pass);
   fs.mkdirSync(folder,{recursive:true});
   for(const [k,v] of Object.entries({'index.html':'local file','world-view-1.jpg':'frame','plan.json':JSON.stringify(p)}))fs.writeFileSync(path.join(folder,k),v);
   ready(folder,p,pass);return {checks:[{id:'light',bottom:0}],count:1};
  },
  async frame(){return {image:'data:image/jpeg;base64,AAAA',contrast:100};}
 })};
 return {A,plan,calls,progress,directions};
}
const job=()=>route('Make a 3D lamp, offline');
test('one direct planning call, separate asset and world reviews, restored export and scoped open',async t=>{
 const {A,calls}=env(t),r=await execute(job(),A);
 assert.equal(calls.length,3);assert.match(calls[0][0],/art director of Aster/);assert.ok(r.complete);
 assert.equal(r.build.frames,6);
 const C=await new ChatStore(A.documents).load(),id=C.data.activeId;
 await C.saveBlenderTurn(id,[{role:'assistant',content:r.answer}],r.build);
 const chat=await (await new ChatStore(A.documents).load()).get(id),list=chat.blenderBuilds;
 assert.equal(prepare('add a table',[],chat,chat.history).last.key,r.build.key);
 const opened=[],request={documents:A.documents,list,key:r.build.key,action:'view',shell:{openPath:p=>opened.push(p),showItemInFolder:p=>opened.push(p)}};
 R.access(request);R.access({...request,action:'folder'});assert.equal(opened[0],opened[1]);
 assert.match(R.access({...request,action:'card'}).photo,/image\/jpeg/);assert.equal(R.plan(A.documents,r.build).title,'Lantern');
 assert.throws(()=>R.access({...request,list:[]}));assert.throws(()=>R.access({...request,key:'../index.html'}));assert.throws(()=>R.access({...request,action:'run'}));
 fs.appendFileSync(opened[0],'tamper');assert.throws(()=>R.access(request),/changed/);
 assert.throws(()=>R.plan(A.documents,{...r.build,name:'../other'}));
});
test('attached images enter vision. Unreviewable images stay incomplete',async t=>{
 const {A,calls}=env(t);
 A.attached=[{kind:'image',data:'sample'}];
 A.nativeImage={createFromDataURL:data=>({isEmpty:()=>false,getSize:()=>({width:500,height:300}),toJPEG:()=>Buffer.from(data)})};
 const base=A.createHost;A.createHost=(...args)=>({...base(...args),frame:async()=>null});
 const r=await execute(job(),A);
 assert.equal(calls[0][2][0],'data:image/jpeg;base64,c2FtcGxl');assert.equal(r.complete,false);assert.equal(r.build.status,'Partial / review incomplete');
 A.attached=Array(4).fill(A.attached[0]);await assert.rejects(execute(job(),A),/three reference/);
});
test('stop cancels a model request without starting an export',async t=>{
 const {A}=env(t);let called=false;
 A.ask=async(a,b,c,d,signal)=>{called=true;A.control.stop();signal.throwIfAborted();};
 await assert.rejects(execute(job(),A),{name:'AbortError'});assert.ok(called);assert.equal(A.control.requestController,null);
});
test('steering supersedes the pending plan',async t=>{
 const {A,calls,directions}=env(t),base=A.ask;let first=true;
 A.ask=async(...args)=>{if(first){first=false;A.control.steer('make it brass');args.at(-1).throwIfAborted();}return base(...args);};
 const r=await execute(job(),A);assert.ok(r.complete);assert.deepEqual(directions,['make it brass']);assert.match(calls[0][1],/make it brass/);
});
test('enhancement never starts Blender',async t=>{
 const {A,calls}=env(t);A.hasBlender=()=>false;
 const r=await execute(route('/enhance a lamp'),A);assert.match(r.answer,/brass/);assert.equal(calls.length,1);assert.equal(r.build,undefined);
});
test('design controls change exported geometry and prevent duplicated landmarks',()=>{
 const plan=P.validate({layout:'city',blocks:2,assets:[{id:'tower',kind:'tower',profile:'round',landmark:true},{id:'home',kind:'house',roofColor:'#b22222'},{id:'tree',kind:'tree',profile:'columnar'},{id:'shop',kind:'workshop',profile:'arched'}]});
 const w=K.assemble(plan);assert.equal(w.places.filter(p=>p.id==='tower').length,1);
 assert.ok(w.assets[0].parts.some(p=>p.shape==='cone'&&p.size[0]>6));assert.ok(w.assets[1].parts.some(p=>p.size[0]>7&&p.color==='#b22222'));
 assert.ok(w.assets[2].parts.every(p=>p.size[0]<1.5));assert.ok(w.assets[3].parts.some(p=>p.rot[2]===90));
});
test('automatic repairs preserve approved assets, user edits can replace them',()=>{
 const old=P.validate({layout:'street',assets:[{id:'home',kind:'house',roofColor:'#b22222'},{id:'tree',kind:'tree',profile:'columnar'}]});
 const edit={layout:'street',assets:[{id:'home',kind:'house',color:'#abcdef'},{id:'tree',kind:'tree',color:'#4a5e33'}]};
 const fixed=P.reuse(structuredClone(edit),old,['tree / Change foliage color']);
 assert.deepEqual(fixed.assets[0],old.assets[0]);assert.equal(fixed.assets[1].profile,'columnar');assert.equal(fixed.assets[1].color,'#4a5e33');
 assert.equal(P.reuse(edit,old).assets[0].color,'#abcdef');
 assert.throws(()=>P.reuse({assets:[old.assets[1]]},old,['tree / Shape']),/retain/);
});
test('repair only reuses accepted views when the geometry and images both match',async()=>{
 const E=require('./studio/engine.cjs');
 for(const changed of [false,true]){
  let pass=0,requests=[];
  const plan={assets:[{id:'lamp',kind:'lamp'},{id:'tree',kind:'tree'}]};
  const result=await E.run({mode:'build',direct:true,brief:'Street furniture',refs:[]},{
   signal:new AbortController().signal,log(){},preview(){},record(){},closeView(){},
   async ask(sys,input){
    if(sys.includes('art director of Aster')){
     if(pass)plan.assets[1].color='#224411';
     return JSON.stringify(plan);
    }
    const ids=JSON.parse(input).checks.map(c=>c.id);requests.push(ids);
    return JSON.stringify({reviews:ids.map(id=>({id,observed:'Visible base at floor level',defect:id==='tree'&&pass===1?'Need green leaves':'',another:false}))});
   },
   async build(p,n){pass=n;return {checks:p.assets.map(a=>({bottom:0,id:a.id})),count:2};},
   async frame(i,a){return {image:'jpeg-'+i+'-'+a+(changed?pass:''),contrast:100};}
  });
  assert.equal(result.passes.length,2);assert.deepEqual(requests[2],changed?['lamp','tree']:['tree']);assert.deepEqual(requests[3],['world']);
  assert.equal(result.passes.at(-1).reviewed,3);assert.equal(result.passes.at(-1).status,'Model review complete');
 }
});

