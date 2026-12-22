'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
async function reviewOutcome(p){
 const emit=(type,value)=>p.evaluate(args=>window.emitReceiptEvent(...args),[type,value]);
 const card=p.locator('#unit-receipt-card'),title=card.locator('summary').first(),badge=card.locator('#unit-receipt-badge');
 const status=async()=>card.evaluate(e=>({open:e.open,height:Math.round(e.getBoundingClientRect().height),overflow:e.scrollWidth>e.clientWidth+1}));
 const receipt={status:'completed',summary:'The annual option costs $108. That saves $36 per year.',
   verifiedSteps:['Read plan prices','Compared annual costs'],verifiedResults:[{category:'calculation',summary:'12 × $12 - $108 = $36'}],
   continuations:[{kind:'verify',label:'Compare plans',prompt:'Compare both plans with a 5% price increase.'}]};
 const shot=async name=>{if(process.env.ASTER_TEAM_SHOTS)await p.locator('#sidebar').screenshot({path:path.join(process.env.ASTER_TEAM_SHOTS,name+'.png'),animations:'disabled'});};
 await emit('layout',{chatWidth:190,assistantWidth:610,left:800});
 await emit('assistant-message',receipt.summary);
 await emit('unit-receipt',receipt);
 await card.waitFor();
 assert.equal(await badge.textContent(),'Answered','Recorded steps are not a complete check');
 assert.equal((await status()).open,false);
 assert.equal(await p.locator('#messages .continuation-tray').count(),0);
 await emit('unit-receipt',{...receipt,hostVerified:true});
 assert.equal(await badge.textContent(),'Verified');
 const compact=await status();assert.ok(compact.height<55&&!compact.open&&!compact.overflow,JSON.stringify(compact));
 await p.locator('#chat-waypoints').waitFor({state:'hidden'});
 await shot('review-compact');
 await title.focus();await p.keyboard.press('Enter');
 assert.equal((await status()).open,true);
 await shot('review-details');
 const chip=card.locator('.continuation-chip');
 await chip.focus();assert.ok(await card.locator('.continuation-preview').isVisible());
 await p.keyboard.press('Escape');assert.ok(await card.locator('.continuation-preview').isHidden());
 await p.keyboard.press('Enter');
 assert.equal(await p.locator('#prompt').inputValue(),receipt.continuations[0].prompt);
 assert.equal((await status()).open,false);
 await p.locator('#prompt').fill('');
 await emit('unit-receipt',{...receipt,hostVerified:true,verificationDiscrepancies:[{message:'The figures differ.'}]});
 assert.ok((await status()).open);assert.equal(await badge.textContent(),'Check discrepancies');
 assert.ok(await card.locator('.unit-receipt-discrepancy').isVisible());
 await emit('unit-receipt',{...receipt,semanticVerification:{conceptStatus:'flag',issues:[{concern:'Units differ.'}]}});
 assert.ok((await status()).open);assert.ok(await card.locator('.unit-receipt-concept-advisory').isVisible());
 await emit('unit-receipt',{...receipt,memoryProposals:[{id:'local-proposal',text:'Show yearly costs.'}]});
 assert.ok((await status()).open);assert.ok(await card.locator('.unit-memory-proposals').isVisible());
 await emit('task-running',true);assert.ok(await card.isHidden());
 assert.equal(await card.locator('.unit-memory-proposals').count(),0);
 await emit('task-running',false);
 await emit('unit-receipt',{status:'completed',summary:'Reply shown only on this device for this session. Ref 00000000-0000-0000-0000-000000000001'});
 assert.doesNotMatch(await card.textContent(),/00000000/);
 await emit('layout',{chatWidth:210,assistantWidth:300,left:510});
 await emit('unit-receipt',receipt);assert.equal((await status()).overflow,false);
 await title.click();assert.equal((await status()).overflow,false);
 await emit('unit-receipt',{status:'incomplete',summary:'One source was unavailable.'});
 assert.ok((await status()).open);assert.equal(await badge.textContent(),'Incomplete');
 for(let i=0;i<12;i++)await emit('assistant-message','A longer task produces more evidence and progress notes.');
 await p.locator('#chat-waypoints').waitFor({state:'visible'});
 console.log('Outcome disclosure passed. Compact receipt height '+compact.height+' px.');
}
async function test(){
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await b.newPage({viewport:{width:1050,height:650},reducedMotion:'reduce'}),errors=[];
  p.setDefaultTimeout(5000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>{errors.push('network');return r.abort()});
  await p.addInitScript(()=>{
   const chats=[{id:'a',title:'Annual plan'},{id:'b',title:'Second'}],endpoint='http://127.0.0.1:8081/v1';
   const callbacks=[];
   window.holds={
    a:[{id:'1',at:'2026-12-13T16:50:40Z',source:'Planner',reason:'Private value masked',
      text:'Follow up with [redacted].',thinking:'hidden detail',raw:'unfiltered'},
     {id:'2',at:'2026-12-13T16:52:05Z',source:'Contributor',reason:'Private value masked',
      text:'Line 1\n<img src=x onerror=alert()>\nLine 3'}],
    b:[{id:'3',at:'2026-12-14T16:50:40Z',source:'Reviewer',reason:'Private value masked',text:'Second chat only'}]};
   window.arriving=holds.a;holds.a=[];window.reads=[];window.removed=[];
   window.emitReceiptEvent=(type,value)=>callbacks.forEach(cb=>cb({type,value}));
   window.announce=(chatId,count)=>callbacks.forEach(cb=>cb({type:'held-responses',value:{chatId,count}}));
   window.narrow=()=>callbacks.forEach(cb=>cb({type:'layout',value:{chatWidth:210,assistantWidth:300,left:510}}));
   let activeId='a';
   window.fieldwork=new Proxy({
    onEvent:cb=>callbacks.push(cb),connect:async()=>({model:'fixture',endpoint}),
    listChats:async()=>({activeId,chats}),
    getChat:async id=>{activeId=id;return {...chats.find(c=>c.id===id),entries:[{kind:'user',text:'Does the $108 annual plan save me anything over $12 per month?'}],agentReports:[]}},
    savedItems:async()=>({settings:{harnessMode:'unit'}}),
    unitWorkbench:async()=>({chatId:activeId,harnessMode:'unit',running:false,blocks:[],stats:{}}),
    asterStatus:async()=>({route:{endpoint,slots:2,model:'fixture',displayModel:'Offline browser test',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
    sandboxSessionStatus:async()=>false,
    heldResponses:async(id,onlyCount)=>{
     reads.push([id,onlyCount]);
     const rows=structuredClone(holds[id]);
     if(window.pauseNext){window.pauseNext=false;await new Promise(r=>window.resumeLookup=r);}
     return onlyCount?rows.length:rows;
    },
    clearHeldResponses:async id=>{removed.push(id);holds[id]=[];window.announce(id,0);},
    setOverlayOpen:async open=>{window.covered=open;}
   },{get:(o,k)=>o[k]||(()=>Promise.resolve({}))});
  });
  await p.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href);
  const trigger=p.locator('#review-held'),dialog=p.locator('#held-dialog'),list=p.locator('#held-list');
  const count=n=>p.waitForFunction(n=>document.getElementById('held-count').textContent===String(n),n);
  await p.waitForFunction(()=>window.reads.length===1);
  assert.deepEqual(await p.evaluate(()=>reads),[['a',true]]);
  assert.ok(await trigger.isHidden());
  await p.setViewportSize({width:1260,height:870});
  await reviewOutcome(p);
  await p.setViewportSize({width:1050,height:650});
  await p.evaluate(()=>{holds.a=window.arriving;window.announce('a',holds.a.length);});await count(2);
  await p.evaluate(()=>window.announce('b',99));await count(2);
  await trigger.click();await list.waitFor();
  assert.ok(await p.evaluate(()=>covered));
  assert.match(await dialog.locator('#held-info').textContent(),/came from Aster.*false alarm/);
  assert.equal(await list.locator('article').count(),2);
  assert.equal(await list.locator('strong').first().textContent(),'Contributor');
  assert.match(await list.locator('pre').first().textContent(),/Line 1\n<img/);
  assert.match(await list.innerText(),/Private value masked/);
  assert.ok(await list.locator('time').first().textContent());
  assert.equal(await list.locator('img').count(),0);
  assert.doesNotMatch(await dialog.textContent(),/hidden detail|unfiltered|Second chat only/);
  assert.doesNotMatch(await p.locator('#messages').textContent(),/redacted|Line 1/);
  await p.evaluate(()=>window.narrow());
  assert.ok(await trigger.evaluate(b=>b.getBoundingClientRect().right<=document.getElementById('sidebar').getBoundingClientRect().right));
  if(process.env.ASTER_TEAM_SHOTS)await p.screenshot({path:path.join(process.env.ASTER_TEAM_SHOTS,'held-dialog.png')});
  await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  assert.equal(await list.textContent(),'');assert.equal(await p.evaluate(()=>covered),false);
  // Older data must never reappear when a lookup returns after dismissal and navigation.
  await p.evaluate(()=>{window.pauseNext=true;});
  await trigger.click();await p.waitForFunction(()=>window.resumeLookup!==undefined);
  await p.locator('#held-close').click();
  await p.locator('.chat-item').filter({hasText:'Second'}).click();
  await count(1);assert.ok(await p.locator('#unit-receipt-card').isHidden());await trigger.click();await list.waitFor();
  await p.evaluate(()=>window.resumeLookup());
  assert.match(await list.innerText(),/Second chat only/);
  assert.doesNotMatch(await list.textContent(),/Line 1|Follow up/);
  await p.locator('#held-clear').click();await p.locator('#held-keep').click();
  assert.deepEqual(await p.evaluate(()=>removed),[]);
  await p.locator('#held-clear').click();await p.locator('#held-erase').click();
  await count(0);assert.ok(await trigger.isHidden());assert.equal(await list.textContent(),'');
  assert.deepEqual(await p.evaluate(()=>removed),['b']);
  await p.locator('#held-close').click();
  await p.evaluate(()=>{holds.b=[{source:'Contributor',reason:'Latest',text:'New item'}];announce('b',1);});
  await count(1);assert.ok(await trigger.isVisible());
  await trigger.click();assert.match(await list.innerText(),/New item/);
  assert.deepEqual(errors,[]);
  console.log('Held response review passed in Chromium, including count-only loading, plain text, stale lookup rejection, clearing and chat isolation.');
 }finally{await b.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
