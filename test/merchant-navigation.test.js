'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {SiteGate,siteDomain}=require('../site-gate');
const {webUrl:publicUrl}=require('../policy');
const {ObservedUrlLedger,resolveOpenSiteTarget}=require('../open-site-target');
const {deniedObservation,blockedObservation,trackResponse}=require('../verification-help');
const {assertPublicSurface}=require('../private-surface');
const {BrowserPursuit}=require('../browser-pursuit');
const {UnitControlSession}=require('../unit-control-surface');
const url='https://store.example/cart', publicPage='https://store.example/catalog/3';
test('a preferred destination does not silently replace a web search, loosen a scope or authorize a fabricated URL',()=>{
 const siteGate=new SiteGate({list:()=>['store.example','duckduckgo.com'],ask:async()=>false});
 const observedUrls=new ObservedUrlLedger(publicUrl);
 const resolve=o=>resolveOpenSiteTarget({...o,focusedSite:'store.example',siteGate,siteDomain,publicUrl,observedUrls});
 assert.equal(resolve({domain:'duckduckgo.com'}).targetUrl,'https://duckduckgo.com/');
 const deep='https://duckduckgo.com/html/?q=camera';
 assert.throws(()=>resolve({url:deep}),/observed/i);
 observedUrls.add(deep);
 assert.equal(resolve({url:deep}).targetUrl,deep);
 siteGate.setTaskScope(['store.example']);
 for(const a of [{domain:'duckduckgo.com'},{url:deep},{url:'https://duckduckgo.com/'}])assert.throws(()=>resolve(a),/restricted/);
});
test('reject denial documents but preserve prose, genuine zero results and interactive challenges',()=>{
 for(const p of [{title:'Access Denied',text:'Request ID 123'},{title:'403 Forbidden',text:'Unrelated'},{text:"You don't have permission to access this page."},{title:'Too many requests'}]){
  const a=blockedObservation({...p,url:publicPage,links:[{href:url}],controls:[{}]});
  assert.equal(a.access_denied,true);assert.equal(a.readable,false);assert.equal(a.text,'');assert.deepEqual(a.links,[]);
 }
 for(const p of [{title:'A guide to Access Denied',text:'Access denied errors are common.'},{title:'Catalog',text:'No results'},{title:'Forbidden',text:'Book review. '.repeat(400)}]){
  assert.equal(blockedObservation({...p,url:publicPage}),null);
 }
 assert.equal(blockedObservation({url:publicPage,title:'Human verification'}).verification_required,true);
});
test('navigation status belongs to a single page, frame and loading interval',()=>{
 const wc=new EventEmitter(),other=new EventEmitter();
 trackResponse(wc);trackResponse(other);
 const p={url:publicPage,title:'OK',text:'no reviews'.repeat(500)};
 for(const code of [401,403,407,429,451]){
  wc.emit('did-navigate',{},publicPage,code);
  assert.equal(blockedObservation(p,wc).httpStatus,code);
  assert.equal(deniedObservation({...p,url},wc),null);assert.equal(deniedObservation(p,other),null);
 }
 wc.emit('did-navigate',{},publicPage,200);assert.equal(blockedObservation(p,wc),null);
});
test('a prior cart and an old toast cannot prove this run dispatched a new addition',()=>{
 const p=new BrowserPursuit('Add to cart and check out');
 const receipt={url,title:'My cart',text:'Item added. Quantity 2. $30'};
 p.observe('read_page',receipt,true);assert.equal(p.cartSent,false);assert.equal(p.cartRead,false);
 p.dispatched(publicPage,'Add to cart');
 p.observe('read_page',{...receipt,readable:false},true);assert.equal(p.cartRead,false);
 p.observe('read_page',receipt,true);assert.equal(p.cartRead,true);
});
function fixture(){
 const top={url},wallet={url:'https://checkout.paypal.com/pay',parent:top};
 const state={sent:0,reviewed:0,childQueries:0,allow:false,private:false,links:[{href:publicPage,text:'Lamp'}]};
 wallet.executeJavaScript=async()=>{state.childQueries++;throw Error('wallet queried')};
 top.framesInSubtree=[top,wallet];
 const wc={mainFrame:top,getURL:()=>url,isDestroyed:()=>false,executeJavaScriptInIsolatedWorld:async()=>state.private};
 const view={},target='Move item';
 const snapshot=()=>({url,title:'My cart',text:'2 items',control_scope:{kind:'page'},links:state.links,controls:[{text:target,number:1}]});
 const session=new UnitControlSession({current:()=>true,location:()=>({url,view,wc,preview:false}),domains:()=>['store.example'],destinations:()=>{},wait:async()=>{},
  inspectSurface:assertPublicSurface,
  renderer:async(w,op)=>{if(op==='read')return snapshot();if(op==='prepare')return {target};if(op==='dispatch'){state.sent++;return {sent:true}}throw Error(op)},
  review:async(label,u,t,opts)=>{state.reviewed++;assert.equal(opts.cartReview,true);return state.allow}});
 const click=()=>session.click({number:1,expected_label:target},async()=>JSON.stringify(snapshot()));
 return {state,session,click,wc};
}
test('one cart control requires one approval even with site auto-approval and a wallet present',async()=>{
 const {state,session,click,wc}=fixture();await session.read();
 assert.match(await click(),/did not approve/);assert.equal(state.sent,0);
 state.allow=true;await session.read();assert.equal(JSON.parse(await click()).unit_action.status,'dispatched');
 assert.equal(state.sent,1);assert.equal(state.reviewed,2);assert.equal(state.childQueries,0);
 await assert.rejects(assertPublicSurface(wc),e=>e.paymentFrame===true);
 state.private=true;await assert.rejects(click(),e=>e.reason==='protected');assert.equal(state.sent,1);
});
test('only a fresh public same-origin link can replace a page click next to an embedded wallet',async()=>{
 const {session,state,wc}=fixture();await session.read();const link=state.links[0];
 assert.equal(await session.publicDestination(wc,url,link),publicPage);
 for(const href of ['https://elsewhere.example/x','https://store.example/checkout','https://store.example/login']){
  await assert.rejects(session.publicDestination(wc,url,{...link,href}));
 }
 state.links=[];await assert.rejects(session.publicDestination(wc,url,link),/changed/);
 assert.equal(state.childQueries,0);assert.equal(state.sent,0);
});

test('one run backs off denied destinations without treating a single refusal as a site ban',()=>{
 const {noteRefusal,checkRoute}=require('../verification-help');
 const run={},p={url:publicPage,access_denied:true,httpStatus:403};
 noteRefusal(run,p,true);
 assert.throws(()=>checkRoute(run,publicPage+'#section',true),/repeat/);
 checkRoute(run,publicPage);checkRoute(run,url,true);
 noteRefusal(run,p);assert.throws(()=>checkRoute(run,publicPage),/repeat/);
 checkRoute({},publicPage);checkRoute(run,url);
 noteRefusal(run,{...p,httpStatus:429},true);
 assert.throws(()=>checkRoute(run,url),/429/);
 checkRoute(run,'https://catalog.example/');
});
