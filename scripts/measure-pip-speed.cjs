'use strict';
const {World}=require('../pip-world'),{play}=require('../pip-playground');
const assert=require('node:assert/strict');
const t=[],assign=World.prototype.assign;
World.prototype.assign=function(states,draw){
 const begin=performance.now();
 const result=assign.call(this,states,draw);
 if(states.length===3)t.push((performance.now()-begin)*1000);
 const jobs=result.filter(Boolean).map(j=>j.state+':'+j.control);
 assert.equal(jobs.length,new Set(jobs).size);
 return result;
};
for(let i=0;i<10;i++)play(null,i+1);
t.length=0;
let probes=0,duplicates=0,travel=0,idle=0;
for(let i=0;i<200;i++){
 const r=play(null,Math.imul(30001+i,0x9e3779b1)>>>0);
 probes+=r.probesMade;duplicates+=r.duplicates;travel+=r.travel;idle+=r.idle;
}
t.sort((a,b)=>a-b);
console.log(JSON.stringify({unit:'microseconds per three-way assignment, excluding observation and execution',worlds:200,rounds:t.length,
 median:t[Math.floor(t.length*.5)],p95:t[Math.floor(t.length*.95)],p99:t[Math.floor(t.length*.99)],max:t.at(-1),probes,duplicates,travel,idle},null,2));