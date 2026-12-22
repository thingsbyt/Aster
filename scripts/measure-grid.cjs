'use strict';
const fs=require('node:fs'),path=require('node:path');
const {advance,total,budget,studyBudget,grade,run}=require('../pip-grid-course');
const corpus=require('./arc-training.json');
const rows=[],curve=[];
let s;
for(let n=0;n<total;n+=50){
 s=advance(s,50,r=>rows.push(r));
 const {seen,fresh,warm,gains,losses}=s;
 curve.push({seen,fresh,warm,gains,losses});
 s=JSON.parse(JSON.stringify(s));
}
const results={budget,studyBudget,curve,memory:s.memory,rows};
fs.writeFileSync(path.join(__dirname,'grid-results.json'),JSON.stringify(results));
console.table(curve);
const cost=key=>rows.reduce((n,r)=>n+(key?r[key].cost:r.studyCost),0);
console.log({candidateCosts:{fresh:cost('fresh'),warm:cost('warm'),extraStudy:cost()},lessons:s.memory.lessons.length});
if(!process.argv.includes('--quick')){
 const multi=[];
 for(const b of [16,32,64,180]){
  let fresh=0,warm=0,gains=0,losses=0,wrong=0,declined=0;
  for(const {id,memory} of rows){
   const t=corpus[id],f=run(t,null,b),w=run(t,memory,b);
   const a=grade(t,f),z=grade(t,w);
   fresh+=a;warm+=z;gains+=z&&!a;losses+=a&&!z;
   wrong+=!!w.outputs&&!z;declined+=!w.outputs;
  }
  multi.push({b,fresh,warm,gains,losses,wrong,declined});
 }
 console.table(multi);
}
