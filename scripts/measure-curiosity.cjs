'use strict';
// Standalone, deterministic, model-free replay. No access to profile data.
// node scripts/measure-curiosity.cjs --save
// node scripts/measure-curiosity.cjs --guarded --save
const assert=require('node:assert/strict');
const F=require('../pip-field');
const D=require('../pip-discovery');
const C=require('../pip-curiosity');
const W=require('../test/field-worlds.cjs');
const fs=require('node:fs'),path=require('node:path');
const budget=16,perFamily=24;
const checkpoints=[0,2,4,8,12,16];
const key=(...x)=>W.seed('curiosity-v1',...x);

function one(run,guarded){
 const practice=F.families.map((name,i)=>({name,rows:F.cases(i,key('practice',run,i),perFamily)}));
 const external=W.names.map(name=>({name,rows:W.make(name,key('transfer',run),perFamily)}));
 const groups={practice,external};
 const at={},trace={legacy:[],progress:[]},attempts={legacy:0,progress:0},interventions=[];
 const b={legacy:F.bank(),progress:F.bank()};
 for(let t=0;t<=budget;t++){
  if(t){
   const seed=key('fit',run,t);
   for(const curriculum of ['legacy','progress']){
    const prior=b[curriculum],preview=C.describe(prior.history,F.families);
    const mode=guarded&&!preview.intervene?'legacy':curriculum;
    b[curriculum]=F.round(prior,{seed,at:t,curriculum:mode});
    const record=b[curriculum].history[0];
    assert.ok(F.valid(b[curriculum]));
    if(mode==='progress'){
     assert.equal(record.kind,preview.next);
     if(guarded)interventions.push(t);
    }
    trace[curriculum].push(record.kind);
    attempts[curriculum]+=record.tries;
   }
  }
  if(!checkpoints.includes(t))continue;
  const checkpoint=at[t]={};
  for(const [group,suite] of Object.entries(groups)){
   const r=checkpoint[group]={n:0,legacy:0,progress:0,gains:0,losses:0};
   for(const {rows} of suite){
    // Frozen exam rows never become part of either arm.
    const s=D.evaluate(b.legacy.memory,b.progress.memory,rows);
    r.n+=s.n;r.legacy+=s.before;r.progress+=s.after;
    r.gains+=s.gains;r.losses+=s.losses;
   }
   assert.equal(r.progress-r.legacy,r.gains-r.losses);
   if(!t)assert.equal(r.gains+r.losses,0);
  }
 }
 return {run,trace,attempts,at,...(guarded?{interventions}:{})};
}
function benchmark(runs=16,guarded=false){
 const total={},attempts={legacy:0,progress:0};
 const pairs=Array.from({length:runs},(_,i)=>one(i+(guarded?16:0),guarded));
 for(const pair of pairs){
  for(const arm of ['legacy','progress'])attempts[arm]+=pair.attempts[arm];
  for(const [t,groups] of Object.entries(pair.at)){
   const checkpoint=total[t]??={};
   for(const [group,s] of Object.entries(groups)){
    const b=checkpoint[group]??={wins:0,ties:0,defeats:0};
    for(const [k,v] of Object.entries(s))b[k]=(b[k]||0)+v;
    b[s.progress===s.legacy?'ties':s.progress>s.legacy?'wins':'defeats']++;
   }
  }
 }
 return {runs,budget,perFamily,practice:F.families,external:W.names,
  ...(guarded?{variant:'The progress column uses the established selector except where paired evidence for the highest priority family outweighs its exploration bonus. Intervention rounds may choose the same focus as the established selector. Evaluated on new paired seeds after examining the initial benchmark.'}:{}),
  design:'Independent paired seeds. Same data generator, proposal cap, eight rehearsal families and round budgets. Actual proposal counts may differ when a program solves all rehearsal items. Each run reuses one separate exam at all checkpoints. Gains and losses compare the two curricula on identical cases. Only seed pairs are replicated units.',
  attempts,total,pairs};
}
if(require.main===module){
 const guarded=process.argv.includes('--guarded');
 const report=benchmark(process.argv.includes('--quick')?1:guarded?8:16,guarded);
 console.table(Object.entries(report.total).flatMap(([t,g])=>Object.entries(g).map(([group,s])=>({t,group,...s}))));
 console.log(report.attempts);
 if(process.argv.includes('--save')&&!process.argv.includes('--quick')){
  const out=path.join(__dirname,'results','curiosity.json');
  const merged=guarded?{...JSON.parse(fs.readFileSync(out,'utf8')),guarded:report}:report;
  fs.writeFileSync(out,JSON.stringify(merged,null,2)+'\n');
 }
}
module.exports={benchmark};
