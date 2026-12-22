'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('../pip-prediction');
test('planner derives observations, compares controllers and records the first withheld attempt including failures',()=>{
 let b,failures=0,solved=0,greedy=0;
 for(let i=1;i<=16;i++){
  const r=P.experiment(i,b,i,true);
  assert.equal(r.solved,r.trials.filter(t=>t.success).length);
  assert.equal(r.baseline,r.trials.filter(t=>t.greedySuccess).length);
  assert.equal(r.checks.length,4);
  const p=P.advance(b,i,i);
  assert.ok(P.valid(p));
  assert.deepEqual(p.contexts,r.contexts);
  assert.equal(p.forecast.success,r.trials[0].success);
  assert.equal(p.forecast.solved,r.solved);
  assert.equal(p.forecast.trace.length,r.trials[0].planned.length);
  assert.doesNotMatch(JSON.stringify(p),/"(?:start|goal|pairs|samples|coordinates|trials|query)"/);
  assert.equal(p.contexts.reduce((n,c)=>n+c.visits,0),i);
  solved+=r.solved;greedy+=r.baseline;failures+=r.episodes-r.solved;
  b=JSON.parse(JSON.stringify(p));
 }
 assert.ok(failures>0&&solved>greedy);
});
test('forecast rejects malformed states, sparse scores, nonfinite values and raw fields',()=>{
 const p=P.advance(undefined,13,1);
 assert.deepEqual(p,P.advance(undefined,13,1));
 for(const corrupt of [x=>x.forecast.error=Infinity,x=>x.forecast.trace[0].raw=[2],x=>delete x.contexts[0].scores[0],x=>x.contexts[0].scores[1]=2,x=>x.forecast.solved=17,x=>x.forecast.trace[0].action=-1,x=>x.contexts.push(x.contexts[0])]){
  const x=structuredClone(p);corrupt(x);
  assert.equal(P.valid(x),false);assert.throws(()=>P.advance(x,12,2));
 }
 assert.throws(()=>P.advance(undefined,0,1));
});
