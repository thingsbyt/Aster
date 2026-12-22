'use strict';
const {benchmark}=require('./agent-benchmark');
const {rehearse}=require('./defender-rehearsal');
const {topics}=require('./genesis-lab');
const protocol='genesis-1';
function grade(rows){
 const total=rows.length,passed=rows.filter(r=>r.pass).length;
 const t=rows.map(r=>r.ms).sort((a,b)=>a-b);
 const per=topic=>{const r=rows.filter(x=>x.topic===topic);return {topic,n:r.length,passed:r.filter(x=>x.pass).length};};
 const arms=['baseline','alternative'].map(arm=>{const a=rows.filter(r=>r.arm===arm);return {n:a.length,passed:a.filter(x=>x.pass).length};});
 return {protocol,total,passed,median:total?(t[Math.floor((total-1)/2)]+t[Math.floor(total/2)])/2:0,p95:t[Math.ceil(total*.95)-1]??0,
   duration:t.reduce((a,b)=>a+b,0),tokens:rows.reduce((a,r)=>a+(r.tokens||0),0),arms,
   topics:[...topics,'build'].map(per),rows};
}
async function course({size,port,signal,notify=()=>{},pair=benchmark,lesson=rehearse}){
 if(![8,100].includes(size))throw Error('Choose the short or full course.');
 const route=port.route,rows=[],rounds=size===8?1:16;
 const check=()=>{signal.throwIfAborted();if(route!==port.route)throw Error('Model changed during the course.');};
 for(let i=0;i<rounds;i++)for(const [j,topic] of topics.entries()){
   check();const seed=5100000+100*i+j;
   const report=await pair({port,signal,suite:topic,pairs:1,seed,onProgress:r=>notify({topic,done:rows.length+r.done,total:size})});
   check();
   if(report.rows.length!==2||report.seed!==seed||report.suite!==topic||new Set(report.rows.map(x=>x.arm)).size!==2)throw Error('Incomplete comparison.');
   for(const r of report.rows){
    if(!['baseline','alternative'].includes(r.arm)||/protocol/.test(r.reason))throw Error('Model connection or protocol error. No score.');
    rows.push({topic,seed,arm:r.arm,pass:r.pass===true,steps:r.steps||0,tokens:r.tokens||0,ms:r.ms,
      reason:r.pass?'pass':['timeout','answer','worksheet','source proof','out of scope'].includes(r.reason)?r.reason:'other'});
   }
 }
 for(let i=0;i<(size===8?2:4);i++){
  check();notify({topic:'build',done:rows.length,total:size});
  const r=await lesson({port,signal,variant:i});check();
  rows.push({topic:'build',seed:i,arm:'continuity',ms:r.ms,steps:r.attempts,tokens:r.tokens||0,pass:r.passed===true,
    reason:r.passed?'pass':r.blocked?'scope':r.timeout?'timeout':!r.loaded?'skill':!r.answered?'question':'draft'});
 }
 return grade(rows);
}
module.exports={course,grade,protocol};
