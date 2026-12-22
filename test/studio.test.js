'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),P=require('./studio/plans.cjs'),K=require('./studio/kit.cjs'),H=require('./studio/host.cjs');
test('Studio planner, privacy, world viewer and bounded review suite',async()=>assert.ok(await require('./studio/checks.cjs').test()>=53));
test('Custom market hall is recognized, fits a lot, and blocks walking through walls',()=>{
 const plan=P.validate({layout:'city',blocks:2,assets:[{id:'hall',kind:'custom',parts:[{at:[0,3,0],size:[14,6,8],color:'#aa7788',shape:'box'}]}]});
 const scene=K.assemble(P.validate(plan));
 assert.equal(plan.assets[0].role,'building');assert.equal(scene.places.length,24);assert.equal(scene.obstacles.length,scene.places.length);
 assert.ok(scene.places.every(p=>p.scale>0&&p.scale*14<=7.82));
});
test('mesh indexes must be inside the vertex table',()=>{
 const g={beam:{v:[0,0,0,1,0,0,0,1,1],f:[0,1,2]}};
 H.validateGeometry(g,{assets:[]});g.beam.f[2]=3;assert.throws(()=>H.validateGeometry(g,{assets:[]}));
});
test('Model privacy check prevents a remote request',async()=>{
 const ask=require('./studio/model.cjs')({port:()=>({route:{model:'example',endpoint:'https://example.org/v1'},fetch(){throw Error('should never execute');}})},new AbortController().signal,()=>{},()=>{});
 await assert.rejects(ask('one','two',[],100),/loopback/);
});
test('A blind model cannot proceed to user image review',async()=>{
 let count=0;
 const ask=require('./studio/model.cjs')({busy:()=>false,scrub:s=>s,port:()=>({route:{model:'fixture',endpoint:'http://127.0.0.1:8081/v1'},fetch:(url,opts)=>{count++;assert.ok(!opts.body.includes('private-picture'));return Response.json({choices:[{message:{content:'I cannot see'}}]});}})},new AbortController().signal,()=>{},()=> 'color-test');
 await assert.rejects(ask('one','two',['private-picture'],100),/calibration/);assert.equal(count,2);
});
test('Recheck keeps geometry and reviews only selected subjects even if the critic adds unrelated notes',async()=>{
 const plan=P.validate({assets:[{id:'store',kind:'house'}]});let builds=0,calls=0;
 const r=await require('./studio/engine.cjs').run({mode:'recheck',old:plan,brief:'a building',web:true,refs:[]},{
  signal:new AbortController().signal,log(){},record(){},preview(){},closeView(){},research(){throw Error('Unexpected research')},
  build:async candidate=>{assert.deepEqual(candidate,plan);builds++;return {checks:[{id:'store',bottom:0}],count:1};},
  frame:async()=>({image:'test',contrast:60}),ask:async(sys,input)=>{calls++;const id=JSON.parse(input).checks[0].id;return JSON.stringify({reviews:[{id,observed:'Pale yellow storefront',defect:'Check the window.'},{id:'other'}]});}
 });
 assert.equal(builds,1);assert.equal(calls,2);assert.equal(r.passes[0].reviewed,2);assert.equal(r.passes[0].status,'Needs revision');
});
test('A detached car roof sign gets a bracket without changing the plan',()=>{
 const a=P.validate({assets:[{id:'cab',kind:'car',parts:[{shape:'box',at:[0,1.7,0],size:[.6,.3,.4],color:'#ffaa55'}]}]}).assets[0];
 const items=K.design(a).parts;assert.equal(items.at(-1).at[1],1.7);assert.ok(Math.abs(items.at(-2).at[1]-1.474)<.003);
});
