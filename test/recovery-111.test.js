'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const O=require('./studio/originals.cjs'),S=require('./studio/surface.cjs'),R=require('./studio/recovery.cjs'),D=require('./studio/radii.cjs');
const E=require('./studio/engine.cjs'),chat=require('./studio/chat.cjs'),{RunControl}=require('../run-control'),{ChatStore}=require('../chat-store');
const brief='Build an interactive 3D recreation of Istanbul using headless Blender, delivered as a standalone offline HTML experience.\nRESEARCH\nStudy real photographs.';
const wet={id:'estuary',category:'water',poses:[[0,0,0]],design:'Wide quiet sea inlet 1800 m by 600 m'};
const post={id:'pier',category:'prop',poses:[[0,0,3]],design:'Slim marker'};
const buoy={id:'float',category:'prop',poses:[[1,0,3]],route:[[1,3],[2,3]],speed:1.4,design:'Drifting float'};
const loft=rings=>({shape:'loft',sides:12,rings,color:'#006088'}),sweep=points=>({shape:'sweep',points,sides:12,color:'#688571'});
const lake={parts:[loft([[0,900,300],[.08,896,295]])]};
const marker={parts:[sweep([[0,0,0,.1],[0,1,0,.1],[0,2,0,0]])]};
const broken={parts:[sweep([[0,0,0,.1],[0,1,0,-1],[0,2,0,0]])]};
const body=p=>O.body({parts:[p]}).parts[0];
const temp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'aster-test111-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
test('Landscape widths use city scale, untrusted types and ordinary assets stay bounded',()=>{
 const a=O.asset(O.manifest({assets:[wet]}).assets[0],lake,'model');
 O.landscapeBounds(a);
 const p=O.validate({assets:[a],format:O.format}),w=O.assemble(p);
 assert.equal(w.assets[0].fit.bounds[1][0],900);assert.equal(w.assets[0].fit.bounds[0][2],-300);assert(w.width>=1800);
 for(const cat of ['prop','person','boat','building',undefined])assert.throws(()=>O.body(lake,cat),{code:'ASTER_RADIUS'});
 for(const cat of ['water','terrain','road']){
  assert.equal(O.body(lake,cat).parts[0].rings[0][1],900);
  assert.throws(()=>O.body({parts:[loft([[0,1201,1],[1,1,1]])]},cat),{code:'ASTER_RADIUS'});
  assert.throws(()=>O.body({parts:[loft([[0,1,1],[257,1,1]])]},cat));
 }
 const wall=O.asset(a,{parts:[loft([[0,900,300],[180,897,298]])]},'model');
 assert.throws(()=>O.landscapeBounds(wall),{code:'ASTER_WATER_PLANE'});
 assert.doesNotThrow(()=>O.landscapeBounds({...wall,design:'Waterfall'}));
});
test('True endpoint tapers produce closed oriented two-manifold geometry',()=>{
 for(const p of [loft([[0,0,0],[1,1,2],[2,0,0]]),loft([[0,.0001,.0001],[1,0,0]]),sweep([[0,0,0,0],[0,1,0,1],[0,2,0,0]]),sweep([[0,0,0,.1],[0,0,2,0]])]){
  const {v,f}=S.make(body(p)),edges=new Set();
  assert(v.every(Number.isFinite));
  for(let i=0;i<f.length;i+=3){
   const [a,b,c]=f.slice(i,i+3);
   for(const [x,y] of [[a,b],[b,c],[c,a]]){
    assert.notEqual(x,y);assert(!edges.has(x+'/'+y));edges.add(x+'/'+y);
   }
  }
  for(const key of edges){const [x,y]=key.split('/');assert(edges.has(y+'/'+x));}
  assert.equal(v.length/3-edges.size/2+f.length/3,2);
 }
 assert.throws(()=>body(loft([[0,0,0],[1,0,0]])));
 assert.throws(()=>body(loft([[0,0,1],[1,1,1]])),{code:'ASTER_RADIUS'});
 assert.throws(()=>body(sweep([[0,0,0,1],[0,1,0,0],[0,2,0,1]])),{code:'ASTER_RADIUS'});
 assert.equal(body(loft([[0,'.003','1e-3'],[1,1,1]])).rings[0][1],.003);
 for(const val of [false,NaN,'','1e-400','1m',null,'0xff',{},257,-1])assert.throws(()=>body(sweep([[0,0,0,val],[0,1,0,.3]])),{code:'ASTER_RADIUS'});
});
test('Targeted correction accepts only validated radii, keeps the proposal immutable and respects cancellation',async()=>{
 const save=structuredClone(broken);
 for(const r of [{radii:[]},{radii:[1,2]},{radii:[900]},{radii:[0]},{radii:[.1],parts:[]},{radii:[true]},{radii:['1']}])
  assert.equal(await D.repair(broken,post,async()=>JSON.stringify(r),()=>{},()=>{}),null);
 await assert.rejects(D.repair(broken,post,async()=>{throw Error('Model HTTP 503')},()=>{},()=>{}),/503/);
 const c=new AbortController();
 await assert.rejects(D.repair(broken,post,async()=>{c.abort();return '{"radii":[0.1]}'},()=>{},()=>c.signal.throwIfAborted()),{name:'AbortError'});
 assert.deepEqual(broken,save);
});
function studioRun(assets,artist){
 const signals=[],built=[],opts={mode:'build',originals:true,direct:true,brief,refs:[],web:false,model:'model'};
 const h={log(...x){signals.push(x.join(' '));},signal:new AbortController().signal,preview(){},record(){},closeView(){},
  async ask(sys,msg,images,max){
   if(sys.includes('scene director'))return JSON.stringify({assets});
   if(sys.includes('3D artist')||sys.includes('Repair only invalid'))return artist(sys,msg,images,max);
   return JSON.stringify({reviews:[{id:JSON.parse(msg).checks[0].id,observed:'geometry visible',defect:'',another:false}]});
  },
  async build(p){built.push(p);return {checks:p.assets.map(a=>({id:a.id,bottom:0})),count:p.assets.length};},
  async frame(i,a,id,n){return {image:'view'+[i,a,id,n].join('/'),contrast:90};}
 };
 return {run:()=>E.run(opts,h),signals,built};
}
test('Truncation then radius failure still repairs the same proposal with one small request',async()=>{
 let seq=0;
 const h=studioRun([post],async(sys,msg,images,max)=>{
  if(++seq===1)throw Object.assign(Error('Output limit'),{code:'ASTER_OUTPUT_LIMIT'});
  if(seq===2){assert.match(msg,/output limit/);return JSON.stringify(broken);}
  assert.match(sys,/Repair only invalid/);assert(max<300);assert.deepEqual(images,[]);
  assert.equal(JSON.parse(msg).errors[0].row,1);return '{"radii":[0.1]}';
 });
 const r=await h.run();assert.equal(seq,3);assert.equal(r.deferred.length,0);
 assert.deepEqual(h.built[0].assets[0].parts,O.body(marker).parts);
});
test('Empty export, server errors and a single malformed design cannot masquerade as partial success',async()=>{
 for(const [assets,err] of [[[wet,post],/HTTP/],[[post],/pier/],[[wet,post],/pier/]]){
  const h=studioRun(assets,async()=>{if(err.source==='HTTP')throw Error('Model HTTP 503');return JSON.stringify(broken);});
  await assert.rejects(h.run(),err);assert.equal(h.built.length,0);
 }
});
test('Only the exact resume command recovers an appropriate chat. Offline output does not cancel explicit research',()=>{
 const prior={goal:brief,status:'failed',oversight:{kind:'scene',stage:'failed',lines:[{name:'Asset modeling failed'}]}};
 assert.equal(R.request('resume blender',prior).goal,brief);assert.equal(R.request('resume blender',prior).intent.web,true);
 for(const suffix of ['Do not browse.','Private.','No web.','Work offline.','Do not do any research.','Use local sources only.']){
  assert.equal(R.request('resume blender',{...prior,goal:brief+'\n'+suffix}).intent.web,false);
 }
 assert.equal(R.request('resume blender',{...prior,goal:brief.split('\n')[0]}).intent.web,false);
 assert.equal(R.request('should I resume blender?',prior),null);
 for(const task of [undefined,{...prior,status:'completed'},{...prior,directions:['stop']},{...prior,goal:'Use a browser instead'},{...prior,oversight:{kind:'other'}}])assert.throws(()=>R.request('resume blender',task));
 assert.throws(()=>R.request('resume blender',prior,[{}]));
});
test('Saved checkpoints survive a chat-store restart and never trust swapped geometry or paths',async t=>{
 const docs=temp(t),chats=await new ChatStore(docs).load(),id=chats.data.activeId;
 await chats.startTask(id,brief);
 const parent=path.join(docs,'Aster Studio','2026-01-01-fadeba30-eef');
 const m=O.manifest({assets:[wet,post]}),ref=R.snapshot(parent,m,brief);
 const a=O.asset(m.assets[0],lake,'local');
 const dir=path.join(parent,'designs-1'),file=path.join(dir,'estuary.json');
 fs.mkdirSync(dir);fs.writeFileSync(file,JSON.stringify(a));ref.assets.estuary=O.hash(a);
 await chats.saveStudioCheckpoint(id,ref);await chats.finishTask(id,'stopped');
 const loaded=await new ChatStore(docs).load(),prior=(await loaded.get(id)).task;
 const recorded=R.request('resume blender',prior).intent.recovery;
 const read=(r=recorded)=>R.restore(docs,r,brief,()=>{});
 assert.deepEqual(read().ready.get('estuary'),a);
 assert.throws(()=>read({...ref,name:'../other'}));assert.throws(()=>read({...ref,goal:'other'}));
 const other={...a,poses:[[12,0,0,0,1]]};fs.writeFileSync(file,JSON.stringify(other));
 assert.equal(read().ready.size,0);assert.equal(read({...ref,assets:{estuary:O.hash(other)}}).ready.size,0);
 fs.writeFileSync(path.join(parent,'layout-manifest.json'),'{}');assert.throws(()=>read(),/changed/);
 await loaded.saveStudioCheckpoint(id,null);assert.equal((await loaded.get(id)).task.studioResume,undefined);
});
test('A blocked asset is listed, the next one exports, and resume reuses it while preserving order and motion',async t=>{
 const docs=temp(t),calls=[],plans=[];let ref,n=0;
 const run=async recovery=>chat.execute({mode:'build',brief,originals:true,web:false,recovery},{
  attached:[],documents:docs,control:new RunControl(),chatId:'test',log(){},scrub:x=>x,check(){},preview(){},direction(){},
  hasBlender:()=>true,port:()=>({route:{model:'model'}}),saveCheckpoint:async r=>{ref=structuredClone(r);},
  async ask(sys,msg){
   if(sys.includes('scene director')){assert.equal(n,1);return JSON.stringify({assets:[post,buoy]});}
   if(sys.includes('3D artist')){
    assert.ok(ref?.layout);const id=JSON.parse(msg.split('\n')[0]).subject.id;calls.push(id);
    if(id==='pier')return JSON.stringify(n===1?broken:marker);
    return JSON.stringify({parts:[{shape:'orb',at:[0,.5,0],color:'#ee6622'}]});
   }
   if(sys.includes('Repair only invalid'))return '{"radii":[-2]}';
   return JSON.stringify({reviews:[{id:JSON.parse(msg).checks[0].id,observed:'Subject appears grounded.',another:false,defect:''}]});
  },
  createHost(d,sig,log,ready){
   const parent=path.join(d,'Aster Studio','2026-01-01-a1234567-00'+(++n));
   return {parent,closeView(){},record(){},checkpoint(a,pass){
    const dir=path.join(parent,'designs-'+pass);fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,a.id+'.json'),JSON.stringify(a),{flag:'wx'});
   },async build(p,i){
    const dir=path.join(parent,'v'+i);fs.mkdirSync(dir);plans.push(p);
    fs.writeFileSync(path.join(dir,'index.html'),'test');fs.writeFileSync(path.join(dir,'plan.json'),JSON.stringify(p));
    ready(dir,p,i);return {checks:p.assets.map(a=>({id:a.id,bottom:0})),count:p.assets.length};
   },async frame(i,a,id,pass){return {image:id+'-'+a+'-'+pass,contrast:90};}};
  }
 });
 const first=await run(null);assert(!first.complete);assert.match(first.answer,/Incomplete export\. Missing designs - pier/);
 assert.match(first.answer,/resume blender/);assert.match(first.build.status,/Partial/);assert.deepEqual(Object.keys(ref.assets),['float']);
 const next=await run(ref);assert.deepEqual(next.deferred,[]);
 assert.deepEqual(calls,['pier','pier','float','pier']);assert.deepEqual(plans[1].assets.map(a=>a.id),['pier','float']);
 assert.deepEqual(plans[1].assets[1],plans[0].assets[0]);assert.deepEqual(plans[1].assets[1].route,buoy.route);
 assert.equal(R.restore(docs,ref,brief,()=>{}).ready.size,2);
});
test('Defender presents field, part, limit and subject without printing the rejected model text',()=>{
 let error;try{body(loft([[0,'SECRET_TEXT',2],[1,2,1]]));}catch(e){error=e;}
 error.asset='quay';const f=require('./studio/feedback.cjs').feedback('build');f.enter('modeling');
 const text=JSON.stringify(f.failure(error));assert.match(text,/quay \/ part 1 \/ ring 1 \/ X radius non-numeric/);assert.doesNotMatch(text,/SECRET_TEXT/);
});

