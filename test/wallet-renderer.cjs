'use strict';
// Optional Playwright check of the real app renderer with an isolated
// preload bridge. No merchant, wallet, local account or network is used.
// Set CHROME to a Chromium executable if it is not bundled with Playwright.
// Set ASTER_WALLET_SHOTS to an existing scratch folder for screenshots.
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {explain}=require('../wallet-handoff');

function installBridge(){
 const handlers=[];
 window.fixture={grants:[],actions:[],external:[],shown:[],session:{paymentSession:false},revocations:0,signoffs:0,
  emit:(type,value)=>{
   if(type==='session-settings')window.fixture.session=value;
   handlers.forEach(cb=>cb({type,value}));
  }};
 const endpoint='http://127.0.0.1:8081/v1';
 const chat={id:'1',title:'Wallet handoff test'};
 window.fieldwork=new Proxy({
  connect:async()=>({model:'offline-test',endpoint}),
  guideStatus:async()=>({selected:true,ready:true,graduate:true,stage:0,lab:'adaptive',links:true,tracking:true,cookies:true,bindings:0}),
  onEvent:cb=>handlers.push(cb),
  listChats:async()=>({activeId:'1',chats:[chat]}),
  getChat:async()=>({...chat,entries:[],agentReports:[]}),
  savedItems:async()=>({settings:{harnessMode:'unit'}}),
  asterStatus:async()=>({route:{endpoint,displayModel:'offline-test',model:'offline-test',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
  unitWorkbench:async()=>({chatId:'1',harnessMode:'unit',running:false,blocks:[],stats:{}}),
  sandboxSessionStatus:async()=>false,
  getSessionSettings:async()=>window.fixture.session,
  resetSessionSettings:async()=>window.fixture.session={paymentSession:false,activeCount:0},
  asterControls:async()=>({appVersion:'9.87.654',defender:{id:'pip-224a9251-7cf',lineage:'lin-33ad01de',generation:2,stage:3,valid:true,scored:11,portable:0,auto:0,suggestions:0,mode:'observe'},privacy:{options:{cookies:true,links:true,subscription:false,graduate:true},count:{}},routing:{key:'route',skills:[],map:[]}}),
  allowPaymentFrame:async data=>{window.fixture.grants.push(data);return {ok:true};},
  walletPanelShown:async data=>{window.fixture.shown.push(data);},
  walletAction:async data=>{window.fixture.actions.push(data);return {ok:true};},
  openExternalUrl:async url=>{window.fixture.external.push(url);return true;}
 },{get:(obj,k)=>obj[k]||(()=>Promise.resolve({}))});
}
const event=(p,type,value)=>p.evaluate(([t,v])=>window.fixture.emit(t,v),[type,value]);
const calls=p=>p.evaluate(()=>{const {grants,actions,external}=window.fixture;return {grants,actions,external};});
const shot=(p,name)=>process.env.ASTER_WALLET_SHOTS?p.screenshot({
  path:path.join(process.env.ASTER_WALLET_SHOTS,'wallet-'+name+'.png'),animations:'disabled'
}):Promise.resolve();
async function panelShot(p,name){
 if(!process.env.ASTER_WALLET_SHOTS)return;
 const top=await p.locator('#wallet-panel').boundingBox(),bottom=await p.locator('#unit-verification-notice').boundingBox();
 const clip={x:top.x-5,y:top.y-4,width:top.width+10,height:bottom.y+bottom.height-top.y+8};
 await p.screenshot({clip,path:path.join(process.env.ASTER_WALLET_SHOTS,'panel-'+name+'.png'),animations:'disabled'});
}
const onlyVisible=async(p,id)=>{
 await p.locator('#'+id).scrollIntoViewIfNeeded();
 const stats=await p.locator('#'+id).evaluate(el=>{
  const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
  return {inside:r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1,
   visible:!!hit&&el.contains(hit),overflow:el.scrollWidth>el.clientWidth+1};
 });
 assert.deepEqual(stats,{inside:true,visible:true,overflow:false},id+' must be readable and reachable at '+p.viewportSize().width+' x '+p.viewportSize().height+' px');
};
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await browser.newPage({viewport:{width:1320,height:940},reducedMotion:'reduce'});
  const errors=[];
  p.setDefaultTimeout(4500);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>{errors.push('external request');return r.abort();});
  // Run the production preload gesture check in Chromium with a fake
  // transport. A fixture JPEG never touches a network or payment site.
  const preload=require('node:fs').readFileSync(path.resolve(__dirname,'..','preload.js'),'utf8');
  await p.addInitScript({content:'('+installBridge.toString()+')();\n'+
    '('+function(){
      const state=window.snapshotTest={requests:[],delay:false};
      window.fakeElectron={
        contextBridge:{exposeInMainWorld:(_,api)=>{
          window.fieldwork.privateTabPreview=api.privateTabPreview;
          window.fieldwork.walletAction=api.walletAction;
          window.fieldwork.enablePaymentSession=api.enablePaymentSession;
          window.fieldwork.revokePaymentSession=api.revokePaymentSession;
        }},
        ipcRenderer:{invoke:async(channel,id)=>{
          if(channel==='enable-payment-session'){
           if(!id||!['checkout','session'].includes(id.scope)||typeof id.amount!=='string'||
             id.amount&&!/^\d{1,9}\.\d\d$/.test(id.amount))throw Error('Unexpected sign-off payload');
           window.fixture.lastApproval=id;
           const cents=Number(id.amount.replace('.',''));
           const paymentLimit=id.amount?{scope:id.scope,cents,remaining:cents}:null;
           window.fixture.signoffs++;
           return window.fixture.session={...window.fixture.session,paymentSession:true,paymentLimit};
          }
          if(channel==='revoke-payment-session'){
           if(id!==undefined)throw Error('Unexpected revocation payload');
           window.fixture.revocations++;
           return window.fixture.session={...window.fixture.session,paymentSession:false,paymentLimit:null};
          }
          if(channel==='wallet-action'){window.fixture.actions.push(id);return {ok:true};}
          state.requests.push([channel,id]);
          if(state.delay)await new Promise(resolve=>{state.resume=resolve});
          const canvas=document.createElement('canvas');canvas.width=900;canvas.height=560;
          return canvas.toDataURL('image/jpeg');
        }}
      };
    }.toString()+')();\n(function(require){\n'+preload+'\n})(()=>window.fakeElectron);'});
  await p.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href,{timeout:30000});
  const homeBuild=p.locator('#desk-host #brand .app-version');
  await homeBuild.waitFor({state:'visible'});
  assert.equal(await homeBuild.textContent(),'v9.87.654');
  assert.equal(await p.locator('#desk-host #desk-build').textContent(),'Aster / v9.87.654');
  const access=p.locator('#payment-session'),session=p.locator('#session-settings-btn');
  assert.ok(await access.isHidden());
  const checkbox=p.locator('#ss-payment');
  await session.click();
  await shot(p,'home-session');
  await onlyVisible(p,'ss-payment');
  await onlyVisible(p,'ss-payment-caution');
  assert.match(await p.locator('#ss-payment-caution').textContent(),/no spending cap.*charge immediately.*phone/i);
  assert.ok(!await checkbox.isChecked());
  await p.evaluate(async()=>{
   document.querySelector('#ss-payment').click();
   document.querySelector('#ss-payment-label').click();
   document.querySelector('#ss-payment').dispatchEvent(new Event('change',{bubbles:true}));
   try{await window.fieldwork.enablePaymentSession();}catch{}
  });
  assert.equal(await p.evaluate(()=>window.fixture.signoffs),0,'no synthetic approval or stale gesture');
  assert.ok(!await checkbox.isChecked());
  await event(p,'session-settings',{paymentSession:false,readOnlyBrowsing:true});
  assert.ok(await checkbox.isDisabled());
  assert.match(await p.locator('#ss-payment-status').textContent(),/read-only/);
  await event(p,'session-settings',{paymentSession:false,readOnlyBrowsing:false});
  const amount=p.locator('#ss-cap'),scope=p.locator('#ss-cap-scope'),note=p.locator('#ss-payment-status');
  await onlyVisible(p,'ss-cap');
  assert.equal(await scope.inputValue(),'checkout');
  assert.ok(await scope.isDisabled());
  for(const bad of ['.5','-1','0','0.00','5.006','1e2','NaN','1,00','5.','0x20','2000000000','   ']){
   await amount.fill(bad);
   assert.ok(await checkbox.isDisabled(),'invalid cap '+bad);
   assert.equal(await amount.getAttribute('aria-invalid'),'true');
   assert.match(await note.textContent(),/positive/);
  }
  // A real click on a capped choice cannot be exchanged for an uncapped
  // grant, a larger amount, or a different scope across the bridge.
  await amount.fill('7.58');
  for(const changed of [{amount:'',scope:'checkout'},{amount:'40.00',scope:'checkout'},{amount:'7.58',scope:'session'}]){
   await checkbox.evaluate((box,other)=>box.addEventListener('click',e=>{
    e.preventDefault();e.stopImmediatePropagation();
    window.fieldwork.enablePaymentSession(other).catch(()=>{});
   },{capture:true,once:true}),changed);
   await checkbox.click();
   assert.equal(await p.evaluate(()=>window.fixture.signoffs),0);
  }
  await amount.fill('');
  await checkbox.click();
  await access.waitFor({state:'visible'});
  assert.deepEqual(await p.evaluate(()=>window.fixture.lastApproval),{amount:'',scope:'checkout'});
  assert.ok(await checkbox.isChecked());
  await p.keyboard.press('Escape');
  await session.click();
  assert.ok(await checkbox.isChecked());
  assert.equal(await p.evaluate(()=>window.fixture.signoffs),1,'opening settings must not change permissions');
  await checkbox.click();
  await access.waitFor({state:'hidden'});
  assert.ok(!await checkbox.isChecked());
  assert.equal(await p.evaluate(()=>window.fixture.revocations),1);
  await amount.fill('00072.3');
  await scope.selectOption('session');
  await checkbox.press('Space');
  await access.waitFor({state:'visible'});
  assert.deepEqual(await p.evaluate(()=>window.fixture.lastApproval),{amount:'72.30',scope:'session'});
  assert.ok((await amount.isDisabled())&&(await scope.isDisabled()));
  assert.match(await access.textContent(),/\$72\.30 left/);
  await event(p,'session-settings',{paymentSession:true,paymentLimit:{scope:'session',cents:7230,remaining:5281}});
  assert.match(await note.textContent(),/\$52\.81 left/);
  assert.match(await access.textContent(),/\$52\.81 left/);
  assert.equal(await p.evaluate(()=>window.fixture.signoffs),2,'trusted keyboard activation');
  await shot(p,'home-session-active');
  await p.locator('#ss-payment-label').click();
  await access.waitFor({state:'hidden'});
  assert.equal(await amount.inputValue(),'72.30','revoke must leave the last cap editable');
  assert.ok(await amount.isEnabled());
  assert.equal(await p.evaluate(()=>window.fixture.revocations),2);
  await p.keyboard.press('Escape');
  await event(p,'session-settings',{paymentSession:'true'});
  assert.ok(await access.isHidden(),'the badge requires a boolean from the main process');
  await event(p,'session-settings',{paymentSession:true,activeCount:0});
  await onlyVisible(p,'payment-session-revoke');
  assert.match(await access.textContent(),/wallet access/i);
  await p.locator('#desk-host #browse').click();
  const workBuild=p.locator('header .brand .app-version');
  await workBuild.waitFor({state:'visible'});
  assert.equal(await workBuild.textContent(),'v9.87.654');
  assert.equal(await p.locator('header .brand > span').textContent(),'Aster');
  const buildBox=await workBuild.boundingBox(),toolBox=await p.locator('#artifacts-open').boundingBox();
  assert.ok(buildBox.x+buildBox.width<toolBox.x,'Desktop build leaves room for Sources and files');
  await onlyVisible(p,'payment-session-revoke');
  assert.match(await session.textContent(),/Session.*1/);
  await session.click();
  assert.ok(await p.locator('#ss-payment-info').isVisible());
  assert.ok(await p.locator('#ss-reset-btn').isEnabled());
  assert.match(await p.locator('#ss-active-note').textContent(),/wallet access/i);
  await shot(p,'session-panel');
  await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(()=>window.fixture.revocations),2);
  await p.locator('#payment-session-revoke').click();
  await access.waitFor({state:'hidden'});
  assert.equal(await p.evaluate(()=>window.fixture.revocations),3);
  assert.equal(await session.textContent(),'Session');
  assert.ok(await p.locator('#ss-reset-btn').isDisabled());
  await event(p,'session-settings',{paymentSession:true,activeCount:0});
  await session.click();
  await p.locator('#ss-reset-btn').click();
  await access.waitFor({state:'hidden'});
  assert.equal(await session.textContent(),'Session');
  await amount.fill('19');
  await scope.selectOption('checkout');
  await checkbox.click();
  await access.waitFor({state:'visible'});
  assert.deepEqual(await p.evaluate(()=>window.fixture.lastApproval),{amount:'19.00',scope:'checkout'});
  assert.match(await access.textContent(),/\$19\.00 per checkout/);
  await checkbox.click();
  await access.waitFor({state:'hidden'});
  await p.keyboard.press('Escape');
  const pageHost='www.lowes.com',tabId=123,provider='Apple Pay',domain='applepay.cdn-apple.com';
  const frame={kind:'payment',domain,pageHost,provider,allowDomain:domain,tabId,noticeId:'abc123456789',at:new Date().toISOString()};
  const status={id:'test123',pageHost,tabId,provider,choices:[provider],status:'missing',message:'No Apple Pay button found.',canReturn:true};
  const empty={grants:[],actions:[],external:[]};
  await event(p,'url','https://'+pageHost+'/checkout');
  await event(p,'unit-verification-notice',[frame]);
  await shot(p,'frame');
  assert.equal(await p.locator('#frame-switch').getAttribute('aria-expanded'),'true','new provider prompt must be expanded');
  assert.ok(await p.locator('#frame-options').isVisible());
  const grant=p.locator('#unit-allow-payment-frame');
  assert.match(await grant.textContent(),/Apple Pay/);
  assert.ok((await grant.textContent()).includes(domain));
  assert.deepEqual(await calls(p),empty);
  // A repeated event should respect an explicit collapse. A fresh notice
  // should surface the controls again without granting any permission.
  await p.locator('#frame-switch').click();
  await event(p,'unit-verification-notice',[frame]);
  assert.equal(await p.locator('#frame-switch').getAttribute('aria-expanded'),'false');
  frame.noticeId='abc987654321';
  await event(p,'unit-verification-notice',[frame]);
  assert.equal(await p.locator('#frame-switch').getAttribute('aria-expanded'),'true');
  await event(p,'wallet-status',status);
  const panel=p.locator('#wallet-panel'),find=p.locator('#wallet-find');
  await panel.waitFor();
  assert.ok((await p.locator('#wallet-message').textContent()).includes(status.message));
  const message=explain({...status,checkout:true,matched:true});
  await event(p,'wallet-status',{...status,message});
  // main.js sets a minimum 1050x600 window with a resizable chat pane
  // down to 300px. Use its real layout event instead of overriding CSS.
  for(const [width,height,assistantWidth] of [[1320,940,440],[1050,760,360],[1050,820,300],[1050,600,300]]){
   await p.setViewportSize({width,height});
   await event(p,'layout',{chatWidth:210,assistantWidth,left:210+assistantWidth});
   await event(p,'session-settings',{paymentSession:true,paymentLimit:{cents:99999999999,scope:'session',remaining:1419},activeCount:1,blockNewSites:true});
   assert.match(await session.textContent(),/Session.*2/);
   await onlyVisible(p,'payment-session-revoke');
   await onlyVisible(p,'send');
   await session.click();
   await onlyVisible(p,'ss-payment-info');
   await onlyVisible(p,'ss-payment-caution');
   await onlyVisible(p,'ss-payment');
   await onlyVisible(p,'ss-cap');
   await onlyVisible(p,'ss-cap-scope');
   assert.equal(await amount.inputValue(),'999999999.99');
   assert.match(await note.textContent(),/\$14\.19 left/);
   await shot(p,'capped-'+assistantWidth+'-'+height);
   const within=await p.locator('#session-settings-popover').evaluate(el=>{
    const box=el.getBoundingClientRect(),panel=document.querySelector('#sidebar').getBoundingClientRect();
    return box.left>=panel.left&&box.right<=panel.right+1;
   });
   assert.ok(within,'The session panel must stay in the chat pane');
   await p.keyboard.press('Escape');
   await shot(p,'session-'+assistantWidth+'-'+height);
   await event(p,'session-settings',{paymentSession:false,activeCount:1,blockNewSites:true});
   assert.ok(await access.isHidden());
   assert.match(await session.textContent(),/Session.*1/);
   await event(p,'session-settings',{paymentSession:false,activeCount:0,blockNewSites:false});
   await p.locator('#sidebar').evaluate(el=>el.scrollTop=0);
   await shot(p,'together-'+assistantWidth+(height===820?'-tall':''));
   // Unlike keyboard focus, a mouse wheel can't scroll an overflow:hidden pane.
   const hidden=await p.locator('#sidebar').evaluate(el=>el.scrollHeight>el.clientHeight+1&&!['scroll','auto'].includes(getComputedStyle(el).overflowY));
   assert.ok(!hidden,'sidebar must scroll if the controls cannot fit at '+width+' x '+height+' px');
   if(height===600){
    await p.locator('#wallet-panel').hover();
    await p.mouse.wheel(0,800);
    await p.waitForFunction(()=>document.getElementById('sidebar').scrollTop>0);
   }
   await onlyVisible(p,'unit-allow-payment-frame');
   await onlyVisible(p,'wallet-find');
   await onlyVisible(p,'wallet-cart');
   await onlyVisible(p,'wallet-snapshot');
   await onlyVisible(p,'prompt');
   await onlyVisible(p,'send');
   if(height===600)await shot(p,'together-scrolled-'+assistantWidth);
   for(const id of ['wallet-panel','unit-verification-notice']){
    const overflow=await p.locator('#'+id).evaluate(el=>el.scrollWidth>el.clientWidth+1);
    assert.equal(overflow,false,id+' must fit a '+assistantWidth+' px chat pane');
   }
  }
  assert.deepEqual(await calls(p),empty);
  await event(p,'unit-verification-notice',[]);
  assert.ok(!await grant.isVisible());
  status.message=explain({...status,checkout:true,matched:false});
  await event(p,'wallet-status',status);
  await shot(p,'missing-300');
  const capture=p.locator('#wallet-snapshot'),pic=p.locator('#wallet-preview-image');
  const snapCalls=()=>p.evaluate(()=>window.snapshotTest.requests);
  const closed=async()=>{
   assert.equal(await pic.getAttribute('src'),null);
   assert.equal(await capture.getAttribute('aria-expanded'),'false');
  };
  await capture.evaluate(b=>b.click());
  assert.ok(await p.evaluate(()=>window.fieldwork.privateTabPreview('test123').then(()=>false,()=>true)));
  assert.deepEqual(await snapCalls(),[],'no automatic or synthetic calls');
  await capture.click();await pic.waitFor();
  assert.deepEqual(await snapCalls(),[['private-tab-preview',status.id]]);
  assert.equal(await pic.getAttribute('draggable'),'false');
  assert.ok((await pic.getAttribute('src')).startsWith('data:image/jpeg;base64,'));
  assert.ok(await p.evaluate(()=>window.fieldwork.privateTabPreview('test123').then(()=>false,()=>true)));
  assert.deepEqual(await snapCalls(),[['private-tab-preview',status.id]],'click is one-use');
  await p.locator('#wallet-preview-size').click();
  assert.ok(await p.locator('#wallet-preview-scroll').evaluate(el=>el.scrollWidth>el.clientWidth));
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await p.keyboard.press('Escape');await closed();
  await capture.click();await pic.waitFor();await capture.click();await closed();
  await p.evaluate(()=>{window.snapshotTest.delay=true});
  await capture.click();
  await event(p,'url','https://'+pageHost+'/checkout');
  await p.evaluate(()=>{window.snapshotTest.resume();window.snapshotTest.delay=false});
  await closed();
  await capture.click();await pic.waitFor();
  await event(p,'wallet-status',{...status,id:'new-id'});
  await closed();
  await event(p,'wallet-status',status);
  await capture.click();await pic.waitFor();
  await event(p,'browser-tabs',{active:'new-tab',tabs:[]});
  await closed();
  assert.deepEqual(await calls(p),empty,'the private view cannot invoke a wallet or frame action');
  await find.click();
  const afterFind=await calls(p);
  assert.deepEqual(afterFind,{grants:[],actions:[{id:status.id,action:'find',provider}],external:[]});
  await event(p,'wallet-status',{...status,canReturn:false});
  assert.ok(!await p.locator('#wallet-cart').isVisible());
  await p.locator('#wallet-dismiss').click();
  await event(p,'wallet-status',status);
  assert.ok(!await panel.isVisible(),'unchanged messages should stay dismissed');
  await event(p,'wallet-status',{...status,status:'visible',message:'Apple Pay is outlined.'});
  await p.locator('#wallet-cart').click();
  const afterCart=await calls(p);
  assert.deepEqual(afterCart,{grants:[],actions:[...afterFind.actions,{id:status.id,action:'cart'}],external:[]});
  await event(p,'wallet-status',null);
  assert.ok(!await panel.isVisible());
  await event(p,'unit-verification-notice',[frame]);
  assert.deepEqual(await calls(p),afterCart,'a frame load must never grant itself');
  await grant.click();
  const afterGrant=await calls(p);
  assert.equal(afterGrant.grants.length,1);
  const [g]=afterGrant.grants;
  for(const key of ['noticeId','pageHost','provider','domain','tabId'])assert.equal(g[key],frame[key],key);
  assert.equal(g.reload,true);
  assert.deepEqual(afterGrant.actions,afterCart.actions);assert.deepEqual(afterGrant.external,[]);
  await event(p,'unit-verification-notice',[]);
  assert.ok(!await p.locator('#unit-verification-notice').isVisible());
  await event(p,'wallet-status',{...status,provider:'',choices:['Apple Pay','Google Pay','PayPal']});
  await p.locator('#wallet-choices').getByText('Find Google Pay').click();
  assert.deepEqual((await calls(p)).actions.at(-1),{id:status.id,action:'find',provider:'Google Pay'});
  // Same-provider iframes often arrive a few hundred ms apart. Never
  // reload or preselect a host during the burst. An earlier selection
  // must not silently approve another origin.
  await event(p,'wallet-status',null);
  const hosts=['checkout.paypal.com','c.paypal.com','www.paypal.com'];
  const offers=hosts.map((domain,i)=>({...frame,domain,allowDomain:domain,provider:'PayPal',noticeId:'paypal-'+i}));
  await event(p,'unit-verification-notice',offers.slice(0,1));
  assert.ok(await grant.isDisabled(),'single request waits briefly for siblings');
  await p.waitForTimeout(430);
  await event(p,'unit-verification-notice',offers.slice(0,2));
  const checks=p.locator('#frame-grants input[type=checkbox]');
  assert.equal(await checks.count(),2);assert.equal(await checks.first().isChecked(),false);
  await checks.first().check();
  await p.waitForTimeout(440);
  await event(p,'unit-verification-notice',offers);
  assert.equal(await checks.count(),3);
  assert.ok(await checks.first().isChecked(),'keep a specific checked request');
  assert.ok(!await checks.nth(1).isChecked());
  assert.ok(!await checks.nth(2).isChecked(),'new host is unchecked');
  await checks.nth(2).check();
  assert.ok(await grant.isDisabled());
  assert.equal((await calls(p)).grants.length,1);
  await onlyVisible(p,'unit-allow-payment-frame');
  await grant.click();
  const grouped=(await calls(p)).grants;
  assert.equal(grouped.length,2,'one grouped request');
  assert.equal(grouped[1].domain,hosts[0]);
  assert.deepEqual(grouped[1].additional.map(x=>x.domain),[hosts[2]]);
  assert.equal(grouped[1].additional[0].noticeId,'paypal-2');
  assert.equal(grouped[1].reload,true);
  await event(p,'unit-verification-notice',[]);
  await event(p,'unit-verification-notice',offers);
  assert.equal(await p.locator('#frame-grants input:checked').count(),0,'old approvals never follow a reload');
  // A direct request to show the payment controls reopens a dismissal.
  // The processor's permission and target wallet remain distinct.
  const handoff={...status,id:'check-venmo',provider:'Venmo',choices:['Venmo'],canReturn:false,
   message:explain({provider:'Venmo',status:'missing',pendingProcessor:'PayPal',checkout:true})};
  const focus={id:handoff.id,tabId,chatId:'1'};
  const baseline=await calls(p),snapshots=await snapCalls();
  await event(p,'wallet-status',handoff);
  await p.locator('#frame-switch').click();
  assert.equal(await p.locator('#frame-switch').getAttribute('aria-expanded'),'false');
  await p.locator('#wallet-dismiss').click();
  for(const stale of [{id:'expired'},{tabId:555},{chatId:'other'},{chatId:null}]){
   await event(p,'wallet-focus',{...focus,...stale});
   assert.equal(await panel.isVisible(),false);
   assert.equal(await p.locator('#frame-switch').getAttribute('aria-expanded'),'false');
  }
  await event(p,'wallet-focus',focus);
  assert.ok(await panel.isVisible());
  assert.equal(await panel.evaluate(el=>el===document.activeElement),true);
  assert.equal(await find.textContent(),'Find Venmo');
  assert.equal(await p.locator('#frame-switch').getAttribute('aria-expanded'),'true');
  assert.match(await p.locator('#wallet-handoff').textContent(),/pending payment frames/);
  assert.equal(await p.locator('#frame-grants input:checked').count(),0);
  assert.match(await p.locator('#frame-summary-host').textContent(),/PayPal/);
  await p.waitForFunction(()=>window.fixture.shown.length===1);
  assert.deepEqual(await p.evaluate(()=>window.fixture.shown),[focus]);
  await shot(p,'focused-venmo');
  await p.keyboard.press('Enter');
  assert.deepEqual(await calls(p),baseline);
  assert.deepEqual(await snapCalls(),snapshots);
  await event(p,'unit-verification-notice',[]);
  assert.match(await p.locator('#wallet-handoff').textContent(),/No payment frame/);
  await p.locator('#wallet-dismiss').click();
  await event(p,'wallet-focus',focus);
  assert.equal(await panel.isVisible(),false,'no replay without a fresh host status');
  await event(p,'wallet-status',handoff);
  await event(p,'browser-tabs',{active:'unrelated-tab',tabs:[]});
  await event(p,'wallet-focus',focus);
  assert.equal(await panel.isVisible(),false,'a tab change revokes the pending focus');
  await event(p,'wallet-status',handoff);
  await event(p,'url','https://'+pageHost+'/changed');
  await event(p,'wallet-focus',focus);
  assert.equal(await panel.isVisible(),false,'a document change revokes the pending focus');
  assert.deepEqual(await p.evaluate(()=>window.fixture.shown),[focus]);
  await event(p,'wallet-status',handoff);
  await p.locator('#wallet-panel').evaluate(el=>el.style.visibility='hidden');
  await event(p,'wallet-focus',focus);
  await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.deepEqual(await p.evaluate(()=>window.fixture.shown),[focus],'an obscured panel cannot report success');
  await p.locator('#wallet-panel').evaluate(el=>el.style.visibility='');
  const latest={...handoff,id:'new-merchant-doc',message:explain({provider:'Venmo',checkout:true,status:'review'})};
  await event(p,'wallet-status',latest);
  await event(p,'wallet-focus',{...focus,id:latest.id});
  assert.equal(await p.locator('#unit-verification-notice').isVisible(),false);
  assert.match(await p.locator('#wallet-handoff').textContent(),/No payment frame/);
  await p.waitForFunction(()=>window.fixture.shown.length===2);
  assert.deepEqual(await p.evaluate(()=>window.fixture.shown),[focus,{...focus,id:latest.id}]);
  for(const id of ['wallet-find','wallet-snapshot','prompt'])await onlyVisible(p,id);
  assert.deepEqual(await calls(p),baseline);
  assert.deepEqual(await snapCalls(),snapshots);
  await find.click();
  assert.deepEqual((await calls(p)).actions.at(-1),{id:latest.id,action:'find',provider:'Venmo'});
  await capture.click();await pic.waitFor();
  assert.deepEqual((await snapCalls()).at(-1),['private-tab-preview',latest.id]);
  await event(p,'wallet-status',null);
  await closed();
  // A visible control, a receipt for this document and an optional frame
  // should produce one compact handoff and no automatic action.
  const beforeReview=await calls(p);
  const merchant='payments.example.org';
  const confirmed={...handoff,id:'confirmed',tabKey:'checkout-tab',pageHost:merchant,checkout:true,status:'visible',message:'Use Find Venmo'};
  await event(p,'url','https://'+merchant+'/');
  await event(p,'unit-verification-notice',[{...offers[1],pageHost:merchant}]);
  await event(p,'wallet-status',confirmed);
  await event(p,'browser-tabs',{active:confirmed.tabKey,tabs:[]});
  assert.ok(await panel.isVisible(),'a fresh status before the tabs list still belongs to the selected tab');
  await event(p,'wallet-focus',{...focus,id:confirmed.id});
  const receipt={status:'incomplete',paymentReview:true,paymentId:confirmed.id,paymentSummary:'One-time · $15.00 + $0.60 fee · Public total $15.60.',summary:'Checkout open',continuations:[{kind:'verify',label:'Check',prompt:'Check'}]};
  await event(p,'unit-receipt',receipt);
  assert.equal(await p.locator('#unit-receipt-card').isVisible(),false);
  assert.equal(await p.locator('#messages .continuation-tray').count(),0);
  await event(p,'wallet-status',{...confirmed,status:'found',reviewable:true});
  assert.match(await p.locator('#wallet-message').textContent(),/click Venmo.*charge immediately/i);
  assert.equal(await p.locator('#wallet-summary').textContent(),receipt.paymentSummary);
  assert.doesNotMatch(await p.locator('#wallet-message').textContent(),/Find/);
  assert.equal(await find.textContent(),'Highlight');
  assert.equal(await p.locator('#frame-switch').getAttribute('aria-expanded'),'false');
  assert.equal(await p.locator('#wallet-handoff').isVisible(),false);
  for(const [width,height,assistantWidth] of [[1320,940,700],[1050,760,440],[1050,600,300]]){
   await p.setViewportSize({width,height});
   await event(p,'layout',{chatWidth:210,assistantWidth,left:210+assistantWidth});
   for(const id of ['wallet-find','wallet-snapshot','wallet-browser','frame-switch','prompt'])await onlyVisible(p,id);
   await shot(p,'review-'+assistantWidth);
   await panelShot(p,'review-'+assistantWidth);
  }
  await p.locator('#frame-switch').click();
  assert.ok(await grant.isVisible());
  assert.equal(await p.locator('#open-external').isVisible(),false);
  assert.equal(await p.locator('#unit-open-external').isVisible(),false);
  await p.locator('#frame-switch').click();
  // Checkout is on a new host. Its panel must describe the current
  // observation even though the setup page recorded a successful click.
  for(const [stage,title,dispatch='sent'] of [
   ['blocked','No checkout click'],['cancelled','Review cancelled'],['permission','Frame permission needed'],
   ['pending','Screen unverified'],['disabled','Button disabled'],['watching','Watching checkout',''],
   ['blocked','Check the result','unknown'],['','Checkout open']
  ]){
   const message='Checking the next step on this checkout.';
   await event(p,'wallet-status',{...confirmed,dispatch,stage,setupOnly:dispatch==='sent',status:'found',message});
   assert.equal(await p.locator('#wallet-title').textContent(),title);
   assert.equal(await p.locator('#wallet-message').textContent(),message);
   assert.equal(await p.locator('#wallet-merchant').textContent(),merchant);
   assert.equal(await p.locator('#wallet-summary').textContent(),'');
  }
  for(const [dispatch,title] of [['sent','Click sent'],['unknown','Check the result']]){
   const message='Check your wallet for the result.';
   await event(p,'wallet-status',{...confirmed,dispatch,status:'found',message});
   assert.equal(await p.locator('#wallet-title').textContent(),title);
   assert.equal(await p.locator('#wallet-message').textContent(),message);
  }
  await event(p,'wallet-status',{...confirmed,status:'found',popupBlocked:true,message:'A new window was blocked. Choose Open in browser.'});
  assert.equal(await find.isVisible(),false);
  assert.match(await p.locator('#wallet-message').textContent(),/Open in browser/);
  assert.match(await p.locator('#wallet-title').textContent(),/Window blocked/);
  await panelShot(p,'popup');
  const open=p.locator('#wallet-browser');
  await open.evaluate(el=>el.click());
  const denied=()=>p.evaluate(id=>window.fieldwork.walletAction({id,action:'browser'}).then(()=>false,()=>true),confirmed.id);
  assert.ok(await denied(),'no browser IPC without a trusted gesture');
  assert.deepEqual(await calls(p),beforeReview);
  await open.click();
  assert.ok(await denied(),'the trusted click cannot be replayed');
  assert.deepEqual((await calls(p)).actions.at(-1),{id:confirmed.id,action:'browser'});
  await event(p,'browser-tabs',{active:'another-tab',tabs:[]});
  assert.equal(await panel.isVisible(),false);
  assert.equal(await p.locator('#unit-verification-notice').isVisible(),false,'no stale frame permission on the new tab');
  await event(p,'wallet-status',{...confirmed,id:'other'});
  assert.equal(await p.locator('#wallet-summary').textContent(),'');
  await event(p,'unit-verification-notice',[]);
  assert.ok(await open.isVisible(),'the merchant browser option does not require a frame offer');
  await event(p,'wallet-status',{...confirmed,id:'other',popupBlocked:true,provider:'',status:'',message:'Choose Open in browser.'});
  assert.equal(await find.isVisible(),false,'no repeat click suggestion even if the merchant control disappears');
  assert.equal(await p.locator('#wallet-handoff').isVisible(),false);
  await event(p,'url','https://another.example.org/');
  assert.equal(await panel.isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log('Wallet renderer passed. Three widths, no automatic grants, matching notice ID and explicit actions only.');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
