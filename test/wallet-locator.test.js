'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {locate,findable}=require('../wallet-locator');
const shop='https://shop.example.test/checkout?private=confidential';
function merchant(inspect){
 const wc=new EventEmitter();
 Object.assign(wc,{mainFrame:{},getURL:()=>shop,isDestroyed:()=>false,
  executeJavaScriptInIsolatedWorld:(world,[{code}],gesture)=>{
   assert.equal(world,1068);assert.equal(gesture,false);
   assert.doesNotMatch(code,/confidential|\.click\(|\.focus\(|\.submit\(|\.value\b|\.innerText|contentDocument|contentWindow|dispatchEvent/);
   return inspect(code,wc);
  }});
 return wc;
}
test('wallet locator uses only trusted provider literals and HTTPS origins',async()=>{
 let called=0;
 const wc=merchant(()=>{called++;return 'visible';});
 for(const method of ['Stripe','__proto__','Apple Pay\");evil()',null,{}])assert.equal(await locate(wc,method),'unavailable');
 for(const page of ['http://shop.example.test/','https://name@shop.example.test','about:blank','not url']){
  wc.getURL=()=>page;
  assert.equal(await locate(wc,'Apple Pay'),'unavailable');
 }
 assert.equal(called,0);
});
test('wallet locator returns only status, rejecting unexpected payloads and provider errors',async()=>{
 for(const value of [{text:'private'},42,'unknown wallet','<sensitive>',true]){
  assert.equal(await locate(merchant(()=>value),'Apple Pay'),'unavailable');
 }
 assert.equal(await locate(merchant(()=>{throw Error('private page');}),'Apple Pay'),'unavailable');
 assert.equal(await locate(merchant(()=>'visible'),'Apple Pay'),'visible');
});
test('Venmo lookup checks the page and separates direct wallet origins from processor origins',async()=>{
 assert.ok(findable.includes('Venmo'));
 let count=0;
 const wc=merchant(code=>{
  ++count;
  assert.ok(code.includes('["https://account.venmo.com"],["https://assets.braintreegateway.com","https://www.paypal.com"]'));
  assert.doesNotMatch(code,/fraud|hidden-path|stolen|:8000/);
  return count===1?'review-below':'review';
 });
 wc.mainFrame.frames=['https://account.venmo.com','https://www.paypal.com','https://assets.braintreegateway.com',
  'https://venmo.com.fraud','https://www.paypal.com/hidden-path?token=stolen','https://venmo.com:8000'].map(origin=>({origin}));
 assert.equal(await locate(wc,'Venmo',{reveal:true}),'review');assert.equal(count,2);
 const changed=merchant((_code,w)=>{w.mainFrame.frames=[];return 'frame';});
 changed.mainFrame.frames=[{origin:'https://www.paypal.com'}];
 assert.equal(await locate(changed,'Venmo',{reveal:true}),'changed');
});
test('outer frame lookup uses committed, exact payment origins only and never reads child documents or paths',async()=>{
 const target='https://applepay.cdn-apple.com';
 let calls=0,inspected=false;
 const wc=merchant(code=>{
  calls++;
  assert.ok(code.includes(JSON.stringify([target])));
  assert.doesNotMatch(code,/not-applepay|unrelated|confidential|www\.paypal\.com|stolen|hidden-path|:8210/);
  return calls===1?'frame-below':'frame';
 });
 wc.mainFrame.frames=[target,target,'https://not-applepay.cdn-apple.com','https://applepay.cdn-apple.com.unrelated',
  'https://www.paypal.com',target+':8210',target+'/hidden-path?private=stolen','http://applepay.cdn-apple.com',
  'null','about:blank'].map(origin=>({origin,get url(){inspected=true;throw Error('No URL reads');},
   executeJavaScript:()=>{inspected=true;throw Error('No child scripts');}}));
 assert.equal(await locate(wc,'Apple Pay',{reveal:true}),'frame');
 assert.equal(calls,2);assert.equal(inspected,false);
 const swapped=merchant((_code,target)=>{target.mainFrame.frames=[];return 'frame';});
 swapped.mainFrame.frames=[{origin:target}];
 assert.equal(await locate(swapped,'Apple Pay',{reveal:true}),'changed');
});
test('highlight requires a second identity check and navigation cancels outstanding probes',async()=>{
 const calls=[];
 const wc=merchant(code=>{calls.push(code);return calls.length===1?'below':'visible';});
 assert.equal(await locate(wc,'Apple Pay',{reveal:true}),'visible');
 assert.equal(calls.length,2);
 assert.match(calls[0],/,"prepare"\)$/);assert.match(calls[1],/,"reveal"\)$/);
 assert.equal(wc.listenerCount('did-start-navigation'),0);
 for(const mutation of [w=>w.mainFrame={},w=>w.isDestroyed=()=>true,w=>w.getURL=()=>shop+'#new',
  w=>w.emit('did-start-navigation',{},{isMainFrame:true}),w=>w.emit('did-start-navigation',{},shop,false,true)]){
  let n=0;
  const target=merchant((_code,w)=>{n++;mutation(w);return 'visible';});
  assert.equal(await locate(target,'Apple Pay',{reveal:true}),'changed');
  assert.equal(n,1);assert.equal(target.listenerCount('did-start-navigation'),0);
 }
 for(const status of ['disabled','multiple','missing','unavailable','changed']){
  let n=0;const target=merchant(()=>{n++;return status;});
  assert.equal(await locate(target,'Apple Pay',{reveal:true}),status);assert.equal(n,1);
 }
});

// Optional real Chromium exercise. Set ASTER_WALLET_BROWSER=1, provide
// Playwright, and optionally set CHROME to its headless shell executable.
// All HTTP requests are intercepted. No real user profile or wallet exists.
if(process.env.ASTER_WALLET_BROWSER==='1')test('isolated Chromium wallet labels, ambiguity, stale nodes, and no interaction',{timeout:90000},async()=>{
 const {chromium}=require('playwright');
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const page=await browser.newPage({viewport:{width:840,height:610}});
  await page.route('**/*',r=>r.request().resourceType()==='image'?
   r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="14" height="18"><circle cx="7" cy="7" r="5"/></svg>'}):
   r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}));
  await page.goto(shop);
  const client=await page.context().newCDPSession(page);
  const {frameTree}=await client.send('Page.getFrameTree');
  const {executionContextId:contextId}=await client.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'wallet-locator-fixture'});
  const errors=[];
  let replace=false,changeLabel=false;
  const wc=merchant(async code=>{
   if(replace&&code.endsWith(',"reveal")'))await page.evaluate(()=>document.body.innerHTML=document.body.innerHTML);
   if(changeLabel&&code.endsWith(',"reveal")'))await page.evaluate(()=>document.querySelector('button').textContent='Donate with Venmo');
   const r=await client.send('Runtime.evaluate',{contextId,expression:code,returnByValue:true,userGesture:false});
   if(r.exceptionDetails)errors.push(r.exceptionDetails.text);
   return r.result.value;
  });
  await page.evaluate(()=>{
   window.calls=[];
   for(const event of ['click','input','change','submit','focus','pointerdown','keydown'])
    document.addEventListener(event,e=>{window.calls.push(event);e.preventDefault();},true);
   // Poison the site's main-world helpers. The locator runs in isolation.
   document.elementFromPoint=()=>null;
  });
  const sample=async(html,provider='Apple Pay',reveal=false,reviewSubmits=false)=>{
   await page.evaluate(html=>{
    document.body.innerHTML='<style>button,apple-pay-button,.apple-pay-button,[role=button]{display:block;width:240px;height:42px}</style>'+html;
    window.scrollTo(0,0);
   },html);
   const result=await locate(wc,provider,{reveal,reviewSubmits});
   assert.deepEqual(errors,[]);return result;
  };
  for(const html of ['<apple-pay-button type="buy"></apple-pay-button>','<button>Pay with Apple Pay</button>',
   '<span id="brand">Apple Pay</span><button aria-labelledby="brand"></button>',
   '<div class="apple-pay-button"></div>','<button aria-label="Apple Pay express checkout"></button>',
   '<button><img alt="Apple Pay"></button>','<button><svg><title>Apple Pay</title></svg></button>',
   '<button><span class="icon-apple-pay"></span></button>',
   '<div role="button" aria-label="Checkout with Apple Pay"></div>',
   '<form><button type="button" aria-label="Apple Pay"></button><input type="password" value="private"></form>'])
   assert.equal(await sample(html),'visible',html);
  assert.equal(await sample('<button>Google Pay</button>','Google Pay'),'visible');
  assert.equal(await sample('<button>Pay with PayPal</button>','PayPal'),'visible');
  for(const html of [
   '<button>Venmo</button>',
   '<button><img alt="Venmo"></button>',
   '<button aria-label="Pay with Venmo"></button>',
   '<button><svg><use href="#icon-venmo"></use></svg></button>',
   '<button><img src="/logos/Venmo-mark.svg"></button>',
   '<span id="method">Venmo</span><button aria-labelledby="method"></button>',
   '<div data-funding-source="venmo" tabindex="0" role="button" class="paypal-button paypal-button-color-venmo">Pay</div>',
   '<button data-funding-source="venmo" class="paypal-button"><svg class="paypal-logo paypal-logo-venmo" aria-label="Venmo"></svg></button>',
   '<div id="venmo-button" tabindex="0">Continue</div>',
   '<a href="/open">Pay with Venmo</a>',
   '<a class="btn" href="/wallet"><img alt="Venmo" width="32" height="20" src="/logo.svg"></a>'
  ])assert.equal(await sample(html,'Venmo',true),'visible',html);
  for(const html of [
   '<a href="/about">Venmo</a>','<button>About Venmo</button>',
   '<button>Authorize Venmo</button>','<button>Pay with Venmo now</button>',
   '<button>Confirm donation with Venmo</button>',
   '<button>Donate with Venmo $15</button>','<button>Donate with Venmo - submit</button>',
   '<button type="submit">Venmo</button>','<button formaction="/submit">Donate with Venmo</button>',
   '<button>PayPal</button>','<button aria-label="PayPal" data-funding-source="venmo"></button>',
   '<div id="venmo-button-container" style="height:40px"></div>',
   '<button class="venmo-not-supported">Venmo</button>',
   '<button>Venmo or PayPal</button>','<button class="venmo-button">Checkout with Apple Pay</button>',
   '<button><img src="/icons/payment.png?wallet=venmo"></button>',
   '<button><img src="https://venmo.com/generic.svg"></button>',
   '<button><img src="/logos/venmo-help.svg"></button>',
   '<input type="button" value="Venmo">','<div>Venmo</div>'
  ])assert.equal(await sample(html,'Venmo',true),'missing',html);
  for(const html of ['<button>Donate with Venmo</button>',
   '<form><button type="submit">Donate via Venmo</button></form>',
   '<form><button class="htmlform-submit" type="submit">Donate with Venmo</button></form>',
   '<button class="donation-method"><img alt="Venmo"></button>',
   '<button>Donate with Apple Pay</button>'
  ]){
   const method=html.includes('Apple')?'Apple Pay':'Venmo';
   assert.equal(await sample(html,method,true),'review',html);
   assert.equal(await page.evaluate(()=>document.querySelector('button').getAnimations().length),1);
  }
  assert.equal(await sample('<div style="height:900px"></div><button>Donate with Venmo</button>','Venmo'),'review-below');
  assert.equal(await page.evaluate(()=>scrollY),0);
  assert.equal(await locate(wc,'Venmo',{reveal:true}),'review');
  assert.ok(await page.evaluate(()=>scrollY>0));
  changeLabel=true;
  assert.equal(await sample('<button>Venmo</button>','Venmo',true),'changed');
  changeLabel=false;
  assert.equal(await sample('<button disabled>Venmo</button>','Venmo',true),'disabled');
  assert.equal(await sample('<button>Venmo</button><button>Donate with Venmo</button>','Venmo',true),'multiple');
  // The merchant review pass can outline a payment choice without ever
  // promoting it to a non-submitting entry or reading its form fields.
  for(const [provider,markup] of [
   ['Venmo','<button>Venmo</button>'],
   ['Google Pay','<button class="form-submit" type="submit"><img alt="Google Pay"></button>'],
   ['Apple Pay','<span id="wallet">Apple Pay</span><button type="submit" aria-labelledby="wallet"></button>'],
   ['RiverPay','<input type="submit" aria-label="Continue to River Pay" value="private">'],
   ['Venmo','<input type="image" alt="Venmo" width="120" height="35" src="/logo.svg">'],
   ['Apple Pay','<label><input type="radio" name="method" value="private">Apple Pay</label>'],
   ['Venmo','<input id="m" type="radio" value="private"><label for="m"><span>Venmo</span></label>']
  ]){
   const body='<form method="post"><input type="password" value="private">'+markup+'</form>';
   assert.equal(await sample(body,provider,true,true),'review',markup);
   assert.equal(await page.evaluate(()=>document.getAnimations().length),1);
  }
  for(const html of [
   '<input type="submit" value="Venmo">',
   '<input type="text" aria-label="Venmo">',
   '<button type="submit" class="venmo">Continue</button>',
   '<button type="submit">Confirm Venmo</button>',
   '<button type="submit" formaction="/charge">Venmo</button>',
   '<button type="submit" data-wallet="PayPal">Venmo</button>',
   '<button type="submit">Venmo or PayPal</button>',
   '<button type="submit">Venmo $13</button>',
   '<label><input type="radio" value="Venmo">Other</label>',
   '<label><input type="radio" aria-label="PayPal">Venmo</label>',
   '<input id="m" type="radio"><label for="m">Venmo</label><label for="m">PayPal</label>',
   '<label><input type="password">Venmo</label>',
   '<button><input type="submit" aria-label="Venmo"></button>'
  ])assert.equal(await sample('<form>'+html+'</form>','Venmo',true,true),'missing',html);
  assert.equal(await sample('<label><input type="radio" disabled>Venmo</label>','Venmo',true,true),'disabled');
  assert.equal(await sample('<form><button>Venmo</button><button type="button">Venmo</button></form>','Venmo',true,true),'multiple');
  assert.equal(await sample('<form><button>Venmo</button></form>','Venmo',true,true),'review');
  assert.equal(await locate(wc,'Venmo',{phone:true,reviewSubmits:true,reveal:true}),'missing');
  assert.equal(await sample('<button>Venmo</button><aside style="position:fixed;inset:0"></aside>','Venmo',true),'unavailable');
  for(const domain of ['https://www.paypal.com','https://assets.braintreegateway.com']){
   const box='<iframe src="'+domain+'/checkout?fundingSource=venmo"></iframe>';
   const branded=box.replace('src=','title="Venmo" src=');
   assert.equal(await sample(branded,'Venmo',true),'missing');
   wc.mainFrame.frames=[{origin:domain}];
   assert.equal(await sample(box,'Venmo',true),'missing');
   assert.equal(await sample(branded,'Venmo',true),'frame');
   assert.equal(await sample('<div data-funding-source="venmo">'+box+'</div>','Venmo',true),'frame');
   assert.equal(await sample('<div data-wallet="venmo"><span></span>'+box+'</div>','Venmo',true),'missing');
   assert.equal(await sample(branded.replace('title="Venmo"','title="PayPal or Venmo"'),'Venmo',true),'missing');
   assert.equal(await sample(branded.replace('title="Venmo"','title="Venmo not supported"'),'Venmo',true),'missing');
   assert.equal(await sample(branded.replace(domain,domain+'.fraud'),'Venmo',true),'missing');
   wc.mainFrame.frames=[];
  }
  wc.mainFrame.frames=[{origin:'https://venmo.com'}];
  assert.equal(await sample('<iframe src="https://venmo.com/sheet"></iframe>','Venmo',true),'frame');
  wc.mainFrame.frames=[];
  for(const html of [
   '<button>Pay</button>',
   '<button aria-label="Apple Pay®"></button>',
   '<span hidden id="description">Apple Pay</span><button aria-labelledby="description"></button>',
   '<button><img src="/logos/ApplePay-black.svg"></button>',
   '<button><svg><use href="#icon-apple-pay"></use></svg></button>',
   '<button><svg><use xlink:href="/bundle.svg#applepay"></use></svg></button>',
   '<button style="background-image:url(/assets/apple_pay.png?hidden)"></button>',
   '<style>button::before{content:"";background-image:url(/assets/ApplePay.svg);display:inline-block;width:40px;height:12px}</style><button></button>',
   '<style>button::before{content:"Apple Pay"}</style><button></button>',
   '<button><span style="mask-image:url(/assets/apple-pay.svg);display:block;width:40px;height:18px"></span></button>',
   '<div tabindex="0" data-payment-method="applePay">Pay</div>',
   '<div data-wallet="apple-pay" style="cursor:pointer">Buy</div>'
  ])assert.equal(await sample(html,'Apple Pay',true),'visible',html);
  assert.equal(await sample('<button><img src="/logos/GooglePay.svg"></button>','Google Pay',true),'visible');
  assert.equal(await sample('<button><svg><use href="#paypal-logo"></use></svg></button>','PayPal',true),'visible');
  const apple='<button>Apple Pay</button>';
  for(const html of ['<form>'+apple+'</form>','<button type="submit">Apple Pay</button>',
   '<button class="apple-pay-button">Place order</button>','<button>Confirm Apple Pay</button>',
   '<button aria-label="Apple Pay">Authorize</button>','<button>About Apple Pay</button>',
   '<button>Apple Pay or PayPal</button>','<button>Google Pay</button>',
   '<button>Pay now with Apple Pay</button>','<button>Pay $25 via Apple Pay</button>',
   '<button type="submit">Place order<span class="apple-pay-button"></span></button>',
   '<button><img src="https://applepay.cdn-apple.com/icons/generic.png"></button>',
   '<button><img src="/icons/payment.png?wallet=ApplePay"></button>',
   '<button><img src="/icons/about-applepay.svg"></button>',
   '<button><img src="/icons/applepay-help.svg"></button>',
   '<button><img src="/icons/ApplePay.svg"><input type="hidden"></button>',
   '<span hidden id="fail">Confirm order</span><button aria-labelledby="fail"><img src="/icons/ApplePay.svg"></button>',
   '<button><img hidden src="/assets/applepay.png"></button>',
   '<button><img src="/applepay.svg">Place order</button>',
   '<button><span style="display:none"><img src="/applepay.svg"></span></button>',
   '<button aria-label="PayPal"><svg><use href="#apple-pay"></use></svg></button>',
   '<button style="background-image:url(/applepay.png)">Authorize</button>',
   '<button style="background-image:url(/applepay.png)">Google Pay</button>',
   '<button>PayPal<img src="/applepay.svg"></button>',
   '<div data-wallet="Apple Pay">Pay</div>',
   '<div data-wallet="Apple Pay" tabindex="0">Confirm</div>',
   '<iframe srcdoc="'+apple+'"></iframe>','<input type="button" value="Apple Pay">',
   '<div style="display:none">'+apple+'</div>','<div style="opacity:0">'+apple+'</div>'])
   assert.equal(await sample(html,'Apple Pay',true),'missing',html);
  assert.equal(await sample(apple+apple,'Apple Pay',true),'multiple');
  assert.equal(await sample('<button disabled>Apple Pay</button>','Apple Pay',true),'disabled');
  assert.equal(await sample('<div aria-disabled="true">'+apple+'</div>'),'disabled');
  assert.equal(await sample(apple+'<aside style="position:fixed;inset:0"></aside>'),'unavailable');
  const host='https://applepay.cdn-apple.com',box='<iframe src="'+host+'/entry?token=secret"></iframe>';
  assert.equal(await sample(box),'missing','uncommitted provider origin is insufficient');
  wc.mainFrame.frames=[{origin:host}];
  assert.equal(await sample(box),'frame');
  assert.equal(await sample(box,'Apple Pay',true),'frame');
  assert.equal(await page.evaluate(()=>document.querySelector('iframe').getAnimations().length),1);
  assert.equal(await sample('<div style="height:900px"></div>'+box),'frame-below');
  assert.equal(await page.evaluate(()=>scrollY),0);
  assert.equal(await locate(wc,'Apple Pay',{reveal:true}),'frame');
  assert.ok(await page.evaluate(()=>scrollY>0));
  assert.equal(await sample(box+apple,'Apple Pay',true),'visible');
  assert.equal(await sample(box+box,'Apple Pay',true),'unavailable');
  assert.equal(await sample(box+'<aside style="position:fixed;inset:0"></aside>','Apple Pay',true),'unavailable');
  assert.equal(await sample('<iframe title="Apple Pay" src="/wallet"></iframe>'),'frame');
  for(const html of [
   box.replace(host,host+'.invalid'),box.replace(host,'https://extra.applepay.cdn-apple.com'),
   box.replace(host,host+':9012'),box.replace(host,'http://applepay.cdn-apple.com'),
   box.replace('src=', 'title="PayPal" src='),box.replace('src=', 'style="height:1px;width:1px" src='),
   box.replace('src=', 'hidden src='),box.replace('src=', 'srcdoc="Apple Pay" src='),
   '<iframe title="Apple Pay" src="https://fraud.example/payment"></iframe>',
   '<iframe src="/wallet?method=apple-pay"></iframe>'
  ])assert.equal(await sample(html,'Apple Pay',true),'missing',html);
  wc.mainFrame.frames=[];
  await sample('<div id="host"></div>');
  await page.evaluate(()=>{document.getElementById('host').attachShadow({mode:'open'}).innerHTML='<button>Apple Pay</button>';});
  assert.equal(await locate(wc,'Apple Pay',{reveal:true}),'visible');
  await sample('<apple-pay-button></apple-pay-button>');
  await page.evaluate(()=>{document.querySelector('apple-pay-button').attachShadow({mode:'open'}).innerHTML='<button>Apple Pay</button>';});
  assert.equal(await locate(wc,'Apple Pay',{reveal:true}),'visible');
  assert.equal(await sample('<div style="height:1700px"></div>'+apple),'below');
  assert.equal(await page.evaluate(()=>scrollY),0);
  assert.equal(await locate(wc,'Apple Pay',{reveal:true}),'visible');
  assert.ok(await page.evaluate(()=>scrollY>0&&document.querySelector('button').getAnimations().length===1));
  assert.equal(await page.evaluate(()=>document.querySelector('button').getAttribute('style')),null);
  replace=true;
  assert.equal(await sample(apple,'Apple Pay',true),'changed');
  assert.deepEqual(await page.evaluate(()=>window.calls),[]);
  assert.equal(page.url(),shop);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
