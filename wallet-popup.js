'use strict';
// A merchant's own window.open after a local gesture. Never invent, replay
// or log a payment URL. Only an exact HTTPS provider origin identifies a
// popup. Frame detection alone can include scripts and shared processors.
const {siteDomain}=require('./site-gate');
const {phoneWallets,walletDefaults}=require('./wallet-intent');
const {classifyBlockedFrame}=require('./unit-trap-radar');
const origins=new Map([['pay.apple.com','Apple Pay'],['pay.google.com','Google Pay'],['venmo.com','Venmo']]);
// A processor can display its own checkout window. This grants no click
// capability, wallet identity or access to its account and login routes.
function checkoutWindow(u,provider,p){
 if(!u||!/^\/(?:checkout(?:now|shopper)?|payments?)(?:\/|$)/i.test(u.pathname))return '';
 const service=/^(?:www\.)?paypal\.com$/.test(u.hostname)?'PayPal':
  /^(?:checkoutshopper-live|checkoutshopper-test|live|test)\.adyen\.com$/.test(u.hostname)?'Adyen':'';
 if(!service)return '';
 return provider===service||require('./wallet-handoff').processors(provider,p).includes(service)?service:'';
}
const children=new Map(),openers=new WeakMap(),reviewedArms=new WeakMap();
// A new sign-off must never revive an old gesture or popup. Leave a visible
// window alone on revocation, but stop requests, focus and observation.
let sessionEpoch=Symbol();
function revokePaymentSession(){sessionEpoch=Symbol();}
function loginRoute(u){
 try{return /(?:^|\/)(?:log-?in|sign-?(?:up|in)|register|oauth2?|authorize|authenticate)(?:[./;]|$)/i.test(decodeURIComponent(u.pathname));}
 catch{return true;}
}
// Main process only. A native confirmation allows one matching provider
// window during dispatch. It grants no site access and opens no URL itself.
function armReviewed(wc,current){
 if(typeof current==='function')return reviewedArms.get(wc)?.(current);
}
function secure(url){
 const u=URL.parse(url||'');
 return u&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u:null;
}
function eligible(gate,u){
 return !!u&&gate.inScope(u.href)&&!gate.authDenied(u.href)&&!gate.denied.has(siteDomain(u.href))&&
  !gate.isSessionDemoted(u.href)&&(!gate.blockNewSites||gate.allowed(u.href));
}
function ownsPopup(wc){return !!wc&&children.get(wc.id)?.page===wc;}
// Observation only. No focus, navigation, popup or site permission changes.
function scanPopup(wc,provider){
 const item=openers.get(wc);
 return item&&item.provider===provider&&!item.processor&&item.valid()&&item.approved()&&
  item.win.isVisible()&&!item.win.isMinimized()?item.page:null;
}
function scanOrigin(origin,provider){
 const u=secure(origin);
 return !!u&&origin===u.origin&&phoneWallets.includes(provider)&&
  (origins.get(u.hostname)===provider||provider==='Apple Pay'&&u.hostname==='applepay.cdn-apple.com');
}
function popupRequest(d){
 const item=children.get(d.webContentsId??d.webContents?.id);
 if(item)return async()=>!d.webContents||d.webContents===item.page?item.permit(d):false;
 return null;
}
function focusPopup(wc,provider){
 const item=openers.get(wc);
 if(!item||item.provider!==provider||!item.valid()||!item.approved())return false;
 if(item.win.isMinimized())item.win.restore();
 if(!item.win.isVisible())return false;
 item.win.focus();return true;
}
function bindWalletPopup({wc,wallet,current,gate,BrowserWindow,session,parent,paymentSession}){
 let gesture;
 const signed=()=>{try{return paymentSession?.()===true;}catch{return false;}};
 function arm(review){
  gesture=null;
  if(!(review||current)()||wc.isDestroyed()||wc.isLoadingMainFrame()||!wc.isFocused()||!parent.isVisible()||
     !wallet.manualOnly(wc)||wallet.tab()!==wc)return;
  const p=wallet.page(wc);
  if(!p?.requested||!p.owner||!(signed()&&!review?walletDefaults:phoneWallets).includes(p.reference)||p.provider!==p.reference||p.focus!==p.reference||
     !['review','review-found','visible','found','frame','frame-found'].includes(p.status))return;
  if(review&&p.status.startsWith('frame'))return;
  gesture={p,provider:p.reference,owner:p.owner,id:p.id,thread:p.thread,until:performance.now()+1500,valid:review||current,
   epoch:signed()?sessionEpoch:null};
  if(!review)return;
  const token=gesture;
  // Drop the running task reference even if window.open never arrives.
  const timer=setTimeout(()=>{if(gesture===token)gesture=null;},1500);timer.unref?.();
  return sent=>{
   if(gesture!==token)return;
   if(sent!==true||!review())gesture=null;
   else token.valid=()=>review()||current();
  };
 }
 reviewedArms.set(wc,arm);
 wc.on('before-mouse-event',(_e,m)=>{if(m.type==='mouseDown'){gesture=null;if(m.button==='left')arm();}});
 wc.on('before-input-event',(_e,k)=>{if(k.type==='keyDown'){
  gesture=null;if(!k.isAutoRepeat&&['Enter',' '].includes(k.key))arm();
 }});
 const reset=()=>{gesture=null;openers.get(wc)?.close();};
 wc.on('did-start-navigation',(_e,details)=>{if(details?.isMainFrame!==false)reset();});
 wc.once('destroyed',()=>{reviewedArms.delete(wc);reset();});
 return details=>{
  const token=gesture;gesture=null;
  if(!token)return null;
  const active=token.valid();delete token.valid;
  const deny={action:'deny'},u=secure(details?.url),{p,provider}=token;
  const source=secure(p.url),ref=secure(details?.referrer?.url);
  const scoped=!!token.epoch;
  const processor=scoped&&checkoutWindow(u,provider,p);
  const live=()=>{
   if(!scoped)return true;
   if(token.epoch===sessionEpoch&&signed())return true;
   token.epoch=null;
   return false;
  };
  const bound=()=>!wc.isDestroyed()&&wallet.tab()===wc&&!wc.isLoadingMainFrame()&&wc.mainFrame===p.frame&&
   p.frame.url===p.url&&wc.getURL()===p.url&&p.thread===token.thread&&p.provider===provider&&
   p.reference===provider&&p.focus===provider&&p.owner===token.owner&&wallet.manualOnly(wc)&&
   wallet.page(wc)===p&&eligible(gate,source)&&gate.allowed(p.url)&&eligible(gate,u)&&live();
  if(!u||!processor&&origins.get(u.hostname)!==provider||details.postBody||!source||ref?.origin!==source.origin||
     scoped&&loginRoute(u)||
     performance.now()>=token.until||!active||!wc.isFocused()||!parent.isVisible()||
     p.id!==token.id||openers.has(wc)||!bound())return deny;
  const prefs={session,sandbox:true,contextIsolation:true,webSecurity:true,nodeIntegration:false,
   nodeIntegrationInSubFrames:false,devTools:false,disableDialogs:true};
  return {action:'allow',overrideBrowserWindowOptions:{show:false,webPreferences:prefs},createWindow(options){
   const win=new BrowserWindow({...options,parent,show:false,frame:true,alwaysOnTop:false,autoHideMenuBar:true,
    title:(processor||provider)+' | '+u.hostname,webPreferences:{...options.webPreferences,...prefs}});
   win.setMenu(null);
   win.on('page-title-updated',e=>e.preventDefault());
   const page=win.webContents,id=page.id;
   page.setWindowOpenHandler(()=>deny);
   const close=()=>{if(!win.isDestroyed())win.destroy();};
   const valid=()=>!win.isDestroyed()&&!page.isDestroyed()&&openers.get(wc)===item&&bound();
   const exact=v=>v?.origin===u.origin&&eligible(gate,v)&&(!scoped||!loginRoute(v));
   let opened=false;
   const destination=v=>exact(v)&&(!processor||checkoutWindow(v,provider,p)===processor);
   const approved=()=>destination(secure(page.getURL()))&&(scoped?opened&&live():gate.allowed(u.origin));
   const item={win,page,provider,processor,close,valid,approved,async permit(d){
    const to=secure(d.url);
    if(!to||!valid()||gate.authDenied(to.href)||gate.denied.has(siteDomain(to.href))||gate.isSessionDemoted(to.href))return false;
    if(d.resourceType==='mainFrame'){
     if(d.method!=='GET'||!destination(to))return false;
     if(scoped){
      // Chromium strips the fragment from the request. The first URL
      // must still be the one supplied with this window.open gesture.
      if(!opened&&(to.pathname!==u.pathname||to.search!==u.search))return false;
      opened=true;
      return true;
     }
     // Ask about the origin only. The provider's private request stays local.
     return await gate.authorize(u.origin)&&valid()&&exact(to)&&gate.allowed(u.origin);
    }
    if(!approved())return false;
    if(scoped){
     if(d.method!=='GET'||!eligible(gate,to)||loginRoute(to))return false;
     if(processor){
      if(!['script','stylesheet','image','font','media'].includes(d.resourceType))return false;
      return exact(to)||processor==='PayPal'&&/^(?:www\.)?paypalobjects\.com$/.test(to.hostname);
     }
     if(exact(to))return true;
     return ['script','stylesheet','image','font','media'].includes(d.resourceType)&&scanOrigin(to.origin,provider);
    }
    const support=classifyBlockedFrame({url:d.url,resourceType:'script'});
    if(!exact(to)&&(support?.provider!==provider||d.method!=='GET'||d.resourceType==='subFrame'))return false;
    return await gate.decide(d)&&valid()&&approved();
   }};
   children.set(id,item);openers.set(wc,item);
   const timer=setTimeout(close,45000);timer.unref?.();
   win.once('closed',()=>{clearTimeout(timer);children.delete(id);if(openers.get(wc)===item)openers.delete(wc);});
   for(const name of ['will-redirect','will-navigate'])page.on(name,(e,url)=>{
    if(!valid()||!destination(secure(e.url||url)))e.preventDefault();
   });
   page.on('did-navigate',()=>{
    if(!valid()||!approved())return close();
    clearTimeout(timer);win.show();
   });
   page.on('did-fail-load',(_event,_code,_reason,_url,main)=>{if(main)close();});
   return page;
  }};
 };
}
module.exports={bindWalletPopup,armReviewed,popupRequest,ownsPopup,focusPopup,scanPopup,scanOrigin,revokePaymentSession};
