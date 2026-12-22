'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const E=require('../pip-exploration'),F=require('../pip-field'),D=require('../pip-discovery');

test('new challenges change specialist predictions, with the same ordinary teaching and no access to test answers',()=>{
 let old=F.bank(),live=F.bank();
 for(let i=1;i<=5;i++){
  const step={seed:i,at:1000+i};
  old=F.round(old,step);live=F.round(live,{...step,curriculum:'explore'});
  for(const k of ['memory','history','resolver'])assert.deepEqual(live[k],old[k]);
  assert.ok(F.valid(JSON.parse(JSON.stringify(live))));
 }
 assert.ok(live.explore.skills.length);
 const exam=E.challenges(1718573768,128);
 const score=b=>exam.map(({query,choices})=>F.match(b,query,choices).index);
 assert.notDeepEqual(score(live),score(old));
 assert.deepEqual(score(live),score(JSON.parse(JSON.stringify(live))));
 assert.deepEqual(exam,E.challenges(1718573768,128));
 assert.throws(()=>E.challenges(0,1));assert.throws(()=>E.challenges(2,1025));
});

test('same investment in hypotheses and scouting, different interventions. Failure and a full bank do not halt practice',()=>{
 const m=D.empty();let e,r,changed=0,rejected=0,mutated=0;
 for(let i=1;i<=72;i++){
  e=E.advance(e,m,i);
  const a=e.last;
  if(i<=8){
   r=E.advance(r,m,i,'random');
   assert.equal(a.probes,r.last.probes);assert.equal(a.tried,r.last.tried);
   changed+=+(a.gene!==r.last.gene||a.inverse!==r.last.inverse);
  }
  assert.ok(e.skills.length<=16);assert.ok(e.recent.length<=32);
  assert.equal(e.origins.length,e.skills.length);
  mutated+=+(a.parent!==''&&a.gene.includes(a.parent));
  if(a.kept){assert.ok(a.before+4<=a.after);assert.equal(a.after,a.tests);assert.equal(a.cost+a.losses,0);}
  else rejected++;
 }
 assert.ok(changed&&mutated&&rejected);
 assert.equal(e.round,72);
 assert.ok(e.kept>e.skills.length,'tested at least one consolidation');
 assert.ok(E.valid(JSON.parse(JSON.stringify(e))));
 assert.equal(E.summary(e).recent.length,8);
});

test('reject malformed, sparse or overconfident experiment reports and out-of-language operations',()=>{
 const m=D.empty(),e=E.advance(null,m,1);
 assert.equal(e.last.kept,true);
 for(const corrupt of [
  x=>x.skills[0][0]='?',x=>delete x.skills[0],x=>delete x.origins[0],
  x=>x.recent.push(x.last),x=>x.last.interest=NaN,x=>x.last.before=15,
  x=>x.last.after=15,x=>x.last.cost=1,x=>x.last.losses=1,x=>x.last.examples=[],
  x=>x.origins[0].gene='arbitrary'
 ]){
  const x=structuredClone(e);corrupt(x);
  assert.equal(E.valid(x),false);
  assert.throws(()=>E.advance(x,m,2));
 }
 assert.throws(()=>E.advance(e,m,0));
 assert.throws(()=>E.advance(e,m,2,'cheat'));
 const app={...F.bank(),applications:[{memory:m}],explore:e};
 assert.ok(!F.valid(app));
});
