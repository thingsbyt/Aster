'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SiteGate}=require('../site-gate');
const {makeNotice}=require('../payment-handoff');

function fixture(){
 const url='https://checkout.orchard.example/order?private=1';
 const providers=['checkoutshopper-live.adyen.com','adyenpayments.com','applepay.cdn-apple.com',
  'pay.apple.com','apple-pay-gateway.apple.com','www.paypal.com','www.paypalobjects.com',
  'pay.google.com','venmo.com','assets.braintreegateway.com','js.stripe.com','checkout.squareup.com'];
 const wc={id:72,getURL:()=>url,isDestroyed:()=>false,mainFrame:{url}};
 const details={resourceType:'subFrame',url:'https://'+providers[0]+'/payment',method:'GET',
   webContents:wc,webContentsId:wc.id,initiatorOrigin:new URL(url).origin};
 const state={active:false,prompts:0,checks:0,sites:['checkout.orchard.example']};
 const gate=new SiteGate({list:()=>state.sites,add:d=>state.sites.push(d),ask:()=>{state.prompts++;return false;},
  paymentSession:d=>{state.checks++;return state.active&&d.webContents===wc;}});
 return {details,wc,state,gate,providers};
}

test('one live payment session covers recognized frames without a site grant, reload or replay',async()=>{
 const {details,wc,state,gate,providers}=fixture();
 const original=[...state.sites];
 assert.equal(await gate.decide(details),false);
 assert.ok(makeNotice({details,gate,pageUrl:wc.getURL(),tabId:wc.id}));
 state.active=true;
 for(const host of providers){
  const request={...details,url:'https://'+host+'/component'};
  assert.equal(await gate.decide(request),true,host);
  assert.equal(gate.allowed(request.url),false);
  assert.equal(gate.isPaymentFrameAllowed(request.url,wc.getURL()),false);
 }
 assert.equal(await gate.decide({...details,initiatorOrigin:'https://pay.apple.com'}),true);
 assert.equal(await gate.decide({...details,webContents:{...wc,id:80},webContentsId:80}),false);
 assert.equal(state.prompts,0);
 assert.deepEqual(state.sites,original);
 assert.equal(gate.paymentFrames.size,0);
 state.active=false;
 assert.equal(await gate.decide(details),false);
 assert.equal(await gate.decide({...details,resourceType:'mainFrame'}),false);
 assert.equal(state.prompts,1);
});

test('session decisions require a current HTTPS top-level tab, a payment origin and a frame GET',async()=>{
 const {details,wc,state,gate}=fixture();state.active=true;
 for(const url of ['http://www.paypal.com/frame','https://user@pay.apple.com/frame','https://www.paypal.com:8081/',
  'https://pay.apple.com.invalid/frame','https://www.apple.com/applepay/info','https://www.google.com/pay/account',
  'https://checkoutshopper-live.adyen.com.invalid/frame','https://notpaypal.com/','https://checkout.square.site.invalid/',
  'https://checkout.orchard.example.invalid/#pay.apple.com','https://www.google.com/recaptcha/frame',
  'https://pay.apple.com/cdn-cgi/challenge-platform/frame','https://pay.google.com./','about:blank']){
  assert.equal(await gate.decide({...details,url}),false,url);
 }
 for(const patch of [{webContentsId:73},{webContents:undefined},{webContents:{...wc,isDestroyed:()=>true}},
  {webContents:{...wc,mainFrame:{url:wc.getURL()+'new'}}},{frame:{top:{url:wc.getURL()}}},
  {method:'POST'},{method:undefined},{initiatorOrigin:'https://ads.example'},{initiatorOrigin:'null'}]){
  assert.equal(await gate.decide({...details,...patch}),false);
 }
 const insecure=wc.getURL().replace('https:','http:');
 wc.getURL=()=>insecure;wc.mainFrame.url=insecure;
 assert.equal(await gate.decide(details),false);
 assert.equal(state.checks,0);
 assert.equal(state.prompts,0);
});

test('new requests respect revocation, site policy, demotions and explicit denials',async()=>{
 for(const apply of [
  ({gate})=>gate.setTaskScope(['other.example']),
  ({state})=>{state.sites=[];},
  ({gate})=>gate.setBlockNewSites(true),
  ({gate,wc})=>gate.demoteDomainForSession(wc.getURL()),
  ({gate})=>gate.demoteDomainForSession('adyen.com'),
  ({gate})=>gate.recordDenial('checkoutshopper-live.adyen.com'),
  ({gate})=>gate.recordDenial('checkout.orchard.example'),
  ({gate,details})=>{gate.setBlockAuth(true);details.url+='/login';},
  ({gate,details})=>{gate.demoteDomainForSession('paypal.com');details.initiatorOrigin='https://www.paypal.com';}
 ]){
  const env=fixture();env.state.active=true;
  assert.equal(await env.gate.decide(env.details),true);
  apply(env);
  assert.equal(await env.gate.decide(env.details),false);
  assert.equal(env.state.checks,1);
 }
});

test('a controller may only approve synchronously and cannot pass a stopped task',async()=>{
 const {details,state}=fixture();
 const stop=new AbortController();
 for(const paymentSession of [undefined,true,()=>1,()=>'true',()=>Promise.resolve(true),()=>{throw Error('closed');},
  ()=>{stop.abort();return true;},()=>true]){
  const gate=new SiteGate({list:()=>state.sites,paymentSession});
  assert.equal(await gate.decide(details,stop.signal),false);
 }
});
