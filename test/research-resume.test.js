'use strict';
// Drive the production dispatcher and Unit loop, replacing only the remote
// browser, model and persistence edges. No network or user profile.
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {resolveParallelReadBatch,ObservedUrlLedger}=require('../open-site-target');
const {SiteGate,siteDomain}=require('../site-gate');
const {createResearchProgress}=require('../task-status');
const {readerDeadline}=require('../research-deadline');
const src=readFileSync(require.resolve('../main.js'),'utf8');
const start=src.indexOf("  if(name==='read_sources_together'){");
const end=src.indexOf("  if (name === 'click_link')",start);
assert.ok(start>0&&end>start);
const block=src.slice(start,end);

test('a new direction releases a nonresponsive source, preserves earlier evidence and resumes the same task', {timeout:6000}, async()=>{
 const control=new RunControl(),progress=createResearchProgress();
 const publicUrl=u=>new URL(u).href;
 const observedUrls=new ObservedUrlLedger(publicUrl),siteGate=new SiteGate({list:()=>['fixture.example'],ask:async()=>false});
 const urls=['https://fixture.example/intro','https://fixture.example/a','https://fixture.example/b'];
 for(const u of urls)observedUrls.add(u);
 const directions=[],saved=[],closed=[],requests=[],batches=[];
 const direction='Use the source you already read and finish the summary.';
 let status='',signalSent=false;
 const event=(k,v)=>progress.event(k,v);
 event('task-running',true);
 const publishAgent=(label,patch)=>{
  event('agent-visual',{label,...patch});
  if(patch.activity==='blocked'&&!signalSent){
   signalSent=true;
   setImmediate(()=>{
    status=progress.summary();
    control.steer(direction);
   });
  }
 };
 const deps={publicUrl,siteGate,siteDomain,resolveParallelReadBatch,observedUrls,lastLinks:[],
  control,event,publishAgent,safeRecordedUrl:publicUrl,activeChatId:'isolated',
  mcpManager:{protection:{observation:(_name,data)=>data}},
  deniedObservation:()=>null,verificationWall:()=>false,isSearchResults:()=>false,
  recentParallelSources:{record:r=>saved.push(r.url)},
  createResearchBrowser:async(label,signal)=>{
   const deadline=readerDeadline(signal,()=>closed.push(label),()=>{});
   return deadline.wrap({readObserved:async url=>{
    publishAgent(label,{activity:'Page loaded'});
    deadline.phase('waiting for page content');
    if(url===urls[2])return new Promise(()=>{});
    return {url,title:'Report',readable:url===urls[0],text:url===urls[0]?'The verified sample contained 42 objects.':'',links:[]};
   }});
  }};
 const dispatch=Function(...Object.keys(deps),'return async function(name,args){'+block+'}')(...Object.values(deps));
 const out=await runUnitAgent({
  model:'offline',endpoint:'http://127.0.0.1:8081/v1',desktopTools:true,modelContext:131072,
  history:[],control,activeSignal:control.signal,profileJson:'{}',stripImages,stripPriorPageImages,
  getViewUrl:()=>'',saveHistory:async()=>{},event,maxSteps:5,recordTaskDirection:async d=>directions.push(d),
  fetchFn:async (_url,init)=>{
   requests.push(JSON.parse(init.body));
   const i=requests.length;
   return Response.json(i>2?{role:'assistant',content:'The sample contained 42 objects.'}:
    {role:'assistant',content:'',tool_calls:[{type:'function',id:'source'+i,function:{
     name:'browse',arguments:JSON.stringify({action:'read_sources_together',urls:i===1?urls.slice(0,1):urls.slice(1)})}}]});
  },
  readCompletion:async r=>r.json(),
  runLegacyTool:async(name,args)=>{batches.push(name);return dispatch(name,args);}
 },'Read the reports and summarize the sample size.');
 assert.ok(signalSent);
 assert.match(String(status),/1 blocked/i);
 assert.match(String(status),/source reader 2/i);
 assert.deepEqual(directions,[direction]);
 assert.deepEqual(saved,[urls[0]]);
 assert.equal(closed.length,3);
 assert.equal(control.requestController,null);
 assert.equal(control.signal.aborted,false);
 assert.deepEqual(batches,['read_sources_together','read_sources_together']);
 assert.equal(requests.length,3);
 assert.match(JSON.stringify(requests[2].messages),/verified sample contained 42/);
 assert.ok(JSON.stringify(requests[2].messages).includes(direction));
 assert.match(out.answer,/42/);
});
