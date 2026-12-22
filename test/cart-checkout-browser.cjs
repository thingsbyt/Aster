'use strict';
// Chromium acceptance fixture. Every request is intercepted and fulfilled locally.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {UnitControlSession}=require('../unit-control-surface');
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const page=await browser.newPage({viewport:{width:950,height:480}});
  const glyph=add=>'<svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24"><path d="'+
   (add?'M3 11H11V3H13V11H21V13H13V21H11V13H3Z':'M3 11H21V13H3Z')+'"/></svg>';
  const html='<!doctype html><title>My basket</title><main><h1>Shopping cart</h1>'+
   '<article><p>Item #5220845</p><p>Model #DCD793D1</p><p>$99.00 each</p><div class="quantity-stepper">'+
   '<button aria-label="Increment or Decrement Number">'+glyph(true)+'</button>'+
   '<input value="2" aria-label="Quantity" type="number" min="1">'+
   '<button aria-label="Increment or Decrement Number">'+glyph(false)+'</button>'+
   '</div></article><button>Checkout</button></main><script>const field=document.querySelector("input");'+
   'const [plus,minus]=document.querySelectorAll("button");window.events=[];plus.onclick=()=>{events.push("plus");field.stepUp()};'+
   'minus.onclick=()=>{events.push("minus");setTimeout(()=>{field.stepDown();minus.disabled=field.value==="1";},630);setTimeout(()=>{const wallet=document.createElement("button");wallet.innerText="Apple Pay";wallet.onclick=()=>events.push("payment");document.querySelector("main").append(wallet)},1600)};</script>';
  await page.route('**/*',r=>r.fulfill({status:200,contentType:'text/html',body:html}));
  await page.goto('https://basket.example/cart');
  const cdp=await page.context().newCDPSession(page);
  const {frameTree}=await cdp.send('Page.getFrameTree');
  const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'fixture controls'});
  const wc={isDestroyed:()=>false,isLoadingMainFrame:()=>false,executeJavaScriptInIsolatedWorld:async(_world,[{code}],userGesture)=>{
   assert.equal(userGesture,false);
   const {result,exceptionDetails}=await cdp.send('Runtime.evaluate',{contextId:executionContextId,expression:code,returnByValue:true});
   if(exceptionDetails)throw Error(exceptionDetails.exception?.description||'Browser control failed');
   return result.value;
  }};
  Object.assign(wc,{getURL:()=>page.url(),mainFrame:{url:page.url(),framesInSubtree:[]}});
  wc.mainFrame.framesInSubtree.push(wc.mainFrame);
  const view={},reviews=[];
  let allow=true;
  const s=new UnitControlSession({current:()=>true,location:()=>({view,wc,url:page.url(),preview:false}),destinations:()=>{},domains:()=>['basket.example'],
   review:async(target,url,links,details)=>{reviews.push({target,url,details});return allow;},wait:async()=>{}});
  const read=()=>s.read(0);
  const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
  const {stripImages,stripPriorPageImages}=require('../attachments');
  const {Wallet}=require('../wallet-handoff');
  const wallet=new Wallet({tab:()=>wc,gate:()=>({allowed:()=>true,inScope:()=>true,authDenied:()=>false,isSessionDemoted:()=>false}),
   notices:()=>[{kind:'payment',provider:'PayPal'}],publish:()=>{}});
  const calls=[],logs=[],control=new RunControl();
  const options=['Keep both (2 drills) - go to checkout','Remove one \u2014 just 1 drill ($99), then checkout','Stop here'];
  const script=[['browse',{action:'read_page'}],['ask_user',{question:'The cart already has two drills. Keep both, remove one or stop?',options}]];
  const out=await runUnitAgent({
   desktopTools:true,model:'local',endpoint:'http://127.0.0.1:8081/v1',modelContext:131072,control,activeSignal:control.signal,profileJson:'',history:[],maxSteps:14,
   stripImages,stripPriorPageImages,saveHistory:async()=>{},getViewUrl:()=>wc.getURL(),cartTab:()=>wc,
   paymentContext:()=>'embedded',event:(k,v)=>{if(k==='activity')logs.push(v);},
   walletHandoff:q=>wallet.handle(q),
   fetchFn:async()=>{
    const next=script.shift();assert.ok(next,'Unexpected decision after answer');
    const [name,args]=next;
    return Response.json({role:'assistant',content:'',tool_calls:[{id:'initial'+script.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
   },
   readCompletion:async r=>r.json(),
   runLegacyTool:async(name,args)=>{
    calls.push(name);
    if(name==='read_page')return JSON.stringify(await read());
    if(name==='ask_user'){
     // Replace the control nodes to invalidate every pre-question reference.
     await page.locator('main').evaluate(el=>el.replaceWith(el.cloneNode(true)));
     await page.evaluate(()=>{const tag=document.createElement('script');tag.textContent='(()=>{'+document.scripts[0].textContent+'})()';document.body.append(tag)});
     return JSON.stringify({answer:options[1]});
    }
    if(name==='click_control')return s.click(args,async()=>JSON.stringify(await read()));
    throw Error('No other actions are permitted in this fixture.');
   }
  },'Find a drill for pickup, add to cart and get me to Apple Pay check out.');
  assert.match(out.answer,/highlighted the Apple Pay button/,JSON.stringify({logs,calls,answer:out.answer}));
  assert.equal(reviews.length,1);assert.equal(reviews[0].details.cartReview,true);
  assert.equal(calls.filter(x=>x==='click_control').length,1);
  assert.equal(calls.filter(x=>x==='view_page').length,0);
  assert.equal(await page.locator('input').inputValue(),'1');
  assert.deepEqual(await page.evaluate(()=>window.events),['minus']);
  console.log('Full cart replay passed. Replaced DOM after reply, one approved minus, delayed update, two stable readings, late Apple Pay highlighted, zero payment clicks.');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
