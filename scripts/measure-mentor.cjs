'use strict';
// Real local model, synthetic event stream, accelerated idle clock. Uses a disposable profile.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {Genesis}=require('../genesis-lab'),{Station}=require('../genesis-control'),{ModelPort}=require('../model-port');
const {Growth}=require('../arena-study'),{hash}=require('../arena-coordination');
const {SecretVault}=require('../secret-vault');
(async()=>{
 const endpoint='http://127.0.0.1:8081/v1';
 const get=async api=>{
  const r=await fetch(endpoint+api,{redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!r.ok)throw Error('Local server unavailable');return r.json();
 };
 const model=(await get('/models')).data[0].id;
 const port=new ModelPort((url,init)=>{
  assert.equal(url,endpoint+'/chat/completions');return fetch(url,{...init,redirect:'error'});
 });
 port.route={endpoint,model,dialect:'qwen4',context:131072,outputLimit:3200,pref:{stream:true,chatOnly:false}};
 const policy=()=>({learn:true,act:true}),lab=new Genesis({policy});
 const s=new Station({lab,port,key:()=>'isolated',policy,focus:()=>'source',busy:()=>false,event:()=>{}});
 const vault=new SecretVault();
 port.beforeModel=require('../defender-boundary').boundary(vault,()=>{}).beforeModel;
 s.screenAdvice=x=>!vault.inspect(x,true)&&vault.scrubText(x)===x;
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'aster-growth-'));
 try{
  const g=await new Growth({folder}).load();require('../arena-mentor').attach(s,g);
  await g.train();const initial=g.snapshot().result,series=[];
  let now=Date.now();
  s.teach({clock:()=>now,probe:async()=>{
   const raw=await get('/telemetry');return require('../defender-school').idleSample(raw);
  }});
  for(const action of ['draft_preview','read_sources_together','sandbox_run_python','click_control','search_web']){
   g.record({action,ok:false});now+=660000;
   const n=g.state.lessons.length;await s.school.tick();
   if(g.state.lessons.length===n)throw Error(s.school.note||'No complete lesson');
   assert.equal(g.request(),false);
   const x=g.snapshot();
   series.push({...x.lessons.at(-1),sample:x.sample,cause:x.cause,score:x.result.chosen.first});
   console.error(series.length,x.lessons.at(-1).source,x.lessons.at(-1).title,x.result.chosen.first);
  }
  const frozen=hash(g.state);
  const evaluation=JSON.parse(execFileSync(process.execPath,[path.join(__dirname,'measure-growth.cjs'),'evaluate',folder],{timeout:240000,encoding:'utf8'}));
  assert.equal(evaluation.id,frozen);assert.notEqual(evaluation.pid,process.pid);
  console.log(JSON.stringify({model,initial,series,final:g.snapshot(),evaluation}));
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
