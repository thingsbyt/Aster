'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {locate,WORLD}=require('../wallet-locator');
const {request}=require('../wallet-once');

if(process.env.ASTER_WALLET_BROWSER==='1')test('wallet component donation type requires an unchanged target and native review',async()=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
  const url='https://arts.example.test/checkout',requests=[];
  await ctx.route('**/*',r=>{
   requests.push(r.request().url());
   if(requests.length>1||r.request().url()!==url)return r.abort();
   return r.fulfill({contentType:'text/html',body:'<!doctype html><style>apple-pay-button{display:block;width:242px;height:48px}</style><main></main>'});
  });
  const page=await ctx.newPage();
  await page.goto(url);
  const cdp=await ctx.newCDPSession(page);
  const {frameTree}=await cdp.send('Page.getFrameTree');
  const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'wallet-'+WORLD});
  const provider='Apple Pay',top={url,origin:new URL(url).origin,frames:[]};
  const events=()=>page.evaluate(()=>window.observed);
  for(const scenario of ['outer','shadow','closed','cancel','disabled','inert','hidden','duplicate','conflict','nested conflict',
    'nested submit','normal submit','misleading attribute','frame','changed type','new node','price changed','covered',
    'visual blank','visual unavailable','visual moved','visual inspect','visual detail']){
   const visual=scenario.startsWith('visual ');
   let crops=0,bitmap;
   await page.evaluate(s=>{
    window.observed=[];
    const root=document.querySelector('main');
    root.innerHTML='<h2>One-time total $17.25</h2><apple-pay-button type="donate" data-testid="apple-pay-button" locale="en-US" buttonstyle="black"></apple-pay-button>';
    const e=root.lastElementChild;
    if(s==='closed')e.setAttribute('type','DonAte');
    e.addEventListener('click',()=>observed.push('wallet'));
    if(s==='shadow'||s==='closed'||s.startsWith('nested')){
     const shadow=e.attachShadow({mode:s==='closed'?'closed':'open'});
     shadow.innerHTML='<button type="'+(s==='nested submit'?'submit':'button')+'" style="width:100%;height:100%">Donate</button>';
    }
    if(s==='conflict')e.setAttribute('aria-label','Venmo');
    if(s==='nested conflict')e.setAttribute('data-wallet','Google Pay');
    if(s==='disabled')e.setAttribute('disabled','');
    if(s==='hidden')e.style.display='none';
    if(s==='inert')root.inert=true;else root.inert=false;
    if(s==='duplicate')e.after(e.cloneNode(true));
    if(s==='normal submit')e.outerHTML='<form><button type="submit">Donate</button></form>';
    if(s==='misleading attribute')e.outerHTML='<button type="donate" class="apple-pay-button"></button>';
    if(s==='frame')e.attachShadow({mode:'open'}).innerHTML='<iframe srcdoc="<button>Donate</button>"></iframe>';
   },scenario);
   const wc=Object.assign(new EventEmitter(),{
    mainFrame:top,getURL:()=>page.url(),isDestroyed:()=>false,isFocused:()=>true,focus:()=>{},
    getZoomFactor:()=>1.25,
    async capturePage(clip){
     assert.ok(visual&&clip&&clip.width<242*1.25&&clip.height<48*1.25);
     crops++;
     if(scenario==='visual unavailable')throw Error('not ready');
     if(scenario==='visual moved')await page.locator('main').evaluate(e=>e.style.marginTop='90px');
     bitmap=Buffer.alloc(96*32*4,255);
     if(scenario!=='visual blank')for(let i=0;i<bitmap.length;i+=16)bitmap.fill(0,i,i+3);
     return {getSize:()=>clip,isEmpty:()=>false,resize:()=>({toBitmap:()=>bitmap})};
    },
    async executeJavaScriptInIsolatedWorld(id,[{code}],gesture){
     assert.equal(id,WORLD);
     const r=await cdp.send('Runtime.evaluate',{expression:code,contextId:executionContextId,returnByValue:true,userGesture:!!gesture});
     if(r.exceptionDetails)throw Error(r.exceptionDetails.text);
     return r.result.value;
    }
   });
   const status=await locate(wc,provider,{reveal:true,namedWallet:true,reviewSubmits:true});
   assert.deepEqual(await events(),[],scenario);
   const sent=['outer','shadow','closed','visual detail'].includes(scenario);
   const review=sent||['cancel','changed type','new node','price changed','covered'].includes(scenario);
   if(review||visual)assert.equal(status,'review',scenario);
   else assert.ok(!['review','visible'].includes(status),scenario+' '+status);
   const p={id:1,seq:1,owner:1,frame:top,url,pageHost:'arts.example.test',provider,focus:provider,reference:provider,requested:true,status};
   const wallet={page:()=>p,tab:()=>wc,manualOnly:()=>true,owner:()=>1,refresh(){}};
   let prompts=0;
   const result=await request(wallet,'click Apple Pay')({current:()=>true,checkoutTerms:{once:true,cents:1725},
    visual,inspectOnly:scenario==='visual inspect',
    confirm:async()=>{
     prompts++;
     assert.deepEqual(await events(),[]);
     await page.evaluate(s=>{
      const e=document.querySelector('apple-pay-button');
      if(s==='changed type')e.setAttribute('type','buy');
      if(s==='new node')e.replaceWith(e.cloneNode(true));
      if(s==='price changed')document.querySelector('h2').textContent='Total $19.20';
      if(s==='covered')e.after(Object.assign(document.createElement('div'),{style:'position:fixed;inset:0;background:white'}));
     },scenario);
     return scenario!=='cancel';
    }});
   assert.equal(prompts,Number(review),scenario);
   assert.equal(crops,Number(visual),scenario);
   if(bitmap)assert.ok(bitmap.every(n=>n===0),scenario);
   assert.equal(result.status,sent?'sent':scenario==='cancel'?'cancelled':scenario==='visual inspect'?'gateway':'blocked',scenario);
   assert.deepEqual(await events(),sent?['wallet']:[],scenario);
  }
  assert.deepEqual(requests,[url]);
 }finally{await browser.close();}
});
