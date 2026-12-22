'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
globalThis.PipCore=require('../pip-core');require('../pip-play');
const {create}=require('../game-coach');
const controls={left:'KeyA',right:'KeyD',action:'Space',start:'Enter',pause:'Escape'};
const box=(x,y=.5,kind='goal')=>({x,y,kind,w:.03,h:.03,vx:0,vy:0});
const game=(x=.85,score=0)=>({standard:true,phase:'playing',player:box(.5),objects:[box(x)],
  metrics:{score},pixels:[],text:'Never copy this message'});
function local(){
  const data=new Map();
  return {data,getItem:key=>data.get(key),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
}
const make=(storage=null,id='demo')=>create({id,storage,random:()=>.1});
function teach(p,frame=game(),codes=['KeyA'],count=3,start=0){
  p.observe(frame,controls,start,[]);
  for(let i=1;i<=count;i++)p.observe(frame,controls,start+i*250,codes);
}
test('a manual action labels the prior scene only, once per fresh transition',()=>{
  const p=make();
  p.observe(game(),controls,0,[]);
  p.observe(game(.15,1),controls,90,['KeyD']);
  assert.equal(p.demo().last,'score +1');
  p.observe(game(.15,3),controls,180,[]);
  assert.equal(p.demo().examples,1);
  assert.equal(p.demo().last,'score +1');
  for(const t of [240,330]){
    p.observe(game(),controls,t,[]);p.observe(game(.15),controls,t+45,['KeyD']);
  }
  assert.equal(p.demo().contexts,1);
  assert.equal(p.demo().matched,true);
  assert.equal(p.drive(game(.15),controls,600,true).imitation,undefined);
  assert.equal(p.drive(game(),controls,690,true).imitation,true);
  assert.equal(p.brain.report().progress.observations,0);
});
test('two identical playfields learn opposite moves and chords from their own player',()=>{
  const localStore=local();
  for(const [id,codes] of [['one',['KeyA','Space']],['two',['KeyD']]]){
    const p=make(localStore,id);teach(p,game(),codes);
    assert.equal(p.demo().examples,3);assert.equal(p.demo().persistent,true);
    assert.equal(p.demo().last,'');
    assert.equal(p.brain.report().progress.observations,0);
  }
  const a=make(localStore,'one'),b=make(localStore,'two');
  const next=a.drive(game(),{...controls,left:'ArrowLeft'},1000,true);
  assert.deepEqual(next.codes,['ArrowLeft','Space']);
  assert.equal(next.imitation,true);assert.equal(next.trial,null);
  assert.deepEqual(b.drive(game(),controls,1000,true).codes,['KeyD']);
  assert.equal(a.demo().used,1);assert.equal(a.demo().examples,3);
  assert.equal(make(localStore,'three').demo().examples,0);
  a.reset();
  assert.equal(localStore.data.has('pip.demo.1.one'),false);
  assert.equal(make(localStore,'one').demo().examples,0);
  assert.equal(make(localStore,'two').demo().examples,3);
});
test('negative replay feedback suppresses that imitation without grading a regular trial',()=>{
  const store=local(),p=make(store);teach(p);
  assert.equal(p.drive(game(),controls,1000,true).imitation,true);
  const next=p.drive(game(.85,-1),controls,1100,true);
  assert.equal(next.imitation,undefined);
  assert.equal(next.event,'Example / score -1');
  assert.equal(p.brain.report().progress.observations,0);
  assert.equal(make(store).drive(game(),controls,1200,true).imitation,undefined);
  p.drive(game(.85,0),controls,1200,true);
  assert.equal(p.brain.report().progress.observations,1);
});
test('manual play, idle frames, menus, unsupported inputs and stale readings cannot mint outcomes',()=>{
  const p=make();
  p.drive(game(),controls,0,true);
  p.observe(game(.85,3),controls,100,['KeyA']);
  for(const [i,codes] of [[],['KeyB'],['Enter'],['Escape'],['KeyD','KeyA']].entries())
    p.observe(game(.85,4+i),controls,200+i*100,codes);
  p.observe(game(.85,20),controls,1700,['KeyA']);
  p.observe({...game(),phase:'paused'},controls,1800,['KeyA']);
  p.observe({...game(),phase:'menu'},controls,1900,['KeyA']);
  p.observe(game(),controls,2000,['KeyA']);
  p.stop();p.observe(game(.85,30),controls,2100,['KeyA']);
  assert.equal(p.demo().examples,0);assert.equal(p.demo().last,'');
  assert.equal(p.brain.report().progress.observations,0);
  assert.equal(p.drive(game(.85,50),controls,2200,true).event,'');
});
test('conflicting or weak examples abstain, and a long match yields to ordinary play',()=>{
  const p=make();
  teach(p,game(),['KeyA'],2);
  assert.equal(p.drive(game(),controls,600,true).imitation,undefined);
  teach(p,game(),['KeyA'],1,700);
  assert.equal(p.drive(game(),controls,1000,true).imitation,true);
  assert.equal(p.drive(game(),controls,1700,true).imitation,undefined);
  p.stop();
  assert.equal(p.drive(game(),controls,1800,true).imitation,true);
  teach(p,game(),['KeyD'],3,2000);
  assert.equal(p.drive(game(),controls,3000,true).imitation,undefined);
});
test('unlabelled canvas uses only a quantized scene and never stores pixels, keys or text',()=>{
  const store=local(),p=make(store);
  const frame={...game(),standard:false,phase:'unknown',player:null,objects:[],pixels:Array(576).fill(0)};
  teach(p,frame);assert.equal(p.demo().examples,0);assert.equal(p.demo().available,false);
  frame.pixels[1]=254;teach(p,frame,['KeyA'],3,1000);
  assert.equal(p.demo().available,true);
  const raw=store.data.get('pip.demo.1.demo');
  assert.deepEqual(JSON.parse(raw),[3,[83000,1,3,0,0,0,0]]);
  assert.equal(p.drive(frame,controls,2000,true).imitation,true);
  frame.pixels[1]=0;frame.pixels[31]=254;
  assert.equal(p.drive(frame,controls,2100,true).imitation,undefined);
});
test('bounded numeric memory tolerates storage corruption, unavailable storage and long play',()=>{
  const store=local();store.data.set('pip.demo.1.demo','[5,[42,14,3,0,0,0,0]]');
  const p=make(store);assert.equal(p.demo().examples,0);
  let now=0;
  for(const x of [.1,.5,.9])for(const y of [.1,.5,.9])
    for(const dx of [-.1,0,.1])for(const dy of [-.1,0,.1])
      for(const kind of ['goal','hazard']){
        const frame={...game(),player:box(x,y),objects:[box(x+dx,y+dy,kind)]};
        p.observe(frame,controls,now+=100,[]);
        p.observe(frame,controls,now+=100,['KeyA']);
      }
  assert.equal(p.demo().examples,162);assert.equal(p.demo().contexts,128);
  assert.equal(make(store).demo().contexts,128);
  assert.ok(store.data.get('pip.demo.1.demo').length<16384);
  const q=make(null);teach(q);
  assert.equal(q.demo().persistent,false);
  assert.equal(q.drive(game(),controls,850,true).imitation,true);
});
test('a seeded StarSkiff demonstration transfers to a different round without self-recording',()=>{
  const {play}=require('../scripts/measure-arcade.cjs');
  const teacher=make(null,'teacher'),student=make();
  let prior=[];
  // A separate deterministic pilot supplies the demonstration. The student
  // receives only public game readings and mapped controls.
  play(4849,{
    stop(){teacher.stop();student.stop()},
    drive(s,c,t,repeat){
      student.observe(s,c,t,prior);
      const d=teacher.drive(s,c,t,repeat);prior=d.codes;
      return d;
    }
  },'demo');
  const {examples,contexts,used}=student.demo();
  assert.ok(examples>0&&contexts>1);assert.equal(used,0);
  assert.equal(student.brain.report().progress.observations,0);
  const result=play(4850,student,'practice');
  assert.ok(result.win);assert.ok(student.demo().used>0);
  assert.equal(student.demo().examples,examples);
});
