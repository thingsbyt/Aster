'use strict';
// An offline HTML page and a deliberately failed initial reader. All model
// turns use the live local server. No website is contacted and no profile is read.
const {chromium}=require('playwright');
const {randomInt}=require('node:crypto');
const assert=require('node:assert/strict');
const {PipStudio}=require('../pip-studio');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {readCompletion}=require('../stream');
const {stripImages,stripPriorPageImages}=require('../attachments');
(async()=>{
 const base='http://127.0.0.1:8081',endpoint=base+'/v1',signal=AbortSignal.timeout(120000);
 const get=async url=>(await fetch(base+url,{redirect:'error',signal})).json();
 const model=(await get('/v1/models')).data[0].id,slots=await get('/slots');
 if(!slots.length||slots.every(s=>s.is_processing))throw Error('No model capacity available');
 const value=randomInt(200,985),url='https://example.org/community/garden-study';
 const browser=await chromium.launch({executablePath:process.env.CHROME||undefined,headless:true});
 try{
  const p=await browser.newPage();
  await p.route('**/*',r=>r.request().url()===url?r.fulfill({contentType:'text/html',body:'<!doctype html><title>Community garden</title><article><h1>Community garden study</h1><p>Last year the north beds produced 102 kilograms of vegetables. This year the north beds produced '+value+' kilograms. The south beds did not report a total this year.</p></article>'}):r.abort());
  await p.goto(url);
  const goal='Read the active article. How many kilograms did the north beds produce this year? Use the current tab. Report the number and unit briefly.';
  const guard=boundary(new SecretVault()),control=new RunControl(),calls=[],events=[];
  const studio=new PipStudio({screen:t=>{guard.check(t,'probe');return true}});
  const skills=[{id:'reading',name:'Active article review',description:'Extract a reported figure from the current article.',instructions:'Use the article reader on the active tab. Compare time periods before reporting the quantity.'}];
  const run=studio.begin({id:'reading',goal,skills,slots:slots.length});
  let sent=false;
  const result=await runUnitAgent({
   endpoint,model,modelContext:65536,outputTokens:1024,thinking:'none',maxSteps:6,desktopTools:true,
   control,activeSignal:control.signal,profileJson:'{}',history:[],stripImages,stripPriorPageImages,
   getViewUrl:()=>p.url(),cartTab:()=>p,
   pipWork:e=>{events.push(e.kind);run.reflect(e)},pipSkills:run.skills,pipAdvice:run.advice,guardGenerated:guard.check,readCompletion,
   recordTaskAction:(name,ok,detail,verified)=>run.action(ok,verified),
   fetchFn:async(u,init)=>{
    assert.equal(u,endpoint+'/chat/completions');guard.beforeModel(u,init);
    sent||=init.body.includes('Compare time periods before reporting');
    return fetch(u,{...init,signal:AbortSignal.any([signal,init.signal]),redirect:'error'});
   },
   runLegacyTool:async(name,args)=>{
    calls.push(name);
    if(!['read_page','read_article'].includes(name)||args.url&&args.url!==url)throw Error('This test provides only a current page.');
    if(calls[0]===name)throw Error('Reader extraction timed out');
    return JSON.stringify({title:await p.title(),url:p.url(),text:await p.locator('article').innerText()});
   }
  },goal);
  run.trace(result.trace);
  const row=await run.finish(result.trace.status);
  console.log(JSON.stringify({model,slots:slots.length,calls,sent,value,answer:result.answer.slice(0,240),events,row,status:result.trace.status}));
  assert.ok(sent);assert.ok(calls.includes('read_page')&&calls.includes('read_article'));
  assert.match(result.answer,new RegExp('\\b'+value+'\\s*(?:kg|kilograms?)\\b','i'));
  assert.equal(result.trace.status,'completed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
