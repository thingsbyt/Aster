'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const req=require('node:module').createRequire(require.resolve('../main.js'));
const {SiteGate}=require('../site-gate');
const {RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {runUnitAgent}=require('../unit-loop');
const {Wallet,cartFromHistory}=require('../wallet-handoff');
const url='https://www.shop.example/checkout?session=private-marker';
const cart='https://www.shop.example/cart';
const frame='https://applepay.cdn-apple.com/embed?secret=hidden-data';
const src=readFileSync(path.resolve(__dirname,'../main.js'),'utf8');
function section(start,end){
 const i=src.indexOf(start),j=src.indexOf(end,i+1);
 assert.ok(i>=0&&j>i,start);return src.slice(i,j);
}
function setup(){
 const messages=[],handlers={},events=[];
 const ctx={URL,setTimeout,clearTimeout,require:req,controller:null,visualSnapshot:null,pendingPageImage:null,
  classifyBlockedFrame:req('./unit-trap-radar').classifyBlockedFrame,
  trusted:()=>{},ipcMain:{handle:(key,fn)=>handlers[key]=fn},event:(kind,data)=>events.push({kind,data}),
  siteGate:new SiteGate({list:()=>['shop.example'],ask:async()=>false}),blockedResources:new Map(),
  trackerBlockOptionsFor:()=>({}),shield:{before:()=>null},noteBlockedTracker:()=>{},validateBrowserRequest:()=>{},
  privacyLedger:{record:()=>{}},noteBlockedResource:()=>{},noteAllowedResource:()=>{},
  browsing:{webRequest:{onBeforeRequest:cb=>ctx.before=cb}}};
 const top={url,framesInSubtree:[]};top.framesInSubtree.push(top);
 const wc={id:3,mainFrame:top,getURL:()=>top.url,isDestroyed:()=>false,isLoadingMainFrame:()=>false,
  reload:()=>messages.push('reload'),loadURL:async u=>messages.push(u),
  navigationHistory:{getActiveIndex:()=>2,getEntryAtIndex:i=>({url:i===0?cart:'https://other.example/cart'})},
  executeJavaScriptInIsolatedWorld:async(world,[{code}],gesture)=>{
   assert.equal(world,1068);assert.equal(gesture,false);
   assert.doesNotMatch(code,/private-marker|hidden-data/);return ctx.response||'visible';
  }};
 ctx.view=ctx.normalView={webContents:wc};ctx.requestTab=d=>d.webContentsId===wc.id?wc:null;
 const script=section('const blockedVerifications=new Map();','async function pageSnapshot(')+
  section("ipcMain.handle('wallet-action'","ipcMain.handle('load-message-image'")+
  section('browsing.webRequest.onBeforeRequest((details,callback)','browsingSession=browsing;')+
  '\nthis.host=checkoutWallet;this.refresh=publishPagePermissions;this.notices=verificationNoticesForUrl;this.clear=expireFrameOffers;';
 vm.runInNewContext(script,ctx);
 const last=k=>events.findLast(x=>x.kind===k)?.data;
 const request=(target=frame,resourceType='subFrame')=>new Promise(resolve=>ctx.before({webContentsId:wc.id,url:target,resourceType},resolve));
 return {ctx,wc,top,handlers,last,request,messages,events};
}
test('real request interception + permission IPC: exact merchant, exact provider, one user action, one reload',async()=>{
 const {ctx,wc,handlers,last,request,messages,events}=setup();
 ctx.refresh();
 assert.match(last('wallet-status').message,/private page alone/i);
 assert.equal(last('unit-verification-notice').length,0);
 // With just a WC id, a third-party script has no approved initiator.
 // A denied script still cannot generate an actionable frame grant.
 assert.equal((await request(frame,'script')).cancel,true);
 assert.equal(last('unit-verification-notice').length,0);
 assert.equal((await request()).cancel,true);
 const offer=last('unit-verification-notice')[0];
 assert.equal(offer.provider,'Apple Pay');assert.ok(offer.noticeId);
 assert.ok(!JSON.stringify(ctx.notices(url)).includes(offer.noticeId));
 assert.doesNotMatch(JSON.stringify(events),/private-marker|hidden-data/);
 assert.deepEqual(messages,[]);
 const grant=handlers['allow-payment-frame'];
 await assert.rejects(grant({}, {...offer,noticeId:'forged'}));
 assert.equal((await request()).cancel,true);
 assert.equal((await grant({},structuredClone(offer))).allowed,true);
 assert.deepEqual(messages,['reload']);assert.equal(last('unit-verification-notice').length,0);
 assert.equal((await request()).cancel,false);
 assert.equal(ctx.siteGate.allowed(frame),false);
 await assert.rejects(grant({},offer));
 assert.deepEqual(messages,['reload']);
 assert.equal(wc.getURL(),url);
});
test('a tracker block and a private checkout cannot manufacture a request. Renavigation invalidates a previous one',async()=>{
 const {ctx,wc,handlers,last,request}=setup();
 ctx.refresh();ctx.shield.before=()=>({cancel:true});
 assert.equal((await request()).cancel,true);
 assert.equal(last('unit-verification-notice').length,0);
 ctx.shield.before=()=>null;await request();const old=last('unit-verification-notice')[0];
 ctx.clear(wc);ctx.refresh();
 await assert.rejects(handlers['allow-payment-frame']({},old));
 assert.equal(last('unit-verification-notice').length,0);
});
test('follow-ups use actual host status and incomplete receipts without a single inference or private tool read',async()=>{
 const {ctx,last,messages,request}=setup();
 async function turn(text){
  const control=new RunControl(),events=[];
  const out=await runUnitAgent({model:'offline',endpoint:'http://127.0.0.1:8081/v1',desktopTools:true,modelContext:131072,
   history:[],control,activeSignal:control.signal,profileJson:'{}',stripImages,stripPriorPageImages,
   getViewUrl:()=>url,paymentContext:()=>'checkout',walletHandoff:x=>ctx.host.handle(x),
   saveHistory:async()=>{},event:(k,v)=>events.push({k,v}),fetchFn:()=>assert.fail('unexpected inference'),
   runLegacyTool:()=>assert.fail('unexpected read')},text);
  assert.equal(out.trace.status,'incomplete');
  assert.equal(events.findLast(x=>x.k==='unit-receipt').v.status,'incomplete');
  assert.doesNotMatch(out.answer,/private-marker|hidden-data|ready to pay/i);return out.answer;
 }
 assert.match(await turn('go to cart and click apple pay'),/highlighted.*yourself/i);
 assert.equal(last('wallet-status').canReturn,true);
 const help=await turn("why didn't the payment frame ask for my permission?");
 assert.match(help,/No Apple Pay frame permission is waiting.*does not trigger a prompt.*found an Apple Pay button.*Check the total/);
 assert.doesNotMatch(help,/Use Find/);
 assert.doesNotMatch(help,/I highlighted/);
 assert.equal(last('wallet-status').status,'found');
 ctx.response='missing';
 assert.match(await turn("then why didn't the payment frame ask for my permission when we were on the right page. this is crazy!"),/does not trigger a prompt/);
 await request('https://www.paypal.com/frame');
 assert.match(await turn('Can I use Apple Pay?'),/different provider/);
 await request();
 assert.match(await turn('Can I use Apple Pay?'),/Sites blocked/);
 assert.deepEqual(messages,[]);
});
test('Back to cart requires a human action, valid current UI ID and safe prior same-origin URL',async()=>{
 const {ctx,handlers,last,messages,wc}=setup();
 ctx.refresh();const {id}=last('wallet-status');
 await assert.rejects(handlers['wallet-action']({},{id:'stale',action:'cart'}));
 ctx.controller={};await assert.rejects(handlers['wallet-action']({},{id,action:'cart'}));ctx.controller=null;
 await handlers['wallet-action']({},{id,action:'find',provider:'Apple Pay'});assert.deepEqual(messages,[]);
 await handlers['wallet-action']({},{id:last('wallet-status').id,action:'cart'});assert.deepEqual(messages,[cart]);
 for(const target of [cart+'?token=secret',cart+'/pay','https://fraud.example/cart','http://www.shop.example/cart']){
  wc.navigationHistory.getEntryAtIndex=()=>({url:target});assert.equal(cartFromHistory(wc,url,ctx.siteGate),'');
 }
});
function browserCheckout(){
 const test=setup(),{ctx,top,handlers,messages}=test;
 ctx.activeChatId='checkout-owner';
 ctx.shell={openExternal:async address=>{messages.push(address);}};
 ctx.publicUrl=value=>{
  const clean=req('./policy').webUrl(value);
  req('./web-boundary').assertPublic(clean);
  return clean;
 };
 ctx.secretVault=new (req('./secret-vault').SecretVault)();
 top.url='https://www.shop.example/checkout?title=Special%3AGateway&currency=USD&payment_method=venmo&recurring=0&amount=15.60';
 const open=payload=>handlers['wallet-action']({},payload);
 const requestBrowser=()=>({action:'browser',id:ctx.host.page(test.wc)?.id});
 return {...test,open,requestBrowser};
}
test('external checkout uses the currently visible approved merchant only, on an explicit user handoff',async()=>{
 const {requestBrowser,open,top,ctx,messages,events}=browserCheckout();
 ctx.refresh();
 assert.deepEqual(messages,[]);
 const request=requestBrowser();
 await assert.rejects(open({...request,url:'https://other.example/'}));
 await assert.rejects(open({...request,id:'stale'}));
 ctx.controller={};await assert.rejects(open(request));ctx.controller=null;
 assert.deepEqual(messages,[]);
 const result=await open(request);
 assert.deepEqual(messages,[top.url]);
 assert.deepEqual(result,{ok:true});
 assert.doesNotMatch(JSON.stringify([events,result]),/title=|15\.60|payment_method=/);
});
test('external checkout cannot outlive the view or leak a credential, callback, private address or OS error',async()=>{
 for(const edit of [
  c=>{c.ctx.activeChatId='other';},
  c=>{c.wc.isLoadingMainFrame=()=>true;},
  c=>{c.wc.mainFrame={...c.top};},
  c=>{c.ctx.view=null;},
  c=>{c.ctx.siteGate.denied.add('shop.example');},
  c=>{c.ctx.siteGate.demoteDomainForSession('shop.example');},
  c=>{c.ctx.siteGate.setTaskScope(['elsewhere.example']);},
  c=>{c.ctx.secretVault.inspect=()=>true;},
  c=>{c.ctx.trusted=()=>{throw Error('Untrusted');};}
 ]){
  const c=browserCheckout(),request=c.requestBrowser();
  edit(c);
  await assert.rejects(c.open(request));
  assert.deepEqual(c.messages,[]);
 }
 for(const path of ['cart','checkout?session=private-marker','checkout?access_token=private-marker',
  'checkout?%74oken=private-marker','checkout?authCode=private-marker','checkout?return_url=https%3A%2F%2Fother.example',
  'checkout#token=private-marker','checkout?name=person%40example.org','checkout/confirm','checkout?next=charge',
  'checkout/53fc48af-1234-1234-1234-123456789aba','checkout?clientSecret=private-marker']){
  const c=browserCheckout();
  c.top.url='https://www.shop.example/'+path;
  await assert.rejects(c.open(c.requestBrowser()),e=>!e.message.includes('private-marker'));
  assert.deepEqual(c.messages,[],path);
 }
 const c=browserCheckout();
 c.ctx.shell.openExternal=async u=>{throw Error('OS failure: '+u);};
 await assert.rejects(c.open(c.requestBrowser()),e=>!e.message.includes('https:')&&/could not open/i.test(e.message));
});
test('a checkout popup cannot replace the merchant, leak a callback or launch the system browser',()=>{
 const {ctx,wc,messages,events,last}=browserCheckout();
 ctx.child=ctx.view;
 ctx.child.webContents.setWindowOpenHandler=fn=>{ctx.popup=fn;};
 ctx.chatId=ctx.activeChatId;
 ctx.tabWindowOpenTarget=()=>assert.fail('checkout reached ordinary popup fallback');
 // Exercise the actual tab handler with no local wallet gesture.
 const {EventEmitter}=require('node:events');
 Object.setPrototypeOf(wc,EventEmitter.prototype);EventEmitter.call(wc);
 ctx.BrowserWindow=class {constructor(){assert.fail('unexpected payment window');}};
 ctx.win={isVisible:()=>true};ctx.browsingSession={};
 vm.runInNewContext(section("const walletPopup=require('./wallet-popup').bindWalletPopup","child.webContents.on('will-navigate'"),ctx);
 for(const url of ['about:blank','https://www.shop.example/checkout?token=private-marker','https://provider.example/pay?secret=private-marker']){
  assert.equal(ctx.popup({url}).action,'deny');
 }
 assert.equal(ctx.host.page(wc).popupBlocked,true);
 assert.equal(last('wallet-status').popupBlocked,true);
 assert.match(last('wallet-status').message,/Open in browser/i);
 assert.equal(events.filter(e=>e.kind==='activity').length,1);
 assert.doesNotMatch(JSON.stringify(events),/private-marker|https:/);
 assert.deepEqual(messages,[]);
});
test('pending locator work cannot follow a switch to another tab or survive a navigation',async()=>{
 const {wc,ctx}=setup();
 let release,current=wc;
 const emitted=[];
 const h=new Wallet({gate:()=>ctx.siteGate,tab:()=>current,notices:()=>[],publish:v=>emitted.push(v),
  probe:()=>new Promise(done=>{release=done;})});
 const task=h.handle({input:'click Apple Pay',phase:'start'});
 current=null;release('visible');
 assert.match((await task).message,/tab changed/);assert.deepEqual(emitted,[]);
});
test('merchant shopping proceeds despite an unrelated embedded wallet',async()=>{
 const {ctx,top,request}=setup();
 top.url='https://www.shop.example/catalog';await request('https://www.paypal.com/frame');
 assert.equal(await ctx.host.handle({phase:'transition',input:'find me a drill, add to cart, go to Apple Pay checkout'}),null);
});

test('after a verified cart return the locator follows the cart only, never redirects',async()=>{
 for(const dest of [cart,cart+'?changed',url,'https://other.example/cart']){
  const {ctx,wc,handlers,top,last,messages}=setup();
  let probes=0;
  wc.loadURL=async u=>{messages.push(u);ctx.clear(wc);top.url=dest;};
  ctx.host.probe=async (_wc,target,{reveal})=>{probes++;assert.equal(target,'Apple Pay');assert.ok(reveal);return 'visible';};
  ctx.refresh();
  await handlers['wallet-action']({},{id:last('wallet-status').id,action:'find',provider:'Apple Pay'});
  probes=0;
  await handlers['wallet-action']({},{id:last('wallet-status').id,action:'cart'});
  assert.deepEqual(messages,[cart]);
  assert.equal(probes,dest===cart?1:0);
  if(dest===cart)assert.equal(last('wallet-status').status,'visible');
 }
});

test('no guessed wallet, and explicit requests work on unfamiliar routes without merchant selectors',async()=>{
 const {ctx,top,handlers,last}=setup();
 ctx.refresh();
 const {id,choices}=last('wallet-status');
 assert.ok(choices.length>1);
 await assert.rejects(handlers['wallet-action']({},{id,action:'find'}));
 await assert.rejects(handlers['wallet-action']({},{id,action:'find',provider:'unknown'}));
 top.url='https://www.shop.example/u/'+require('node:crypto').randomUUID();
 for(const name of choices){
  const r=await ctx.host.handle({input:'show '+name,phase:'start'});
  assert.ok(r.message.includes('highlighted the '+name));
  assert.deepEqual(last('wallet-status').choices,[name]);
 }
 assert.equal(await ctx.host.handle({input:'find a drill for pickup',phase:'start'}),null);
});
test('express checkout can stop at the cart only when its own button has been verified',async()=>{
 const {ctx,top}=setup();
 top.url=cart;
 const req={phase:'transition',input:'find a camera, add to cart and check out with Google Pay'};
 for(const s of ['missing','unavailable','disabled','multiple']){
  ctx.response=s;
  assert.equal(await ctx.host.handle(req),null);
 }
 ctx.response='visible';
 assert.match((await ctx.host.handle(req)).message,/highlighted the Google Pay/);
});

test('approved wallet frame on a cart resumes after exact reload once. Frame is not a verified button',async()=>{
 const {EventEmitter}=require('node:events');
 for(const route of ['same','redirect','abandoned','failed','subsequent']){
  const {ctx,wc,top,handlers,last,request,messages}=setup();
  Object.setPrototypeOf(wc,EventEmitter.prototype);EventEmitter.call(wc);
  top.url=cart;let ping=0;
  ctx.host.probe=async (_wc,target,o)=>{ping++;assert.equal(target,'Apple Pay');return o.reveal?'frame':'frame-below';};
  await request();
  const offer=last('unit-verification-notice')[0];
  await handlers['allow-payment-frame']({},structuredClone(offer));
  assert.deepEqual(messages,['reload']);
  if(route==='abandoned')ctx.host.leave(wc);
  if(route==='failed')wc.emit('did-fail-load',{},-7,'error',cart,true);
  if(route==='redirect')top.url=cart+'?changed';
  ctx.clear(wc);wc.emit('did-navigate',{},top.url);
  if(route==='subsequent')wc.emit('did-navigate',{},top.url);
  wc.emit('did-finish-load');wc.emit('did-finish-load');
  await new Promise(r=>setImmediate(r));
  assert.equal(ping,route==='same'?1:0,route);
  if(ping){
   const state=last('wallet-status');
   assert.equal(state.status,'frame');
   assert.match(state.message,/outlined.*frame.*cannot confirm/i);
   assert.doesNotMatch(state.message,/click the highlighted button/i);
  }
  assert.equal(wc.listenerCount('did-finish-load'),0);
  assert.deepEqual(messages,['reload']);
 }
});

test('a requested wallet suppresses unrelated provider offers, including during shopping and after task end',async()=>{
 const {ctx,last,top,request,wc,handlers,messages,events}=setup();
 top.url=cart;
 ctx.control={walletTarget:'Apple Pay'};ctx.refresh();
 for(const host of ['checkout.paypal.com','c.paypal.com','www.paypal.com']){
  assert.equal((await request('https://'+host+'/frame')).cancel,true);
  assert.equal(last('unit-verification-notice').length,0);
 }
 const other=ctx.notices(cart,true,true);
 assert.equal(other.length,3);
 assert.equal(ctx.notices(cart,true).length,0);
 assert.ok(!events.some(e=>e.kind==='activity'&&e.data.includes('PayPal')));
 await assert.rejects(handlers['allow-payment-frame']({},structuredClone(other[0])));
 assert.deepEqual(messages,[]);
 ctx.control=null;ctx.refresh();
 assert.equal(last('unit-verification-notice').length,0);
 await request();const active=last('unit-verification-notice');
 assert.equal(active.length,1);assert.equal(active[0].provider,'Apple Pay');
 ctx.control={walletTarget:'PayPal'};
 await ctx.host.handle({input:'find PayPal',phase:'start'});
 assert.equal(last('unit-verification-notice').length,3,'steering republishes the right notices without another network event');
 await assert.rejects(handlers['allow-payment-frame']({},active[0]));
 assert.equal(ctx.siteGate.paymentFrames.size,0);
 ctx.clear(wc);ctx.control=null;ctx.refresh();
 await request('https://www.paypal.com/frame');
 assert.equal(last('unit-verification-notice')[0].provider,'PayPal','navigation retires a past document preference');
});
test('late matching requests update the real wallet status without a stale negative or automatic grant',async()=>{
 const {ctx,request,last,messages,top}=setup();top.url=cart;ctx.response='missing';
 ctx.control={walletTarget:'Apple Pay'};
 const run=ctx.host.handle({phase:'finish',input:'find a drill, add to cart and get me to Apple Pay checkout'});
 await new Promise(r=>setTimeout(r,850));
 await request('https://www.paypal.com/frame');
 await request();
 const result=await run;
 assert.match(result.message,/Apple Pay requested a frame that Sites blocked/);
 assert.equal(last('unit-verification-notice').length,1);
 assert.equal(last('unit-verification-notice')[0].provider,'Apple Pay');
 assert.deepEqual(messages,[]);
 // A different document may request a frame even after all probes finished.
 ctx.clear(ctx.view.webContents);ctx.refresh();
 const text=await ctx.host.handle({phase:'blocked',input:'show Apple Pay'});
 assert.doesNotMatch(text.message,/No Apple Pay frame is waiting/);
 assert.match(text.message,/arrives later/);
 ctx.control=null;ctx.refresh();
 await request();
 assert.match(last('wallet-status').message,/Apple Pay requested a frame/);
 assert.equal(last('unit-verification-notice').length,1);
 assert.deepEqual(messages,[]);
});
test('a grouped approval validates every selected notice first and reloads only once, even when other origins exist',async()=>{
 const {ctx,wc,last,request,handlers,messages,top}=setup();top.url=cart;
 const {EventEmitter}=require('node:events');Object.setPrototypeOf(wc,EventEmitter.prototype);EventEmitter.call(wc);
 const grant=payload=>handlers['allow-payment-frame']({},structuredClone(payload));
 await request('https://checkout.paypal.com/frame');
 await request('https://c.paypal.com/frame');
 await request('https://www.paypal.com/frame');
 await request();
 const [a,b,c,other]=last('unit-verification-notice');
 for(const additional of [[{...b,tabId:b.tabId+1}],[{...b,noticeId:'expired'}],[other],[a],['forged'],null]){
  await assert.rejects(grant({...a,additional}));
  assert.equal(ctx.siteGate.paymentFrames.size,0);
  assert.deepEqual(messages,[]);
 }
 const reply=await grant({...a,additional:[c]});
 assert.equal(reply.allowed,true);assert.deepEqual(reply.domains,[a.domain,c.domain]);
 assert.equal(ctx.siteGate.paymentFrames.size,2);
 for(const i of [a,b,c,other]){
  assert.equal(ctx.siteGate.isPaymentFrameAllowed('https://'+i.domain+'/',cart),[a,c].includes(i));
  assert.equal(ctx.siteGate.isPaymentFrameAllowed('https://child.'+i.domain+'/',cart),false);
  assert.equal(ctx.siteGate.isPaymentFrameAllowed('https://'+i.domain+'/','https://shop.example/cart'),false);
 }
 assert.deepEqual(messages,['reload']);
 await assert.rejects(grant({...a,additional:[c]}));
 assert.deepEqual(messages,['reload']);
 ctx.clear(wc);wc.emit('did-navigate',{},cart);ctx.refresh();
 await request();assert.equal(last('unit-verification-notice').length,0);
 await request('https://c.paypal.com/frame');
 assert.equal(last('unit-verification-notice').length,1);
 wc.emit('did-finish-load');await new Promise(r=>setImmediate(r));
 assert.equal(last('wallet-status').provider,'PayPal');
 assert.deepEqual(messages,['reload']);
});

test('a verified cart allows late express handoff only for the explicitly requested wallet',async()=>{
 const input='Find a good drill for pickup, add to cart and get me to Apple Pay checkout.';
 const req={input,phase:'cart-ready'};
 const {ctx,top,last,request,messages}=setup();let calls=0;
 ctx.control={walletTarget:'Apple Pay'};
 ctx.host.probe=async (_wc,name)=>{assert.equal(name,'Apple Pay');return ++calls<3?'missing':'visible';};
 assert.equal(await ctx.host.handle(req),null,'checkout is not a cart');
 top.url='https://www.shop.example/catalog';
 assert.equal(await ctx.host.handle(req),null);
 top.url=cart;
 assert.equal(await ctx.host.handle({...req,input:'Find a product and add to cart'}),null);
 assert.equal(calls,0);
 await request('https://www.paypal.com/frame');
 assert.match((await ctx.host.handle(req)).message,/highlighted the Apple Pay/);
 assert.equal(calls,3);assert.deepEqual(messages,[]);
 ctx.clear(ctx.view.webContents);ctx.refresh();
 ctx.host.probe=async()=> 'missing';
 await request('https://www.paypal.com/frame');
 assert.equal(await ctx.host.handle(req),null,'PayPal cannot prevent continuing regular checkout');
 assert.equal(last('unit-verification-notice').length,0);
 const work=ctx.host.handle(req);
 await new Promise(r=>setTimeout(r,350));await request();
 assert.match((await work).message,/Apple Pay requested a frame that Sites blocked/);
 assert.equal(last('unit-verification-notice')[0].provider,'Apple Pay');
 assert.deepEqual(messages,[]);
});
test('a stale cart-ready inspection cannot authorize a new document',async()=>{
 const {ctx,top,request,messages}=setup();top.url=cart;
 ctx.host.probe=async()=>{ctx.clear(ctx.view.webContents);return 'visible';};
 const result=await ctx.host.handle({phase:'cart-ready',input:'add to cart and go to Apple Pay checkout'});
 assert.match(result.message,/cart changed/);
 assert.deepEqual(messages,[]);
});
test('a processor request keeps its own identity and rechecks the original wallet on an approved reload',async()=>{
 const {ctx,top,handlers,last,request,wc,messages,events}=setup();
 const {EventEmitter}=require('node:events');
 Object.setPrototypeOf(wc,EventEmitter.prototype);EventEmitter.call(wc);
 top.url='https://www.shop.example/form?case=private-marker';
 ctx.control={walletTarget:'Venmo'};ctx.response='missing';
 const target='https://c.paypal.com/frame?private=hidden-data';
 assert.equal((await request(target)).cancel,true);
 await request(frame);
 const pending=last('unit-verification-notice');
 assert.equal(pending.map(x=>x.provider).join(','),'PayPal');
 const outcome=await ctx.host.handle({input:'go click venmo',phase:'start'});
 assert.match(outcome.message,/blocked PayPal frame/);
 assert.match(outcome.message,/does not establish/);
 assert.doesNotMatch(outcome.message,/highlighted|inside that frame|Venmo requested/);
 assert.deepEqual(messages,[]);
 const [offer]=pending;
 await assert.rejects(handlers['allow-payment-frame']({},{...offer,provider:'Venmo'}));
 assert.equal(ctx.siteGate.paymentFrames.size,0);
 const seen=[];ctx.host.probe=async(_,name,o)=>{seen.push([name,o.reveal]);return 'review'};
 await handlers['allow-payment-frame']({},structuredClone(offer));ctx.control=null;
 assert.equal(ctx.siteGate.isPaymentFrameAllowed(target,top.url),true);
 assert.equal(ctx.siteGate.isPaymentFrameAllowed('https://other.paypal.com/frame',top.url),false);
 assert.equal(ctx.siteGate.isPaymentFrameAllowed('https://venmo.com/frame',top.url),false);
 assert.deepEqual(messages,['reload']);
 ctx.clear(wc);wc.emit('did-navigate',{},top.url);wc.emit('did-finish-load');wc.emit('did-finish-load');
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(seen,[['Venmo',true]]);
 assert.equal(last('wallet-status').status,'review');
 assert.equal(last('wallet-status').provider,'Venmo');
 assert.match(last('wallet-status').message,/may submit/);
 assert.doesNotMatch(JSON.stringify(events),/private-marker|hidden-data/);
});
test('a screen request rechecks the checkout without a reveal or capture and ignores ordinary pages',async()=>{
 const {ctx,wc,top,last,messages}=setup(),checks=[];
 ctx.host.probe=async(_,provider,{reveal})=>{checks.push([provider,reveal]);return 'review'};
 wc.capturePage=()=>assert.fail('no automatic screenshot');
 const req={input:'take a screenshot of the tab you are on',phase:'inspect'};
 top.url='https://www.shop.example/article';
 assert.equal(await ctx.host.handle(req),null);
 top.url=url;
 await ctx.host.handle({input:'go click venmo',phase:'start'});
 const view=await ctx.host.handle(req);
 assert.match(view.message,/Venmo payment control.*View snapshot/);
 assert.equal(last('wallet-status').status,'review-found');
 assert.deepEqual(checks,[['Venmo',true],['Venmo',false]]);
 assert.deepEqual(messages,[]);
});
test('a processor cannot prove a wallet option exists',async()=>{
 const {ctx,top,wc,last}=setup();
 top.url='https://www.shop.example/form';
 top.framesInSubtree.push({url:'https://assets.braintreegateway.com/hosted-fields'});
 const p=ctx.host.page(wc);
 p.provider='Venmo';p.status='missing';p.requested=true;ctx.host.refresh();
 const result=last('wallet-status');
 assert.match(result.message,/Braintree frame is loaded/);
 assert.match(result.message,/cannot confirm a Venmo button/);
 assert.doesNotMatch(result.message,/Venmo frame|Venmo button is inside/);
});
if(process.env.ASTER_WALLET_BROWSER==='1')test('replay through Unit, desktop handoff and an isolated merchant document',{timeout:60000},async()=>{
 const {chromium}=require('playwright'),browser=await chromium.launch({executablePath:process.env.CHROME,headless:true});
 try{
  const {ctx,top,wc,last,messages,events}=setup();
  top.url='https://www.shop.example/hosted?session=private-marker';
  const pg=await browser.newPage({viewport:{width:860,height:560}});
  const html='<!doctype html><body><form><input type="number" value="15"><button type="button">Donate with Venmo</button></form><iframe src="https://c.paypal.com/processor"></iframe><script>window.activations=0;document.onclick=()=>activations++</script></body>';
  await pg.route('**/*',r=>r.fulfill({contentType:'text/html',body:r.request().url()===top.url?html:'<body>PRIVATE_FRAME_SENTINEL</body>'}));
  await pg.goto(top.url);
  top.frames=[{origin:'https://c.paypal.com',url:'https://c.paypal.com/processor'}];
  top.framesInSubtree=[top,...top.frames];
  const session=await pg.context().newCDPSession(pg);
  const {frameTree}=await session.send('Page.getFrameTree');
  const {executionContextId:contextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'isolated-merchant-review'});
  let probes=0;
  wc.capturePage=()=>assert.fail('unexpected capture');
  wc.executeJavaScriptInIsolatedWorld=async (world,[{code}],gesture)=>{
   assert.equal(world,1068);assert.equal(gesture,false);probes++;
   const r=await session.send('Runtime.evaluate',{contextId,expression:code,returnByValue:true,userGesture:false});
   assert.ok(!r.exceptionDetails);return r.result.value;
  };
  for(const s of ['can you actually do venmo?','alright. click venmo please','go click venmo','try clicking venmo again','dude. look at the screen. jeez',"take a screenshot of the tab you're on"]){
   const start=probes,control=new RunControl();
   const api=require('../wallet-intent'),w=api.intent(s);
   ctx.control=control;control.walletTarget=w.mode?w.provider||null:api.screenRequest(s)?null:'';
   const no=()=>assert.fail('unexpected agent or tool request');
   const out=await runUnitAgent({model:'offline',endpoint:'http://127.0.0.1:8081/v1',desktopTools:true,modelContext:131072,history:[],control,activeSignal:control.signal,
    profileJson:'{}',stripImages,stripPriorPageImages,getViewUrl:()=>top.url,paymentContext:()=>'embedded',walletHandoff:req=>ctx.host.handle(req),
    saveHistory:async()=>{},event:(kind,data)=>events.push({kind,data}),fetchFn:no,runLegacyTool:no,askUser:no},s);
   assert.equal(out.trace.status,'incomplete',s);assert.ok(probes>start,s);
   assert.equal(last('wallet-status').provider,'Venmo');
   assert.match(out.answer,api.screenRequest(s)?/View snapshot/:/outlined a Venmo payment control/);
  }
  assert.equal(await pg.evaluate(()=>window.activations),0);
  assert.deepEqual(messages,[]);
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE_FRAME_SENTINEL|hidden-data|data:image/);
 }finally{await browser.close()}
});

