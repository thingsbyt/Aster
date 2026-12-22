'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {SiteGate}=require('../site-gate');
const {bindWalletPopup,armReviewed,ownsPopup,popupRequest,focusPopup,scanPopup,revokePaymentSession}=require('../wallet-popup');
function fixture(name='Apple Pay',host='pay.apple.com'){
 const sites=['store.example'],asked=[],s={idle:true,focused:true,allow:true,manual:true};
 const gate=new SiteGate({list:()=>sites,add:async value=>sites.push(value),
  ask:async(domain,url)=>{asked.push([domain,url]);return s.allow;}});
 const url='https://store.example/items',frame={url};
 const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,isLoadingMainFrame:()=>false,
  isFocused:()=>s.focused,mainFrame:frame,getURL:()=>url});
 const p={requested:true,owner:'owner',thread:Symbol(),provider:name,reference:name,focus:name,
  id:2,frame,url,status:'review'};
 const wallet={tab:()=>wc,manualOnly:()=>s.manual,page:()=>p};
 const parent={isVisible:()=>true},session={};
 class BrowserWindow extends EventEmitter{
  constructor(options){
   super();s.win=this;s.options=options;
   this.webContents=Object.assign(new EventEmitter(),{id:73,getURL:()=>s.url||'about:blank',
    isDestroyed:()=>!!s.dead,setWindowOpenHandler:fn=>{s.nested=fn;}});
  }
  setMenu(){}
  show(){s.visible=true;}
  isVisible(){return !!s.visible;}
  isMinimized(){return false;}
  focus(){s.focusedPopup=true;}
  isDestroyed(){return !!s.dead;}
  destroy(){s.dead=true;this.emit('closed');}
 }
 const handle=bindWalletPopup({wc,wallet,current:()=>s.idle,gate,BrowserWindow,session,parent,paymentSession:()=>s.signed});
 const arm=()=>wc.emit('before-mouse-event',{}, {type:'mouseDown',button:'left'});
 const dest='https://'+host+'/session?private=fixture';
 const open=(args={})=>handle({url:dest,referrer:{url},...args});
 const permit=(url=dest,opts={})=>popupRequest({url,webContentsId:73,resourceType:'mainFrame',method:'GET',...opts})();
 return {p,wc,s,arm,open,gate,session,permit,asked,dest};
}
for(const [name,host] of [['Apple Pay','pay.apple.com'],['Google Pay','pay.google.com'],['Venmo','venmo.com']]){
 test(name+' reuses the real opener and requests only origin access after local input',async()=>{
  const {wc,s,arm,open,session,permit,asked,dest}=fixture(name,host);
  assert.equal(open(),null);arm();
  const reply=open();assert.equal(reply.action,'allow');assert.equal(open(),null);
  const page=reply.createWindow({webPreferences:{nodeIntegration:true}});
  assert.equal(s.options.show,false);assert.equal(s.nested().action,'deny');
  const prefs=s.options.webPreferences;
  assert.ok(prefs.session===session&&prefs.sandbox&&prefs.contextIsolation&&prefs.webSecurity&&!prefs.nodeIntegration);
  assert.equal(ownsPopup(page),true);
  assert.equal(await permit(dest,{method:'POST'}),false);
  assert.equal(await permit('https://other.example/'),false);
  assert.deepEqual(asked,[]);
  assert.equal(await permit(),true);
  assert.deepEqual(asked,[[host,'https://'+host]]);
  s.url=dest;page.emit('did-navigate');
  assert.ok(s.visible);
  assert.equal(await permit('https://other.example/',{resourceType:'script'}),false);
  assert.equal(await permit(dest,{resourceType:'xhr'}),true);
  assert.equal(focusPopup(wc,'wrong'),false);assert.ok(focusPopup(wc,name));assert.ok(s.focusedPopup);
  arm();assert.equal(open().action,'deny');
  wc.emit('did-start-navigation',{}, {isMainFrame:true});
  assert.ok(s.dead);assert.equal(ownsPopup(page),false);assert.equal(focusPopup(wc,name),false);
 });
}
test('idle, selected merchant, visible gesture, provider and referral checks reject strangers and stale requests',()=>{
 const {wc,p,s,arm,open,gate}=fixture();
 for(const field of ['idle','focused','manual']){
  s[field]=false;arm();s[field]=true;assert.equal(open(),null);
 }
 for(const status of ['missing','disabled','multiple','scan']){
  p.status=status;arm();assert.equal(open(),null);
 }
 p.status='found';p.reference='Other';arm();assert.equal(open(),null);p.reference='Apple Pay';
 arm();p.id++;assert.equal(open().action,'deny');
 for(const url of ['about:blank','javascript:void(0)','https://pay.apple.com.test','http://pay.apple.com',
    'https://pay.apple.com:888','https://a@pay.apple.com','https://pay.google.com','https://other.example']){
  arm();assert.equal(open({url}).action,'deny',url);assert.equal(open(),null);
 }
 arm();assert.equal(open({postBody:{}}).action,'deny');
 arm();assert.equal(open({referrer:{url:'https://shop.example'}}).action,'deny');
 gate.setBlockNewSites(true);arm();assert.equal(open().action,'deny');
 wc.emit('before-input-event',{}, {type:'keyDown',key:'Enter',isAutoRepeat:true});assert.equal(open(),null);
 assert.equal(popupRequest({webContentsId:72}),null);
});
test('denial or a navigation escape never reveals the hidden child',async()=>{
 const {wc,s,open,permit,dest}=fixture();
 wc.emit('before-input-event',{}, {type:'keyDown',key:'Enter'});
 const page=open().createWindow({});s.allow=false;
 assert.equal(await permit(),false);
 assert.equal(await permit(dest,{webContents:{id:73}}),false);
 let blocked=false;page.emit('will-redirect',{preventDefault(){blocked=true;}},'https://other.example');
 assert.equal(blocked,true);
 s.url=dest;page.emit('did-navigate');assert.ok(s.dead);assert.ok(!s.visible);
});
test('one reviewed click can open one matching merchant popup during the task, with independent site access',async()=>{
 const {wc,s,arm,open,permit,dest,asked}=fixture('Google Pay','pay.google.com');
 s.idle=false;arm();assert.equal(open(),null);
 const end=armReviewed(wc,()=>true);
 const reply=open();assert.equal(reply.action,'allow');
 const page=reply.createWindow({});end(true);
 assert.equal(open(),null);assert.deepEqual(asked,[]);
 assert.equal(await permit(),true);
 assert.deepEqual(asked,[['pay.google.com','https://pay.google.com']]);
 s.url=dest;page.emit('did-navigate');assert.ok(s.visible);
 wc.emit('destroyed');assert.ok(s.dead);
 assert.equal(armReviewed(wc,()=>true),undefined);
});
test('reviewed permission is revoked on failure, stale state or expiry and cannot authorize another popup',t=>{
 const {wc,s,p,open}=fixture();
 s.idle=false;
 assert.equal(armReviewed(wc,()=>false),undefined);
 assert.equal(armReviewed(wc),undefined);
 p.status='frame';assert.equal(armReviewed(wc,()=>true),undefined);p.status='review';
 armReviewed(wc,()=>true)();assert.equal(open(),null);
 let live=true;
 armReviewed(wc,()=>live);live=false;s.idle=true;
 assert.equal(open().action,'deny');assert.equal(open(),null);
 s.idle=false;
 for(const [target,key,value] of [[s,'focused',false],[s,'manual',false],[p,'id',77],[p,'thread',Symbol()],
   [p,'focus','Venmo'],[p,'owner','another']]){
  const old=target[key];armReviewed(wc,()=>true);target[key]=value;
  assert.equal(open().action,'deny',key);target[key]=old;
 }
 for(const bad of [{url:'https://pay.apple.com.example/'},{url:'https://venmo.com/'},{postBody:{}},
   {referrer:{url:'https://different.example/'}}]){
  armReviewed(wc,()=>true);assert.equal(open(bad).action,'deny');assert.equal(open(),null);
 }
 const later=performance.now()+5000;
 armReviewed(wc,()=>true);t.mock.method(performance,'now',()=>later);
 assert.equal(open().action,'deny');
});
test('only a completed click may transfer its unspent popup to the same idle page',()=>{
 const {wc,s,open}=fixture();
 let live=true;s.idle=false;
 const first=armReviewed(wc,()=>live),second=armReviewed(wc,()=>live);
 first();second(true);live=false;s.idle=true;
 assert.equal(open().action,'allow');assert.equal(open(),null);
 live=true;s.idle=false;
 armReviewed(wc,()=>live)(true);live=false;
 assert.equal(open().action,'deny');
});
for(const [name,host] of [['Apple Pay','pay.apple.com'],['Google Pay','pay.google.com'],['Venmo','venmo.com']]){
 test(name+' session opens only a matching provider with no Sites approval or durable permission',async()=>{
  const {wc,s,open,gate,permit,dest,asked}=fixture(name,host);
  s.signed=true;s.idle=false;
  gate.authorize=()=>assert.fail('session request reached site approval');
  assert.equal(open(),null);
  const end=armReviewed(wc,()=>true);
  const page=open().createWindow({});
  end(true);
  assert.equal(await permit(dest+'-other'),false);
  assert.equal(await permit(dest,{method:'POST'}),false);
  assert.equal(await permit('https://paypal.com/'),false);
  assert.equal(await permit(),true);
  s.url=dest;page.emit('did-navigate');
  assert.equal(scanPopup(wc,name),page);
  assert.equal(focusPopup(wc,name),true);
  assert.equal(await permit('https://'+host+'/style',{resourceType:'stylesheet'}),true);
  assert.equal(await permit(dest,{resourceType:'xhr',method:'POST'}),false);
  assert.equal(await permit('https://other.example/file',{resourceType:'image'}),false);
  assert.equal(await permit('https://applepay.cdn-apple.com/bootstrap',{resourceType:'script'}),name==='Apple Pay');
  assert.equal(await permit('https://applepay.cdn-apple.com/account',{resourceType:'subFrame'}),false);
  for(const path of ['/login','/login.php','/auth/signup','/oauth2/redirect','/%73ign-in'])
   assert.equal(await permit('https://'+host+path),false);
  assert.equal(gate.allowed(dest),false);
  assert.equal(gate.paymentFrames.size,0);
  assert.deepEqual(asked,[]);
  s.signed=false;revokePaymentSession();s.signed=true;
  assert.ok(s.visible&&!s.dead);
  assert.equal(await permit(),false);
  assert.equal(await permit(dest,{resourceType:'image'}),false);
  assert.equal(scanPopup(wc,name),null);
  assert.equal(focusPopup(wc,name),false);
  assert.deepEqual(asked,[]);
  wc.emit('destroyed');
 });
}
test('session popups require a fresh gesture after revocation and respect other policy checks',async()=>{
 const {wc,s,arm,open,gate,permit,asked,dest}=fixture();s.signed=true;
 arm();revokePaymentSession();assert.equal(open().action,'deny');
 arm();assert.equal(open({url:'https://pay.apple.com/login'}).action,'deny');
 arm();assert.equal(open({url:'https://applepay.cdn-apple.com/frame'}).action,'deny');
 gate.setBlockNewSites(true);arm();assert.equal(open().action,'deny');
 gate.setBlockNewSites(false);
 arm();open().createWindow({});
 assert.equal(await permit(),true);
 gate.demoteDomainForSession(dest);
 assert.equal(await permit(),false);
 assert.deepEqual(asked,[]);
 wc.emit('destroyed');
});
test('a session ending during launch cannot fall back to a permanent approval',async()=>{
 const {wc,s,arm,open,permit,asked}=fixture();
 s.signed=true;arm();open().createWindow({});
 s.signed=false;
 assert.equal(await permit(),false);
 s.signed=true;
 assert.equal(await permit(),false);
 assert.deepEqual(asked,[]);
 wc.emit('destroyed');
});
for(const [wallet,site,route] of [
 ['PayPal','www.paypal.com','/checkoutnow'],['Venmo','www.paypal.com','/checkout'],
 ['Apple Pay','checkoutshopper-live.adyen.com','/checkoutshopper/'],['Google Pay','checkoutshopper-live.adyen.com','/payment']
]){
 test(wallet+' can show its processor window without an extra prompt or wallet identity',async()=>{
  const {s,wc,p,arm,open,permit,asked,gate}=fixture(wallet,site);
  p.checkout=true;
  const base='https://'+site,url=base+route+'?id=fixture';
  arm();assert.notEqual(open({url})?.action,'allow');
  s.signed=true;
  for(const wrong of [base+'/login',base+'/account',base+'/checkout/login',base+'.example.org/checkout',
    'https://'+(site.includes('paypal')?'checkoutshopper-live.adyen.com':'www.paypal.com')+'/checkout']){
   arm();assert.equal(open({url:wrong}).action,'deny');
  }
  arm();
  const result=open({url});assert.equal(result.action,'allow');
  const page=result.createWindow({});
  assert.equal(await permit(url+'-other'),false);
  assert.equal(await permit(url),true);s.url=url;page.emit('did-navigate');
  assert.equal(s.visible,true);assert.equal(scanPopup(wc,wallet),null);
  assert.equal(await permit(base+'/charge'),false);
  assert.equal(await permit(url,{method:'POST'}),false);
  assert.equal(await permit(base+'/static/icon',{resourceType:'image'}),true);
  assert.equal(await permit(base+'/static/account',{resourceType:'xhr'}),false);
  assert.equal(gate.allowed(url),false);assert.deepEqual(asked,[]);
  revokePaymentSession();assert.equal(await permit(url),false);
  wc.emit('destroyed');
 });
}
