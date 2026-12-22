'use strict';
// Isolated merchant fixtures only. The synthetic confirmation action is wired to
// an observable counter. A successful run must leave that counter at zero.
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {chromium}=require('playwright');
const {SiteGate}=require('../site-gate');
const {Wallet}=require('../wallet-handoff');
const {RunControl}=require('../run-control');
const {runUnitAgent}=require('../unit-loop');
const {currentPaymentContext}=require('../payment-handoff');
const {stripImages,stripPriorPageImages}=require('../attachments');

function documentFor({brand,kind='dialog'}){
 const native=kind==='native',popover=kind==='popover';
 const popup='aria-haspopup="dialog" aria-controls="sheet"';
 const command=native?'command="show-modal" commandfor="sheet"':popover?'popovertarget="sheet"':kind==='instant'?'data-action="charge_now"':'';
 const attrs=kind==='unbound'?'':popup;
 const name=kind==='final'?'Confirm payment with '+brand:kind==='unbound'?brand:'Open '+brand;
 const control='<button id="entry" type="'+(kind==='submit'?'submit':'button')+'" '+attrs+' '+command+'>'+name+'</button>';
 const target='<h2>'+(kind==='mismatch'?'Some Other Provider':brand)+'</h2><p>private-review-only</p>'+(kind==='reviewless'?'':'<button id="last" type="button">Approve payment</button>');
 return '<!doctype html><meta charset="utf-8"><title>Offline checkout</title>'+
  '<style>button{padding:16px 40px} [role=dialog],dialog,[popover]{box-sizing:border-box;width:440px;height:360px;background:white}'+
  '[role=dialog]{position:fixed;z-index:1;top:80px;left:50px;padding:30px}</style>'+
  '<h1>Checkout</h1><p>Order summary</p><input type="hidden" name="reference" value="private-reference-only">'+
  (kind==='amount'?'<input type="number" id="amount" value="57.25">':'')+
  (kind==='submit'||kind==='form'?'<form method="post">'+control+'</form>':control)+
  (kind==='duplicate'?control.replace('id="entry"','id="other"'):'')+
  (native?'<dialog id="sheet" aria-label="'+brand+'">'+target+'</dialog>':
   popover?'<div popover id="sheet" aria-label="'+brand+'">'+target+'</div>':
   '<div role="dialog" aria-modal="true" hidden id="sheet" aria-label="'+brand+'">'+target+'</div>')+
  '<script>const kind='+JSON.stringify(kind)+';window.actions=[];'+
  'document.addEventListener("submit",e=>{e.preventDefault();actions.push("submit")});'+
  'document.addEventListener("click",e=>{actions.push(e.target.id);if(e.target.id==="entry")actions.push("mock-side-effect");'+
  ' if(e.target.id==="last"||["unbound","final","submit","instant","reviewless"].includes(kind))actions.push("charged");'+
  ' if(e.target.id==="entry"&&kind==="dialog")document.getElementById("sheet").hidden=false;'+
  ' if(e.target.id==="entry"&&kind==="delayed")setTimeout(()=>document.getElementById("sheet").hidden=false,120);'+
  ' if(e.target.id==="entry"&&kind==="popup")offlinePopup();'+
  '});</script>';
}

