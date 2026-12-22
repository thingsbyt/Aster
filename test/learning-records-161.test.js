'use strict';
// Audit the preserved experimental data. Assignments can vary on new runs.
// Never use recorded labels or scores to choose actions in the application.
const test=require('node:test'),assert=require('node:assert/strict');
for(const version of ['0.16.1','0.16.2']){
const record=name=>require('./learning-evidence/'+version+'-'+name+'.json');
test(version+' method credit follows the requested action even with matching numbers',()=>{
 for(const label of ['python','substitute','same-success']){
  const {initial,runs,negative,final}=record(label);
  assert.equal(initial.mode,'observe');assert.equal(initial.scored,0);assert.equal(initial.clean,0);
  assert.equal(negative,label==='substitute');
  let verified=0;
  for(const item of runs){
   const python=item.task==='coding';
   const matched=item.actions.includes(python?'sandbox_run_python':'calculate_quantities');
   assert.ok(item.numberMatched);
   assert.equal(matched,!python||!negative);
   assert.equal(item.methodMet,matched);
   verified+=Number(matched);assert.equal(item.clean,verified);
  }
  assert.equal(runs.length,24);
  assert.equal(final.clean,verified);
  assert.ok(runs.some(r=>r.mode==='protector'));
  assert.equal(verified,negative?12:24);
 }
});
test(version+' no-benefit recovery comparison agrees with actual hint deliveries and pauses',()=>{
 const {runs,final,sameSuccess:f}=record('same-success');
 assert.equal(final.observed,runs.length+f.length);
 assert.ok(runs.some(r=>r.shadow&&r.latestProposal!==r.choice));
 assert.deepEqual([...new Set(runs.map(r=>r.choice))],final.actualMethods);
 const stop=f.findIndex(r=>r.stats?.history?.change==='rest');
 assert.ok(stop>2);assert.equal(f.length,36);assert.ok(f.every(r=>r.success));
 const testRows=f.slice(2,stop+1),decision=f[stop].stats;
 for(const [group,offered] of [['trial',true],['control',false]]){
  const n=testRows.filter(r=>r.hint===offered).length;
  assert.ok(n>0);
  assert.deepEqual(decision.history[group],[n,0]);
 }
 assert.ok(decision.cool>0);
 const pause=f.slice(stop+1,stop+1+decision.cool);
 assert.ok(pause.every(r=>!r.hint));
 assert.ok(f.slice(stop+1+decision.cool).some(r=>r.hint));
});
test(version+' controlled adaptation saved different choices and withdrew a failing hint',()=>{
 const {defender,director}=record('controlled');
 assert.equal(defender.preferred,'preferred');
 assert.equal(defender.reopened,'trial');
 assert.equal(defender.held.guided,defender.held.n);
 assert.ok(defender.held.baseline<defender.held.guided);
 assert.equal(defender.regression,'paused');assert.ok(defender.withdrawals>0);
 assert.ok(director.every(r=>r.trained===r.reopened&&r.clean===r.n));
 assert.equal(new Set(director.map(r=>r.reopened)).size,2);
 assert.ok(director.some(r=>r.clean>r.cold));
});
}
