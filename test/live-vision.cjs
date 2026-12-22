'use strict';
// Optional smoke. Run with a local vision model on 8081 and Playwright Chromium.
// The initial miss or (--preview) draft and premature finish are scripted.
// The pixels come from Chromium. The visual turn uses the local model.
const preview=process.argv.includes('--preview'),local='fieldwork-preview://project/index.html';
const assert=require('node:assert/strict');
const {randomInt}=require('node:crypto');
const {chromium}=require('playwright');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {readCompletion}=require('../stream');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {ControlLookupMiss,allowedToObserve}=require('../unit-visual-recovery');
const endpoint='http://127.0.0.1:8081/v1',url='https://fixture.example/notice';
async function smoke(){
 const signal=AbortSignal.timeout(90000);
 const list=await fetch(endpoint+'/models',{signal,redirect:'error'});
 assert.equal(list.status,200);
 const model=(await list.json()).data[0].id;
 const words=['ORBIT','RIVER','BRICK','NORTH','TIGER','MAPLE','OCEAN','CEDAR'];
 const label=words[randomInt(words.length)]+' '+randomInt(1000,10000);
 const width=840,height=420;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||process.env.CHROMIUM_BINARY||undefined});
 try{
  const page=await browser.newPage({viewport:{width,height}});
  await page.route('**/*',route=>route.request().url()===url
   ?route.fulfill({contentType:'text/html',body:'<!doctype html><body style="margin:0;display:grid;place-items:center;height:100vh;font:bold 91px Arial;letter-spacing:5px;color:#142653">'+label+'</body>'})
   :route.abort());
  await page.goto(url);
  const cdp=await page.context().newCDPSession(page);
  const frameId=(await cdp.send('Page.getFrameTree')).frameTree.frame.id;
  const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId,worldName:'guard'});
  const wc={executeJavaScriptInIsolatedWorld:async(_, [{code}])=>{
   const result=await cdp.send('Runtime.evaluate',{expression:code,contextId:executionContextId,returnByValue:true});
   return result.result.value;
  }};
  const control=new RunControl(),scripted=Response.json({}),early=Response.json({});
  let visible=false,concluded=false;
  let pending=null,first=true,submitted=0,reply='',missed=false;
  const result=await runUnitAgent({
   endpoint,model,modelContext:65536,outputTokens:512,thinking:'none',maxSteps:3,desktopTools:true,
   control,activeSignal:control.signal,profileJson:'{}',history:[],stripImages,stripPriorPageImages,
   getViewUrl:()=>preview?(visible?local:'about:blank'):page.url(),event:()=>{},
   getPreviewState:()=>({previewOpen:visible}),
   currentPreview:()=>visible?{id:24,name:'poster.html',version:1}:null,
   fetchFn:async(u,init)=>{
    if(first){first=false;return scripted;}
    if(preview&&!concluded){concluded=true;return early;}
    assert.equal(u,endpoint+'/chat/completions');
    const body=JSON.parse(init.body);
    const images=body.messages.flatMap(m=>Array.isArray(m.content)?m.content.filter(x=>x.type==='image_url'):[]);
    assert.equal(images.length,1,'Only the automatic visual turn is sent to the model');
    assert.match(images[0].image_url.url,/^data:image\/png;base64,/);
    assert.ok(!init.body.includes(label),'No plaintext answer in the request');
    assert.equal(++submitted,1);
    const response=await fetch(u,{...init,signal:AbortSignal.any([signal,init.signal]),redirect:'error'});
    if(!response.ok)throw Error('Local vision request failed '+response.status+' '+(await response.text()).slice(0,300));
    return response;
   },
   readCompletion:async(r,...args)=>{
    if(r===early)return {role:'assistant',content:'I have no image to check.',finish_reason:'stop'};
    if(preview&&r===scripted)return {role:'assistant',content:'',tool_calls:[{id:'local_draft',type:'function',function:{
     name:'draft',arguments:JSON.stringify({action:'preview',name:'poster.html'})}}]};
    if(r===scripted)return {role:'assistant',content:'',tool_calls:[{id:'fixture_miss',type:'function',function:{
     name:'browse',arguments:JSON.stringify({action:'click_control',expected_label:'Notice'})}}]};
    const message=await readCompletion(r,...args);
    reply=String(message.content||'').trim();
    console.log(JSON.stringify({model,expected:label,reply:reply.slice(0,180),calls:message.tool_calls?.length||0}));
    return message;
   },
   runLegacyTool:async name=>{
    if(preview){
      assert.equal(name,'draft_preview');assert.equal(visible,false);visible=true;
      return JSON.stringify({name:'poster.html',version:1,consoleErrors:[],blockedRequests:[]});
    }
    assert.equal(name,'click_control');assert.equal(missed,false);missed=true;
    throw new ControlLookupMiss('No matching control was found. Read the visible notice in the image.');
   },
   observeControlMiss:async current=>{
    assert.equal(current,preview?local:url);assert.ok(await allowedToObserve(wc));
    const bytes=await page.screenshot({type:'png'});
    assert.ok(await allowedToObserve(wc));assert.equal(page.url(),url);
    pending={url:current,automatic:true,data:'data:image/png;base64,'+bytes.toString('base64')};
    return {width,height};
   },
   takePendingPageImage:()=>{const x=pending;pending=null;return x;}
  },'Transcribe the large word and number from the notice on the current page. When the image is available, answer immediately with only that word and number. No other actions are required.');
  assert.ok(preview?visible&&concluded:missed);assert.equal(submitted,1);
  assert.equal(reply,label,'Model did not read the exact random label');
  assert.equal(result.answer.trim(),label,'Aster did not return the exact label to the user');
  assert.doesNotMatch(JSON.stringify(result.history),/data:image/);
  console.log('PASS. One automatic image, live transcription, no pixels in history.');
 }finally{await browser.close();}
}
smoke().catch(e=>{console.error(String(e.stack||e).slice(0,900));process.exitCode=1;});
