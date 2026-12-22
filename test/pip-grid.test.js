'use strict';
const G=require('../pip-grid'),C=require('../pip-grid-course'),D=require('../pip-discovery');
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const corpus=require('../scripts/arc-training.json');
const demo=[{input:[[1,2,3],[2,1,3]],output:[[3,2,1],[3,1,2]]},
 {input:[[1,3,3],[2,1,1]],output:[[3,3,1],[1,1,2]]}];
test('spatial rule must reproduce every demonstration and predict multiple grids',()=>{
 const inputs=[[[2,1,3]],[[3,1,2]]];
 const solved=G.solve(demo,inputs);
 assert.deepEqual(solved.outputs,[[[3,1,2]],[[2,1,3]]]);
 const training=G.study(null,demo);
 assert.ok(training.memory.lessons.length);
 assert.deepEqual(G.solve(demo,inputs,training.memory).outputs,solved.outputs);
 assert.equal(G.solve([...demo,{...demo[0],output:[[0]]}],inputs).outputs,null);
 assert.deepEqual(G.study(null,demo.slice(0,1)).memory,G.empty());
});
test('malformed grids, unsupported programs and outsize budgets cannot be imported',()=>{
 for(const grid of [[[1],[2,3]],[[10]],[[0.4]],[],[new Array(2)],[[false]],[[1,2],null],Array(31).fill([1])])
  assert.throws(()=>G.solve(demo,[grid]));
 for(const state of [{v:1,lessons:[[0,'prototype']]},{...G.empty(),note:'text'},null]){
  assert.ok(!G.valid(state));
  if(state)assert.throws(()=>G.solve(demo,[[[1]]],state));
 }
 for(const b of [0,1.5,2000])assert.throws(()=>G.solve(demo,[[[1]]],null,b));
 assert.ok(!C.valid({...C.initial(),preview:{warm:[[99]],fresh:null}}));
});
test('public puzzle replay is exact after serialization, and test answer changes cannot affect past predictions',()=>{
 const fixture=require('../scripts/grid-results.json');
 assert.equal(Object.keys(corpus).length,400);
 const prior=C.advance(undefined,40);
 const history=structuredClone(prior);
 const continuation=C.advance(JSON.parse(JSON.stringify(prior)),12,r=>{
  assert.deepEqual(r,fixture.rows[Object.keys(corpus).sort().indexOf(r.id)]);
  const t=structuredClone(corpus[r.id]);
  t.test[0].output=[[99]];
  const prediction=C.run(t,r.memory);
  assert.deepEqual(prediction.outputs,r.warm.outputs);
  assert.ok(!C.grade(t,prediction));
 });
 assert.deepEqual(prior,history);
 assert.ok(continuation.gains>0);
 assert.equal(continuation.seen,52);
 assert.ok(C.valid(continuation));
});
test('exported spatial and matching memories execute without host services or privileged data',async()=>{
 const memory=G.study(null,demo).memory;
 const bank=require('../pip-field').round(undefined,{seed:17});
 const zip=await require('jszip').loadAsync(await require('../pip-capsule').bundle({},null,[],null,null,bank.memory,memory));
 const ctx=vm.createContext({});
 for(const file of ['pip-grid-ops.js','pip-grid.js','pip-discovery.js'])vm.runInContext(await zip.file(file).async('string'),ctx);
 const restored=JSON.parse(await zip.file('pip-spatial.json').async('string'));
 assert.equal(ctx.PipGrid.valid(restored),true);
 assert.equal(JSON.stringify(ctx.PipGrid.solve(demo,[[[1,2]]],restored).outputs),'[[[2,1]]]');
 const m=JSON.parse(await zip.file('pip-matching.json').async('string'));
 assert.deepEqual(m,bank.memory);
 const cues=['abcd',['dcba','abcd']];
 assert.equal(ctx.PipDiscovery.match(m,...cues).index,D.match(bank.memory,...cues).index);
 assert.ok(!zip.file('arc-training.json'));
});