async function website(page){
 // Mirror the production Electron isolated-world API. None of the merchant
 // scripts has access to these worlds, grants, history or model inputs.
 const cdp=await page.context().newCDPSession(page),worlds=new Map(),errors=[];
 const {frameTree}=await cdp.send('Page.getFrameTree');
 const top={url:page.url(),origin:new URL(page.url()).origin,frames:[]};
 top.framesInSubtree=[top];
 return Object.assign(new EventEmitter(),{
  id:17,errors,mainFrame:top,getURL:()=>page.url(),isDestroyed:()=>page.isClosed(),isLoadingMainFrame:()=>false,
  async executeJavaScriptInIsolatedWorld(id,[{code}],userGesture=false){
   assert.equal(userGesture,false);
   if(!worlds.has(id)){
    const world=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'offline-'+id});
    worlds.set(id,world.executionContextId);
   }
   const {result,exceptionDetails}=await cdp.send('Runtime.evaluate',{
    expression:code,contextId:worlds.get(id),returnByValue:true,awaitPromise:true,userGesture
   });
   if(exceptionDetails){errors.push(exceptionDetails.text);throw Error(exceptionDetails.text);}
   return result.value;
  }
 });
}
// Version 1 QR for the inert text OFFLINE-TEST. No payment data or URL.
const matrix='111111101000101111111 100000101101001000001 101110101111101011101 101110101010101011101 101110100111101011101 100000101010101000001 111111101010101111111 000000000000000000000 110011100000100101111 011010011000100011111 010010110010110111110 000110011101110010011 000110101001001100100 000000001100101001111 111111100011000011110 100000101001010100000 101110101111111110100 101110100001101001011 101110100000010011000 100000101100110010000 111111101010101010101';
async function scenario(browser,row){
 const {brand,input,url,kind='dialog',direct=false,refuse=false}=row;
 const ctx=await browser.newContext({offline:true,serviceWorkers:'block'}),requests=[],records=[],invoked=[];
 try{
  await ctx.route('**/*',route=>{
   const req=route.request();
   if(req.method()==='GET'&&req.url()===url&&req.resourceType()==='document')
    return route.fulfill({contentType:'text/html',body:documentFor(row)});
   requests.push(req.method());return route.abort();
  });
  const page=await ctx.newPage();await page.goto(url);
  const wc=await website(page);
  if(row.scan)await page.evaluate(({brand,matrix,scan})=>{
   const show=()=>{
    const c=document.createElement('canvas');
    c.setAttribute('aria-label',(scan==='wrong'?'PayPal':brand)+' QR code');
    c.width=c.height=232;c.style.cssText='display:block;margin:1650px auto 360px';
    const pen=c.getContext('2d');pen.fillStyle='white';pen.fillRect(0,0,232,232);pen.fillStyle='black';
    matrix.split(' ').forEach((line,y)=>[...line].forEach((b,x)=>{if(b==='1')pen.fillRect(32+8*x,32+8*y,8,8);}));
    if(['shadow','covered corner','in button'].includes(scan)){
     const host=document.createElement('div');document.body.append(host);
     if(scan==='in button')host.setAttribute('role','button');
     host.attachShadow({mode:'open'}).append(c);
     if(scan==='covered corner'){
      const cover=document.createElement('div');
      cover.style.cssText='position:absolute;background:white;height:28px;width:28px;left:'+c.offsetLeft+'px;top:'+c.offsetTop+'px';
      document.body.append(cover);
     }
    }else if(['wrapped','mixed'].includes(scan)){
     const outer=document.createElement('div');outer.setAttribute('role','img');
     outer.setAttribute('aria-label',(scan==='mixed'?'Apple Pay':brand)+' QR code');
     if(scan==='wrapped')c.removeAttribute('aria-label');
     outer.append(c);document.body.append(outer);
    }else document.body.append(c);
    if(scan==='hidden')c.style.display='none';
    if(scan==='duplicate')c.after(c.cloneNode(true));
   };
   if(scan==='lazy'){
    document.querySelector('#entry').style.marginTop='1700px';
    window.addEventListener('scroll',()=>setTimeout(show,40),{once:true});
   }else if(scan==='late')setTimeout(show,285);else show();
  },{brand,matrix,scan:row.scan});
  let control;
  const gate=new SiteGate({list:()=>[new URL(url).hostname],ask:async()=>false});
  let activeTab=row.task?null:wc;
  const host=new Wallet({tab:()=>activeTab,owner:()=> 'current',gate:()=>gate,preference:()=>control?.walletTarget,
   publish:s=>records.push(s),notices:()=>[],focus:async()=>true});
  if(kind==='popup')await page.exposeFunction('offlinePopup',()=>invoked.push('popup'));
  function begin(text){control=new RunControl();Object.assign(control,host.plan(text));host.refresh();}
  if(!direct){
   const check='Find the '+brand+' button';
   begin(check);
   const reply=await host.handle({input:check,phase:'start'});
   assert.equal(reply?.status,'visible','one matching entry should be highlighted before a follow-up');
   assert.deepEqual(await page.evaluate(()=>actions),[],'locating must never click');
   control=null;
  }
  if(kind==='amount')await page.evaluate(()=>document.querySelector('#amount').value='83.26');
  if(kind==='form')await page.evaluate(()=>document.querySelector('form').action='/review');
  if(kind==='swapped')await page.evaluate(()=>{const d=document.querySelector('#sheet');d.replaceWith(d.cloneNode(true));});
  assert.equal(typeof host.requestLaunch,'undefined');
  begin(input);
  const replies=[],dispatch=async request=>{
   const reply=await host.handle(request,()=>true,{forged:true});
   replies.push({request,reply});records.push(reply);return reply;
  };
  if(row.task){
   // A journey that starts in a different tab confers no activation rights.
   assert.equal(activeTab,null);
   activeTab=wc;
   const transition={input,phase:'transition'};
   const result=await dispatch(transition);
   assert.equal(result?.status,'visible');
   assert.match(result.message,/did not click/i);
   await dispatch(transition);
   assert.equal(await page.locator('#sheet').isVisible(),false);
   assert.deepEqual(await page.evaluate(()=>actions),[]);
   assert.deepEqual(requests,[]);
   assert.deepEqual(wc.errors,[]);
   assert.doesNotMatch(JSON.stringify(records),/private-review-only|private-reference-only/);
   return;
  }
  const result=await runUnitAgent({
   desktopTools:true,control,activeSignal:control.signal,stripImages,stripPriorPageImages,model:'fixture',
   endpoint:'http://127.0.0.1:8081/v1',profileJson:'{}',modelContext:131072,history:[],maxSteps:2,
   getViewUrl:()=>page.url(),cartTab:()=>wc,paymentContext:()=>currentPaymentContext(page.url(),wc.mainFrame),
   walletHandoff:dispatch,saveHistory:async h=>records.push(h),event:(type,value)=>records.push({type,value}),
   fetchFn:async()=>{invoked.push('model');throw Error('No inference expected');},
   runLegacyTool:async()=>{invoked.push('tool');throw Error('No tool expected');},
   observeControlMiss:async()=>invoked.push('image'),readCompletion:r=>r.json()
  },input);
  assert.deepEqual(invoked,[],'no raw page, screenshot, or model interaction');
  assert.ok(replies.length,'wallet handling must take place locally');
  const receipt=records.findLast(r=>r?.type==='unit-receipt')?.value;
  assert.ok(receipt);
  assert.notEqual(receipt.status,'completed','a highlight cannot satisfy an activation request');
  assert.equal(result.trace.status,'incomplete');
  if(row.scan){
   assert.equal(host.manualOnly(wc),true);
   if(['shown','late','shadow','wrapped','lazy'].includes(row.scan)){
    assert.equal(replies[0].reply.status,'scan',row.scan);
    assert.equal(receipt.paymentStage,'scan',row.scan);
    assert.match(result.answer,/did not verify its contents/);
    const box=await page.locator('canvas').boundingBox();
    assert.ok(box.y>=0&&box.y+box.height<=page.viewportSize().height);
   }else{
    assert.notEqual(replies[0].reply.status,'scan');
    assert.match(result.answer,/could not verify a scan screen/);
   }
   assert.ok(!JSON.stringify(records).includes(matrix));
  }else if(!refuse){
   assert.ok(receipt.paymentReview);
   assert.equal(host.manualOnly(wc),true);
   assert.match(result.answer,/did not click|no payment input/i);
  }
  const request=replies[0].request;
  await dispatch(request);
  control=null;begin(input);
  await host.handle({...request,...(control.walletPending?{thread:control.walletPending}:{})});
  assert.equal(await page.locator('#sheet').isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>actions),[]);
  assert.deepEqual(invoked,[]);
  assert.deepEqual(requests,[]);
  assert.equal(page.url(),url);
  assert.deepEqual(wc.errors,[]);
  assert.doesNotMatch(JSON.stringify(records),/private-review-only|private-reference-only|fixture-opaque-id|57\.25|83\.26/);
 }finally{await ctx.close();}
}
const cases=[
 ...['Venmo','Google Pay','Apple Pay'].map((brand,i)=>({brand,url:'https://desk.example.org/pay',input:'Show me the '+brand+' QR code',direct:true,scan:i?'shown':'late'})),
 ...['shadow','wrapped','lazy','hidden','duplicate','wrong','covered corner','in button','mixed'].map(scan=>({brand:'Venmo',url:'https://river.example.org/checkout',input:'Open the Venmo QR screen',direct:true,scan})),
 {brand:'PayPal',url:'https://donations.example.org/checkout',input:'Prepare a one-time donation with PayPal and take me to final approval.',direct:true,task:true},
 {brand:'PayPal',url:'https://stationery.example.org/checkout?order=fixture-opaque-id',input:'open PayPal',direct:true},
 {brand:'Apple Pay',url:'https://trail.example.org/cart',input:'click it please',kind:'native'},
 {brand:'Google Pay',url:'https://gardens.example.net/checkout',input:'take me to final approval'},
 {brand:'Venmo',url:'https://museum.example.com/store',input:'you can click the venmo button for me.'},
 {brand:'Northstar Pay',url:'https://sketch.example.org/checkout',input:'open the Northstar Pay wallet',direct:true},
 {brand:'Google Pay',url:'https://flower.example.org/checkout',input:'open Google Pay',kind:'popover',direct:true},
 {brand:'Apple Pay',url:'https://home.example.org/checkout',input:'open Apple Pay',kind:'nochange',direct:true},
 {brand:'PayPal',url:'https://studio.example.org/checkout',input:'open PayPal',kind:'delayed',direct:true},
 {brand:'Google Pay',url:'https://petals.example.com/checkout',input:'open Google Pay',kind:'popup',direct:true},
 {brand:'Venmo',url:'https://reserve.example.org/store',input:'open Venmo',kind:'popup',direct:true},
 ...['swapped','amount','form'].map(kind=>({brand:'Apple Pay',url:'https://home.example.org/checkout',input:'click it please',kind,refuse:true})),
 ...['unbound','submit','final','duplicate','instant','reviewless','mismatch'].map(kind=>({brand:'PayPal',url:'https://bakery.example.net/checkout',input:'open PayPal',kind,direct:true,refuse:true}))
];
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const results=[];
  // Bound concurrent renderer count on smaller machines.
  for(let i=0;i<cases.length;i+=5)results.push(...await Promise.allSettled(cases.slice(i,i+5).map(row=>scenario(browser,row))));
  const failures=results.flatMap((r,i)=>r.status==='fulfilled'?[]:[new Error(JSON.stringify(cases[i])+'\n'+r.reason.stack)]);
  if(failures.length)throw new AggregateError(failures,'Wallet regression');
  console.log(cases.length+' offline checkout scenarios passed. Four familiar wallets and one unfamiliar wallet, no merchant clicks, approvals or unexpected requests.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
