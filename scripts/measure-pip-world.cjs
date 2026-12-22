'use strict';
const {play}=require('../pip-playground'),assert=require('node:assert/strict');
const min=Number(process.argv[2]||1),n=Number(process.argv[3]||100);
const result={min,n,goals:0,before:0,best:0,joined:0,onlyTogether:0,solo:0,worldsWithNovelSolutions:0,complete:0,adapted:0,
  initialChanged:0,finalChanged:0,changedGoals:0,rounds:0,trained:0,firstBetter:0,firstWorse:0,priorSolo:0,priorTeam:0,priorDuplicates:0,duplicates:0,inspections:0,travel:0,idle:0,betterThanPrior:0,worseThanPrior:0};
for(let i=min;i<min+n;i++){
 let x=play(null,Math.imul(i,0x9e3779b1)>>>0);
 const old=play(null,x.seed,false);assert.equal(old.oldSolo,x.oldSolo);assert.equal(old.goals,x.goals);
 result.priorSolo+=old.oldSolo;result.priorTeam+=old.united;result.priorDuplicates+=old.duplicates;result.duplicates+=x.duplicates;
 result.inspections+=x.probesMade;result.travel+=x.travel;result.idle+=x.idle;
 result.betterThanPrior+=+(x.united>old.united);result.worseThanPrior+=+(x.united<old.united);
 result.goals+=x.goals;result.before+=x.before;result.best+=Math.max(...x.clones);result.joined+=x.united;
 result.onlyTogether+=x.combined;result.solo+=x.solo;result.worldsWithNovelSolutions+=+(x.combined>0);
 result.firstBetter+=+(x.united>x.solo);result.firstWorse+=+(x.united<x.solo);
 while(!x.complete&&x.generation<8){
  const old=x.united;
  x=play(JSON.parse(JSON.stringify(x)));assert.equal(x.before,old);assert.ok(x.united>=old);
 }
 result.rounds+=x.generation;result.complete+=+x.complete;result.trained+=x.united;
 result.adapted+=+x.remap.verified;result.initialChanged+=x.remap.before;result.finalChanged+=x.remap.after;result.changedGoals+=x.remap.goals;
}
console.log(JSON.stringify(result,null,2));