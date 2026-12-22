'use strict';
const {retrieve}=require('../knowledge-search'),{Team}=require('../arena-team');
const assert=require('node:assert/strict');
(async()=>{
 const rows=Array.from({length:6200},(_,i)=>({id:'source-'+i,title:'Report '+(i%37),
 content:('Research notes on transition '+(i%257)+' in the sample field with varying values and offsets. ').repeat(8)+
  (i%59===0?'blue halo':i%23===0?'green horizon':i%17===0?'yellow light':'scarlet sky')}));
 const args={query:'blue halo',alternatives:['green horizon','yellow light','scarlet sky'],mode:'lexical',limit:100};
 const times=[],events=[];
 await retrieve(rows.slice(0,400),args);
 for(let i=0;i<5;i++){
  const team=new Team({notify:r=>{if(!r.running)events.push(r);}});
  const pair={},clock={};
  for(const kind of i%2?['solo','team']:['team','solo']){
   const start=performance.now();
   pair[kind]=await retrieve(rows,{...args,team:kind==='team'?team:null});
   clock[kind]=Math.round(performance.now()-start);
  }
  assert.deepEqual(pair.solo,pair.team);times.push(clock);console.log(JSON.stringify(clock));
 }
 assert.equal(events.length,5);assert.ok(events.every(x=>!x.failed));
 const median=k=>times.map(r=>r[k]).sort((a,b)=>a-b)[2];
 console.log(JSON.stringify({rows:rows.length,queries:4,matched:times.length,clones:events[0].count,solo:median('solo'),team:median('team'),ratio:+(median('solo')/median('team')).toFixed(2)}));
})().catch(e=>{console.error(e);process.exitCode=1;});
