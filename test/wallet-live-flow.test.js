'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Wallet}=require('../wallet-handoff');
const {cartDestination}=require('../wallet-locator');
const {SiteGate}=require('../site-gate');
const origin='https://supply.example';
function tab(url){
 const wc=Object.assign(new EventEmitter(),{mainFrame:{url},id:7,isDestroyed:()=>false,isFocused:()=>true,
  getURL:()=>wc.mainFrame.url,isLoadingMainFrame:()=>false});
 return wc;
}
const wait=n=>new Promise(done=>setTimeout(done,n));
test('a checkout link must stay on the cart origin and remain stable across both reads',async()=>{
 const wc=tab(origin+'/cart');
 for(const href of ['https://other.example/checkout',origin+'/checkout/charge',origin+'/checkout?method=buy',
  origin+'/checkout#private',origin+'/checkout/receipt123',origin+'/pay','http://supply.example/checkout']){
  wc.executeJavaScriptInIsolatedWorld=async()=>href;
  assert.equal(await cartDestination(wc,()=>true),'',href);
 }
 let calls=0;
 wc.executeJavaScriptInIsolatedWorld=async()=>origin+(++calls===1?'/checkout':'/checkout/review');
 assert.equal(await cartDestination(wc,()=>true),'');
});
test('the idle watcher follows one local action, never a new owner, tab or task',async()=>{
 await Promise.all(['new document','new owner','new task','switch tab'].map(async scenario=>{
  let owner=1;
  const wc=tab(origin+'/cart'),gate=new SiteGate({list:()=>['supply.example']});
  const seen=[];
  const host=new Wallet({owner:()=>owner,tab:()=>wc,gate:()=>gate,notices:()=>[],publish:x=>seen.push(x),
   probe:async()=> 'scan'});
  const p=host.page(wc);
  Object.assign(p,{requested:true,reference:'Google Pay',provider:'Google Pay',focus:'Google Pay',status:'review'});
  host.manualPages.add(wc);host.watchUser(wc);
  wc.emit('before-mouse-event',{}, {type:'mouseDown',button:'left'});
  if(scenario==='new owner')owner++;
  if(scenario==='new task')host.plan('read another article');
  if(scenario==='switch tab')host.leave(wc);
  if(scenario==='new document'){
   wc.mainFrame={url:origin+'/billing'};
   host.documentChanged(wc);host.invalidate(wc);
  }
  await wait(550);
  assert.equal(seen.some(r=>r?.status==='scan'),scenario==='new document');
  if(scenario==='new document')assert.equal(host.page(wc).reference,'Google Pay');
  wc.emit('destroyed');
 }));
});
test('offline cart navigation and a late merchant scan use the actual page without invoking handlers',
 {skip:process.env.ASTER_WALLET_BROWSER!=='1'},async()=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block'}),page=await ctx.newPage();
  const link='<a href="/store/checkout/review">Proceed to checkout</a>';
  const network=[],events=[],seen=[];
  await page.exposeFunction('observedEvent',type=>events.push(type));
  await page.addInitScript(()=>{for(const k of ['click','submit'])document.addEventListener(k,e=>{e.preventDefault();window.observedEvent(k);},true);});
  await page.route('**/*',r=>{
   const req=r.request();
   network.push([req.method(),req.url()]);
   return r.fulfill({contentType:'text/html',body:req.url()===origin+'/cart'?link:
    '<h1>Payment methods</h1><button type=button style="width:195px;height:65px">Google Pay</button>'});
  });
  await page.goto(origin+'/cart');
  const wc=tab(page.url()),gate=new SiteGate({list:()=>['supply.example']});
  const host=new Wallet({owner:()=>1,tab:()=>wc,gate:()=>gate,notices:()=>[],publish:x=>seen.push(x)});
  const session=await ctx.newCDPSession(page);
  wc.executeJavaScriptInIsolatedWorld=async(world,[{code}],gesture)=>{
   assert.equal(gesture,false);
   const frameId=(await session.send('Page.getFrameTree')).frameTree.frame.id;
   const contextId=(await session.send('Page.createIsolatedWorld',{frameId,worldName:'isolated'+world})).executionContextId;
   const r=await session.send('Runtime.evaluate',{contextId,expression:code,returnByValue:true});
   assert.equal(r.exceptionDetails,undefined);return r.result.value;
  };
  wc.loadURL=async href=>{
   await page.goto(href);wc.mainFrame={url:page.url()};host.documentChanged(wc);host.invalidate(wc);
  };
  for(const html of [link+'<a href="/checkout">Checkout</a>',link.replace('<a ','<a onclick="return false" '),
    '<form>'+link+'</form>',link.replace('Proceed to checkout','Confirm and pay')]){
   await page.setContent(html);assert.equal(await cartDestination(wc,()=>true),'');
  }
  await page.setContent(link);
  const reply=await host.handle({input:'Take me to checkout',phase:'transition'});
  assert.equal(reply?.checkoutVisible,true,reply?.message);
  assert.deepEqual(network,[['GET',origin+'/cart'],['GET',origin+'/store/checkout/review']]);
  const found=await host.handle({input:'use Google Pay',phase:'start'});
  assert.equal(found?.status,'visible');
  host.watchUser(wc);
  wc.emit('before-mouse-event',{}, {type:'mouseDown',button:'left'});
  await page.evaluate(()=>{
   const c=document.createElement('canvas');c.width=c.height=160;c.setAttribute('aria-label','Google Pay QR code');document.body.prepend(c);
  });
  for(let i=0;i<30&&!seen.some(s=>s?.status==='scan');i++)await wait(75);
  assert.ok(seen.some(s=>s?.status==='scan'));
  assert.deepEqual(events,[]);assert.equal(network.length,2);
  wc.emit('destroyed');
 }finally{await browser.close();}
});
