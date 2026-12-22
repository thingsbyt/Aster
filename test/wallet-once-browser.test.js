'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Wallet}=require('../wallet-handoff');
const {SiteGate}=require('../site-gate');
const {locate}=require('../wallet-locator');

// A fresh offline browser context for each case. Only the synthetic document
// can load. Observe events from the merchant's world, separate from Aster.
const shops={
 'Venmo':['trail-club','<button id="method"><span>Venmo</span></button>'],
 'Apple Pay':['lamp-repair','<button id="method" type="button" aria-label="Continue with Apple Pay">Apple Pay</button>'],
 'Google Pay':['book-swap','<div id="method" role="button" tabindex="0">Use Google Pay</div>']
};
async function fixture(ctx,provider,scenario){
 const [shop,button]=shops[provider],host=shop+'.example.test',url='https://'+host+'/checkout?cart=PRIVATE_CART';
 const radio='<input type="radio" name="mode" id="choice"><label id="method" for="choice">'+provider+'</label>';
 const requests=[],visual=scenario==='labeled radio';
 let cropCount=0,pixels;
 await ctx.route('**/*',r=>{
  const req=r.request();
  requests.push([req.method(),req.url()]);
  if(requests.length!==1||req.method()!=='GET'||req.url()!==url||req.resourceType()!=='document')return r.abort();
  return r.fulfill({contentType:'text/html',body:'<!doctype html><style>button,label,[role=button]{display:block;width:240px;height:55px;margin:24px;padding:8px;cursor:pointer}</style>'+
   '<form method="post"><input type="hidden" name="account" value="PRIVATE_ACCOUNT">'+
   '<input id="amount" aria-label="Contribution" type="number" value="34.75"><input id="fee" type="checkbox" checked>'+(scenario==='labeled radio'?radio:button)+
   '<button type="button">Edit delivery</button></form>'});
 });
 const page=await ctx.newPage();
 await page.goto(url);
 await page.evaluate(({provider,scenario})=>{
  const method=document.querySelector('#method');
  window.events=[];
  // Just a labelled canvas. No payload or payment service.
  function scan(){
   const graphic=document.createElement('canvas');
   graphic.width=graphic.height=168;
   graphic.setAttribute('aria-label',provider+' QR code');
   document.body.append(graphic);
  }
  document.addEventListener('submit',e=>{e.preventDefault();events.push('submitted');},true);
  document.addEventListener('click',e=>{
   if(scenario==='labeled radio'){
    // The browser forwards one label click to its associated input.
    events.push(e.target.id);
    return;
   }
   e.preventDefault();
   events.push(method.contains(e.target)?provider:'wrong node');
   if(provider==='Venmo'&&method.contains(e.target))scan();
  },true);
  if(scenario==='existing scan')scan();
  if(scenario==='disabled')method.disabled=true;
 },{provider,scenario});
 const session=await ctx.newCDPSession(page),worlds=new Map(),gestures=[];
 const {frameTree}=await session.send('Page.getFrameTree');
 const top={url,origin:new URL(url).origin,frames:[]};
 top.framesInSubtree=[top];
 let approved=false,owner=1,current=true,armed=0,focusedAt=0;
 const wc=Object.assign(new EventEmitter(),{
  id:9,mainFrame:top,getURL:()=>page.url(),isDestroyed:()=>page.isClosed(),
  focus:()=>{focusedAt=Date.now();},isFocused:()=>scenario!=='focus lost'&&
   (scenario!=='slow focus'||Date.now()-focusedAt>=350),isLoadingMainFrame:()=>false,
  getZoomFactor:()=>1,
  async capturePage(clip){
   assert.ok(visual);
   const r=await page.locator('#method').boundingBox();
   assert.ok(clip.x>r.x&&clip.y>r.y&&clip.x+clip.width<r.x+r.width&&clip.y+clip.height<r.y+r.height);
   cropCount++;
   // Simulate the native 150% thumbnail with the actual clipped pixels.
   const image=await page.screenshot({clip});
   pixels=Buffer.from(await page.evaluate(async png=>{
    const img=await createImageBitmap(new Blob([new Uint8Array(png)],{type:'image/png'}));
    const ctx=new OffscreenCanvas(144,48).getContext('2d');
    ctx.drawImage(img,0,0,144,48);
    img.close();
    return Array.from(ctx.getImageData(0,0,144,48).data);
   },Array.from(image)));
   return {getSize:()=>clip,isEmpty:()=>false,resize:()=>({getScaleFactors:()=>[1.5],
    toBitmap:({scaleFactor})=>{assert.equal(scaleFactor,1.5);return pixels;}})};
  },
  async executeJavaScriptInIsolatedWorld(world,[{code}],gesture){
   if(gesture)gestures.push(approved);
   if(!worlds.has(world))worlds.set(world,(await session.send('Page.createIsolatedWorld',{
    frameId:frameTree.frame.id,worldName:'wallet-'+world
   })).executionContextId);
   const res=await session.send('Runtime.evaluate',{contextId:worlds.get(world),expression:code,
    returnByValue:true,awaitPromise:true,userGesture:!!gesture});
   if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description||res.exceptionDetails.text);
   if(gesture&&scenario==='receipt lost')throw Error('Disconnected after dispatch');
   return res.result.value;
  }
 });
 let tab=wc;
 const gate=new SiteGate({list:()=>[host],ask:async()=>false}),published=[],prompts=[],before=[];
 const wallet=new Wallet({tab:()=>tab,gate:()=>gate,owner:()=>owner,notices:()=>[],
  publish:item=>published.push(item),focus:async()=>true});
 const p=wallet.page(wc);
 Object.assign(p,{provider,reference:provider,focus:provider,requested:true,status:'review',phone:true});
 wallet.manualPages.add(wc);
 const events=()=>page.evaluate(()=>window.events);
 const options={current:()=>current,arm:()=>{armed++;},activity:item=>published.push(item),
  confirm:async details=>{
   prompts.push(details);
   before.push(...await events());
   if(scenario==='owner changed')owner++;
   if(scenario==='tab switched')tab=null;
   if(scenario==='run stopped')current=false;
   if(scenario==='provider switched')Object.assign(p,{provider:'Apple Pay',reference:'Apple Pay',focus:'Apple Pay'});
   if(scenario==='new document')wc.mainFrame={...top};
   await page.evaluate(scenario=>{
    const method=document.querySelector('#method');
    if(scenario==='input'||scenario==='change'){
     const amount=document.querySelector('#amount');
     amount.value='42.50';
     amount.dispatchEvent(new Event(scenario,{bubbles:true}));
    }
    if(scenario==='changed form action')method.form.action='/new-destination';
    if(scenario==='silent checkbox')document.querySelector('#fee').checked=false;
    if(scenario==='node replaced')method.replaceWith(method.cloneNode(true));
    if(scenario==='duplicate appeared')method.after(method.cloneNode(true));
    if(scenario==='final action')method.textContent='Confirm payment now with Venmo';
    if(scenario==='overlay'){
     const cover=document.createElement('div');
     cover.style.cssText='position:fixed;inset:0;background:white;z-index:999';
     document.body.append(cover);
    }
   },scenario);
   approved=scenario!=='declined';
   return approved;
  }
 };
 return {wallet,options,wc,async verify(result,replay){
  const clicked=['approved','labeled radio','receipt lost','slow focus'].includes(scenario);
  assert.equal(typeof result.message,'string');
  assert.deepEqual(before,[],'merchant ran before confirmation');
  if(scenario==='labeled radio'){
   assert.deepEqual(await events(),['method','choice'],result.message);
   assert.equal(await page.isChecked('#choice'),true);
  }else assert.deepEqual(await events(),clicked?[provider]:[],result.message);
  assert.deepEqual(gestures,clicked?[true]:[],'user gesture must be used once and only for the authorized action');
  assert.deepEqual(prompts.map(({provider,host})=>[provider,host]),
   ['disabled','existing scan'].includes(scenario)?[]:[[provider,host]]);
  assert.equal(armed,clicked?1:0);
  assert.equal(cropCount,Number(visual));
  if(pixels)assert.ok(pixels.every(n=>n===0));
  assert.doesNotMatch(JSON.stringify({result,replay,prompts,published}),/PRIVATE_CART|PRIVATE_ACCOUNT/);
  assert.deepEqual(requests,[['GET',url]]);
 }};
}

