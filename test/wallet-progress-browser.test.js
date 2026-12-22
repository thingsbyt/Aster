'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Wallet}=require('../wallet-handoff');
const {SiteGate}=require('../site-gate');

// Intercept every document in an offline Chromium context. Keep the merchant
// event log independent of the host receipts, including across navigation.
const shop='https://garden.example.test/contribute',checkout='https://payments.example.test/checkout';
const frame='https://assets.braintreegateway.com/web/3.130.0/html/venmo-desktop-frame.html';
const form='<form><button id="pay">Venmo</button></form>';
const offer='<section hidden style="position:fixed;inset:0;background:white;z-index:2"><h2>Make your gift monthly?</h2>'+
 '<button id="monthly">Give $8 each month</button><button id="once">No thanks! I will keep my one-time gift of <span>$23.75</span></button>'+
 '<div style="display:none"><input type="text" inputmode="decimal"><button>Change amount</button></div></section>';
const gateway='<h2>One-time total $23.75</h2><iframe hidden title="Venmo Desktop" src="'+frame+'" '+
 'style="position:fixed;inset:0;width:100%;height:100%;border:0;z-index:100"></iframe>'+
 '<script>setTimeout(()=>{const b=document.createElement("div");b.id="venmo-button";'+
 'b.style.cssText="height:48px;width:220px;background:#168dd5;cursor:pointer";'+
 'b.onclick=()=>document.querySelector("iframe").hidden=false;document.body.append(b)},80)</script>';

async function bridge(page){
 const session=await page.context().newCDPSession(page),worlds=new Map();
 const info=f=>({url:f.url(),origin:new URL(f.url()).origin,name:f.name()});
 const top=()=>({...info(page.mainFrame()),frames:[]});
 let loading=false;
 const wc=Object.assign(new EventEmitter(),{
  id:17,getURL:()=>page.url(),mainFrame:top(),isDestroyed:()=>page.isClosed(),isLoadingMainFrame:()=>loading,
  focus:()=>{},isFocused:()=>true,
  async executeJavaScriptInIsolatedWorld(id,[{code}],userGesture=false){
   if(!worlds.has(id)){
    const {frameTree}=await session.send('Page.getFrameTree');
    const world=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'wallet-'+id});
    worlds.set(id,world.executionContextId);
   }
   const r=await session.send('Runtime.evaluate',{expression:code,contextId:worlds.get(id),returnByValue:true,awaitPromise:true,userGesture});
   if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
   return r.result.value;
  }
 });
 wc.mainFrame.framesInSubtree=[wc.mainFrame];
 page.on('request',r=>{
  if(!r.isNavigationRequest()||r.frame()!==page.mainFrame())return;
  loading=true;
  wc.emit('did-start-navigation',{},{isMainFrame:true});
 });
 page.on('framenavigated',f=>{
  if(f===page.mainFrame()){
   worlds.clear();
   wc.mainFrame=top();
   wc.mainFrame.framesInSubtree=[wc.mainFrame];
   wc.emit('did-navigate',{},f.url());
  }else{
   wc.mainFrame.frames=page.mainFrame().childFrames().map(info);
   wc.mainFrame.framesInSubtree=[wc.mainFrame,...wc.mainFrame.frames];
  }
 });
 page.on('load',()=>{loading=false;wc.emit('did-finish-load');});
 return wc;
}

