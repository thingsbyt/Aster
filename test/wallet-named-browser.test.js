'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {named,namedRequest}=require('../wallet-named');

test('a named button requires a narrow first-person instruction',()=>{
 assert.equal(namedRequest('i authorize you to click donate button on the screen'),'donate');
 assert.equal(namedRequest('I authorise you to press the "Review gift" button once.'),'Review gift');
 assert.equal(namedRequest('I authorize you to tap Contribute $31.05 button'),'Contribute $31.05');
 for(const label of ['Approve','Authorize','Confirm donation','Buy now','Sign in','Pay now','Order','Subscribe',
   'Apple Pay','Venmo','that','donate and continue','the first button','Donate #one','Submit','Pay','Verify']){
  assert.equal(namedRequest('I authorize you to click '+label+' button'),'',label);
 }
 for(const s of ['click Donate button','i authorize you to click it','I authorize you to click next button and approve',
   'i authorize you to click donate button if safe','I authorize you to click review button\nthen press Buy'])assert.equal(namedRequest(s),'');
});
if(process.env.ASTER_WALLET_BROWSER==='1')test('named checkout review binds the exact current outer button, terms and document',async()=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
  const host='benefit.example.test',url='https://'+host+'/checkout',requests=[];
  await ctx.route('**/*',r=>{
   requests.push(r.request().url());
   return requests.length===1&&requests[0]===url?r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}):r.abort();
  });
  const page=await ctx.newPage();await page.goto(url);
  const client=await ctx.newCDPSession(page),frameId=(await client.send('Page.getFrameTree')).frameTree.frame.id;
  const {executionContextId}=await client.send('Page.createIsolatedWorld',{frameId,worldName:'checkout'});
  const wc={mainFrame:{url},isDestroyed:()=>false,isFocused:()=>true,getURL:()=>url,focus(){},
   async executeJavaScriptInIsolatedWorld(_world,[{code}],gesture){
    const r=await client.send('Runtime.evaluate',{contextId:executionContextId,expression:code,userGesture:gesture,returnByValue:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.text);
    return r.result.value;
   }};
  const base='<h2>One-time total $31.05</h2><button>Donate</button>';
  const set=async(html=base)=>page.evaluate(html=>{
   window.events=[];document.body.innerHTML=html;
   for(const type of ['click','submit'])document.body['on'+type]=e=>{e.preventDefault();events.push(type);};
  },html);
  const log=()=>page.evaluate(()=>window.events);
  const reviews=[];
  const options={current:()=>true,label:'donate',provider:'Apple Pay',host,cents:3105,once:true,
   confirm:async details=>{reviews.push(details);return true;}};
  await set();
  assert.equal((await named(wc,options)).status,'sent');
  assert.deepEqual(reviews,[{kind:'named',label:'donate',host,cents:3105,provider:'Apple Pay'}]);
  assert.deepEqual(await log(),['click']);
  for(const html of [base+'<button>Donate</button>',base.replace('31.05','72'),base.replace('One-time','Monthly'),
   '<a href="#">Donate</a>','<button type="submit">Donate</button>','<form><button>Donate</button></form>',
   '<button disabled>Donate</button>','<button aria-label="Approve">Donate</button>',base+'<button aria-label="Donate"></button>',
   '<div>Total 49.75 USD</div><button>Donate</button>',base+'<div class="total">Total <span>$95</span></div>',
   '<button>Donate now</button>','<iframe srcdoc="<button>Donate</button>"></iframe>','<button>Donate $33</button>']){
   await set(html);
   assert.equal((await named(wc,options)).status,'blocked',html);
   assert.deepEqual(await log(),[]);
  }
  await set();
  for(const bad of [{once:false},{host:'unrelated.test'},{provider:'Adyen'},{cents:null},{current:()=>false},{label:'Submit'}])
   assert.equal((await named(wc,{...options,...bad})).status,'blocked');
  assert.equal(reviews.length,1);
  for(const change of ['swap','price','input','overlay','page','cancel']){
   await set();
   const res=await named(wc,{...options,confirm:async()=>{
    if(change==='page')wc.mainFrame={url};
    await page.evaluate(change=>{
     const b=document.querySelector('button');
     if(change==='swap')b.replaceWith(b.cloneNode(true));
     if(change==='input')document.dispatchEvent(new Event('change'));
     if(change==='price')document.querySelector('h2').textContent='Total $31.75';
     if(change==='overlay')b.insertAdjacentHTML('beforebegin','<div style="position:fixed;inset:0;z-index:5"></div>');
    },change);
    return change!=='cancel';
   }});
   assert.equal(res.status,change==='cancel'?'cancelled':'blocked',change);
   assert.deepEqual(await log(),[]);
  }
  assert.deepEqual(requests,[url]);
 }finally{await browser.close();}
});
