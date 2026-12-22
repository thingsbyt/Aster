'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {choice}=require('../wallet-choice');

if(process.env.ASTER_WALLET_BROWSER==='1')test('one-time upsell choice needs fresh, identical visible controls in the same dialog',async()=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
  const url='https://concert-hall.example.test/join',requests=[];
  await ctx.route('**/*',r=>{
   requests.push(r.request().url());
   return requests.length===1&&requests[0]===url?r.fulfill({contentType:'text/html',body:'<!doctype html><title>Support</title><body></body>'}):r.abort();
  });
  const page=await ctx.newPage();
  await page.goto(url);
  const client=await ctx.newCDPSession(page),frameId=(await client.send('Page.getFrameTree')).frameTree.frame.id;
  const {executionContextId}=await client.send('Page.createIsolatedWorld',{frameId,worldName:'test'});
  const wc={mainFrame:{url},isDestroyed:()=>false,isFocused:()=>true,getURL:()=>url,
   async executeJavaScriptInIsolatedWorld(_world,[{code}],gesture){
    const r=await client.send('Runtime.evaluate',{contextId:executionContextId,expression:code,userGesture:gesture,returnByValue:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.text);
    return r.result.value;
   }};
  const set=async(label,other='Make it monthly',extra='')=>page.evaluate(([label,other,extra])=>{
   window.events=[];
   document.body.innerHTML='<dialog><button id="repeat">'+other+'</button><button id="once">'+label+'</button>'+extra+'</dialog>';
   document.querySelector('dialog').showModal();
   document.body.onclick=e=>{e.preventDefault();events.push(e.target.closest('button')?.id);};
  },[label,other,extra]);
  const clicks=()=>page.evaluate(()=>window.events);
  const yes='Keep my one-time gift of $46.75',expected={status:'choice',cents:4675};
  for(const [label,cents] of [[yes,4675],["No thanks! I'll make a one-time donation of <b>$46.75</b>",null],['Continue with a single contribution of USD 46.75',4675]]){
   await set(label);
   assert.deepEqual(await choice(wc,cents),expected);
   const id=randomUUID();
   assert.deepEqual(await choice(wc,cents,'prepare',id),expected);
   assert.deepEqual(await clicks(),[]);
   assert.deepEqual(await choice(wc,cents,'commit',id),{status:'sent'});
   assert.deepEqual(await choice(wc,cents,'commit',id),{status:'changed'});
   assert.deepEqual(await clicks(),['once']);
  }
  for(const args of [['No thanks'],['One-time $46.75 or $63'],['Confirm one-time payment $46.75'],
   ['One-off $46.75 paid weekly'],['Do not make a one-time gift of $46.75'],['One-time $46.00'],
   [yes,'Go back'],[yes,undefined,'<button>One-off $46.75</button>'],[yes,undefined,'<input type=password value="private">']]){
   await set(...args);
   const id=randomUUID();
   assert.ok(['ambiguous','missing'].includes((await choice(wc,4675,'prepare',id)).status),args[0]);
   assert.deepEqual(await choice(wc,4675,'commit',id),{status:'changed'});
   assert.deepEqual(await clicks(),[]);
  }
  for(const change of ['replace','cover','price','hide','aria','disable','cancel']){
   await set(yes);
   const id=randomUUID();
   assert.deepEqual(await choice(wc,null,'prepare',id),expected);
   if(change==='cancel')await choice(wc,null,'cancel',id);
   else await page.evaluate(change=>{
    const e=document.getElementById('once');
    if(change==='replace')e.replaceWith(e.cloneNode(true));
    if(change==='cover')e.insertAdjacentHTML('afterend','<div style="position:absolute;inset:0;background:white"></div>');
    if(change==='price')e.textContent='Keep my one-time gift of $59';
    if(change==='hide')document.getElementById('repeat').hidden=true;
    if(change==='aria')e.setAttribute('aria-label','Subscribe now');
    if(change==='disable')e.disabled=true;
   },change);
   assert.notEqual((await choice(wc,null,'commit',id)).status,'sent',change);
   assert.deepEqual(await clicks(),[]);
  }
  assert.deepEqual(requests,[url]);
 }finally{await browser.close();}
});
