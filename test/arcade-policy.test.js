'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
globalThis.PipCore=require('../pip-core');require('../pip-play');
const {create,grade}=require('../game-coach');
const {sanitize}=require('../game-contract');
const c={left:'KeyA',right:'KeyD',action:'Space',start:'Enter',pause:'Escape'};
const p=()=>{let seed=47;return create({id:'policy',random:()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296),storage:null})};
const scene=(x=0.5,delta=0.13,extra={})=>sanitize({type:'pip-v1',version:1,controls:c,phase:'playing',player:{x,y:.5},
 objects:[{kind:'goal',x:x+delta,y:.5}],metrics:[{label:'points',value:0}],...extra});
test('sparse examples transfer across positions without confusing the opposite direction, cooldown or danger',()=>{
 const a=p();
 for(const [i,x] of [.12,.45,.5].entries()){
   a.observe(scene(x),c,500*i,[]);a.observe(scene(x),c,500*i+100,['KeyA']);
 }
 const result=a.drive(scene(.8),c,1400,true);
 assert.equal(result.imitation,true);assert.deepEqual(result.codes,['KeyA']);
 assert.equal(a.demo().transferred,1);
 for(const other of [scene(.8,-.13),scene(.8,.13,{actionReady:false}),scene(.8,.13,{reaction:true}),
   scene(.8,.13,{objects:[{kind:'hazard',x:.93,y:.5}]})]){
  a.stop();assert.ok(!a.drive(other,c,1500,true).imitation);
 }
});
test('waiting releases input, reaction is a single tap, and a teammate cannot earn points for the pilot',()=>{
 const a=p(),s=scene(.3,.2,{actionReady:true});
 assert.deepEqual(a.drive({...s,phase:'waiting'},c,0,true).codes,[]);
 assert.equal(grade(s,{...s,metrics:{points:0,score:120,opponent:2}}),null);
 assert.ok(a.drive({...s,actionReady:false,reaction:true},c,100,true).codes.includes(c.action));
 assert.ok(!a.drive({...s,actionReady:false},c,185,true).codes.includes(c.action));
 assert.equal(a.brain.report().progress.observations,0);
 assert.ok(a.drive(s,c,400,true).codes.includes(c.action));
 assert.deepEqual(a.drive({...s,phase:'waiting'},c,485,true).codes,[]);
 assert.equal(a.brain.report().progress.observations,0);
});
test('a spatial game adapts press duration to either of two opposite reward rules',()=>{
 for(const preferred of ['tap','hold']){
  const a=p();let now=0,points=0,won=0;
  function tick(extra){
   const s=scene(.4,.3,{metrics:[{label:'points',value:points}],actionReady:true,...extra});
   const d=a.drive(s,c,now,true);now+=100;return d;
  }
  let start=tick({});
  for(let i=0;i<50;i++){
   let d=start,frames=0;
   while(d.codes.includes(c.action)&&frames<12){frames++;d=tick({charge:frames/7})}
   assert.ok(frames>0&&frames<=7);assert.ok(!d.codes.includes(c.action));
   const intended=frames===1?'tap':'hold';
   if(preferred===intended){points++;if(i>=30)won++}
   for(let j=0;j<4;j++)assert.ok(!tick({actionReady:false}).codes.includes(c.action));
   start=tick({});
  }
  assert.ok(won>=16,preferred+' final score '+won);
  assert.equal(start.cycles,50);
  assert.equal(a.brain.report().progress.observations,50);
 }
});
