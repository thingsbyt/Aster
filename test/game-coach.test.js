'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
globalThis.PipCore=require('../pip-core');require('../pip-play');
const coach=require('../game-coach'),contract=require('../game-contract');
function local(){
 const map=new Map();
 return {getItem:key=>map.get(key),setItem:(k,v)=>map.set(k,v)};
}
const game=(score=0)=>({phase:'playing',metrics:{score},objects:[],pixels:[],text:'',standard:true});
test('only finite, bounded observations and documented key roles reach the coach',()=>{
 const v=contract.sanitize({type:'pip-v1',version:1,controls:{action:'Space',pause:'MetaLeft',spy:'KeyY'},
   objects:Array(150).fill({x:1e10,y:-1,kind:'hazard'}),metrics:[{label:'score',value:Infinity}],text:'a'.repeat(1700)});
 assert.equal(v.objects.length,80);assert.deepEqual(v.controls,{action:'Space'});
 assert.deepEqual(v.metrics,{});assert.equal(v.objects[0].x,1);assert.equal(v.text.length,1500);
 assert.equal(null,contract.sanitize({type:'pip-v1',version:2,controls:{action:'Space'}}));
});
test('a menu, assist and pure motion cannot count as a successful action',()=>{
 const s=game(),p=coach.create({id:'silent',storage:null});
 for(let i=0;i<100;i++)p.drive({...s,pixels:Array(576).fill(i%2?0:255)},{action:'Space'},i*100,true);
 assert.equal(p.brain.report().progress.observations,0);
 assert.equal(coach.grade({...s,phase:'menu'},game(10)),null);
 assert.equal(coach.grade({...s,metrics:{opponent:4}},{...s,standard:false,text:'ASSIST!',metrics:{opponent:3}}),null);
 assert.equal(coach.grade({...s,metrics:{team:4}},{...s,metrics:{team:3}}).ok,false);
 assert.equal(coach.grade({...s,metrics:{opponent:4}},{...s,metrics:{opponent:3}}).ok,true);
});
test('one observation is scored once, and manual and stopped games discard ungraded results',()=>{
 const p=coach.create({id:'simple',storage:null}),k={action:'Space'};
 p.drive(game(),k,0,true);p.drive(game(1),k,100,true);p.drive(game(1),k,200,true);
 assert.equal(p.brain.report().progress.observations,1);
 p.stop();p.drive(game(8),k,300,true);
 assert.equal(p.brain.report().progress.observations,1);
 const m=p.drive({...game(),phase:'over',outcome:'win'},k,500,false);
 assert.ok(m.stop);assert.deepEqual(m.codes,[]);assert.equal(m.rounds,0);
});
test('game memory updates on observed outcomes, persists, and stays separate by file identity',()=>{
 const store=local(),skills={motor:{features:[],actions:['tap','hold']}};
 const open=id=>PipPlay.create({id,storage:store,skills,random:()=>.4});
 for(const good of ['hold','tap']){
  const brain=open(good);
  for(let i=0;i<60;i++){
    const t=brain.choose('motor',[]);
    assert.ok(brain.resolve(t,t.arm===good));
    assert.equal(brain.resolve(t,true),false);
  }
  const restored=open(good);
  assert.equal(restored.report().progress.observations,60);
  assert.equal(restored.choose('motor',[]).arm,good);
 }
 open('tap').reset();assert.equal(open('tap').report().progress.observations,0);
 assert.equal(open('hold').report().progress.observations,60);
 assert.equal(open('newgame').report().progress.observations,0);
});
test('public key actuation adapts to two opposite hidden scoring rules',()=>{
 for(const wanted of ['short','long']){
  const p=coach.create({id:'opaque',storage:null,random:()=>.4}),c={action:'Space'};
  let down=null,points=0,play=0,history=[];
  for(let step=0;step<1800;step++){
   const t=step*100,held=p.drive(game(points),c,t,true).codes.includes('Space');
   if(held&&down===null)down=t;
   if(!held&&down!==null){
     const passed=(t-down>600)===(wanted==='long');
     history.push(+passed);points+=passed?1:-1;down=null;play++;
   }
  }
  assert.ok(play>100);assert.ok(history.slice(-60).reduce((a,b)=>a+b)>52);
 }
});
test('actual bundled game rules receive only simulated keys from Pip',()=>{
 const {measure}=require('../scripts/measure-arcade.cjs'),r=measure(3);
 assert.ok(r.practice.wins>=2&&r.practice.averageStars>r.idle.averageStars+5);
 assert.ok(r.practice.progress.observations>20);
});
