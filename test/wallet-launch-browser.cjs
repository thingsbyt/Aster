'use strict';
// Offline merchant and provider documents. No browser request can use the network.
// Chromium isolated worlds back the production locator and manual handoff.
const assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {chromium}=require('playwright');
const {Wallet}=require('../wallet-handoff'),{SiteGate}=require('../site-gate');
const {RunControl}=require('../run-control'),{runUnitAgent}=require('../unit-loop');
const {stripImages,stripPriorPageImages}=require('../attachments');
const defaultCheckout='https://payments.wikimedia.org/index.php?title=Special:BraintreeGateway&currency=USD&payment_method=venmo&recurring=0&amount=11.20';
const defaultProvider='https://assets.braintreegateway.com/web/3.112.0/html/venmo-desktop-frame.html#production_fake';
const named='you can click the venmo button for me.',follow='click it please';
const defaultMarkup='<!doctype html><title>Offline fixture</title>'+
 '<form id="payment-form" method="post">'+
 Object.entries({payment_method:'venmo',recurring:'0',amount:'11.20',currency:'USD',gateway:'braintree'}).map(
  ([id,value])=>'<input type="hidden" id="'+id+'" name="'+id+'" value="'+value+'">').join('')+
 '<input name="employer" value="private-example-only">'+
 '<div id="venmo-button" style="display:block;width:144px;height:44px;background:#168dd5 url(/venmo.svg) center no-repeat;cursor:pointer"></div>'+
 '<div class="submethods"></div></form>'+
 '<iframe name="venmo-desktop-iframe" title="Venmo Desktop" src="'+defaultProvider+'" style="display:none;position:fixed;inset:0;width:100%;height:100%;border:0;z-index:10"></iframe>'+
 '<script>window.log=[];document.addEventListener("click",e=>{log.push("click");if(e.target.id==="venmo-button")document.querySelector("iframe").style.display="block"});'+
 'document.addEventListener("submit",e=>{e.preventDefault();log.push("submit")});</script>';
