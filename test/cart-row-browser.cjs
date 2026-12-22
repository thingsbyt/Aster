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
   'minus.onclick=()=>{events.push("minus");field.stepDown();minus.disabled=field.value==="1"};</script>';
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
  const view={},reviews=[];
  let allow=false;
  const s=new UnitControlSession({current:()=>true,location:()=>({view,wc,url:page.url(),preview:false}),destinations:()=>{},domains:()=>['basket.example'],
   review:async(target,url,links,details)=>{reviews.push({target,url,details});return allow;},wait:async()=>{}});
  const read=()=>s.read(0);
  const act=dec=>s.click({number:dec.number,expected_label:dec.text},async()=>JSON.stringify(await read()));
  const dec=(await read()).controls.find(c=>c.cartRow?.direction==='decrease');
  assert.ok(dec);assert.equal(dec.number,2);assert.equal(dec.cartRow.quantity,2);
  assert.match(await act(dec),/did not approve/);
  assert.deepEqual(await page.evaluate(()=>window.events),[]);
  allow=true;
  const after=JSON.parse(await act(dec));
  assert.deepEqual(await page.evaluate(()=>window.events),['minus']);
  const one=after.controls.find(c=>c.cartRow?.direction==='decrease');
  assert.equal(one.cartRow.quantity,1);assert.equal(one.disabled,true);assert.equal(one.cartRow.id,'DCD793D1');
  assert.equal(reviews.length,2);assert.ok(reviews.every(r=>r.details.cartReview));
  await page.locator('button').nth(1).evaluate(b=>b.setAttribute('data-icon','plus'));
  assert.equal((await read()).controls.some(c=>c.cartRow),false);
  await page.locator('button').nth(1).evaluate(b=>b.removeAttribute('data-icon'));
  await page.evaluate(()=>document.querySelector('article').after(document.querySelector('article').cloneNode(true)));
  assert.equal((await read()).controls.some(c=>c.cartRow),false);
  console.log('Quantity checks passed in Chromium. Unlabelled SVG +/- shapes, refused then approved change, exactly one decrement, disabled minus at 1, conflicting signals and duplicate rows.');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