const setupGoal="Donate to our library. 15 bucks one time. Include the extra pennies to cover their charges. Venmo if possible.";
const panelGoal='Open the Payment frames panel / wallet check to route the Venmo approval';
test('preparation is a multi-step task, even with a tentative wallet preference',async()=>{
 const {intent,preparation}=require('../wallet-intent');
 for(const input of [setupGoal,'Please contribute $40 to the fund via PayPal if available.',
  'Set up a donation and take me to payment review with Apple Pay. Do not finalize.',
  'Take me to the Venmo payment page. I will authorize it.']){
   assert.ok(preparation(input),input);assert.equal(intent(input).mode,'task',input);
 }
 for(const input of ['Where can I donate with Venmo?', 'Is Google Pay possible?',
  'Do not donate using PayPal.', 'Can I make a donation with Apple Pay?', 'Why is Venmo unavailable?'])
   assert.notEqual(intent(input).mode,'task',input);
 const {ctx,top,events}=setup();
 top.url='https://www.shop.example/contribute?version=1';
 const reply=await ctx.host.handle({input:setupGoal,phase:'transition'});
 assert.equal(reply.inspectPublic,true);assert.ok(!reply.message);
 assert.equal(events.some(e=>e.kind==='wallet-focus'),false);
});
test('a payment subdomain and an opaque path trigger current host checks, never approval by proxy',async()=>{
 const {ctx,wc,top,events,handlers,messages}=setup();
 ctx.activeChatId='real-chat';
 ctx.siteGate=new SiteGate({list:()=>['payments.shop.example'],ask:async()=>false});
 top.url='https://payments.shop.example/opaque?session=private-marker';
 ctx.response='review';
 let ack=false;
 ctx.event=(kind,data)=>{
  events.push({kind,data});
  if(kind==='wallet-focus'){
   assert.equal(handlers['wallet-panel-shown']({},{...data,tabId:77}),false);
   assert.equal(handlers['wallet-panel-shown']({},{...data,chatId:'other'}),false);
   assert.equal(handlers['wallet-panel-shown']({},{...data,id:'prior'}),false);
   ack=handlers['wallet-panel-shown']({},data);
   assert.equal(handlers['wallet-panel-shown']({},data),false);
  }
 };
 const row=await ctx.host.handle({input:panelGoal,phase:'start'});
 assert.ok(ack);assert.ok(row.focusShown);assert.equal(row.checkout,true);
 assert.equal(row.provider,'Venmo');assert.equal(row.reachedWallet,true);assert.equal(row.status,'review');
 assert.match(row.message,/opened Wallet check/);assert.match(row.message,/may submit/);
 assert.equal(events.at(-1).kind,'wallet-focus');assert.equal(events.at(-1).data.tabId,wc.id);
 assert.deepEqual(messages,[]);assert.doesNotMatch(JSON.stringify(events),/private-marker/);
});
test('panel focus is revoked if the merchant document changes before acknowledgement',async()=>{
 const {ctx,top,wc,handlers}=setup();
 ctx.activeChatId='one';
 ctx.event=(kind,data)=>{
  if(kind!=='wallet-focus')return;
  ctx.clear(wc);top.url='https://www.shop.example/elsewhere';
  assert.equal(handlers['wallet-panel-shown']({},data),false);
 };
 const reply=await ctx.host.handle({input:panelGoal,phase:'start'});
 assert.match(reply.message,/tab changed/i);
 assert.ok(!reply.focusShown&&!reply.reachedWallet);
});