async function fixture(browser,scenario){
 const fresh=['novel','revoked','unrelated','unapproved','stale','read-only','no-grant'].includes(scenario);
 const slug=fresh?'willowpay':'venmo',brand=fresh?'WillowPay':'Venmo';
 const checkout=fresh?'https://shop.example.org/checkout?currency=EUR&amount=11.20':defaultCheckout;
 const provider=fresh?'https://flow.example.net/1.2/hosted/'+(scenario==='unrelated'?'another':slug)+'-sheet.html#production_fake':defaultProvider;
 const markup=fresh?defaultMarkup.replace(defaultProvider,provider).replaceAll('venmo',slug).replaceAll('Venmo',brand)
   .replace('payment-form','delivery').replace('submethods','options').replace('USD','EUR').replace('braintree','vendor'):defaultMarkup;
 const ctx=await browser.newContext({offline:true,serviceWorkers:'block'}),unexpected=[];
 try{
  await ctx.route('**/*',r=>{
   const u=r.request().url();
   if(r.request().method()==='GET'){
    if(u===checkout)return r.fulfill({contentType:'text/html',body:markup});
    if(u===provider.split('#')[0])return r.fulfill({contentType:'text/html',body:'<button>private-frame-only</button>'});
    if(u===new URL('/'+slug+'.svg',checkout).href)return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="75" height="25"><text y="18">Venmo</text></svg>'});
   }
   unexpected.push(r.request().method());return r.abort();
  });
  const page=await ctx.newPage();
  await page.goto(checkout);
  const cdp=await ctx.newCDPSession(page),worlds=new Map();
  const {frameTree}=await cdp.send('Page.getFrameTree');
  const top={url:page.url(),origin:new URL(checkout).origin,frames:page.mainFrame().childFrames().map(f=>({
   url:f.url(),origin:new URL(f.url()).origin,name:f.name()}))};
  assert.equal(top.frames[0]?.url,provider);
  top.framesInSubtree=[top,...top.frames];
  const wc=Object.assign(new EventEmitter(),{id:6,mainFrame:top,getURL:()=>page.url(),
   isDestroyed:()=>page.isClosed(),isLoadingMainFrame:()=>false,
   async executeJavaScriptInIsolatedWorld(id,[{code}],userGesture=false){
    assert.equal(userGesture,false);
    if(!worlds.has(id)){
     const world=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'aster-fixture-'+id});
     worlds.set(id,world.executionContextId);
    }
    const {result,exceptionDetails}=await cdp.send('Runtime.evaluate',{contextId:worlds.get(id),
     expression:code,returnByValue:true,awaitPromise:true,userGesture});
    if(exceptionDetails)throw Error(exceptionDetails.text);
    return result.value;
   }});
  let control;const publicData=[];
  const gate=new SiteGate({list:()=>[new URL(checkout).hostname],ask:async()=>false});
  if(scenario!=='unapproved')gate.allowPaymentFrame(new URL(provider).hostname,new URL(checkout).hostname,{exact:true});
  const host=new Wallet({tab:()=>wc,gate:()=>gate,owner:()=> 'chat',preference:()=>control?.walletTarget,
   notices:()=>[],publish:s=>publicData.push(s),focus:async()=>true});
  function begin(input){
   control=new RunControl();Object.assign(control,host.plan(input));host.refresh();
  }
  const initial='prepare a one-time donation with '+brand;
  begin(initial);
  const state=await host.handle({input:initial,phase:'transition'});
  assert.equal(state?.status,'visible','setup must identify one visible control');
  assert.deepEqual(await page.evaluate(()=>log),[]);
  const input=scenario==='pronoun'?follow:fresh?'open '+brand+' for my approval':named;
  assert.equal(host.manualOnly(wc),true);
  assert.equal(typeof host.requestLaunch,'undefined');
  assert.match(state.message,/did not click/i);
  control=null;begin(input);
  const request=input===follow?{input,thread:control.walletPending,phase:'inspect'}:{input,phase:'start'};
  if(scenario==='revoked')gate.clearPaymentFrames();
  if(scenario==='stale')host.leave(wc);
  const dispatch=async req=>{
   const result=await host.handle(req,()=>scenario!=='read-only',{forged:true});
   publicData.push(result);return result;
  };
  const success=['unit','pronoun','novel'].includes(scenario);
  if(success){
   const invoked=[];
   const out=await runUnitAgent({desktopTools:true,control,activeSignal:control.signal,stripImages,stripPriorPageImages,
    model:'fixture',endpoint:'http://127.0.0.1:8081/v1',profileJson:'{}',modelContext:131072,history:[],maxSteps:3,
    getViewUrl:()=>page.url(),cartTab:()=>wc,paymentContext:()=>'checkout',walletHandoff:dispatch,
    saveHistory:async history=>publicData.push(history),event:(type,value)=>publicData.push({type,value}),
    fetchFn:async()=>{invoked.push('model');throw Error('No inference expected');},
    runLegacyTool:async()=>{invoked.push('tool');throw Error('No tool expected');},
    observeControlMiss:async()=>invoked.push('image'),readCompletion:r=>r.json()},input);
   assert.deepEqual(invoked,[]);
   assert.equal(out.trace.status,'incomplete');
   const receipt=publicData.findLast(v=>v?.type==='unit-receipt')?.value;
   assert.equal(receipt?.status,'incomplete');
   assert.equal(receipt?.paymentReview,true);
   assert.match(out.answer,/did not click/i);
   publicData.push(out.answer);
  }else{
   await page.evaluate(which=>{
    const e=document.querySelector('#venmo-button');
    if(which==='covered')document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;inset:0;z-index:20"></div>');
    if(which==='duplicate')e.after(e.cloneNode(true));
    if(which==='changed')e.replaceWith(e.cloneNode(true));
    if(which==='swapped')document.querySelector('iframe').replaceWith(document.querySelector('iframe').cloneNode(true));
    if(which==='commit')e.setAttribute('aria-label','Confirm payment');
    if(which==='amount')document.querySelector('#amount').value='11.25';
    if(which==='recurring')document.querySelector('#recurring').value='1';
    if(which==='untrusted')document.querySelector('iframe').remove();
   },scenario);
   const result=await dispatch(request);
   assert.notEqual(result?.launch,'opened',scenario);
  }
  if(success){
   assert.equal(await page.locator('iframe').isVisible(),false);
   control=null;begin(follow);
   const repeated=await host.handle({input:follow,thread:control.walletPending,phase:'inspect'});
   assert.match(repeated.message,/did not click/i);
   publicData.push(repeated);
   await dispatch(request);
  }
  assert.deepEqual(await page.evaluate(()=>log),[],scenario);
  assert.deepEqual(unexpected,[]);
  assert.doesNotMatch(JSON.stringify(publicData),/private-example-only|private-frame-only|production_fake|11\.20|Special:BraintreeGateway/);
 }finally{await ctx.close()}
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  for(const s of ['unit','pronoun','covered','duplicate','changed','swapped','commit','amount','recurring','untrusted','novel','revoked','unrelated','unapproved','stale','read-only','no-grant'])await fixture(browser,s);
  console.log('Offline wallet launch passed in Chromium. Manual controls only, zero clicks, submissions or model exposure.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
