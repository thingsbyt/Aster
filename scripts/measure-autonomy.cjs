'use strict';
// Real local model, no tasks, production timers. Uses a disposable profile.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict');
const {setTimeout:sleep}=require('node:timers/promises');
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
 const policy=()=>({learn:true,act:false}),lab=new Genesis({policy});
 const s=new Station({lab,port,key:()=>'isolated',policy,focus:()=>'source',busy:()=>false,event:()=>{}});
 const vault=new SecretVault();
 port.beforeModel=require('../defender-boundary').boundary(vault,()=>{}).beforeModel;
 s.screenAdvice=x=>!vault.inspect(x,true)&&vault.scrubText(x)===x;
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'aster-growth-'));
 try{

  const begin=Date.now(),events=[];
  const g=await new Growth({folder,act:()=>policy().act,notify:v=>{
   const label=v.phase?.stage||('Saved '+v.round);
   if(label!==events.at(-1)?.stage){
    const row={seconds:+((Date.now()-begin)/1000).toFixed(1),stage:label};
    events.push(row);console.log(row);
   }
  }}).load();
  require('../arena-mentor').attach(s,g);
  s.teach({probe:async()=>require('../defender-school').idleSample(await get('/telemetry'))});
  assert.equal(g.state,null);assert.equal(g.recent().length,0);
  s.school.wake();
  while(Date.now()-begin<260000&&(!g.state?.lessons.length||s.current)){
   await sleep(250);
   if(s.school.note&&s.school.after>Date.now()&&!s.current&&!g.state?.lessons.length)throw Error(s.school.note);
  }
  assert.ok(g.state?.lessons.length);
  assert.equal(g.state.lessons[0].source,'Exploration');assert.equal(g.active(),false);
  const restored=await new Growth({folder,act:()=>policy().act}).load();
  assert.equal(hash(restored.state),hash(g.state));
  console.log(JSON.stringify({model,events,round:g.state.round,example:g.sample,lesson:g.state.lessons[0],
   reloaded:true,automatic:s.school.info().automatic,spent:s.school.info().spent,first:restored.state.sum.chosen.first}));
 }finally{s.school?.close();fs.rmSync(folder,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