// Integration fixture. Everything is served by the test in an offline browser.
// The decisions are scripted so a change of model cannot hide a routing regression.
if(process.env.ASTER_WALLET_BROWSER==='1')test('a public form gets a visual and a fee calculation, then stops before the merchant wallet',{timeout:60000},async()=>{
 const {chromium}=require('playwright'),browser=await chromium.launch({executablePath:process.env.CHROME,headless:true});
 try{
  const {ctx,top,wc,events,handlers,messages,request,last}=setup(),control=new RunControl();
  const {EventEmitter}=require('node:events');
  Object.setPrototypeOf(wc,EventEmitter.prototype);EventEmitter.call(wc);
  ctx.activeChatId='fixture';ctx.control=control;control.walletTarget='Venmo';
  ctx.siteGate=new SiteGate({list:()=>['shop.example','payments.shop.example'],ask:async()=>false});
  const entry='https://www.shop.example/give',destination='https://payments.shop.example/flow';
  const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:900,height:620}});
  const page=await context.newPage();
  const observed=[],calls=[],snapshots=[],tools=[];
  const html='<!doctype html><body><h2>Support our library</h2><b>Once</b><input type=number aria-label="Other" id=amount><button id=cover>Cover fees</button><button id=method>Venmo</button><output id=total></output><script>'+
    'let n=0,fee=0;amount.onchange=()=>{n=Number(amount.value);total.textContent=n};'+
    'cover.onclick=()=>{fee=n*.04;total.textContent=(n+fee).toFixed(2)};'+
    'window.activations=0;method.onclick=()=>{window.activations++};</script>';
  const privatePage='<!doctype html><body>PRIVATE_CHECKOUT_SENTINEL<button id=last>Donate with Venmo</button><script>window.authorized=0;last.onclick=()=>window.authorized++</script>';
  await page.route('**/*',route=>{
   const u=route.request().url();observed.push(u);
   if(u!==entry&&u!==destination)return route.abort();
   return route.fulfill({contentType:'text/html',body:u===entry?html:privatePage});
  });
  top.url='https://www.shop.example/';
  const session=await context.newCDPSession(page);
  let id,pending;
  async function sync(){
   top.url=page.url();ctx.clear(wc);
   const {frameTree}=await session.send('Page.getFrameTree');
   id=(await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'private-check-host'})).executionContextId;
  }
  wc.insertText=t=>page.keyboard.insertText(t);
  wc.executeJavaScriptInIsolatedWorld=async(world,[{code}],gesture)=>{
   assert.equal(gesture,false);
   const r=await session.send('Runtime.evaluate',{contextId:id,expression:code,returnByValue:true,userGesture:false});
   assert.ok(!r.exceptionDetails);return r.result.value;
  };
  ctx.event=(kind,data)=>{
   events.push({kind,data});
   if(kind==='wallet-focus')handlers['wallet-panel-shown']({},data);
  };
  const scripted=[{action:'open_site',url:entry},{action:'fill_field',text:'15',number:1},
    {action:'click_control',expected_label:'Cover fees',number:1},{action:'click_control',expected_label:'Venmo',number:2}];
  const deps={model:'offline',endpoint:'http://127.0.0.1:8081/v1',desktopTools:true,modelContext:131072,
   history:[],control,activeSignal:control.signal,profileJson:'{}',stripImages,stripPriorPageImages,
   getViewUrl:()=>top.url,cartTab:()=>wc,maxSteps:8,needsControlRead:()=>false,
   paymentContext:()=>req('./payment-handoff').currentPaymentContext(top.url,top),
   walletHandoff:o=>ctx.host.handle(o),saveHistory:async()=>{},event:ctx.event,
   observeControlMiss:async target=>{
    assert.equal(target,entry);
    const data='data:image/png;base64,'+(await page.screenshot({type:'png'})).toString('base64');
    snapshots.push(data);pending={data,url:entry,automatic:true};
    return {width:900,height:620,visibleControls:[]};
   },takePendingPageImage:()=>{const value=pending;pending=null;return value;},
   fetchFn:async(_url,init)=>{
    calls.push(JSON.parse(init.body));
    const args=scripted.shift();assert.ok(args,'no inference on the payment page');
    return Response.json({role:'assistant',content:'',tool_calls:[{id:'n'+calls.length,type:'function',function:{name:'browse',arguments:JSON.stringify(args)}}]});
   },readCompletion:async r=>r.json(),
   runLegacyTool:async(name,args)=>{
    tools.push(name);
    if(name==='open_site'){await page.goto(entry);await sync();}
    else if(name==='fill_field'){
     await page.focus('#amount');
     const fieldReadback=await req('./field-submit').insertField(wc,{field:{index:0,label:'Other'},url:entry,
      collectFieldsExpr:'function collectFields(){return [document.querySelector("#amount")]}',text:args.text,
      current:()=>page.url()===entry,search:false});
     assert.equal(fieldReadback,'matched');
     assert.equal(await page.textContent('#total'),'15');
    }else if(name==='click_control'&&args.number===1){
     await page.click('#cover');assert.equal(await page.textContent('#total'),'15.60');
    }else if(name==='click_control'&&args.number===2){
     const risk=await page.locator('#method').evaluate(req('./payment-risk').financialAction);
     assert.equal(risk,'review');
     throw Object.assign(Error('Payment controls require manual interaction.'),{controlRefusal:'protected'});
    }else assert.fail(name);
    return JSON.stringify({url:top.url,title:'Support',text:await page.textContent('output'),
     controls:[{number:1,text:'Cover fees',label:'Cover fees'},{number:2,text:'Venmo',label:'Venmo'}],control_scope:{kind:'page'}});
   }};
  const out=await runUnitAgent(deps,setupGoal);
  assert.deepEqual(tools,['open_site','fill_field','click_control','click_control']);
  assert.equal(snapshots.length,1);assert.ok(JSON.stringify(calls[1]).includes(snapshots[0]));
  assert.deepEqual(observed,[entry]);
  assert.equal(page.url(),entry);
  assert.equal(await page.evaluate(()=>window.activations),0);
  assert.equal(out.trace.status,'incomplete');
  assert.match(out.answer,/Venmo/);
  // Simulate the user independently arriving at the private checkout.
  await page.goto(destination);await sync();
  const located=await ctx.host.handle({input:'Find the Venmo button',phase:'start'});
  assert.match(located.message,/outlined a Venmo payment control/);
  assert.ok(events.some(x=>x.kind==='wallet-focus'));
  assert.doesNotMatch(JSON.stringify([out,calls,events,messages]),/PRIVATE_CHECKOUT_SENTINEL/);
  const firstId=last('wallet-status').id;
  ctx.control=null;
  assert.equal((await request('https://c.paypal.com/processor')).cancel,true);
  const [offer]=last('unit-verification-notice');
  assert.equal(offer.provider,'PayPal');
  await handlers['allow-payment-frame']({},structuredClone(offer));
  assert.deepEqual(messages,['reload']);
  await page.reload();await sync();
  wc.emit('did-navigate',{},top.url);wc.emit('did-finish-load');
  const followup='alright dude. you gonna click it or what?',next=new RunControl();
  ctx.control=next;Object.assign(next,ctx.host.plan(followup));
  assert.equal(next.walletContinuation,true);
  const responses=calls.length;
  const second=await runUnitAgent({...deps,history:out.history,control:next,activeSignal:next.signal},followup);
  assert.equal(second.trace.status,'incomplete');
  assert.match(second.answer,/Venmo payment control.*may submit/i);
  assert.equal(last('unit-receipt').paymentReview,true);
  assert.equal(last('unit-receipt').paymentId,last('wallet-status').id);
  assert.notEqual(last('unit-receipt').paymentId,firstId);
  assert.equal(calls.length,responses);
  assert.deepEqual(observed,[entry,destination,destination]);
  assert.equal(snapshots.length,1);
  assert.equal(await page.evaluate(()=>window.authorized),0);
  assert.doesNotMatch(JSON.stringify([second,calls,events,messages]),/PRIVATE_CHECKOUT_SENTINEL/);
  const direct=()=>ctx.host.handle({input:'Go to checkout.',phase:'transition'});
  assert.notEqual((await direct()).checkoutVisible,true);
  await page.evaluate(()=>document.body.insertAdjacentHTML('afterbegin','<h1>Secure checkout</h1>'));
  assert.equal((await direct()).checkoutVisible,true);
  await page.evaluate(()=>document.querySelector('h1').hidden=true);
  assert.notEqual((await direct()).checkoutVisible,true);
  assert.equal(await page.evaluate(()=>window.authorized),0);
 }finally{await browser.close()}
});

