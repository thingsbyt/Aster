'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {PaymentSession,paymentRequest}=require('../payment-session');
const {SessionSettings}=require('../session-settings');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const live=()=>true;
const click={provider:'Apple Pay',host:'checkout.example.test'};
test('only a trusted, focused Session checkbox can turn on access without a dialog',async()=>{
 const main=read('main.js');
 const source=main.slice(main.indexOf("ipcMain.handle('enable-payment-session'"),main.indexOf("ipcMain.handle('revoke-payment-session'"));
 const session=new PaymentSession({prompt:async()=>assert.fail('no payment dialog expected')});
 let readOnly=false,focus=true,shown=true,contentFocus=true,handle;
 const sender={isFocused:()=>contentFocus};
 Function('ipcMain','trusted','win','sessionSettings','event','paymentSession','sessionSnapshot',source)(
   {handle:(key,fn)=>{assert.equal(key,'enable-payment-session');handle=fn;}},
   e=>{if(e.sender!==sender)throw Error('untrusted');},
   {isFocused:()=>focus,isVisible:()=>shown},{get:()=>({readOnlyBrowsing:readOnly})},()=>{},
   session,()=>({paymentSession:session.active}));
 await assert.rejects(handle({sender:{}}),/untrusted/);
 for(const state of [[true,true,true,true],[false,false,true,true],[false,true,false,true],[false,true,true,false]]){
  [readOnly,focus,shown,contentFocus]=state;
  await assert.rejects(handle({sender}));
  assert.equal(session.active,false);
 }
 readOnly=false;focus=shown=contentFocus=true;
 assert.equal((await handle({sender})).paymentSession,true);
 const flow=session.flow({current:live});
 assert.equal(await flow.begin('Venmo'),true);
 assert.equal(await flow.confirm(click,()=>assert.fail()),true);
 session.revoke();assert.equal(flow.current(),false);assert.equal(session.active,false);
 assert.equal(flow.signal.aborted,true);
 assert.equal(session.flow({current:live}).signal.aborted,false);
});
test('a session toggle cannot supersede a pending manual decision',async()=>{
 let finish;
 const s=new PaymentSession({prompt:()=>new Promise(r=>{finish=r;})});
 const task=s.flow({current:live}).begin('checkout');
 assert.equal(s.enable(),false);assert.equal(s.active,false);
 finish(1);assert.equal(await task,true);assert.equal(s.active,false);
 assert.equal(s.enable(),true);assert.equal(s.active,true);
});

