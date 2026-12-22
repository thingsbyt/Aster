'use strict';
const fs=require('node:fs'),path=require('node:path');
const {experiment}=require('../pip-prediction');
const rows=[];
const score={worlds:0,episodes:0,solved:0,baseline:0,fixedTwo:0,fixedThree:0,fixedFour:0,unfiltered:0,fresh:0,better:0,tied:0,worse:0,won:0,lost:0,horizons:[0,0,0,0]};
let prior=null;
const pilot=process.argv.includes('--pilot');
for(let i=0;i<(pilot?128:256);i++){
 const seed=(Math.imul(0x9e3779b9,i+1)^(pilot?0xd7ab1456:0x80cdf970))>>>0;
 const {trials,...r}=experiment(seed,prior,i+1,true);
 prior={contexts:r.contexts};
 score.worlds++;score.horizons[r.horizon-1]++;
 for(const k of ['episodes','solved','baseline','fixedTwo','fixedThree','fixedFour','unfiltered','fresh'])score[k]+=r[k];
 score[r.solved>r.baseline?'better':r.solved<r.baseline?'worse':'tied']++;
 const won=trials.filter(t=>t.success&&!t.greedySuccess).length,lost=trials.filter(t=>!t.success&&t.greedySuccess).length;
 score.won+=won;score.lost+=lost;
 rows.push({seed,...r,won,lost});
}
for(const k of ['error','blindError'])score[k]=rows.reduce((s,r)=>s+r[k],0)/rows.length;
const report={protocol:'Generated instruments, 160 paired transitions for fitting, 6 validation tasks per horizon, 64 prediction probes and 16 separate target trials per instrument. All policies get the same start, target and disturbance stream. Unfiltered retains nuisance channels. Fresh removes only the cross-round horizon prior. No external actions.',score,rows};
if(!pilot&&process.argv.includes('--save'))fs.writeFileSync(path.join(__dirname,'prediction-results.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(score));
