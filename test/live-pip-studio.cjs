'use strict';
// Optional local test. Synthetic input, real loop, guarded model calls, no
// profile, no external services and no tools except the local worksheet.
const {randomInt}=require('node:crypto');
const assert=require('node:assert/strict');
const {PipStudio}=require('../pip-studio');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {readCompletion}=require('../stream');
const {worksheet}=require('../quantity-worksheet');
const {stripImages,stripPriorPageImages}=require('../attachments');
(async()=>{
 const base='http://127.0.0.1:8081',endpoint=base+'/v1',signal=AbortSignal.timeout(120000);
 const get=async url=>(await fetch(base+url,{redirect:'error',signal})).json();
 const model=(await get('/v1/models')).data[0].id,slots=await get('/slots');
 if(!slots.length||slots.every(s=>s.is_processing))throw Error('No model capacity available');
 const a=randomInt(31,170),b=randomInt(21,59),c=randomInt(19,48),expected=a*b+c;
 const goal='Calculate '+a+' * '+b+' + '+c+'. Use the sandbox calculate tool to verify the result. Give the number in one short sentence.';
 const guard=boundary(new SecretVault()),control=new RunControl(),calls=[];
 const studio=new PipStudio({screen:t=>{guard.check(t,'probe');return true}});
 const skills=[{id:'math',name:'Check quantities',instructions:'Check arithmetic using the local worksheet. Give each step a name, expression and unit. Use unit 1 for dimensionless results. Report the resulting quantity concisely.'}];
 const run=studio.begin({id:'test',goal,skills,pins:['math'],slots:slots.length});
 assert.ok(run.skills);
 let sent=false;
 const result=await runUnitAgent({
  endpoint,model,modelContext:65536,outputTokens:1024,thinking:'none',maxSteps:5,desktopTools:true,
  control,activeSignal:control.signal,profileJson:'{}',history:[],stripImages,stripPriorPageImages,
  pipWork:run.reflect,pipSkills:run.skills,pipAdvice:run.advice,guardGenerated:guard.check,readCompletion,
  recordTaskAction:(name,ok,detail,verified)=>run.action(ok,verified),
  fetchFn:async(u,init)=>{
   assert.equal(u,endpoint+'/chat/completions');guard.beforeModel(u,init);
   sent||=init.body.includes('Report the resulting quantity concisely');
   return fetch(u,{...init,signal:AbortSignal.any([signal,init.signal]),redirect:'error'});
  },
  runLegacyTool:async(name,args)=>{
   calls.push(name);
   if(name!=='calculate_quantities')throw Error('Only the local calculation tool is available for this check.');
   try{return JSON.stringify({rows:worksheet(args)})}catch(e){console.warn('Worksheet rejected',JSON.stringify(args).slice(0,160),e.message.slice(0,140));throw e}
  }
 },goal);
 run.trace(result.trace);
 const row=await run.finish(result.trace.status);
 console.log(JSON.stringify({model,slots:slots.length,calls,sent,expected,answer:result.answer.slice(0,180),hostProof:result.trace.pipVerified,checks:result.trace.verifications,row}));
 assert.ok(sent);assert.ok(calls.length);
 assert.match(result.answer,new RegExp('\\b'+expected+'\\b'));
 assert.equal(row.verified,true);
 assert.equal(studio.learner.summary().verified,1);
})().catch(e=>{console.error(e.message);process.exitCode=1});
