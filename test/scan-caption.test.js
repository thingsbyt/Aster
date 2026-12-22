'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {locate}=require('../wallet-locator');

if(process.env.ASTER_WALLET_BROWSER==='1')test('scan lookup requires one bound, unambiguous caption and emits only a status',async()=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const page=await browser.newPage(),url='https://shop.example.test/checkout',requests=[];
  await page.route('**/*',r=>{
   requests.push(r.request().url());
   return r.request().url()===url?r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}):r.abort();
  });
  await page.goto(url);
  await page.evaluate(()=>{
   window.calls=[];
   for(const name of ['click','input','change','submit','focus'])document.addEventListener(name,()=>calls.push(name),true);
  });
  const cdp=await page.context().newCDPSession(page);
  const {frameTree}=await cdp.send('Page.getFrameTree');
  const {executionContextId:contextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'caption'});
  const errors=[];
  const wc={isDestroyed:()=>false,getURL:()=>page.url(),mainFrame:{},async executeJavaScriptInIsolatedWorld(id,[{code}],gesture){
   const r=await cdp.send('Runtime.evaluate',{contextId,expression:code,returnByValue:true,userGesture:gesture});
   if(gesture||id!==1068||r.exceptionDetails||typeof r.result.value!=='string')errors.push('invalid probe');
   return r.result.value;
  }};
  const square=(attrs='')=>'<canvas width="135" height="135" '+attrs+'></canvas>';
  const ref=square('aria-labelledby="cap"'),label='<span id="cap">Venmo QR code</span>';
  const figure=caption=>'<figure>'+square()+'<figcaption>'+caption+'</figcaption></figure>';
  async function check(html,expected){
   await page.evaluate(markup=>{document.body.innerHTML=markup;},html);
   assert.equal(await locate(wc,'Venmo',{phone:true,reveal:true}),expected,html);
  }
  await check(ref+label,'scan');
  await check(square('aria-labelledby="wallet:1 cue"')+'<h2 id="wallet:1">Venmo</h2><p id="cue">QR code</p>','scan');
  await check('<div role="img" aria-labelledby="cap">'+square()+'</div>'+label,'scan');
  await check(figure('Scan with <strong>Venmo</strong>'),'scan');
  await check(figure('Venmo QR')+figure('Venmo QR'),'multiple');
  for(const html of [square()+label,ref+label+label,ref+label.replace('cap','other'),
   square('aria-label="Apple Pay" aria-labelledby="cap"')+label,
   '<figure>'+square()+square()+'<figcaption>Venmo QR</figcaption></figure>',
   '<figure>'+square('title="Venmo QR"')+'<figcaption>Sign in</figcaption></figure>',
   figure('Venmo sign-in QR'),figure('Log in using Venmo QR'),figure('Venmo set up QR'),
   figure('Venmo QR <input value="private">'),figure('Venmo QR <a href="/private">more</a>'),
   figure('Venmo QR '+'x'.repeat(250)),ref+'<div id="cap" contenteditable>Venmo QR</div>'])await check(html,'missing');
  const {Wallet}=require('../wallet-handoff');
  const {SiteGate}=require('../site-gate');
  const gate=new SiteGate({list:()=>['shop.example.test'],ask:async()=>false});
  wc.mainFrame.url=url;
  const host=new Wallet({tab:()=>wc,gate:()=>gate,owner:()=>1,notices:()=>[],publish:()=>{}});
  const button='<button type="button">Venmo</button>';
  await page.evaluate(html=>{document.body.innerHTML=html;},button);
  const first=await host.handle({phase:'start',input:'find Venmo'});
  assert.equal(first.status,'visible');
  await page.evaluate(html=>document.body.insertAdjacentHTML('beforeend',html),figure('Venmo QR code'));
  const next=await host.handle({phase:'inspect',thread:host.pending(),input:'click it'});
  assert.equal(next.status,'scan');
  assert.match(next.message,/scan code into view/i);
  host.invalidate(wc);
  const named=await host.handle({phase:'start',input:'click Venmo'});
  assert.equal(named.status,'scan');
  host.invalidate(wc);
  await page.evaluate(html=>document.body.insertAdjacentHTML('beforeend',html),figure('Venmo QR code'));
  assert.equal((await host.handle({phase:'start',input:'click Venmo'})).status,'scan-multiple');
  assert.deepEqual(errors,[]);
  assert.deepEqual(await page.evaluate(()=>calls),[]);
  assert.deepEqual(requests,[url]);
  const provider='https://assets.braintreegateway.com';
  wc.mainFrame.frames=[{origin:provider}];
  await page.evaluate(({button,provider})=>{
   document.body.innerHTML=button+'<iframe title="Venmo Desktop" style="position:fixed;inset:0;width:100%;height:100%;border:0" src="'+provider+'/session"></iframe>';
  },{button,provider});
  assert.equal(await locate(wc,'Venmo',{preferScan:true,reveal:true,reviewSubmits:true}),'frame');
  wc.mainFrame.frames=[];
  assert.notEqual(await locate(wc,'Venmo',{preferScan:true,reveal:true,reviewSubmits:true}),'frame');
  assert.deepEqual(await page.evaluate(()=>calls),[]);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