async function exercise(ctx,scenario){
 const requests=[],events=[],publicData=[];
 const notice={kind:'payment',provider:'Braintree',domain:new URL(frame).hostname};
 const steer=['steer','redirect','interrupt crop'].includes(scenario);
 const directions=scenario==='redirect'?['Use vision and tap the button','take screenshot and figure it out']:[];
 let blocked=scenario==='reference'||steer;
 const pages=new Map([[shop,form+offer+'<script>'+
  'document.querySelector("#pay").onclick=()=>{'+(scenario==='no effect'?'':'document.querySelector("section").hidden=false;')+'};'+
  'document.querySelector("#once").onclick=()=>location.assign("'+checkout+'");</script>'],
  [checkout,steer?'<h2>One-time total $23.75</h2>':scenario==='conflict'?gateway.replace('$23.75','$53.75'):
    scenario==='reference'?gateway.replace('b.onclick=', 'b.textContent="Venmo";b.onclick=').replace('},80)','},690)'):gateway],
  [frame,'<button id="approve">PRIVATE_FRAME_SENTINEL</button>']]);
 await ctx.route('**/*',r=>{
  const req=r.request(),u=req.url();requests.push([req.method(),u]);
  if(!pages.has(u)||req.method()!=='GET'||req.resourceType()!=='document')return r.abort();
  return r.fulfill({contentType:'text/html',body:'<!doctype html><style>button{height:44px;margin:8px}</style>'+
   '<script>for(const type of ["click","submit"])document.addEventListener(type,e=>{e.preventDefault();'+
   'console.log("event:"+type+":"+e.target.id)},true)</script>'+pages.get(u)});
 });
 const page=await ctx.newPage();
 page.on('console',m=>{if(m.text().startsWith('event:'))events.push(m.text());});
 await page.goto(shop);
 const wc=await bridge(page);
 const gate=new SiteGate({list:()=>[new URL(shop).hostname,new URL(checkout).hostname],ask:async()=>false});
 gate.allowPaymentFrame(new URL(frame).hostname,new URL(checkout).hostname,{exact:true});
 const wallet=new Wallet({tab:()=>wc,gate:()=>gate,owner:()=>1,notices:url=>blocked&&url===checkout?[notice]:[],focus:async()=>true,publish:v=>publicData.push(v)});
 wc.on('did-navigate',()=>{wallet.documentChanged(wc);wallet.invalidate(wc);});
 Object.assign(wallet.page(wc),{provider:'Venmo',reference:'Venmo',focus:'Venmo',requested:true,status:'review',phone:true});
 wallet.manualPages.add(wc);
 let reads=0,change='',approval,caption;
 function enableVision(){
  wc.getZoomFactor=()=>1;
  wc.capturePage=async clip=>{
   const png=await page.screenshot({clip});
   return {getSize:()=>clip,isEmpty:()=>false,toPNG:()=>png,toBitmap:()=>require('pngjs').PNG.sync.read(png).data};
  };
  options.readButton=async png=>{
   assert.ok(png.length);
   reads++;
   if(scenario==='interrupt crop'&&reads===1)change='Look at the current tab and find the button';
   return 'Venmo';
  };
 }
 const options={current:()=>!change,activity:v=>{
   publicData.push(v);
   if(directions.length&&v.startsWith('Checking the current Venmo button again'))change=directions.shift();
   if(!steer||!blocked||!v.startsWith('Waiting for Payment frames'))return;
   change='Now tap the Continue with Venmo';
   pages.set(checkout,gateway.replace('b.onclick=','b.textContent="Continue with Venmo";b.onclick=').replace('},80)','},700)'));
   wallet.resumeAfterGrant(wc,notice);
   blocked=false;
   approval=page.reload();
  },arm:()=>{},terms:{once:true,cents:2375},awaitFrame:steer,
  interrupted:()=>!!change,takeWalletDirection:provider=>{
   const result=require('../wallet-progress').checkoutDirection(change,provider);
   if(result)change='';
   return result;
  },
  confirm:async({provider,host,kind='wallet',cents,label})=>{
   events.push('review:'+kind+':'+provider+':'+host+(kind==='choice'?':'+cents:''));
   if(steer&&kind==='choice')enableVision();
   if(steer&&kind==='named'){caption=label;return false;}
   return !(scenario==='decline'&&kind==='choice');
  }};
 async function run(text){
  const plan=require('../wallet-progress').plan(wallet,text);
  assert.equal(typeof plan?.direct,'function',text);
  wallet.plan(text);
  const result=await plan.direct(options);
  publicData.push(result);
  return result;
 }
 let result=await run('click it');
 if(steer){
  await approval;
  if(scenario!=='steer'){
   assert.equal(result.status,'gateway',result.message);
   assert.equal(directions.length,0);
   assert.equal(change,'');
   assert.equal(reads,scenario==='redirect'?1:2);
   if(scenario==='redirect'){
    const followup=await run('Grab a snapshot of the current tab and find the button');
    assert.equal(followup.status,'gateway',followup.message);
    assert.equal(reads,2);
   }
   assert.deepEqual(events,['review:wallet:Venmo:garden.example.test','event:click:pay',
    'review:choice:Venmo:garden.example.test:2375','event:click:once'],'latest instruction rolled back the review to inspection only');
   result=await run('click it');
  }
  assert.equal(result.status,'cancelled',result.message);
  assert.match(result.message,/No checkout click was sent\./);
  assert.equal(publicData.findLast(x=>x?.stage===result.status)?.setupOnly,true);
  assert.equal(caption,'Continue');
  assert.equal(change,'');
  assert.equal(reads,scenario==='steer'?1:3);
  assert.deepEqual(events,['review:wallet:Venmo:garden.example.test','event:click:pay',
   'review:choice:Venmo:garden.example.test:2375','event:click:once','review:named:Venmo:payments.example.test']);
  assert.deepEqual(requests,[shop,checkout,checkout,frame].map(u=>['GET',u]));
  return;
 }
 const stage={continue:'frame',decline:'cancelled','no effect':'unchanged',conflict:'blocked',reference:'frame'}[scenario];
 assert.equal(result.status,blocked?'permission':stage,result.message);
 const expected=['review:wallet:Venmo:garden.example.test','event:click:pay'];
 if(scenario!=='no effect')expected.push('review:choice:Venmo:garden.example.test:2375');
 if(scenario==='continue')expected.push('event:click:once','review:gateway:Venmo:payments.example.test','event:click:venmo-button');
 if(scenario==='reference'){
  expected.push('event:click:once');
  assert.deepEqual(events,expected);
  wallet.resumeAfterGrant(wc,notice);
  const reload=wallet.rechecks.get(wc);
  enableVision();
  const pending=run('Vision >>> Venmo');
  assert.equal(reload.waiting,true);
  assert.deepEqual(events,expected,'no input before the approved document commits');
  blocked=false;
  await page.reload();
  assert.ok(await reload.ready);
  const seen=await pending;
  assert.equal(seen.status,'gateway',seen.message);
  assert.equal(reads,1);
  assert.deepEqual(events,expected,'inspection must not show a review or press anything');
  const stale=require('../wallet-progress').plan(wallet,'click the button');
  wallet.page(wc).seq++;
  assert.equal((await stale.direct(options)).status,'blocked');
  assert.equal(reads,1,'discard an invalidated binding');
  const review=await run('Press it please. Use vision. That is the page I want.');
  assert.equal(review.status,'frame',review.message);
  expected.push('review:gateway:Venmo:payments.example.test','event:click:venmo-button');
  assert.equal(reads,2,'a fresh image is required before the distinct checkout review');
  assert.equal((await run('click the button')).status,'frame');
 }
 if(scenario==='conflict'){
  expected.push('event:click:once');
  assert.match(result.message,/conflicting payment terms/);
  assert.match(result.message,/No checkout click was sent\./);
  assert.equal(publicData.findLast(x=>x?.stage===result.status)?.setupOnly,true);
 }
 assert.deepEqual(events,expected,result.message);
 if(scenario==='continue'){
  assert.equal(await page.locator('iframe').isVisible(),true);
  assert.doesNotMatch(result.message,/QR (?:is |code is )?(?:verified|visible|ready)/i);
 }
 const status=await run('what is happening?');
 assert.equal(status.status,scenario==='decline'?'choice':stage,status.message);
 if(scenario!=='decline'){
  const outcome=await run('continue please');
  assert.equal(outcome.status,stage,outcome.message);
 }
 if(scenario==='continue'){
  for(const text of ['Take a fresh visual look at the current page on payments.example.test with view_page. Check whether the earlier action already worked. Never repeat an uncertain action. Try an alternate visible control or path to finish within the original permissions.',
    "I authorize you to continue clicking around until you're at the final payment screen"]){
   const check=await run(text);
   assert.equal(check.status,'frame',check.message);
  }
 }
 assert.deepEqual(events,expected,'no repeat, approval or submission');
 assert.deepEqual(requests,(scenario==='reference'?[shop,checkout,frame,checkout,frame]:
  ['continue','conflict'].includes(scenario)?[shop,checkout,frame]:[shop]).map(u=>['GET',u]));
 assert.doesNotMatch(JSON.stringify(publicData),/PRIVATE_FRAME_SENTINEL/);
}

if(process.env.ASTER_WALLET_BROWSER==='1')test('desktop review follows distinct local wallet stages',{timeout:90000},async t=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  for(const scenario of ['steer','redirect','interrupt crop','reference','continue','decline','no effect','conflict'])await t.test(scenario,async()=>{
   const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
   try{await exercise(ctx,scenario);}finally{await ctx.close();}
  });
 }finally{await browser.close();}
});
