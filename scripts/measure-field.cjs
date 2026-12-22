'use strict';
// node scripts/measure-field.cjs [--json] [--quick] [--replicate]
// Use --replicate for new seeds, still covering the very same mechanisms.
// Scores only. No state is loaded from or written to an Aster profile.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const F = require('../pip-field');
const D = require('../pip-discovery');
const W = require('../test/field-worlds.cjs');

const checkpoints = [0,1,2,4,6,8,12];
const times = 24;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reload = x => JSON.parse(JSON.stringify(x));
const key = (...parts) => W.seed('field-exam-v1', ...parts);
function shuffled(rows, seed) {
  const rng=W.random(seed), labels=rows.map(x => x.answer);
  for(let i=labels.length-1;i>0;--i) {
    const j=rng(i+1);
    [labels[i],labels[j]]=[labels[j],labels[i]];
  }
  return rows.map((r,i) => ({...r,answer:labels[i]}));
}
function suites(run) {
  const known = F.families.map((name,i) => ({
    name,group:'practice',rows:F.cases(i,key('practice-exam',run,i),times)
  }));
  const novel = W.names.map(name => ({
    name,group:'external',rows:W.make(name,key('external-exam',run),times)
  }));
  return [...known,...novel];
}
const predict = (memory,rows) => rows.map(({query,choices}) => D.match(memory,query,choices).index);
function digest(memory,run) {
  return hash(suites(run).map(s => predict(memory,s.rows)));
}
// The first six rounds live in a separate process. Only JSON crosses the
// process boundary. No exam score is used to choose a seed or a checkpoint.
function advance(run, start, end, bank) {
  const before=bank.memory.round, memories={}, log=[];
  assert.equal(before,start);
  if(!start) memories[0]=reload(bank.memory);
  for(let t=start+1;t<=end;++t) {
    bank=reload(F.round(bank,{seed:key('production',run,t),at:1800000000000+t,auto:true}));
    assert.ok(F.valid(bank));
    if(checkpoints.includes(t)) memories[t]=bank.memory;
    const {kind,retained,tries}=bank.history[0];
    log.push({kind,retained,tries});
  }
  return {bank,memories,log};
}
function start(run) {
  const state=advance(run,0,6,F.bank());
  return {...state,receipt:digest(state.bank.memory,run)};
}
function train(run) {
  const first=JSON.parse(execFileSync(process.execPath,[__filename,'--first-half',String(run)],
    {encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:4*1024*1024}));
  assert.ok(F.valid(first.bank));
  assert.equal(digest(first.bank.memory,run),first.receipt,'Restart changed predictions');
  const rest=advance(run,6,12,first.bank);
  return {memories:{...first.memories,...rest.memories},log:[...first.log,...rest.log],
    restartDigest:first.receipt};
}
function compare(rows,base,now) {
  const r={n:rows.length,base:0,right:0,wrong:0,abstain:0,gains:0,losses:0};
  rows.forEach(({answer},i) => {
    const a=base[i]===answer, b=now[i]===answer;
    r.base+=+a;
    r[b?'right':now[i]<0?'abstain':'wrong']++;
    r.gains+=+(!a&&b);
    r.losses+=+(a&&!b);
  });
  assert.equal(r.right-r.base,r.gains-r.losses);
  return r;
}
function add(target, score) {
  for(const [k,v] of Object.entries(score)) target[k]=(target[k]||0)+v;
}
function frozen(memories, suite, run) {
  const {name,rows}=suite, predictions=checkpoints.map(t => predict(memories[t],rows));
  const final=predictions.at(-1), base=predictions[0], mid=predictions[checkpoints.indexOf(6)];
  const retention=compare(rows,mid,final);
  const score=compare(rows,base,final);
  const curve={};
  checkpoints.forEach((t,i) => { curve[t]=compare(rows,base,predictions[i]).right; });
  const nullLabels=shuffled(rows,key('permuted-test',name,run));
  return {curve,stats:{...score,gains6to12:retention.gains,losses6to12:retention.losses,
    shuffledRight:compare(nullLabels,base,final).right}};
}
// Controlled transfer. Each new task starts with the exact same 12-round
// parent. No adaptation reaches another task or the production learner.
// Keep proposer rows, validation, search seed and number of candidates paired.
function adapt(memory,{name,rows},run,priorRows=[]) {
  const fit=W.make(name,key('fit',run),24), validation=W.make(name,key('check',run),48);
  const all=[...fit,...validation,...rows];
  assert.equal(new Set(all.map(x => hash(x.choices.map(hash).sort()))).size,all.length,'Repeated menu');
  const seed=key('search',run,name), base=predict(memory,rows), prior=predict(memory,priorRows);
  // A separate rehearsal condition uses extra examples from old mechanisms,
  // never the exam rows. Its compute cost is higher than isolated adaptation.
  const rehearse=(count,split) => F.families.flatMap((_,i) =>
    F.cases(i,key('rehearsal',run,name,split,i),count));
  const replayFit=rehearse(5,'fit'), replayCheck=rehearse(16,'check');
  function study({adaptive=true,fragmentsOnly=false,scramble=false,cold=false,mixed=false}={}) {
    const m=cold?D.empty():reload(memory);
    const train=scramble?shuffled(fit,key('permuted-fit',run,name)):mixed?fit.concat(replayFit):fit;
    const checks=scramble?shuffled(validation,key('permuted-check',run,name)):mixed?validation.concat(replayCheck):validation;
    const proposal=D.propose(m,train,{seed,adaptive,fragmentsOnly});
    const result=D.check(m,proposal,checks);
    assert.ok(D.validMemory(result.next));
    const p=predict(reload(result.next),rows);
    const retention=compare(priorRows,prior,predict(result.next,priorRows));
    return {p,score:{...compare(rows,cold?predict(m,rows):base,p),attempts:proposal.tries,
      guided:proposal.editTries,accepted:+result.retained,
      ...(cold?{}:{priorN:retention.n,priorBase:retention.base,priorRight:retention.right,
        priorLost:retention.losses,priorWon:retention.gains})}};
  }
  const fixed=study({adaptive:false}), learned=study(), fragments=study({fragmentsOnly:true});
  const nullModel=study({scramble:true}), cold=study({cold:true,adaptive:false});
  const replay=study({mixed:true}), replayFixed=study({mixed:true,adaptive:false});
  assert.equal(replay.score.attempts,replayFixed.score.attempts,'Candidate counts differ');
  assert.equal(fixed.score.attempts,learned.score.attempts,'Candidate counts differ');
  assert.equal(fixed.score.attempts,fragments.score.attempts,'Candidate counts differ');
  const paired=compare(rows,fixed.p,learned.p);
  return {cold:cold.score,fixed:fixed.score,learned:learned.score,fragments:fragments.score,
    shuffledTraining:nullModel.score,paired,replay:replay.score,replayFixed:replayFixed.score,
    replayPaired:compare(rows,replayFixed.p,replay.p)};
}
function benchmark(runs=4,startRun=0) {
  const summaries={}, families={}, adaptation={}, details=[];
  for(let run=startRun;run<startRun+runs;++run) {
    const {memories,log,restartDigest}=train(run);
    const last=memories[12], before=hash(memories), list=suites(run);
    const practice=list.filter(s => s.group==='practice').flatMap(s=>s.rows);
    const report={run,log,restartDigest,depth:D.depth(last.program),specialists:D.nodes(last.program),
      program:last.program,groups:{},adaptation:{}};
    for(const suite of list) {
      const {name,group}=suite, {curve,stats}=frozen(memories,suite,run);
      for(const bucket of [report.groups[group]??={},summaries[group]??={},families[name]??={}]) {
        add(bucket.curve??={},curve);
        add(bucket.stats??={},stats);
      }
      if(group==='external') {
        const result=adapt(last,suite,run,practice);
        for(const [arm,score] of Object.entries(result)) {
          add(report.adaptation[arm]??={},score);
          add(adaptation[arm]??={},score);
          add((families[name].adaptation??={})[arm]??={},score);
        }
      }
    }
    // Hindsight upper bound on choosing one learned leaf for each entire
    // group. Use a single leaf for ALL its rows, never an oracle per item.
    for(const [group,bucket] of Object.entries(report.groups)) {
      const rows=list.filter(s=>s.group===group).flatMap(s=>s.rows);
      const leafScores=D.leaves(last.program).map(program =>
        compare(rows,[],predict({...last,program},rows)).right);
      bucket.bestLeaf=Math.max(...leafScores);
      add(summaries[group],{bestLeaf:bucket.bestLeaf});
    }
    assert.equal(hash(memories),before,'Evaluation changed training history');
    details.push(report);
  }
  const directions=scores=>scores.reduce((acc,{right,base})=>{
    acc[right>base?'better':right<base?'worse':'equal']++;
    return acc;
  },{better:0,equal:0,worse:0});
  const mechanisms={
    practice:directions(F.families.map(name => families[name].stats)),
    external:directions(W.names.map(name => families[name].stats)),
    learnedVsFixed:directions(W.names.map(name => families[name].adaptation.paired)),
    replayVsReplayFixed:directions(W.names.map(name => families[name].adaptation.replayPaired))
  };
  return {runs,startRun,checkpoints,mechanisms,rowsPerFamilyPerRun:times,practiceFamilies:F.families.length,
    externalFamilies:W.names.length,summaries,adaptation,families,details};
}
function print(report) {
  console.log('Independent restarts:',report.runs,
    '| Practice families:',report.practiceFamilies,'| External mechanisms:',report.externalFamilies);
  console.log('Each row is one seven-choice observation. Rows within a mechanism are related.');
  console.table(report.mechanisms);
  console.table(Object.entries(report.summaries).map(([suite,v])=>({suite,...v.curve,bestLeaf:v.bestLeaf,n:v.stats.n})));
  console.table(Object.entries(report.families).map(([name,v])=>({name,...v.stats})));
  console.log('External tasks after one extra supervised round per task, reset to the same parent each time.');
  console.log('Paired compares learned vs fixed. The same prior rows are scored again for each new task.');
  console.table(report.adaptation);
}
module.exports={benchmark,shuffled,compare,suites,adapt};
if(require.main===module) {
  if(process.argv[2]==='--first-half') console.log(JSON.stringify(start(Number(process.argv[3]))));
  else {
    const report=benchmark(process.argv.includes('--quick')?1:4,process.argv.includes('--replicate')?4:0);
    if(process.argv.includes('--json')) console.log(JSON.stringify(report,null,2));
    else print(report);
  }
}
