'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Wallet}=require('../wallet-handoff');
const {SiteGate}=require('../site-gate');
const {makeNotice,grant,currentNotice}=require('../payment-handoff');
const progress=require('../wallet-progress');

const checkout='https://store.example.test/checkout?reference=private-order';
const processor='https://checkoutshopper-live.adyen.com/frame?session=private-frame';
function fixture(url=checkout){
 const gate=new SiteGate({list:()=>['store.example.test'],ask:async()=>false});
 const wc=Object.assign(new EventEmitter(),{
  id:5,mainFrame:{url,framesInSubtree:[]},getURL:()=>wc.mainFrame.url,isDestroyed:()=>false
 });
 const pages=[],probes=[],offers=[];
 let preference=null;
 const context=()=>({gate,pageUrl:wc.getURL(),tabId:wc.id});
 function add(url){
  const notice=makeNotice({...context(),details:{resourceType:'subFrame',webContentsId:wc.id,url}});
  assert.ok(notice);
  offers.push(notice);
  return notice;
 }
 const host=new Wallet({tab:()=>wc,owner:()=>1,gate:()=>gate,preference:()=>preference,
  notices:()=>offers.filter(n=>currentNotice(n,context())),
  publish:s=>pages.push(s),probe:async(_,name)=>{probes.push(name);return 'disabled';}});
 const current=()=>host.forPage(wc,host.notices(wc.getURL()));
 const bound=name=>{
  const p=host.page(wc);
  Object.assign(p,{requested:true,provider:name,focus:name,reference:name});
  return p;
 };
 function finish(url=wc.getURL()){
  wc.mainFrame={url,framesInSubtree:[]};
  host.documentChanged(wc);
  host.invalidate(wc);
  wc.emit('did-navigate',{},url);
  wc.emit('did-finish-load');
 }
 return {wc,host,gate,pages,probes,add,bound,current,finish,prefer:v=>{preference=v;},
  accept:item=>grant({...context(),items:current()},item)};
}
for(const name of ['Apple Pay','Google Pay']){
 test(name+' keeps the wallet and exact processor origin separate through a grant and a status check',async t=>{
  const rebind=t.mock.method(progress,'rebind');
  const f=fixture(),{host,wc}=f;
  const offer=f.add(processor);
  f.add('https://c.paypal.com/other');
  f.add('https://assets.braintreegateway.com/other');
  f.add('https://js.stripe.com/other');
  f.prefer(name);
  assert.deepEqual(f.current(),[],'a shopping preference alone is insufficient');
  const prior=f.bound(name);
  f.prefer(null);
  assert.deepEqual(f.current(),[offer]);
  assert.equal(offer.provider,'Adyen');
  host.refresh();
  const panel=f.pages.at(-1);
  assert.equal(panel.provider,name);
  assert.match(panel.message,/blocked Adyen frame.*does not establish/);
  assert.throws(()=>f.accept({...offer,provider:name}));
  assert.equal(f.gate.paymentFrames.size,0);
  const granted=f.accept(structuredClone(offer));
  assert.equal(f.gate.isPaymentFrameAllowed(processor,checkout),true);
  assert.equal(f.gate.isPaymentFrameAllowed('https://other.adyen.com/',checkout),false);
  assert.equal(f.gate.isPaymentFrameAllowed('https://c.paypal.com/',checkout),false);
  host.resumeAfterGrant(wc,granted);
  assert.equal(rebind.mock.callCount(),0);
  f.finish();
  await new Promise(resolve=>setImmediate(resolve));
  const next=host.page(wc);
  assert.equal(rebind.mock.callCount(),1);
  assert.deepEqual(rebind.mock.calls[0].arguments,[wc,prior,next]);
  assert.notEqual(prior,next);
  assert.equal(next.thread,prior.thread);
  assert.equal(next.reference,name);
  assert.equal(next.grantedFrame,'Adyen');
  assert.equal(next.focus,name);
  assert.deepEqual(f.probes,[name]);
  const result=await host.handle({input:'check the screen',phase:'inspect'});
  assert.ok(result.message.includes(name),result.message);
  assert.deepEqual(f.probes,[name,name]);
  assert.doesNotMatch(JSON.stringify(f.pages),/private-order|private-frame/);
 });
}
test('Adyen is unrelated to a public form, Venmo, or a superseded preference',()=>{
 const publicPage=fixture('https://store.example.test/form');
 publicPage.add(processor);
 publicPage.bound('Apple Pay');
 assert.deepEqual(publicPage.current(),[]);
 const f=fixture();
 const adyen=f.add(processor);
 const paypal=f.add('https://c.paypal.com/frame');
 const braintree=f.add('https://assets.braintreegateway.com/frame');
 f.bound('Apple Pay');
 assert.deepEqual(f.current(),[adyen]);
 f.prefer('Venmo');
 assert.deepEqual(f.current(),[paypal,braintree]);
 assert.throws(()=>f.accept(adyen));
 assert.equal(f.gate.paymentFrames.size,0);
});
test('status and processor permission questions preserve the explicit wallet',async()=>{
 const f=fixture();
 f.add(processor);
 const p=f.bound('Apple Pay');
 for(const input of ['what is happening?','Why is Adyen blocked?','Check Adyen frame status']){
  const {walletTarget}=f.host.plan(input);
  f.prefer(walletTarget);
  f.host.refresh();
  const result=await f.host.handle({input,phase:'inspect'});
  assert.match(result.message,/Apple Pay/);
  assert.equal(p.reference,'Apple Pay');
  assert.equal(p.focus,'Apple Pay');
 }
 assert.deepEqual(f.probes,['Apple Pay','Apple Pay','Apple Pay']);
 assert.equal(f.host.plan('find Adyen').walletTarget,'Adyen');
});
test('a late processor notice updates the panel without erasing the prior dispatch',()=>{
 const f=fixture(),p=f.bound('Apple Pay');
 p.lastDispatch={provider:'Apple Pay',status:'sent',stage:'pending',message:'One click was sent.'};
 f.host.refresh();
 assert.equal(f.pages.at(-1).stage,'pending');
 f.add(processor);
 f.host.refresh();
 assert.equal(f.pages.at(-1).stage,'permission');
 assert.match(f.pages.at(-1).message,/One click was sent.*blocked Adyen frame.*may support Apple Pay/);
 assert.equal(p.lastDispatch.stage,'pending');
 assert.equal(f.gate.paymentFrames.size,0);
});
test('a processor grant alone or a changed checkout cannot establish a wallet reference',async t=>{
 const rebind=t.mock.method(progress,'rebind');
 for(const bound of [false,true]){
  const f=fixture();
  if(bound)f.bound('Apple Pay');
  f.host.resumeAfterGrant(f.wc,f.accept(f.add(processor)));
  f.finish(bound?checkout+'&changed=1':checkout);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.host.pending(),null);
  assert.equal(f.host.page(f.wc).provider,'');
  assert.deepEqual(f.probes,[]);
 }
 assert.equal(rebind.mock.callCount(),0);
});
