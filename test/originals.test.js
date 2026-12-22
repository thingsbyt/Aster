'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const O=require('./studio/originals.cjs'),C=require('./studio/composer.cjs'),S=require('./studio/surface.cjs'),E=require('./studio/engine.cjs'),P=require('./studio/plans.cjs'),chat=require('./studio/chat.cjs');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const spec=(id,category='prop')=>({id,category,design:'Design '+id,poses:[[0,0,0]]});
const part=(shape='box',extra={})=>({shape,color:'#44bbff',size:[.2,.3,.2],at:[0,.15,0],...extra});
const brief={title:'Test',assets:[spec('west'),spec('east')]};
const plan=(assets)=>O.validate({format:O.format,assets});
const make=(s,parts,joints=[])=>O.asset(O.manifest({assets:[s]}).assets[0],{parts,joints},'fixture');
test('all production chat build routes select Originals Only, including edits and go-ahead',()=>{
 for(const text of ['Build a street in Blender','/blender a lamp','Make a walkable city','Build a 3D model of a cat','Build two people with Blender','i want a city (istanbul)']){
  assert.equal(chat.prepare(text,[],{},[]).originals,true,text);
 }
 const last={key:'abc'};
 assert.ok(chat.prepare('make it night',[],{blenderBuilds:[last]},[{role:'assistant',content:'Build abc'}]).originals);
 assert.ok(chat.prepare('build it now',[],{},[{role:'user',content:'Write a prompt for a 3D scene in Blender'},{role:'assistant',content:'An original scene made in Blender'}]).originals);
 assert.equal(chat.prepare('/blender demo',[],{},[]).mode,'demo');
 assert.equal(chat.prepare('write a prompt for a 3D scene',[],{},[]).mode,'enhance');
});
test('new scene uses exact model poses, no generated grid, kits, spare people, or fixtures',()=>{
 const a=make({...spec('only','building'),poses:[[7,0,4,15,.5]]},[part()]);
 const m=plan([a]);assert.deepEqual(P.validate(m),m);
 const w=O.assemble(m);
 assert.equal(w.assets[0].parts.length,1);assert.equal(w.places.length,1);
 assert.deepEqual(w.places[0].at,[7,0,4]);assert.deepEqual(w.roads,[]);
 assert.throws(()=>O.manifest({assets:[{...spec('no'),kind:'person'}]}));
 assert.throws(()=>O.body({kind:'person',parts:[part()]}));
 assert.throws(()=>O.body({parts:[]}));
});
test('same model geometry with rearranged parts and paint is rejected',()=>{
 const one=make(spec('left'),[part(),part('orb')]);
 const other=make(spec('right'),[part('orb',{color:'#aa2233'}),part()]);
 assert.notEqual(one.passport.digest,other.passport.digest);
 assert.equal(one.passport.shapeId,other.passport.shapeId);
 assert.throws(()=>plan([one,other]),/Duplicate shape/);
 one.parts[0].size[1]=.9;assert.throws(()=>plan([one]),/changed/);
});
test('loft, sweep and triangle cages compile in model space and validate topology',()=>{
 const parts=[{shape:'loft',rings:[[0,.2,.23],[.22,.15,.1],[.4,.08,.18]]},
 {shape:'sweep',points:[[0,0,0,.1],[.2,.5,0,.08],[.5,.55,.3,.05]]},
 {shape:'mesh',vertices:[[0,0,0],[1,0,0],[0,1,0]],faces:[[0,1,2]]}].map(p=>({...p,color:'#4afe11'}));
 const w=O.assemble(plan([make(spec('shape'),parts)]));
 assert.equal(Object.keys(w.surfaces).length,3);
 for(const shape of Object.values(w.surfaces)){
  assert.ok(shape.v.every(Number.isFinite));assert.ok(shape.f.every(n=>n>=0&&n<shape.v.length/3));
 }
 assert.throws(()=>S.make({...parts[2],faces:[[0,0,1]]}),/Degenerate/);
 assert.throws(()=>make(spec('shape'),[{...parts[1],points:[[0,0,0,1],[0,0,0,1]]}]));
 assert.throws(()=>make(spec('shape'),[{...parts[0],rings:[[1,1,1],[0,2,2]]}]));
});
test('reject malformed rig, transform, identifiers, paths and program-shaped payloads',()=>{
 for(const value of ['../bad','world','con','com9','__proto__','b'.repeat(25)])assert.throws(()=>make(spec(value),[part()]));
 for(const a of [part('python'),part('orb',{size:[2,0,1]}),part('orb',{joint:'missing'}),part('orb',{at:[1,2,Infinity]})])assert.throws(()=>make(spec('ok'),[a]));
 assert.throws(()=>make(spec('test'),[part()],[{id:'arm',parent:'arm',pivot:[1,0,0]}]));
 assert.throws(()=>make({...spec('test'),route:[[1,2],[1,2]]},[part()]));
 assert.throws(()=>O.manifest({assets:Array.from({length:65},(_,i)=>spec('a'+i))}));
 const clean=make(spec('safe'),[part('box',{script:'untrusted'})]);assert.ok(!JSON.stringify(clean).includes('untrusted'));
});
test('align separated rigid components with a recorded translation, never invent parts or change original plan',()=>{
 const obj=make(spec('actor','person'),[part('box',{size:[.4,1,.3],at:[0,.5,0]}),part('orb',{at:[0,1.29,0]})]);
 const before=structuredClone(obj);const out=O.assemble(plan([obj])).assets[0];
 assert.equal(out.parts.length,2);assert.ok(out.fit.moves.length);
 assert.ok(out.parts[1].at[1]<1.16);assert.deepEqual(obj,before);
 const detached=O.assemble(plan([make(spec('actor','person'),[part(),part('orb',{at:[0,1.5,0]})])])).assets[0];
 assert.ok(detached.fit.issues.length);
});
test('new budget permits over 20 individual assets, 90 parts per subject and 380 parts total',()=>{
 const a=Array.from({length:24},(_,i)=>make(spec('shape'+i),Array.from({length:i===0?100:16},(_,k)=>part('box',{at:[k*.1,i*.2,0]}))));
 assert.equal(plan(a).assets.length,24);
});
test('production composer makes isolated calls, reviews individual views and patches only the flagged part',async()=>{
 const calls=[],frames=[],reports=[];
 const result=await E.run({mode:'build',originals:true,direct:true,model:'fixture',brief:'Build a pair in Blender',refs:[]},{
  signal:new AbortController().signal,log(){},preview(){},closeView(){},record:r=>reports.push(r),
  async ask(sys,msg,images){
   const req=JSON.parse(msg);
   if(sys.includes('scene director'))return JSON.stringify(brief);
   if(sys.includes('3D artist')){
    calls.push(req.subject.id);assert.ok(!msg.includes(req.subject.id==='west'?'east':'west'));
    if(req.previous){assert.equal(images.length,2);return JSON.stringify({edits:[{index:0,set:{size:[.4,.3,.2]}}]});}
    return JSON.stringify({parts:[part(req.subject.id==='west'?'box':'orb')]});
   }
   const c=req.checks[0];frames.push(c.id);
   return JSON.stringify({reviews:[{id:c.id,observed:'An object on the ground plane',defect:c.id==='west'&&!reports.length?'increase width':'',another:false}]});
  },
  build:async p=>({checks:p.assets.map(a=>({id:a.id,bottom:0})),count:2}),
  frame:async(i,angle)=>({image:'view'+i+angle,contrast:400})
 });
 assert.deepEqual(calls,['west','east','west']);assert.deepEqual(frames,['west','east','world','west','world']);
 assert.equal(result.passes[1].status,'Model review complete');
 const [a,b]=reports.at(-1).plan.assets;
 assert.equal(a.parts[0].size[0],.4);assert.equal(a.passport.origin,'revised');
 assert.equal(b.passport.origin,'reused');assert.equal(b.passport.parent,reports[0].plan.assets[1].passport.digest);
});
test('invalid model output never falls back to a ready-made model',async()=>{
 let builds=0;
 await assert.rejects(E.run({mode:'build',originals:true,direct:true,brief:'Build a character',refs:[]},{
  signal:new AbortController().signal,log(){},build(){builds++;},ask:async()=>JSON.stringify({assets:[{id:'hero',kind:'person'}]})
 }));
 assert.equal(builds,0);
});
test('passports appear on the correct chat card and are suppressed if altered',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aster-original-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const folder=path.join(root,'Aster Studio','2026-12-14-12345678-abc','v1');
 fs.mkdirSync(folder,{recursive:true});
 const p=plan([make(spec('object'),[part()])]),r=require('./studio/receipts.cjs');
 for(const [f,v] of Object.entries({'plan.json':p,'index.html':'proof','passports.json':[p.assets[0].passport]}))fs.writeFileSync(path.join(folder,f),JSON.stringify(v));
 const ref=r.create(folder,p,{issues:[],missing:[],placements:1,frames:0});
 const request={documents:root,key:ref.key,list:[ref],action:'card'};
 assert.equal(r.access(request).passports[0].digest,p.assets[0].passport.digest);
 assert.throws(()=>r.access({...request,list:[]}));
 fs.writeFileSync(path.join(folder,'passports.json'),'[]');assert.equal(r.access(request).passports,null);
});

