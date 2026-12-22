'use strict';
// Check the recorded synthetic experiment, independently of the app counters.
// Re-running cold-start.cjs will sample new assignments and may differ.
const assert = require('node:assert/strict');
const read = name => require('../test/learning-evidence/'+name+'.json');
function checkStart(x) {
  assert.equal(x.initial.mode,'observe');
  for (const key of ['stage','observed','steps','scored','clean','automaticUpgrades'])
    assert.equal(x.initial[key],0);
  assert.equal(x.runs.length,24);
  assert.equal(x.runs.find(r=>r.mode==='protector').run,5);
}
for(const version of ['0.15.1','0.15.2']){
  for(const method of ['python','substitute']){
    const x=read(version+'-'+method);
    checkStart(x);
    assert.equal(x.negative,method==='substitute');
    let previous=0, arithmetic=0, credit=0, requested=0;
    for(const r of x.runs){
      const earned=r.clean-previous;
      assert.ok([0,1].includes(earned));
      previous=r.clean;
      assert.equal(r.status,'completed');
      assert.equal(r.numberMatched,true);
      if(r.task==='coding'){
        requested++;
        assert.equal(r.methodMet,method==='python');
        assert.equal(r.actions.includes('sandbox_run_python'),method==='python');
        assert.equal(r.actions.includes('calculate_quantities'),method==='substitute');
        credit+=earned;
      }else{
        assert.equal(r.task,'arithmetic');
        assert.equal(r.methodMet,true);
        arithmetic+=earned;
      }
    }
    assert.equal(previous,x.final.clean);
    assert.equal(arithmetic,12);
    assert.equal(requested,12);
    assert.equal(credit,(version==='0.15.2')===(method==='python')?12:0);
    console.log(version,method,credit+'/12 Python requests credited, '+arithmetic+'/12 plain calculations credited.');
  }
}
const x=read('0.15.2-same-success');
checkStart(x);
assert.equal(x.final.observed,60);
assert.equal(x.final.stage,4);
assert.equal(x.final.automaticUpgrades,2);
assert.equal(x.final.clean,24);
assert.equal(x.runs[23].clean,24);
assert.equal(x.runs.find(r=>r.stage===4).run,10);
assert.equal(x.runs.find(r=>!r.shadow&&r.choice==='EMPIRICAL_FIRST').run,11);
const f=x.sameSuccess;
assert.equal(f.length,36);
assert.ok(f.every(r=>r.success));
const stop=f.findIndex(r=>r.stats?.history?.change==='rest');
assert.ok(stop>=2);
const decision=f[stop];
assert.equal(decision.run,46);
const assigned=f.slice(2,stop+1); // Two observations precede randomized testing.
const withHint=assigned.filter(r=>r.hint).length;
const withoutHint=assigned.length-withHint;
assert.deepEqual([withHint,withoutHint],[8,12]);
assert.deepEqual(decision.stats.history.trial,[withHint,0]);
assert.deepEqual(decision.stats.history.control,[withoutHint,0]);
assert.deepEqual(f.slice(stop,stop+5).map(r=>r.stats.cool),[4,3,2,1,0]);
assert.ok(f.slice(stop+1,stop+5).every(r=>!r.hint));
assert.ok(f.slice(stop+5).some(r=>r.hint));
console.log('Stage 4 on run 10. Empirical-First applied on run 11. File hint paused on run 46 after 8/8 vs 12/12.');
console.log('36/36 matching IDs. 24/60 verified clean tasks overall. The scores have different scopes.');
const prior=read('0.15.2-controlled');
assert.equal(prior.defender.preferred,'preferred');
assert.equal(prior.defender.regression,'paused');
assert.deepEqual(prior.director.map(d=>d.reopened),['Empirical-First','Standard Flow']);
console.log('Separate scripted positive control preserved the two learned choices across reload.');
