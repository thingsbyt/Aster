'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {WORLD,locate,canFind,findable}=require('../wallet-locator');
const url='https://shop.example.org/checkout';

test('supported suggestions do not restrict explicit wallet searches or grant processor frame access',async()=>{
 const wc=Object.assign(new EventEmitter(),{
  mainFrame:{frames:[{origin:'https://www.stripe.com'}]},getURL:()=>url,isDestroyed:()=>false,
  executeJavaScriptInIsolatedWorld:(world,[{code}],gesture)=>{
   assert.equal(world,WORLD);assert.equal(gesture,false);
   assert.doesNotMatch(code,/\.click\(|dispatchEvent|\.submit\(|contentDocument|contentWindow/);
   assert.ok(code.includes('[],['));return 'missing';
  }
 });
 for(const provider of ['RiverPay','Acme Pay','Horizon Wallet','Prêt Pay','軽払']){
  assert.ok(canFind(provider));assert.ok(!findable.includes(provider));
  assert.equal(await locate(wc,provider),'missing');
 }
 for(const p of ['Stripe','Klarna']){
  assert.equal(await locate(wc,p),'unavailable');
  assert.equal(await locate(wc,p,{namedWallet:true}),'missing');
 }
 for(const provider of ['*','[any]','RiverPay #confirm','try it','https://shop.example.org/','account password',null,{}]){
  assert.equal(canFind(provider),false);
  assert.equal(await locate(wc,provider,{namedWallet:true}),'unavailable');
 }
});

if(process.env.ASTER_WALLET_BROWSER==='1')test('real isolated locator retains no actionable reference after a highlight or a change',{timeout:30000},async()=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const page=await browser.newPage();
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><style>button{min-width:128px;min-height:48px}</style><body></body>'}));
  await page.goto(url);
  const client=await page.context().newCDPSession(page);
  const {frameTree}=await client.send('Page.getFrameTree');
  const {executionContextId:contextId}=await client.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'isolated-merchant'});
  const errors=[];
  async function read(expression){
   const r=await client.send('Runtime.evaluate',{contextId,expression,returnByValue:true,userGesture:false});
   if(r.exceptionDetails)errors.push(r.exceptionDetails.text);
   return r.result.value;
  }
  const wc=Object.assign(new EventEmitter(),{
   mainFrame:{frames:[]},getURL:()=>url,isDestroyed:()=>false,
   executeJavaScriptInIsolatedWorld:(_world,[{code}])=>read(code)
  });
  await page.evaluate(()=>{
   window.events=[];
   for(const key of ['focus','click','input','change','submit','pointerdown','keydown'])
    document.addEventListener(key,e=>{window.events.push(key);e.preventDefault();},true);
  });
  const marker="globalThis[Symbol.for('aster.wallet.entry')]";
  const retained=()=>read("Boolean("+marker+"||globalThis[Symbol.for('aster.wallet.marker')])");
  const lookup=async(body,provider='RiverPay')=>{
   await page.evaluate(html=>{document.body.innerHTML=html},body);
   const result=await locate(wc,provider,{reveal:true,namedWallet:true});
   assert.deepEqual(errors,[]);return result;
  };
  const choices=[
   ['RiverPay','<button>Continue to River Pay</button>'],
   ['Acme Pay','<button aria-label="Open Acme Pay wallet"></button>'],
   ['RiverPay','<button data-wallet="river-pay">Continue</button>'],
   ['RiverPay','<button><img src="/river-pay-logo.svg" width="40" height="40"></button>'],
   ['Horizon Wallet','<button>Horizon</button>'],['Prêt Pay','<button>Prêt Pay</button>'],
   ['軽払','<button>軽払</button>'],['Klarna','<button>Open Klarna</button>'],
   ['Apple Pay','<button type="button" commandfor="sheet" command="show-modal">Open Apple Pay</button><dialog id="sheet"></dialog>'],
   ['Google Pay','<button type="button" popovertarget="sheet">Continue to GPay</button><aside id="sheet" popover></aside>'],
   ['PayPal','<button>Open PayPal</button>'],['Venmo','<div id="venmo-button" style="width:100px;height:50px"></div>']
  ];
  for(const [provider,html] of choices){
   assert.equal(await lookup(html,provider),'visible',provider);
   assert.equal(await retained(),false,provider);
  }
  for(const html of ['<button type="submit">RiverPay</button>','<button>Confirm River Pay</button>',
   '<button aria-label="PayPal">RiverPay</button>','<button data-wallet="GreenPay">RiverPay</button>',
   '<button>Pay now with RiverPay</button>','<button>Open RiverPay or PayPal</button>']){
   assert.equal(await lookup(html),'missing',html);assert.equal(await retained(),false);
  }
  const fixture='<form method="post"><input id="amount" type="number" value="15">'+
   '<input id="recurring" type="hidden" value="0"><select name="currency"><option>USD</option><option>EUR</option></select>'+
   '<button id="entry" type="button" commandfor="sheet" command="show-modal">Open RiverPay</button></form>'+
   '<dialog id="sheet"><button>Approve</button></dialog><iframe style="display:none" title="Entry"></iframe>';
  for(const change of [
   ()=>document.querySelector('button').textContent='Open wallet',
   ()=>document.querySelector('button').setAttribute('formaction','/confirm'),
   ()=>document.querySelector('button').replaceWith(document.querySelector('button').cloneNode(true)),
   ()=>document.querySelector('button').after(document.querySelector('button').cloneNode(true)),
   ()=>document.querySelector('form').method='get',
   ()=>document.querySelector('form').action='/complete',
   ()=>document.querySelector('iframe').replaceWith(document.querySelector('iframe').cloneNode(true)),
   ()=>document.querySelector('input').value='20',
   ()=>document.querySelector('select').selectedIndex=1,
   ()=>document.getElementById('recurring').value='1',
   ()=>document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;inset:0"></div>')
  ]){
   assert.equal(await lookup(fixture),'visible');assert.equal(await retained(),false);
   await page.evaluate(change);assert.equal(await retained(),false,String(change));
  }
  assert.equal(await lookup(fixture),'visible');
  assert.equal(await retained(),false);
  assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>events),[]);
 }finally{await browser.close();}
});