test('session sign-off is native only and a grant follows tasks, never an app restart',async()=>{
 let dialogs=0;
 const options={prompt:async spec=>{
  dialogs++;
  assert.equal(spec.defaultId,0);assert.equal(spec.cancelId,0);
  assert.deepEqual(spec.buttons,['Cancel','Ask each time','Allow for session']);
  for(const word of ['Adyen','Apple Pay','PayPal','charge','phone','Session'])assert.ok(spec.detail.includes(word));
  return 2;
 }};
 const session=new PaymentSession(options);
 for(const provider of ['Venmo','Apple Pay','Google Pay']){
  const task=session.flow({current:live});
  assert.ok(await task.begin(provider));
  for(const step of [{},{kind:'gateway'},{kind:'choice',cents:1247},{kind:'named',branded:true,label:'continue'}])
   assert.ok(await task.confirm({...click,provider,...step},()=>assert.fail('extra prompt')));
 }
 assert.equal(dialogs,1);
 assert.equal(new PaymentSession(options).active,false);
 assert.equal(JSON.stringify(session).includes('session'),false);
 assert.throws(()=>new SessionSettings().update({paymentSession:true}),/forbidden/);
 assert.match(read('preload.js'),/navigator\.userActivation/);
 assert.doesNotMatch(read('preload.js'),/allow-payment-session/);
});
test('cancel, failure and ask each time leave no standing approval',async()=>{
 for(const choice of [0,3,undefined,true,'2',-1]){
  const s=new PaymentSession({prompt:async()=>choice});
  assert.equal(await s.flow({current:live}).begin('Apple Pay'),false);
  assert.equal(s.active,false);
 }
 let count=0,reviews=0;
 const s=new PaymentSession({prompt:async()=>{count++;return 1;}});
 for(let i=0;i<2;i++){
  const flow=s.flow({current:live});
  assert.equal(await flow.begin('Venmo'),true);
  assert.equal(await flow.confirm(click,async()=>{reviews++;return true;}),true);
 }
 assert.equal(s.active,false);assert.equal(count,1);assert.equal(reviews,2);
 const broken=new PaymentSession({prompt:async()=>2,changed:()=>{throw Error('window gone');}});
 assert.equal(await broken.flow({current:live}).begin('Apple Pay'),false);
 assert.equal(broken.active,false);
});
test('session revocation cancels pending sign-off, stale decisions and subsequent steps',async()=>{
 let finish;
 const session=new PaymentSession({prompt:()=>new Promise(resolve=>{finish=resolve;})});
 const flow=session.flow({current:live});
 const first=flow.begin('checkout');
 assert.equal(await session.flow({current:live}).begin('Venmo'),false);
 session.revoke();finish(2);
 assert.equal(await first,false);assert.equal(session.active,false);
 const fresh=session.flow({current:live});
 const second=fresh.begin('Apple Pay');finish(2);assert.equal(await second,true);
 assert.equal(flow.current(),false);
 assert.equal(await flow.confirm(click,()=>assert.fail()),false);
 session.revoke();assert.equal(fresh.current(),false);
 assert.equal(await fresh.confirm(click,()=>assert.fail()),false);
});
test('no general form, pending switch or unknown action gets a session click',async()=>{
 const s=new PaymentSession({prompt:async()=>2});
 const flow=s.flow({current:live});
 assert.ok(await flow.begin('Venmo'));
 for(const d of [{kind:'change'},{kind:'named'},{kind:'charge'},{kind:'submit'},{kind:'choice'},{provider:'Other'}]){
  let asked=false;
  assert.equal(await flow.confirm({...click,...d},()=>{asked=true;return false;}),false);
  assert.ok(asked);
 }
 const denied=s.flow({current:live,permit:()=>false});
 assert.equal(await denied.confirm(click,()=>assert.fail()),false);
});
test('a payment goal raises the choice before navigation. Research and passive inspection do not',()=>{
 for(const text of ['How do I use PayPal?','compare Apple Pay and Venmo','What is Adyen?','Check visually',
   'show me the Google Pay button','explain how to donate with Google Pay','Do not open Apple Pay',
   'Implement an Apple Pay SDK example','find the Apple Pay button','read my calendar',
   'Just prepare a payment with Google Pay','check out these photos','don’t pay my invoice'])
  assert.equal(paymentRequest(text),'',text);
 for(const text of ['Pay with PayPal','open Apple Pay','Take me to checkout','Donate 36 dollars once with Venmo','click Google Pay',
     'Pay my bill','Please pay the invoice with PayPal','Checkout with a card','pay for the order','make a payment'])
  assert.ok(paymentRequest(text),text);
 const w={tab:()=>({}),owner:()=>1,page:()=>null,manualOnly:()=>false};
 const plan=text=>require('../wallet-progress').plan(w,text,false,true);
 assert.equal(plan('Donate 36 dollars once with Venmo')?.provider,'Venmo');
 assert.equal(plan('find the Apple Pay button'),null);
 assert.equal(plan('Just prepare a payment with Google Pay'),null);
});
test('main process revocation is wired to reset, read-only browsing, clearing data and emergency stop',()=>{
 const main=read('main.js');
 for(const event of ['revoke-payment-session','set-session-settings','reset-session-settings','clear-browser-data','emergency-stop']){
  const block=main.split("ipcMain.handle('"+event+"'")[1].split('ipcMain.handle(')[0];
  assert.match(block,/trusted\(e\)/);assert.match(block,/paymentSession\.revoke\(\)/);
 }
 assert.match(main,/paymentSession:signedPaymentFrame/);
 assert.match(main,/paymentSession:\(\)=>paymentSession.active/);
 assert.match(main,/window-all-closed'.*paymentSession\.revoke/);
});
