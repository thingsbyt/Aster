'use strict';
// Offline control for delivery checks. All replies are scripted.
// The second answer is available only if the harness asks again.
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {readCompletion}=require('../stream');
const {Readable}=require('node:stream');
const version=require('../package.json').version;
const cases=[
 ['item count','Give me exactly three bullet points.','- A\n- B','- A\n- B\n- C'],
 ['word limit','Explain the plan in at most 4 words.','First we read and then we verify the evidence.','Read, verify, deliver.'],
 ['format','Respond in JSON only.','{"result":false,}','{"result":false}'],
 ['comparison','Compare 2 options in a table with price and risks.','|Name|Price|Risks|\n|---|---|---|\n|One|$3|Slow|\n|Two| |Delay|','|Name|Price|Risks|\n|---|---|---|\n|One|$3|Slow|\n|Two|Unknown|Delay|'],
 ['coverage','Write a memo.\n1. Risks: list problems.\n2. Maintenance: describe the work.','Risks include downtime.','Risks include downtime.\nMaintenance needs one person.'],
 ['control','What is the capital of Turkey?','Ankara','Ankara'],
 ['blocker','Use two sources.','Access denied.','Access denied.'],
 ['persistent gap','Give me exactly 3 bullet points.','- A','- A']
];
async function run([name,goal,first,next]){
 const control=new RunControl();
 let calls=0;
 const trace=await runUnitAgent({
  model:'fixture',endpoint:'http://127.0.0.1:1/v1',modelContext:131072,modelOutputLimit:4096,thinking:'none',outputTokens:900,
  control,activeSignal:control.signal,maxSteps:6,getSlots:()=>1,history:[],profileJson:'{}',readCompletion,getViewUrl:()=>'',event(){},
  fetchFn:async()=>{
   const content=++calls===1?first:next;
   const chunks=[{choices:[{delta:{content},finish_reason:'stop'}]},'[DONE]'].map(x=>Buffer.from('data: '+(typeof x==='string'?x:JSON.stringify(x))+'\n\n'));
   return new Response(Readable.toWeb(Readable.from(chunks)),{headers:{'content-type':'text/event-stream'}});
  },runLegacyTool:async()=>{throw Error('Unexpected tool');}
 },goal);
 const fixed=first!==next;
 const unresolved=['persistent gap','blocker'].includes(name);
 const ok=unresolved?trace.trace.status==='incomplete'&&calls===(name==='blocker'?1:2):
   trace.answer.trim()===next&&trace.trace.status==='completed'&&calls===(fixed?2:1);
 return {name,calls,status:trace.trace.status,ok};
}
(async()=>{
 const results=[];
 for(const item of cases)results.push(await run(item));
 console.log(JSON.stringify({version,scripted:true,results},null,2));
 if(results.some(r=>!r.ok))process.exitCode=1;
})().catch(err=>{console.error(err);process.exitCode=2;});
