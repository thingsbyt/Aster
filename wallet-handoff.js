'use strict';
// Main process only. The model never sees the DOM, wallet or IPC capability.
// Results for chat come from fixed messages about the current document.
const {randomUUID}=require('node:crypto');
const {protectScanView,retireScanView}=require('./private-surface');
const {intent,phoneRequest,phoneWallets,providerKey,screenRequest,preparation,panelRequest,checkoutDestination,walletFollowup,screenshotStatus,walletReason,isProcessor,postClickRequest}=require('./wallet-intent');
const {currentPaymentContext}=require('./payment-handoff');
const {locate,canFind,findable,checkoutVisible,cartDestination}=require('./wallet-locator');
const {classifyBlockedFrame}=require('./unit-trap-radar');
const cartPath=/^\/(?:cart|shopping[-_]?cart|basket|bag)\/?$/i;
function eligible(gate,url){
 try{
  const u=new URL(url);
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&gate.allowed(url)&&gate.inScope(url)&&
    !gate.authDenied(url)&&!gate.isSessionDemoted(url);
 }catch{return false;}
}
function cartFromHistory(wc,url,gate){
 try{
  const origin=new URL(url).origin,h=wc.navigationHistory,index=h.getActiveIndex();
  for(let i=index-1;i>=Math.max(0,index-15);i--){
   const u=new URL(h.getEntryAtIndex(i).url);
   // User-triggered GET of a previously visited plain cart only. No replay
   // of a form, fragment, query string or checkout token in a browser.
   if(u.origin===origin&&cartPath.test(u.pathname)&&!u.search&&!u.hash&&eligible(gate,u.href))return u.href;
  }
 }catch{}
 return '';
}
function hasFrame(wc,provider){
 try{
  const top=wc.mainFrame;
  return top.framesInSubtree.some(f=>{
   if(f===top)return false;
   const p=classifyBlockedFrame({url:f.url,resourceType:'subFrame'});
   return p?.kind==='payment'&&p.provider===provider;
  });
 }catch{return false;}
}
// A processor can provide infrastructure for a wallet without offering
// that wallet. Do not turn a processor frame into a button or a grant.
function processors(name,p){
 if(name==='Venmo')return ['PayPal','Braintree'];
 // A possible checkout dependency only. A shopping preference or a
 // processor on an unrelated page cannot create a wallet association.
 if((name==='Apple Pay'||name==='Google Pay')&&p?.checkout&&p.requested&&
    p.provider===name&&p.focus===name)return ['Adyen'];
 return [];
}
function relevant(name,candidate,p){
 return !name||name===candidate||processors(name,p).includes(candidate);
}
const marked=['scan','visible','frame','review'];
const afterMark=status=>({scan:'scan-found',visible:'found',frame:'frame-found',review:'review-found'})[status]||status;
// A new inspection is read-only. Its result cannot undo a prior dispatch,
// including one whose delivery could not be confirmed.
function dispatchMessage(p,name){
 const last=p.lastDispatch;
 if(!last||last.provider!==name||!['sent','unknown'].includes(last.status))return '';
 if(p.provider===name&&afterMark(p.status)==='scan-found')
  return 'I found a graphic labeled as a '+name+' scan code. I could not verify its contents. Check the recipient, amount and frequency on your phone before approving.';
 if(p.provider===name&&p.status==='scan-multiple')return 'I found several possible scan codes. I did not choose one or retry the click.';
 return last.message;
}
function explainHold(p){
 const name=p.reference;
 const prior=dispatchMessage(p,name);
 if(prior)return prior;
 const status=afterMark(p.status);
 const start='I did not click '+name+'. ';
 if(status==='disabled')return start+'The button was disabled when I checked.';
 if(status==='frame-found'||status==='frame-below')return start+'I could see the frame, but its contents were private. I could not verify a button inside it.';
 if(status==='multiple'||status==='scan-multiple')return start+'I found several possible matches and could not verify which one to use.';
 if(status==='scan-found')return start+'The page already showed a labeled scan code. Check the recipient and total on your phone before approving.';
 if(!['review-found','review-below','found','below'].includes(status)&&p.heldProvider!==name)
  return start+'I could not verify a single usable control on the last check.';
 const next=phoneWallets.includes(name)?' Type "I authorize you to click '+name+'" to review one click in a desktop confirmation.':' Asking again only rechecks the page.';
 return start+'The site controls what that button does. It could submit the form or start a payment. I cannot verify that it only opens '+(p.phone?'a QR code':'the wallet')+'.'+next;
}
function explain({provider,status,matched,other,embedded,checkout,denied,pendingProcessor,loadedProcessor,deniedProcessor,checks=0}){
 const name=provider||'wallet';
 if(status==='scan-multiple')return 'I found more than one possible scan code. I did not select one or send payment input.';
 if(status==='scan'||status==='scan-found')return 'I brought a graphic labeled as a '+name+' scan code into view. I did not verify its contents or send payment input. Check the recipient, amount and recurrence on your phone before approving.';
 if(status==='visible')return 'I highlighted the '+name+' button. I did not click it. This button may start a payment immediately. Check the recipient, total and frequency before using it yourself.';
 if(status==='found')return 'I found '+(name==='Apple Pay'?'an ':'a ')+name+' button on the merchant page. '+(checkout?'Check the total before you use it.':'Use Find '+name+' to highlight it. You control the payment.');
 if(status==='below')return 'I found a '+name+' button outside the visible area. Choose Find '+name+' to show it. You control the payment.';
 if(status==='review')return (checkout?'The payment page is open. ':'')+'I outlined '+(name==='Apple Pay'?'an ':'a ')+name+' payment control. It may submit the form. Check the amount and frequency yourself. I sent no payment input.';
 if(status==='review-found'&&checkout)return 'I found a '+name+' payment control. It may submit the form. I did not click it.';
 if(status==='review-found'||status==='review-below')return 'I found a '+name+' payment control'+(status==='review-below'?' outside the visible area':'')+'. Use Find '+name+' to outline it. It may submit the form. I did not click it.';
 if(matched&&!provider)return 'There is a pending provider request under Payment frames. Check its domain before deciding whether to allow a reload. This does not establish which wallets the merchant offers.';
 if(matched)return name+' requested a frame that Sites blocked. Review the exact address under Payment frames above the chat box. Allowing it reloads the tab and does not authorize payment or guarantee that the wallet will appear.';
 if(status==='frame')return 'I outlined the '+name+' frame on the merchant page. Look inside that outline for the payment option. The contents are private, so I cannot confirm a button is available. I did not click anything.';
 if(status==='frame-found'||status==='frame-below')return 'The merchant page has a '+name+' frame. Choose Find '+name+' to show its location. The contents are private and no button is confirmed.';
 if(status==='disabled')return 'The merchant shows a disabled '+name+' button. Check the required checkout choices yourself, then try Find '+name+' again.';
 if(status==='multiple')return 'There is more than one possible '+name+' button. Choose the one for your order on the merchant page. I did not click either.';
 if(embedded)return 'A '+name+' frame is present. Its contents stay private. No additional permission for that frame is waiting. Check the wallet area in the merchant tab.';
 const intro=checkout?'Checkout is private. ':'';
 const probes=status==='missing'?'I checked the merchant page'+(checks>1?' again':'')+' and found no identifiable '+name+' button. ':
  status==='unavailable'?'The merchant control check was inconclusive. ':'';
 if(pendingProcessor)return probes+'Payment frames shows a blocked '+pendingProcessor+' frame. It may support '+name+', but does not establish that '+name+' is offered. Review the exact host before choosing whether to reload.';
 if(loadedProcessor)return probes+'A '+loadedProcessor+' frame is loaded. Its contents are private. I cannot confirm a '+name+' button inside it. No click was sent.';
 if(deniedProcessor)return probes+'A '+deniedProcessor+' resource was blocked. No frame permission is waiting for it. This alone cannot establish whether '+name+' is offered.';
 if(status==='unavailable'&&!denied)return probes+'Try Find '+name+' once the page settles. I sent no payment input.';
 if(checks>1&&status==='missing'&&!other&&!denied)return probes+'A private page alone does not trigger a prompt. I cannot verify what is inside a private frame. No click was sent.';
 const review=other?'A blocked frame for a different provider does not confirm '+name+'. ':'';
 if(denied)return intro+'A '+name+' resource was blocked by a site or privacy rule. There is no eligible frame permission to grant here. I cannot confirm wallet availability.';
 const reason=provider?'I have not seen a pending '+name+' frame request yet. A private page alone does not trigger a prompt. ':'I have not seen a payment frame request yet. ';
 if(!provider)return intro+reason+'A private page alone does not trigger a permission prompt. Choose a wallet below to check for a button on the merchant page.';
 if(status==='missing')return intro+review+'I could not find a visible '+name+' button on this page yet. A private page alone does not trigger a prompt. If a '+name+' request arrives later, check Payment frames above the chat box.';
 return intro+review+reason+'I could not verify the '+name+' button. Check the merchant tab when it finishes loading. Only you can authorize payment.';
}
class Wallet{
 constructor({tab,gate,notices,publish,focus,focusPopup,probe=locate,busy=()=>false,redraw=()=>{},preference=()=>null,owner=()=>null}){
  Object.assign(this,{tab,gate,notices,publish,focus,focusPopup,probe,busy,redraw,preference,owner});
  this.pages=new WeakMap();
  this.rechecks=new WeakMap();
  this.manualPages=new WeakSet();
  this.watches=new WeakMap();
 }
 page(wc){
  if(!wc||wc.isDestroyed())return null;
  const url=wc.getURL();
  if(!eligible(this.gate(),url))return null;
  const prior=this.pages.get(wc),owner=this.owner();
  if(prior&&prior.owner===owner&&prior.url===url&&prior.frame===wc.mainFrame)return prior;
  const u=new URL(url),checkout=currentPaymentContext(url,wc.mainFrame)==='checkout';
  const entry={url,owner,thread:Symbol('checkout'),reference:'',frame:wc.mainFrame,id:randomUUID(),checkout,cart:cartPath.test(u.pathname),
   pageHost:u.hostname,provider:'',status:'',denied:new Set(),seq:0};
  this.pages.set(wc,entry);
  return entry;
 }
 // A preference narrows the prompts without granting access. Keep it
 // with this document so late requests cannot replace the chosen wallet
 // with an unrelated SDK after the task ends. An explicit new task,
 // navigation or switch of provider supersedes it.
 pending(scanFor){
  const wc=this.tab(),p=this.page(wc);
  if(!p||!p.checkout&&!p.requested)return null;
  const reload=this.rechecks.get(wc);
  if(scanFor&&(!(reload||p).phone||(reload||p).reference!==scanFor))return null;
  if(reload)return reload.owner===p.owner&&reload.url===p.url&&reload.reference?reload.thread:null;
  return p.requested&&p.reference&&p.focus===p.reference&&p.provider===p.reference?p.thread:null;
 }
 // Naming the same button on a scan request should not reset the goal.
 // A different provider or an ordinary request to find a button starts fresh.
 scanRetry(input,mode,provider){
  return mode==='open'&&!!provider&&/\b(?:click|tap|press|hit|activate|push|select|open|launch|try|retry|use)\b/i.test(input)&&!!this.pending(provider);
 }
 route(input){
  const request=intent(input);
  // A question about a processor permission is still a check of the
  // selected wallet. A separate explicit search may change the target.
  if(isProcessor(request.provider)&&(request.mode==='help'||request.mode==='open'&&/\bstatus\b/i.test(input))){
   const p=this.page(this.tab());
   if(p?.reference&&p.provider===p.reference&&p.focus===p.reference&&processors(p.reference,p).includes(request.provider))
    return {provider:p.reference,mode:'help'};
  }
  return request;
 }
 plan(input){
  this.watches.delete(this.tab());
  const {mode,provider}=this.route(input),walletPending=this.pending();
  const reason=!!walletPending&&walletReason(input);
  const walletContinuation=reason||!!walletPending&&(!mode?walletFollowup(input,true):this.scanRetry(input,mode,provider));
  const inspect=walletContinuation||screenRequest(input)||walletFollowup(input)||screenshotStatus(input)||
   walletPending&&postClickRequest(input)==='status';
  return {walletTarget:reason?null:mode?provider||null:inspect?null:'',walletPending,walletContinuation};
 }
 preferred(wc){
  const p=this.page(wc);
  if(!p)return '';
  const target=this.preference(),pending=this.rechecks.get(wc);
  if(typeof target==='string'){
   if(p.reference&&providerKey(p.reference)===providerKey(target))p.focus=p.reference;
   else{p.focus=target;p.reference='';}
  }else if(pending?.url===p.url&&pending.owner===p.owner)p.focus=pending.provider;
  return p.focus??p.provider;
 }
 forPage(wc,items){
  const target=this.preferred(wc),p=target&&this.page(wc);
  return target?items.filter(x=>x.kind!=='payment'||relevant(target,x.provider,p)):items;
 }
 // Recheck once on the explicitly granted reload. Bind the request to a
 // live tab and exact document URL, retire it on failure or a different
 // navigation. Rechecking never reloads, grants access or clicks.
 resumeAfterGrant(wc,granted){
  this.rechecks.get(wc)?.();
  const p=this.page(wc),wanted=p&&(this.preferred(wc)||p.provider);
  const provider=wanted&&processors(wanted,p).includes(granted.provider)?wanted:granted.provider||p?.provider;
  // An infrastructure grant alone cannot select the processor as a wallet.
  if(isProcessor(provider)&&wanted!==provider)return;
  if(!p||wc!==this.tab()||!canFind(provider)||!wc.once)return;
  const phone=!!p.phone&&p.provider===provider;
  const {url,owner}=p;
  // Only a previously requested wallet may be referred to as "it". A
  // processor permission on its own cannot create a conversational target.
  const reference=p.reference===provider&&p.focus===provider?provider:'';
  // Retire the old result immediately, including a probe already in flight.
  // A failed reload can leave the original document in the same tab.
  ++p.seq;p.id=randomUUID();p.reference='';p.status='';p.until=0;
  let resolve;
  const ready=new Promise(done=>{resolve=done;});
  let timer,committed=false;
  const current=()=>!wc.isDestroyed()&&wc===this.tab()&&wc.getURL()===url&&this.owner()===owner;
  const cancel=()=>{
   resolve(null);
   clearTimeout(timer);
   wc.removeListener('did-navigate',navigated);
   wc.removeListener('did-navigate-in-page',inPage);
   wc.removeListener('did-finish-load',finish);
   wc.removeListener('did-fail-load',failed);
   wc.removeListener('destroyed',cancel);
   this.rechecks.delete(wc);
  };
  const navigated=(_e,u)=>{
   if(committed||u!==url||!current())return cancel();
   committed=true;
  };
  const inPage=(_e,u,top)=>{if(top!==false&&u!==url)cancel();};
  const failed=(_e,_code,_description,_url,top)=>{if(top!==false)cancel();};
  const finish=()=>{
   if(!committed||!current())return cancel();
   const next=this.page(wc);
   if(!next||next.seq||next===p)return cancel();
   next.reference=reference;
   if(reference)next.thread=p.thread;
   next.grantedFrame=granted.provider;
   next.phone=phone;
   next.provider=next.focus=provider;next.requested=true;
   if(reference&&require('./wallet-progress').rebind(wc,p,next))this.manualPages.add(wc);
   resolve(next);
   cancel();
   this.refresh();
   if(cancel.waiting)return; // the waiting request performs the fresh probe
   void this.inspect(wc,next,provider,!this.busy(),current).catch(()=>{
    if(current()&&this.page(wc)===next)this.refresh();
   });
  };
  this.rechecks.set(wc,Object.assign(cancel,{url,provider,owner,ready,reference,phone,thread:p.thread}));
  wc.on('did-navigate',navigated);
  wc.on('did-navigate-in-page',inPage);
  wc.on('did-fail-load',failed);
  wc.once('did-finish-load',finish);
  wc.once('destroyed',cancel);
  timer=setTimeout(cancel,30000);timer.unref?.();
 }
 leave(wc){
  require('./wallet-progress').leave(wc);
  this.watches.delete(wc);
  this.rechecks.get(wc)?.();
  const p=this.pages.get(wc);
  if(p){++p.seq;p.reference='';p.thread=Symbol('checkout');}
 }
 invalidate(wc){
  this.pages.delete(wc);
  if(wc===this.tab())this.publish(null);
 }
 blocked(wc,provider){
  const p=this.page(wc);
  if(!p)return;
  p.denied.add(provider);
  if(wc===this.tab())this.refresh();
 }
 popup(wc){
  if(!wc||wc!==this.tab())return;
  const p=this.page(wc);
  if(!p||!p.checkout&&!p.requested||p.popupBlocked)return;
  p.popupBlocked=true;
  this.refresh();
 }
 snapshot(wc,p){
  const notices=this.notices(p.url).filter(x=>x.kind==='payment');
  const provider=this.preferred(wc)||p.provider;
  const matched=notices.some(x=>!provider||x.provider===provider);
  const embedded=!!provider&&hasFrame(wc,provider);
  const related=processors(provider,p);
  const pendingProcessor=related.find(name=>notices.some(x=>x.provider===name));
  const loadedProcessor=related.find(name=>hasFrame(wc,name));
  const deniedProcessor=related.find(name=>p.denied.has(name));
  const held=p.heldProvider===provider&&p.provider===provider&&['missing','unavailable'].includes(p.status);
  const prior=dispatchMessage(p,provider);
  // A late frame request can arrive after the original observation timed
  // out. Preserve the dispatch history and show the new actionable notice.
  const late=prior&&pendingProcessor&&['pending','unchanged','disabled'].includes(p.lastDispatch.stage)&&
    !['scan','scan-found','frame','frame-found'].includes(p.status);
  const permission=late?'Payment frames now shows a blocked '+pendingProcessor+' frame. It may support '+provider+'. Review the exact host before choosing whether to reload.':'';
  const popup=p.popupBlocked?(p.checkout?'The checkout requested a new window. Choose Open in browser to continue and check the total there.':'This wallet needs a new window. Check the merchant page before continuing manually.'):'';
  const watching=p.watching&&pendingProcessor&&provider===p.provider&&!popup&&!matched;
  const message=watching?'Watching for a separate '+provider+' button. No checkout click was sent. Sites blocked a '+pendingProcessor+' frame. Allowing the frame reloads checkout.':
   prior?[prior,popup,permission].filter(Boolean).join(' '):held?'I found a protected '+provider+' control on this form. I did not click it. I could not isolate a wallet launcher to highlight.':popup||explain({...p,provider,status:provider===p.provider?p.status:'',matched,embedded,other:!matched&&notices.length>0,
   pendingProcessor,loadedProcessor,deniedProcessor,denied:p.denied.has(provider)});
  return {id:p.id,tabId:wc.id,pageHost:p.pageHost,checkout:p.checkout,popupBlocked:!!p.popupBlocked,provider,status:provider===p.provider?p.status:'',message,
   ...(prior?{dispatch:p.lastDispatch.status,stage:late?'permission':p.lastDispatch.stage,setupOnly:p.lastDispatch.setupOnly===true}:{}),
   ...(watching?{stage:'watching'}:{}),
   ...(!prior&&!watching&&!p.popupBlocked&&provider===p.provider&&phoneWallets.includes(provider)&&['found','review-found'].includes(afterMark(p.status))?{reviewable:true}:{}),
   phone:!!p.phone,choices:provider?(canFind(provider)?[provider]:[]):findable,
   canReturn:p.checkout&&!!cartFromHistory(wc,p.url,this.gate())};
 }
 refresh(){
  const wc=this.tab(),p=this.page(wc);
  if(!p||!p.checkout&&!p.requested)return this.publish(null);
  // "visible" refers to a short highlight. Never promise it on a tab switch.
  if(Date.now()>p.until&&marked.includes(p.status))p.status=afterMark(p.status);
  this.publish(this.snapshot(wc,p));
 }
 async inspect(wc,p,provider,reveal,isActive,onlyVisible=false,cartReady=false){
  const seq=++p.seq;
  if(provider)p.focus=provider;
  const valid=()=>isActive()&&wc===this.tab()&&this.page(wc)===p&&seq===p.seq;
  if(!valid())return null;
  const waiting=()=>this.notices(p.url).some(x=>x.kind==='payment'&&relevant(provider,x.provider,p));
  let status='';
  if(canFind(provider)){
   if(reveal)this.redraw();
   if(p.phone&&phoneWallets.includes(provider)&&reveal&&!onlyVisible&&!cartReady)protectScanView(wc);
   const seekScan=p.phone&&phoneWallets.includes(provider)&&reveal;
   if(seekScan){
    // Wait briefly for a site-supplied display. Never start a payment flow
    // to obtain one. Revalidate the tab, document, owner and gate each time.
    for(const delay of [0,200,400,700]){
     if(delay)await new Promise(r=>setTimeout(r,delay));
     if(!valid())return null;
     status=await this.probe(wc,provider,{reveal:true,namedWallet:true,phone:true});
     if(status==='changed'||!valid())return null;
     if(status!=='missing')break;
    }
   }
   // Allow late mounting of an express checkout button. Read-only probes
   // may repeat, merchant input never does.
   const attempts=onlyVisible?[0]:p.checkout||p.cart||currentPaymentContext(p.url,wc.mainFrame)==='embedded'?[0,200,350,500,700,900]:[0,240,480];
   if(status==='multiple')status='scan-multiple';
   if(!['scan','scan-multiple'].includes(status))for(const delay of attempts){
    if(delay)await new Promise(r=>setTimeout(r,delay));
    if(!valid())return null;
    status=await this.probe(wc,provider,{reveal,namedWallet:true,reviewSubmits:true,
     preferScan:reveal&&!seekScan&&!onlyVisible&&!cartReady&&phoneWallets.includes(provider)});
    if(onlyVisible||status==='changed'||status==='scan-multiple'||marked.includes(status)||
       !cartReady&&!['missing','unavailable'].includes(status)||waiting())break;
   }
   // Scrolling to the wallet can make a lazy scan graphic appear. Check
   // once after layout settles, without activating the wallet or a frame.
   const switching=p.provider&&p.provider!==provider;
   if((seekScan||switching)&&reveal&&phoneWallets.includes(provider)&&!cartReady&&!onlyVisible&&['visible','review'].includes(status)){
    await new Promise(r=>setTimeout(r,180));
    if(!valid())return null;
    const late=await this.probe(wc,provider,{reveal:true,namedWallet:true,phone:true});
    if(late==='changed'||!valid())return null;
    if(late==='multiple')status='scan-multiple';
    if(late==='scan')status=late;
   }
  }
  if(!valid()||status==='changed')return null;
  if(onlyVisible&&!marked.includes(status))return null;
  // A verified quantity does not guarantee an express option. Allow the
  // normal checkout path only after a stable, unsuccessful read-only check.
  if(cartReady&&!marked.includes(status)&&!waiting())return {continueShopping:true};
  if(status==='scan'||status==='scan-multiple')p.phone=true;
  if(p.phone&&canFind(provider))protectScanView(wc);
  if(canFind(provider)&&(reveal||!['missing','unavailable',''].includes(status)))this.manualPages.add(wc);
  if(!reveal)status=afterMark(status);
  p.checks=status==='missing'?(p.provider===provider?(p.checks||0)+1:1):0;
  Object.assign(p,{provider,status,requested:true,until:Date.now()+5100});
  // A fresh user check can reopen a dismissed result, even on the same URL.
  p.id=randomUUID();
  const state=this.snapshot(wc,p);
  this.publish(state);
  if(marked.includes(status)){
   const timer=setTimeout(()=>{
    if(this.pages.get(wc)!==p||seq!==p.seq||p.status!==status)return;
    p.status=afterMark(status);
    if(wc===this.tab())this.refresh();
   },5300);
   timer.unref?.();
  }
  return state;
 }
 // A highlight is a handoff, never a capability. Keep the input lock
 // across tab changes, history.pushState and owner changes until the
 // main frame commits a replacement document.
 manualOnly(wc){return this.manualPages.has(wc);}
 documentChanged(wc){this.manualPages.delete(wc);retireScanView(wc);}
 // Follow a physical or desktop-confirmed action across a rerender or navigation.
 // Only the wallet preference can follow. Never reuse a field or authorize
 // input on a new document. A new task or a tab change retires the watch.
 followInput(wc,current=()=>false){
   if((this.busy()&&!current())||wc!==this.tab()||!wc.isFocused()||!this.manualOnly(wc))return;
   const p=this.page(wc),name=p?.reference;
   if(!p?.owner||!phoneWallets.includes(name)||p.focus!==name||p.provider!==name||
      !['visible','review','review-found','found','frame','frame-found'].includes(p.status))return;
   // A scan screen can appear on the same URL before the first probe.
   protectScanView(wc);
   const ticket={};
   this.watches.set(wc,ticket);
   const valid=()=>this.watches.get(wc)===ticket&&(!this.busy()||current())&&!wc.isDestroyed()&&
    wc===this.tab()&&this.owner()===p.owner;
   const watch=async()=>{
    for(const wait of [240,410,750,1400,2400,3900]){
     await new Promise(resolve=>{const t=setTimeout(resolve,wait);t.unref?.();});
     if(!valid())break;
     if(wc.isLoadingMainFrame?.())continue;
     const next=this.page(wc);
     if(!next||next.requested&&next.provider!==name)break;
     const same=()=>valid()&&this.page(wc)===next;
     const scan=await this.probe(wc,name,{phone:true,namedWallet:true});
     if(!same())continue;
     if(['scan','scan-below'].includes(scan)){
      next.phone=true;
      const found=await this.inspect(wc,next,name,true,same);
      if(found&&same()&&found.status==='scan'){next.reference=name;break;}
     }else if(next!==p&&!next.requested){
      const control=await this.probe(wc,name,{namedWallet:true,reviewSubmits:true});
      if(!same()||!['visible','below','review','review-below','frame','frame-below'].includes(control))continue;
      const found=await this.inspect(wc,next,name,true,same);
      if(found&&same()&&marked.includes(found.status))next.reference=name;
     }
    }
   };
   const cancel=()=>{if(this.watches.get(wc)===ticket)this.watches.delete(wc);};
   void watch().catch(()=>{}).finally(cancel);
   return cancel;
 }
 watchUser(wc){
  const start=()=>this.followInput(wc);
  wc.on('before-mouse-event',(_e,event)=>{if(event.type==='mouseDown'&&event.button==='left')start();});
  wc.on('before-input-event',(_e,event)=>{if(event.type==='keyDown'&&!event.isAutoRepeat&&['Enter',' '].includes(event.key))start();});
  wc.once('destroyed',()=>this.watches.delete(wc));
 }
 async handle({input,phase,thread,localCheck,protectedMatch,lookForScan},isActive=()=>true){
  const wc=this.tab(),reload=this.rechecks.get(wc);
  const {provider,mode}=this.route(input);
  const retry=(phase==='inspect'||phase==='start')&&this.scanRetry(input,mode,provider);
  const screen=phase==='inspect'||retry;
  if((!mode&&!screen)||!isActive())return null;
  const currentThread=screen&&(localCheck?this.page(wc)?.thread:this.pending());
  if(thread&&(thread!==currentThread||mode==='open'&&provider&&!retry&&!localCheck))return {message:'The checkout changed. I did not click anything.'};
  if(walletReason(input)){
   const p=this.page(wc);
   if(reload||!p||!this.pending()||p.thread!==currentThread||provider&&providerKey(provider)!==providerKey(p.reference))
    return {message:'I have no matching wallet check for this page. I sent no click.'};
   return {walletReasonAnswered:true,message:explainHold(p)};
  }
  const follow=retry||screen&&walletFollowup(input,!!currentThread);
  if(follow&&reload){
   // A user can reply while the approved frame reload is still in flight.
   // Never inspect the old button or fall through to a model screenshot.
   if(reload.owner!==this.owner())return {message:'The checkout changed. No wallet control was checked or clicked.'};
   let timeout,next;
   reload.waiting=true;
   try{
    next=await Promise.race([reload.ready,new Promise(done=>{timeout=setTimeout(()=>done(null),2500);})]);
   }finally{clearTimeout(timeout);reload.waiting=false;}
   if(!isActive())return null;
   if(!next||wc!==this.tab()||this.page(wc)!==next){
    return {message:this.rechecks.get(wc)===reload?
     'The payment page is still reloading. Frame permission only allows the frame to load. I sent no payment input. The wallet panel will recheck when the page loads.':
     'The payment page changed or the reload failed. I could not verify the new wallet control. I sent no payment input.'};
   }
  }
  const p=this.page(wc);
  if(!p)return null;
  const target=provider||this.preferred(wc)||p.provider;
  const panel=panelRequest(input);
  // On a public cart follow an ordinary link when checkout was requested.
  // Never infer a destination from an amount, payment brand or form handler.
  if(!localCheck&&!screen&&p.cart&&!p.checkout&&!this.manualOnly(wc)&&!this.rechecks.has(wc)&&
     (checkoutDestination(input)||phase==='cart-ready'&&phoneWallets.includes(provider)&&
      /\b(?:go to|continue to|proceed to|take me to|get me to|open|bring me to) (?:the )?check ?out\b/i.test(input)&&
      !/\b(?:not|don't|never|without|avoid|skip|cancel|before|unless|if)\b/i.test(input))){
   const current=()=>isActive()&&wc===this.tab()&&this.page(wc)===p&&!this.manualOnly(wc);
   const href=await cartDestination(wc,current);
   if(!current())return {message:'The cart changed during the check. I did not open checkout.'};
   if(href&&eligible(this.gate(),href)&&!this.gate().denied.has(new URL(href).hostname)){
    const changed={message:'I could not verify the checkout page. I sent no payment input.'};
    try{await wc.loadURL(href);}catch{return changed;}
    const fresh=()=>isActive()&&wc===this.tab()&&this.owner()===p.owner&&!wc.isDestroyed()&&
     wc.getURL()===href&&wc.mainFrame.url===href&&eligible(this.gate(),href);
    if(!fresh()||!await checkoutVisible(wc)||!fresh())return changed;
    const next=this.page(wc);
    if(!next?.checkout)return changed;
    if(phoneWallets.includes(provider)){
     const result=await this.inspect(wc,next,provider,true,fresh);
     if(!result||!fresh())return changed;
     next.reference=provider;
     return {navigated:true,paymentId:next.id,provider,status:result.status,checkout:true,
      checkoutVisible:true,reachedWallet:marked.includes(result.status),message:'I opened checkout. '+result.message};
    }
    return {navigated:true,checkout:true,checkoutVisible:true,message:'I opened the checkout page. I sent no payment input.'};
   }
  }
  if(!localCheck&&phoneWallets.includes(target)&&(follow||phase==='start'&&mode==='open')&&this.focusPopup?.(wc,target)){
   p.reference=p.focus=p.provider=target;
   return {nativeStage:'provider',paymentId:p.id,checkout:true,provider:target,reachedWallet:true,
    message:'I brought the existing '+target+' window forward. Check the details there. No new payment was started.'};
  }
  // After a public setup, recheck for a merchant-supplied code before
  // highlighting a launcher. Do not treat an optional provider as permission.
  if(phase==='blocked'&&mode==='task'&&lookForScan&&phoneWallets.includes(provider))p.phone=true;
  if(phase==='blocked'&&protectedMatch&&provider)p.heldProvider=provider;
  if(phoneRequest(input)&&target&&(!screen||follow)){
   if(!phoneWallets.includes(target)){
    if(!p.checkout&&mode==='task'&&phase!=='blocked'&&phase!=='finish')return null;
    this.manualPages.add(wc);
    return {message:'Phone handoff is limited to Google Pay, Venmo and Apple Pay. No payment control was activated.'};
   }
   if(!screen||p.reference===target)p.phone=true;
  }else if(provider&&mode==='open'&&!retry)p.phone=false;
  // No merchant field, frame contents, token, URL or guessed destination
  // goes into a handoff. A panel counts as shown only after UI acknowledgment.
  const finish=async(state,message=state.message)=>{
   const valid=()=>isActive()&&wc===this.tab()&&this.page(wc)===p&&p.id===state.id;
   const stale={message:'The tab changed during the wallet check. I could not verify the current payment page.'};
   if(!valid())return stale;
   const reachedWallet=['scan','scan-found','visible','found','review','review-found'].includes(state.status);
   if(provider&&state.provider===provider&&canFind(provider))p.reference=provider;
   let focusShown=false;
   if(this.focus&&(panel||p.checkout||phase==='blocked'||mode==='open'||reachedWallet)){
    try{focusShown=await this.focus({id:state.id,tabId:wc.id})===true;}catch{}
    if(!valid())return stale;
   }
   const prefix=panel?(focusShown?'I opened Wallet check for this tab. ':'I could not confirm the Wallet check panel opened. '):'';
   if(p.phone&&state.status!=='scan'&&state.status!=='scan-found'){
    message='I could not verify a scan screen. '+message;
   }
   return {paymentId:state.id,message:prefix+message,status:state.status,provider:state.provider,checkout:p.checkout,reachedWallet,focusShown};
  };
  if(!screen&&p.checkout&&checkoutDestination(input)){
   const visible=await checkoutVisible(wc);
   if(!isActive()||wc!==this.tab()||this.page(wc)!==p)
    return {message:'The tab changed before I could verify checkout. I sent no payment input.'};
   if(visible)return {message:'The checkout page is open. I left the payment controls untouched.',checkout:true,checkoutVisible:true};
  }
  const notices=this.notices(p.url).filter(x=>x.kind==='payment'&&relevant(target,x.provider,p));
  if(screen){
   // Inspect only an actual checkout or a tab with a protected provider
   // surface. Ordinary screenshot requests continue through view_page.
   const context=currentPaymentContext(p.url,wc.mainFrame);
   if(!context&&!notices.length&&!(p.requested&&p.provider&&(p.denied.size||p.grantedFrame))){
    if(!follow||!this.manualOnly(wc))return null;
    if(!p.reference)return {message:'Payment controls are manual on this page. I sent no input.'};
   }
   if(follow){
    // A bare pronoun is meaningful only if the current checkout document
    // has its own wallet request. Neither a prior tab, a processor frame
    // nor a model-proposed label can supply a target.
    if(!p.requested||!canFind(target)||p.provider!==target||p.focus!==target||p.reference!==target){
     if(!p.checkout&&!p.grantedFrame)return null;
     return {message:'I cannot tell which control you mean on this checkout page. Name the wallet to locate its button. I sent no input.'};
    }
    const previous=p.lastClickCheck,beforeId=p.id;
    const current=await this.inspect(wc,p,target,true,isActive);
    if(dispatchMessage(p,target))return current?finish(current):{message:dispatchMessage(p,target)};
    if(!current)return {message:'The tab changed before I could verify the wallet control. I did not click anything.'};
    const explainGrant=p.grantedFrame?'Allowing the '+p.grantedFrame+' frame lets it load. It does not authorize a wallet action. ':'';
    if(!current.popupBlocked&&['visible','review'].includes(current.status)&&/\b(?:click|tap|press|hit|activate|push|select)\b/i.test(input)){
     p.lastClickCheck={id:current.id,provider:target,status:current.status};
     const repeated=previous&&previous.id===beforeId&&previous.provider===target&&previous.status===current.status;
     if(current.status==='review'){
      const detail=repeated?'Rechecking the '+target+' payment control confirms where it is. The site could still submit the form when pressed.':
       'I outlined the '+target+' payment control. It may submit the form'+(p.phone?' before showing a QR code. I checked the page locally.':' before you can review payment.');
      return finish(current,explainGrant+'I did not click it. '+detail);
     }
     if(repeated)return finish(current,'I did not click it. I highlighted the '+target+' button again, but I cannot verify that pressing it only opens the wallet. Check the total before using it yourself.');
    }
    if(current.status==='visible'&&!current.popupBlocked)
     return finish(current,'I did not click it. I highlighted the '+target+' button again. It may start a payment, so use it directly on the merchant page.');
    return finish(current,explainGrant+current.message);
   }
   const state=await this.inspect(wc,p,target,false,isActive);
   if(!state)return {message:'The tab changed. No snapshot was taken or payment input sent.'};
   if(localCheck)return finish(state,dispatchMessage(p,target)?state.message:'I did not click anything. '+state.message);
   if(screenshotStatus(input))return {screenStatusAnswered:true,
    message:'I took no screenshot during this check. I inspected the merchant controls locally. '+state.message+' Choose View snapshot above chat for an image only you can see.'};
   return {message:state.message+' For a private screenshot, choose View snapshot above chat. Only you see the image. I did not capture or send any pixels.'};
  }
  if(phase==='cart-ready'){
   if(mode!=='task'||!p.cart||!canFind(provider))return null;
   const checked=await this.inspect(wc,p,provider,true,isActive,false,true);
   if(!checked)return {message:'The cart changed while I checked the wallet. Verify the current cart before continuing.'};
   if(checked.continueShopping)return null;
   return finish(checked);
  }
  // Do not interrupt product selection because a page includes a generic widget.
  if(!p.checkout){
   if(mode==='task'&&phase!=='blocked'&&phase!=='finish'){
    // A verified express button on the cart can be the requested destination.
    // An unrelated widget or a missing button must not stop shopping.
    if(!p.cart||phase!=='transition'||!canFind(target)){
     // On a preparation step let the normal public-surface gate decide
     // whether vision is available. This flag never authorizes a capture.
     return phase==='transition'&&preparation(input)&&!this.notices(p.url).some(x=>x.kind==='payment')&&
      !currentPaymentContext(p.url,wc.mainFrame)?{inspectPublic:true}:null;
    }
    const cart=await this.inspect(wc,p,target,true,isActive,true);
    return cart?finish(cart):null;
   }
   // An explicit request can check a button on any permitted HTTPS page,
   // including a single-page checkout with no recognizable route.
   const direct=mode!=='task'&&canFind(target);
   if(!direct&&!panel&&!p.cart&&!p.requested&&!notices.length&&phase!=='blocked'&&!hasFrame(wc,target))return null;
  }
  const result=await this.inspect(wc,p,target,mode!=='help'||panel,isActive);
  if(!result)return {message:'The tab changed during the wallet check. No payment input was sent. Recheck the current merchant tab.'};
  const prefix=result.canReturn&&/\b(?:cart|basket|bag)\b/i.test(input)?'To return to the cart, choose Back to cart above the chat box. ':'';
  let detail='';
  if(mode==='help'&&target&&['found','below','disabled','multiple','review-found','review-below'].includes(result.status)){
   const waiting=this.notices(p.url).find(x=>x.kind==='payment'&&relevant(target,x.provider,p));
   detail=waiting?'A '+waiting.provider+' frame permission is waiting under Payment frames. ':
    'No '+target+' frame permission is waiting. A private page alone does not trigger a prompt. ';
  }
  return finish(result,prefix+detail+result.message);
 }
 async action({id,action,provider:selected}={}){
  const wc=this.tab(),p=this.page(wc);
  if(!p||id!==p.id||!p.checkout&&!p.requested)throw Error('The page changed. Recheck the merchant tab.');
  if(action==='cart'){
   if(this.busy())throw Error('Wait for Aster to stop before leaving checkout.');
   const url=p.checkout&&cartFromHistory(wc,p.url,this.gate());
   if(!url)throw Error('No verified cart in the current tab history.');
   const target=canFind(p.provider)?p.provider:'';
   await wc.loadURL(url);
   // Restoring the known cart is the user's action. Never follow a
   // redirect into another page or synthesize a payment interaction.
   if(wc===this.tab()&&!wc.isDestroyed()&&wc.getURL()===url){
    const cart=this.page(wc);
    if(cart?.cart)await this.inspect(wc,cart,target,true,()=>!this.busy());
   }
   return {ok:true};
  }
  if(action!=='find')throw Error('Unknown wallet action.');
  const provider=selected??p.provider;
  const target=this.preferred(wc);
  if(!canFind(provider)||target&&target!==provider||!this.snapshot(wc,p).choices.includes(provider))throw Error('Choose a supported wallet on this page.');
  if(p.provider!==provider)p.phone=false;
  const result=await this.inspect(wc,p,provider,true,()=>true);
  if(!result)throw Error('The page changed. Recheck the current tab.');
  if(selected===provider)p.reference=provider;
  return {ok:true};
 }
}
module.exports={Wallet,explain,cartFromHistory,processors};
