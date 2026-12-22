'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const evo=require('../controller-evolution');
const {DirectorBandit}=require('../unit-director');
const {available,Cycle}=require('../defender-adaptation');
const {measure,stageCheck}=require('../scripts/measure-evolution.cjs');
test('the old ten successful shadow runs no longer qualify, new applied comparisons can qualify',()=>{
 assert.deepEqual(stageCheck(),{shadowOnly:false,recommendations:7,distinctApplied:1,measuredContrast:true});
});
test('a tie, an ineligible episode, and an unexecuted alternative cannot earn promotion',()=>{
 for(const condition of ['tie','ineligible','unapplied']){
  const d=new DirectorBandit();
  for(let i=0;i<64;i++){
   const candidate=d.selectPosture({taskKind:i%4<2?'coding':'general',slots:1,supervise:true},
    {mode:'protector',turchinStage:3,draw:()=>i%2});
   if(condition==='unapplied')candidate.appliedPosture='STANDARD_FLOW';
   d.recordOutcome(candidate,{hostProof:condition==='tie'||candidate.assignment==='guided',auditEligible:condition!=='ineligible',status:'completed'});
  }
  const loaded=DirectorBandit.deserialize(d.serialize());
  assert.ok(!loaded.evaluateStage4Readiness({stage3Met:true,chainValid:true}).ready);
 }
});
test('no hierarchy for a constant winner, a tie, no overlap, or different contexts with no failures',()=>{
 for(const reward of [(x,p)=>p===0,()=>true,()=>false]){
  const r=evo.clean(null,4);
  for(let i=0;i<96;i++)for(let p=0;p<2;p++)evo.observe(r,i%2,''+p,reward(i%2,p),null,4);
  assert.equal(r.formed,0);assert.equal(r.pending,null);
 }
 const r=evo.clean(null,4);
 for(let i=0;i<96;i++)evo.observe(r,i%2,''+(i%2),true,null,4);
 assert.equal(r.formed,0);
});
test('a controller adaptively forms, generalizes in a controlled environment, reloads and withdraws',async()=>{
 const r=await measure(72063);
 assert.deepEqual(r.events.map(e=>e.depth),[1,2,3]);
 assert.ok(r.reloaded&&r.cleared);assert.ok(r.held.selected>r.held.prior);
 assert.equal(r.afterLosses,2);
});
test('reversing the environment changes the winners, a recommendation alone earns nothing',()=>{
 for(const flip of [0,1]){
  const r=evo.clean(null,2);
  for(let i=0;i<2;i++)for(let x=0;x<2;x++)for(let y=0;y<2;y++)evo.observe(r,x,String(y),(x^flip)===y,null,2);
  assert.ok(r.pending);assert.equal(r.population.length,0);
  const text=JSON.stringify(r);
  for(let i=0;i<12;i++)evo.select(r,i%2,()=>1);
  assert.equal(JSON.stringify(r),text);
  for(let i=0;i<5;i++)for(let x=0;x<2;x++)for(let y=0;y<2;y++)evo.observe(r,x,String(y),(x^flip)===y,null,2);
  assert.equal(r.population.length,1);
  assert.equal(evo.choose(r.population[0],1<<8),String(flip));
  assert.equal(evo.choose(r.population[0],1|(1<<8)),String(1^flip));
  assert.equal(evo.select(r,0,()=>0).arm,'baseline');
  assert.equal(evo.select(r,0,()=>1,[flip]),null);
  assert.equal(r.used,0);
 }
});
test('crossover creates previously untested paths but no executable payload, labels or authority',()=>{
 const r=evo.clean(null,4);
 for(let i=0;i<10;i++)evo.observe(r,0,String(i%2),true,null,4);
 assert.deepEqual(evo.cross(r.rows).sort(),['01','10']);
 assert.equal(evo.select(r,0,()=>0).arm,'offspring');
 assert.ok(!r.formed&&!r.used);
 const raw={evidence:{population:[[0,'9','0'],[1,'javascript:','1'],[2,'0','1','unwanted']],rows:[[0,'8',1],[0,'01',1,'extra']],pending:{program:['none','x','y'],age:0}},outside:{hidden:'payload'}};
 const clean=evo.load(raw,available);
 assert.deepEqual(clean.evidence,evo.clean(null,4));
 assert.deepEqual(Object.keys(clean),['evidence']);
});
test('permission loss, privacy events, cancelled studies and a missing host verdict cannot train the population',()=>{
 for(const reason of ['denied','blocked','off','missing','cancel']){
  let enabled=true;const population={};
  const c=new Cycle({population,rows:[],gate:()=>({act:enabled,learn:enabled}),save:()=>assert.fail(),fork:()=>null,draw:()=>0});
  c.observe({kind:'evidence',scope:'example',failed:true});
  c.observe({step:'page',ok:true});
  if(reason==='off')enabled=false;
  if(reason==='cancel')c.cancel();
  c.observe({kind:'evidence',scope:'example',ok:true,proved:true,denied:reason==='denied',blocked:reason==='blocked'});
  c.finish(reason==='missing'?null:true);
  assert.deepEqual(population,{});
 }
});

test('simultaneous contexts, flipped labels, and a negative control without learnable signal',()=>{
 const {stress}=require('../scripts/measure-evolution.cjs');
 const ordinary=stress(0),noisy=stress(0.1),coin=stress(0.5);
 assert.equal(ordinary.held.matchedHiddenChoice,ordinary.held.n);
 assert.ok(noisy.held.matchedHiddenChoice>2*noisy.held.fixed);
 assert.equal(coin.everFormed,0);
});
test('learning counts ignored advice in the assigned arm, never as an applied plan',()=>{
 const population={evidence:evo.clean(null,4)};
 const r=population.evidence;
 r.population.push([1,'1','0']);
 for(const draw of [1,0]){
  const c=new Cycle({population,rows:[],gate:()=>({act:true,learn:true}),save:()=>{},fork:()=>null,draw:()=>draw});
  const note=c.observe({kind:'evidence',scope:'subject',failed:true});
  if(note)c.open.sent=true;
  c.observe({step:'view',ok:true});
  c.observe({kind:'evidence',scope:'subject',proved:true,ok:true});
  c.finish(Boolean(draw));
 }
 const result=evo.report(evo.load(JSON.parse(JSON.stringify(population)),available));
 assert.deepEqual(result.arms.guided,{n:1,passes:1});
 assert.deepEqual(result.arms.baseline,{n:1,passes:0});
 assert.equal(result.used,0);
});
test('Director cannot reuse a winning cohort to pass a new comparison after a reversal',()=>{
 let d=new DirectorBandit();
 const ready=()=>d.evaluateStage4Readiness({stage3Met:true,chainValid:true}).hasOutperformingPosture;
 const play=(n,first)=>{for(let i=0;i<n;i++){
  const choice=d.selectPosture({taskKind:'coding',hasSandboxWork:true,slots:2,supervise:true},
    {mode:'protector',turchinStage:3,draw:()=>i%2});
  d.recordOutcome(choice,{status:'completed',hostProof:(choice.assignment==='guided')===first,auditEligible:true});
 }};
 play(14,true);assert.equal(ready(),false);
 d=DirectorBandit.deserialize(d.serialize());
 play(2,true);assert.equal(ready(),true);
 play(32,false);assert.equal(ready(),false);
 assert.equal(JSON.stringify(d.sanitizeForPartridge()).includes('lastGuided'),false);
});
