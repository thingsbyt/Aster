'use strict';
// In-process only. No website, model, IPC, disk or real credentials.
const {PipHabitat}=require('../unit-pip-habitat');
const {DefenderEcology}=require('../defender-ecology');
const assert=require('node:assert/strict');
const parent=new PipHabitat(null,{mode:'protector'});
const ecology=new DefenderEcology(parent,{adaptive:()=>true,publish:f=>structuredClone(f)});
const times=[];
for(let i=0;i<325;i++){
 const start=performance.now();
 ecology.receive('task-running',true);
 ecology.receive('habitat-step',{action:'read_page',ok:false});
 ecology.receive('defender-signal','echo');
 assert.equal(ecology.active.size,4);
 ecology.isolated();
 ecology.receive('task-running',false);
 if(i>=25)times.push(performance.now()-start);
 assert.equal(ecology.active.size,0);
}
times.sort((a,b)=>a-b);
console.log(JSON.stringify({cycles:times.length,p50_ms:+times[150].toFixed(3),p95_ms:+times[285].toFixed(3),
 alive:ecology.active.size,frames:ecology.history.length}));
