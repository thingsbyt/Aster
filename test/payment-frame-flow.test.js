'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SiteGate}=require('../site-gate');
const {makeNotice,currentNotice,grant,currentPaymentContext}=require('../payment-handoff');
const {classifyBlockedFrame}=require('../unit-trap-radar');
const page='https://www.shop.example/checkout?visit=never-expose#payment';
const provider='applepay.cdn-apple.com';
const url='https://'+provider+'/embedded?opaque=keep-private';
function fixture(){
 const allowed=['shop.example','other.example','branch.shop.example'];
 const gate=new SiteGate({list:()=>allowed,ask:()=>{throw Error('Unexpected new site request');}});
 const wc={id:777,isDestroyed:()=>false,getURL:()=>page};
 const details={resourceType:'subFrame',url,webContents:wc,webContentsId:wc.id,initiatorOrigin:'https://www.shop.example'};
 const env={tabId:wc.id,gate,pageUrl:page,now:1700000000000};
 const offer=(overrides={})=>makeNotice({...env,at:env.now,details,...overrides});
 return {allowed,gate,wc,env,details,offer};
}
test('a private checkout without a denied frame is not evidence of a blocked wallet',async()=>{
 const {env,details,gate,offer}=fixture();
 assert.equal(currentPaymentContext(page,{framesInSubtree:[]}), 'checkout');
 assert.equal(currentPaymentContext('https://shop.example/cart',{framesInSubtree:[{url}]}),'embedded');
 const script={...details,url:'https://applepay.cdn-apple.com/jsapi/v1/apple-pay-sdk.js',resourceType:'script'};
 assert.equal(classifyBlockedFrame(script).provider,'Apple Pay');
 assert.equal(classifyBlockedFrame(script).pageHost,'www.shop.example');
 assert.equal(classifyBlockedFrame({...details,url:'https://www.venmo.com/wallet'}).provider,'Venmo');
 assert.equal(offer({details:script}),null);
 assert.equal(offer({details:{...details,resourceType:'mainFrame'}}),null);
 assert.equal(offer({details:{...details,url:'https://not-applepay.cdn-apple.com/frame'}}),null);
 assert.equal(offer({details:{...details,url:'https://applepay.cdn-apple.com.invalid/frame'}}),null);
 assert.throws(()=>grant({...env,items:[]},{tabId:777,domain:provider,provider:'Apple Pay',pageHost:'www.shop.example'}));
 assert.equal(gate.paymentFrames.size,0);
});
test('a real denial offers one scoped permission. Approval affects only that frame and exact HTTPS merchant',async()=>{
 const {gate,env,details,offer}=fixture();
 assert.equal(await gate.decide(details),false);
 const item=offer(),request=structuredClone(item);
 assert.equal(item.provider,'Apple Pay');
 assert.equal(item.domain,provider);
 assert.doesNotMatch(JSON.stringify(item),/never-expose|keep-private|checkout|embedded/);
 assert.ok(currentNotice(item,env));
 assert.equal(await gate.decide(details),false);
 const scope={...env,items:[item]};
 assert.equal(grant(scope,request).domain,provider);
 assert.equal(await gate.decide(details),true);
 assert.equal(offer(),null);
 assert.equal(currentNotice(item,env),false);
 assert.throws(()=>grant(scope,request));
 for(const other of [page.replace('www.',''),page.replace('www.','branch.'),page.replace('www.shop','other'),
                      page.replace('https:','http:'),page.replace('example/','example:9999/')]){
  assert.equal(gate.isPaymentFrameAllowed(url,other),false);
 }
 for(const target of [url.replace('https:','http:'),url.replace('https://','https://child.'),
                       url.replace('https://','https://key@'),url.replace('com/','com:3100/')]){
  assert.equal(await gate.decide({...details,url:target}),false);
 }
 assert.equal(gate.allowed(url),false);
 gate.clearPaymentFrames();
 assert.equal(await gate.decide(details),false);
});
test('grant rechecks the tab, current route, notice ID, lifetime and current policy',()=>{
 const {gate,env,offer}=fixture(),item=offer(),request=structuredClone(item);
 for(const change of [{tabId:778},{pageUrl:page+'changed'},{pageUrl:page.replace('checkout','cart')},
                      {now:env.now+600000},{now:env.now-1},{now:NaN}]){
  const context={...env,...change};
  assert.equal(currentNotice(item,context),false);
  assert.throws(()=>grant({...context,items:[item]},request));
 }
 for(const change of [{noticeId:undefined},{noticeId:'invalid'},{provider:'Google Pay'},{domain:'cdn-apple.com'},{tabId:778}]){
  assert.throws(()=>grant({...env,items:[item]},{...request,...change}));
 }
 const replacement=offer({at:env.now+1});
 assert.throws(()=>grant({...env,now:env.now+1,items:[replacement]},request));
 gate.setTaskScope(['other.example']);
 assert.equal(currentNotice(item,env),false);
 assert.throws(()=>grant({...env,items:[item]},request));
 gate.setTaskScope(null);
 gate.setBlockNewSites(true);
 assert.equal(offer(),null);
 gate.setBlockNewSites(false);
 gate.recordDenial(provider);
 assert.equal(offer(),null);
 assert.equal(gate.paymentFrames.size,0);
});
test('an approved provider outside task scope may be blocked, while an already loadable frame needs no grant',async()=>{
 const {gate,details,env,offer,allowed}=fixture();
 allowed.push(provider);
 assert.equal(await gate.decide(details),true);
 assert.equal(offer(),null);
 gate.setTaskScope(['shop.example']);
 assert.equal(await gate.decide(details),false);
 const item=offer();
 assert.ok(currentNotice(item,env));
 gate.setTaskScope(null);
 assert.equal(currentNotice(item,env),false);
 assert.throws(()=>grant({...env,items:[item]},structuredClone(item)));
 assert.equal(gate.paymentFrames.size,0);
});
test('an observation cannot come from a destroyed tab, a changed merchant or an insecure provider',()=>{
 const {details,offer,wc,gate}=fixture();
 for(const change of [{webContentsId:1},{webContents:{...wc,id:100}},{webContents:{...wc,isDestroyed:()=>true}},
   {url:url.replace('https:','http:')},{url:url.replace('https://','https://key@')},{url:url.replace('com/','com:3100/')}]){
  assert.equal(offer({details:{...details,...change}}),null);
 }
 assert.equal(offer({pageUrl:page+'/moved'}),null);
 assert.equal(offer({tabId:undefined}),null);
 gate.setBlockAuth(true);
 assert.equal(offer({details:{...details,url:'https://'+provider+'/login/'}}),null);
 gate.demoteDomainForSession(page);
 assert.equal(offer(),null);
});
test('two blocked provider hosts are distinct. A duplicate label never grants the other origin',async()=>{
 const {details,offer,gate,env}=fixture();
 const a={...details,url:'https://js.stripe.com/frame'},b={...details,url:'https://checkout.stripe.com/frame'};
 const first=offer({details:a}),second=offer({details:b});
 assert.equal(first.provider,second.provider);
 assert.notEqual(first.allowDomain,second.allowDomain);
 assert.notEqual(first.noticeId,second.noticeId);
 grant({...env,items:[second,first]},structuredClone(first));
 assert.equal(await gate.decide(a),true);
 assert.equal(await gate.decide(b),false);
 assert.equal(currentNotice(second,env),true);
});
