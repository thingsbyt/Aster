'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../pip-curiosity'),D=require('../pip-discovery'),F=require('../pip-field');
const make=(before,after,n=12,gains=Math.max(0,after-before))=>({n,before,after,gains,losses:before+gains-after});
const lesson=(kind,...results)=>({kind,results});
const flat=right=>make(right,right);

test('Pip curiosity reports only measured data and redirects identical quizzes to the same curriculum',()=>{
 const names=['first','second'];
 const fresh=C.describe([],names);
 assert.equal(fresh.curiosity,null);
 assert.equal(fresh.intervene,false);
 assert.deepEqual(fresh.senses.map(x=>[x.accuracy,x.progress,x.practices,x.tests]),[[null,null,0,0],[null,null,0,0]]);
 const h=[lesson(0,make(2,6),flat(0))];
 assert.equal(C.describe(h,names).curiosity,null);
 h.unshift(lesson(1,make(6,9),flat(0)));
 const snapshot=structuredClone(h);
 const report=C.describe(h,names);
 assert.equal(report.senses[0].accuracy,15/24);
 assert.equal(report.senses[0].progress,7/24);
 assert.equal(report.senses[1].progress,0);
 assert.equal(report.senses[0].tests,24);
 assert.equal(report.senses[0].practices,1);
 assert.ok(report.curiosity>0&&report.curiosity<1);
 assert.equal(C.choose(h,names,D.random(23)),report.next);
 assert.equal(C.describe(h,['x','y']).next,report.next);
 assert.deepEqual(h,snapshot);
});

test('Paired tests distinguish learning from changing quiz difficulty, unstable changes and raw error',()=>{
 const stable=[0,1,2,3].map((kind,t)=>lesson(kind,
  flat(t%2?12:1),make(6,6,12,6),flat(0),flat(12)));
 const names=['changing quiz','changed answers','never solved','always solved'];
 const r=C.describe(stable,names);
 assert.equal(r.curiosity,0);
 assert.equal(r.intervene,false);
 assert.ok(r.senses.every(s=>s.progress===0));
 const moving=[0,1,2,3].map((k,t)=>lesson(k,flat(0),flat(0),make(3+3*t,3*t),make(8-2*t,10-2*t)));
 const change=C.describe(moving,names);
 assert.ok(change.curiosity>0);
 assert.ok(change.senses[2].progress<0);
 assert.ok(change.senses[3].progress>0);
 const justLost=moving.map(row=>lesson(row.kind,...row.results.slice(0,3)));
 assert.equal(C.describe(justLost,names.slice(0,3)).curiosity,0);
 assert.equal(C.describe(justLost,names.slice(0,3)).next,2);
});

test('Recent learning with room to improve takes priority over a persistent noisy plateau',()=>{
 const history=Array.from({length:12},(_,t)=>lesson(t%2,make(1,1,12,1),t<4?make(6-t*2,8-t*2):flat(0)));
 const names=['unpredictable','learnable'];
 const r=C.describe(history,names);
 assert.equal(r.next,1);
 assert.equal(r.intervene,true);
 assert.match(r.reason,/learnable/);
 assert.ok(r.senses[1].priority>r.senses[0].priority);
 history.unshift(lesson(1,flat(1),make(8,12)));
 const mastered=C.describe(history,names);
 assert.equal(mastered.curiosity,0);
 assert.equal(mastered.intervene,false);
 assert.equal(mastered.next,0);
 assert.ok(mastered.senses[1].progress>0);
});

test('Oldest-first review prevents starvation without manufacturing curiosity',()=>{
 const names=Array.from({length:8},(_,i)=>String(i));
 const selections=[];
 let history=[];
 for(let i=0;i<220;i++){
  const state=C.describe(history,names);
  selections.push(state.next);
  if(i>=2)assert.equal(state.curiosity,0);
  history=[lesson(state.next,...names.map((_,i)=>flat(i===3?0:12))),...history].slice(0,32);
  if(i>=24)assert.equal(new Set(selections.slice(-24)).size,8);
 }
});

test('Current audits are bounded and invalid score combinations do not become evidence',()=>{
 const h=Array.from({length:50},()=>lesson(0,flat(12),make(0,0,12,4)));
 const r=C.describe(h,['x','y']);
 assert.equal(r.senses[0].tests,48);
 assert.equal(r.senses[0].practices,32);
 assert.equal(r.senses[1].tests,0);
 assert.equal(r.senses[1].accuracy,null);
 assert.ok(r.senses.every(s=>s.priority>=0&&s.priority<=1));
});

test('Selecting lessons preserves shared RNG for candidate proposals and evaluation',()=>{
 const names=F.families,selection=D.random(78),legacy=D.random(78);
 for(let t=0;t<40;t++){
  C.choose([],names,selection);
  for(let i=0;i<names.length;i++)legacy(50);
  assert.equal(selection(2147483646),legacy(2147483646));
 }
});

test('Real discovery bank uses the announced lesson before generating any fresh samples, including after reload',()=>{
 let b=F.bank();
 for(const seed of [21,49,91]){
  const old=JSON.stringify(b);
  const expected=C.describe(b.history,F.families).next;
  const next=F.round(b,{seed,curriculum:'progress'});
  assert.equal(next.history[0].kind,expected);
  assert.equal(old,JSON.stringify(b));
  b=JSON.parse(JSON.stringify(next));assert.ok(F.valid(b));
 }
 const scores=C.describe(b.history,F.families);
 assert.ok(scores.senses.every(s=>s.tests===36));
 assert.equal(scores.senses.reduce((n,v)=>n+v.practices,0),3);
});