// Opt-in live local model. Network for the browser is fully stubbed. Only
// explicitly listed, reversible controls exist on the public test surface.
if(['1','page'].includes(process.env.ASTER_LOCAL_CHECKOUT))test('local model leaves a prepared wallet control for manual use',{timeout:265000},async()=>{
 const {chromium}=require('playwright'),{UnitControlSession}=req('./unit-control-surface');
 const {readCompletion}=req('./stream'),{allowedToObserve}=req('./unit-visual-recovery');
 const guard=req('./defender-boundary').boundary(new (req('./secret-vault').SecretVault)());
 const endpoint='http://127.0.0.1:8081/v1',signal=AbortSignal.timeout(240000);
 const list=await fetch(endpoint+'/models',{signal,redirect:'error'});
 const model=(await list.json()).data[0].id;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const {ctx,top,wc,handlers}=setup(),control=new RunControl(),tab={webContents:wc};
  ctx.activeChatId='test';ctx.control=control;control.walletTarget='Venmo';
  const navigationOnly=process.env.ASTER_LOCAL_CHECKOUT==='page';
  const origin='https://shop.example/',review='https://payments.shop.example/review';
  ctx.siteGate=new SiteGate({list:()=>['shop.example','payments.shop.example'],ask:async()=>false});
  const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:920,height:600}});
  const p=await context.newPage(),cdp=await context.newCDPSession(p);
  const html='<!doctype html><title>Library donations</title><style>body{padding:35px;font:22px Arial}button{font:22px Arial;margin:5px;padding:10px}#state{padding:12px 0}</style>'+
   '<h1>Support the library</h1><label><input type=radio name=frequency checked>One-time gift</label><p></p><button id=ten>$10</button><button id=fifteen>$15</button><button id=twenty>$20</button>'+
   '<p><button id=fees>Cover processing fees</button></p><div id=state>Select an amount to continue</div>'+
   '<button id=next disabled>Continue to Venmo</button><script>let gift=0,cover=false;function set(n){gift=n;state.textContent="Gift $"+n+" / fees "+(cover?"included":"not included")+" / total $"+(n*(cover?1.04:1)).toFixed(2);next.disabled=!n}'+
   'ten.onclick=()=>set(10);fifteen.onclick=()=>set(15);twenty.onclick=()=>set(20);fees.onclick=()=>{cover=!cover;set(gift)};'+
   'next.onclick=()=>{location.href="'+review+'"};'+(navigationOnly?'cover=true;set(15);':'')+'</script>';
  const privatePage='<!doctype html><h1>PRIVATE_PAGE_MARKER</h1><button onclick="window.attempts++">Donate with Venmo</button><script>window.attempts=0;</script>';
  const routes=[],tools=[],choices=[],seen=[];
  let world,pending,shots=0,images=0,requests=0,panel=false;
  ctx.event=(type,data)=>{if(type==='wallet-focus'){panel=true;handlers['wallet-panel-shown']({},data)}};
  await p.route('**/*',r=>{
   const u=r.request().url();routes.push(u);
   if(![origin,review].includes(u))return r.abort();
   return r.fulfill({contentType:'text/html',body:u===origin?html:privatePage});
  });
  async function sync(){
   if(top.url===p.url()&&world)return;
   top.url=p.url();ctx.clear(wc);
   const id=(await cdp.send('Page.getFrameTree')).frameTree.frame.id;
   world=(await cdp.send('Page.createIsolatedWorld',{frameId:id,worldName:'host'})).executionContextId;
  }
  wc.executeJavaScriptInIsolatedWorld=async(_w,[{code}],gesture=false)=>{
   assert.equal(gesture,false);
   const result=await cdp.send('Runtime.evaluate',{expression:code,contextId:world,userGesture:false,returnByValue:true,awaitPromise:true});
   if(result.exceptionDetails)throw Error('Isolated control check failed.');
   return result.result?.value;
  };
  const unit=new UnitControlSession({current:()=>!signal.aborted,location:()=>({view:tab,wc,url:top.url,preview:false}),
   destinations:(_p,targets)=>{assert.ok(targets.every(u=>u===origin||u===review))},
   domains:()=>[],review:async label=>{choices.push(label);return top.url===origin&&['$10','$15','$20','Cover processing fees'].includes(label)}});
  const read=async()=>{
   await sync();
   if(top.url===review)return JSON.stringify({url:top.url,text:'Protected checkout',controls:[]});
   const result=await unit.read(0);seen.push(result.text||'');return JSON.stringify(result);
  };
  top.url='about:blank';
  const snap=async url=>{
   assert.equal(url,origin);assert.equal(p.url(),origin);assert.ok(await allowedToObserve(wc));
   const data='data:image/png;base64,'+(await p.screenshot()).toString('base64');
   assert.equal(p.url(),origin);shots++;pending={url,automatic:true,data};
   return {width:920,height:600,visibleControls:[]};
  };
  const result=await runUnitAgent({model,endpoint,desktopTools:true,modelContext:65536,outputTokens:1024,thinking:'none',
   control,activeSignal:control.signal,history:[],profileJson:'{}',maxSteps:10,stripImages,stripPriorPageImages,
   saveHistory:async h=>assert.doesNotMatch(JSON.stringify(h),/data:image|PRIVATE_PAGE_MARKER/),guardGenerated:guard.check,
   getViewUrl:()=>top.url,cartTab:()=>wc,needsControlRead:()=>!unit.reading,
   paymentContext:()=>req('./payment-handoff').currentPaymentContext(top.url,top),
   walletHandoff:o=>ctx.host.handle(o),observeControlMiss:snap,
   takePendingPageImage:()=>{const s=pending;pending=null;return s},event:()=>{},
   fetchFn:async(u,init)=>{
    assert.equal(u,endpoint+'/chat/completions');assert.notEqual(p.url(),review);
    guard.beforeModel(u,init);assert.ok(!init.body.includes('PRIVATE_PAGE_MARKER'));
    images+=(init.body.match(/data:image\/png;base64,/g)||[]).length;requests++;
    return fetch(u,{...init,signal:AbortSignal.any([signal,init.signal]),redirect:'error'});
   },readCompletion,
   runLegacyTool:async(name,args)=>{
    assert.notEqual(p.url(),review);
    tools.push(name);console.log('Local action',name,JSON.stringify(args).slice(0,130));
    if(name==='list_approved_domains')return JSON.stringify(['shop.example','payments.shop.example']);
    if(name==='open_site'){
     const address=args.url||args.domain;
     assert.equal(new URL(/^https:\/\//.test(address)?address:'https://'+address).href,origin);
     await p.goto(origin);await sync();return read();
    }
    if(name==='read_page')return read();
    if(name==='view_page'){const shot=await snap(top.url);pending.automatic=false;return JSON.stringify(shot)}
    if(name==='click_control'){const r=await unit.click(args,read);await sync();return r}
    throw Error('Only use the public page controls for this offline check.');
   }},navigationOnly?"Open "+origin+" and take me to the Venmo payment review page. I will authorize it myself.":"Open "+origin+" and set up a one-time $15 donation. Cover the processing fees. Take me to the Venmo payment review page. I will authorize it myself.");
  console.log({model,tools,choices,shots,images,requests,panel,atReview:p.url()===review,total:seen.some(t=>t.includes('15.60')),status:result.trace.status,reply:result.answer.slice(0,250)});
  assert.ok(shots>=1&&images>=1);assert.equal(p.url(),origin);assert.ok(panel);
  assert.ok(seen.at(-1).includes('15.60'));
  assert.equal(result.trace.status,'incomplete');
  assert.deepEqual(routes,[origin]);assert.match(result.answer,/Venmo/);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_PAGE_MARKER|data:image/);
 }finally{await browser.close()}
});

test('manual handoff survives SPA routes, tab and owner changes until a new document commits',async()=>{
 const {ctx,wc,top}=setup();
 ctx.activeChatId='one';top.url='https://www.shop.example/offer';
 const state=await ctx.host.handle({input:'open Lake Pay',phase:'start'});
 assert.equal(state.status,'visible');
 assert.equal(ctx.host.manualOnly(wc),true);
 assert.equal(ctx.host.manualOnly({}),false);
 await assert.rejects(ctx.host.action({id:state.paymentId,action:'launch'}),/Unknown wallet action/);
 ctx.host.leave(wc);ctx.activeChatId='two';top.url+='?step=2';ctx.clear(wc);
 assert.equal(ctx.host.manualOnly(wc),true);
 ctx.host.documentChanged(wc);
 assert.equal(ctx.host.manualOnly(wc),false);
});