if(process.env.ASTER_WALLET_BROWSER==='1')test('one-time wallet approval on offline merchant pages',{timeout:60000},async t=>{
 const {request}=require('../wallet-once');
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const cases=Object.keys(shops).map(provider=>[provider,'approved']);
  cases.push(['Google Pay','labeled radio'],['Apple Pay','receipt lost']);
  for(const scenario of ['declined','disabled','existing scan','owner changed','tab switched','run stopped',
   'provider switched','new document','node replaced','duplicate appeared','final action','overlay','silent checkbox',
   'slow focus','focus lost','input','change','changed form action'])cases.push(['Venmo',scenario]);
  for(const [provider,scenario] of cases)await t.test(provider+' / '+scenario,async()=>{
   const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
   try{
    const {wallet,options,wc,verify}=await fixture(ctx,provider,scenario);
    assert.equal(request(wallet,'do not click '+provider),null);
    const run=request(wallet,scenario==='labeled radio'?'use vision and click '+provider:
     provider==='Apple Pay'?'click '+provider:'I authorize you to click '+provider+' once');
    assert.equal(typeof run,'function');
    const result=await run(options);
    const replay=await run(options);
    if(['sent','unknown'].includes(result.status)){
     const repeat=request(wallet,'click '+provider);
     assert.equal((await repeat(options)).status,'blocked');
    }
    await verify(result,replay);
    assert.equal(replay.status,'blocked');
    if(scenario==='focus lost')assert.match(result.message,/regain focus/);
    if(scenario==='approved'||scenario==='labeled radio'||scenario==='slow focus'){
     assert.equal(result.status,'sent',result.message);
     if(provider==='Venmo')assert.equal(await locate(wc,provider,{phone:true,namedWallet:true,reveal:true}),'scan');
    }else assert.equal(result.status,({'existing scan':'scan',declined:'cancelled','receipt lost':'unknown'})[scenario]||'blocked',result.message);
   }finally{await ctx.close();}
  });
 }finally{await browser.close();}
});
