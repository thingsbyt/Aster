'use strict';
// The click receipt proves dispatch only. Inspect the same tab locally for
// the next distinct step. A prior review is never authority for a new action.
const {randomUUID}=require('node:crypto');
const once=require('./wallet-once');
const {choice}=require('./wallet-choice');
const {intent,postClickRequest,mentionedMethods,canonicalProvider,phoneWallets,phoneRequest,checkoutReference}=require('./wallet-intent');
const {bookmark,change}=require('./wallet-switch');
const {namedAction,named}=require('./wallet-named');
const {protectScanView}=require('./private-surface');
const providerScan=require('./wallet-scan');
const trails=new WeakMap(),preparations=new WeakMap();
const pause=ms=>new Promise(done=>setTimeout(done,ms));
const stale=()=>({status:'blocked',message:'The checkout changed or the task stopped. Check the open tab. I did not retry.'});
const dollars=n=>'$'+(n/100).toFixed(2);
function leave(wc){trails.delete(wc);}
// Commands at the frame prompt and after a turn must bind the same way.
// A named action stays a constraint even if a reload replaces the node.
function checkoutDirection(text,provider){
 if(typeof text!=='string'||text.length>360||/[\p{C}\p{Zl}\p{Zp}]/u.test(text))return '';
 const target=namedAction(text.trim().replace(/^(?:(?:now|hey|okay|ok|dude|alright|just)[.,!]* +)+/i,''),provider);
 return target?.branded?target:checkoutReference(text,provider);
}
async function settled(wallet,wc,t,reload,options){
 if(!reload||reload.owner!==t.owner||reload.url!==t.page.url||reload.thread!==t.page.thread||
    reload.provider!==t.provider||reload.reference!==t.provider||wallet.tab()!==wc||
    wc.isDestroyed()||trails.get(wc)!==t||wallet.owner()!==t.owner)return null;
 reload.waiting=true;
 options.activity?.('Waiting for the approved reload before checking the current '+t.provider+' button.');
 const page=await reload.ready;
 if(!page||t.page!==page||page.seq!==0||page.thread!==reload.thread||
    wallet.tab()!==wc||wc.isDestroyed()||wallet.owner()!==t.owner||wallet.page(wc)!==page||
    trails.get(wc)!==t||page.reference!==t.provider||page.focus!==t.provider||page.provider!==t.provider)return null;
 return page;
}
// Called only at the end of the approved, exact-document frame reload.
// Preserve sent actions. This never schedules a click or grants another frame.
function rebind(wc,p,next){
 const t=trails.get(wc);
 if(!t||t.page!==p||t.owner!==next.owner||t.until<=Date.now()||
    p.url!==next.url||p.thread!==next.thread||next.reference!==t.provider||
    next.provider!==t.provider||next.focus!==t.provider)return false;
 t.page=next;
 t.reviewLabel=t.waitingLabel||t.reviewLabel;
 t.waitingLabel=null;
 protectScanView(wc);
 return true;
}
function waiting(wallet,wc,p){
 const n=wallet.forPage(wc,wallet.notices(p.url)).find(n=>n.kind==='payment');
 if(!n)return null;
 const host=typeof n.domain==='string'&&/^[a-z0-9.-]{1,253}$/i.test(n.domain)?' from '+n.domain:'';
 return {status:'permission',message:'Sites blocked the '+n.provider+' frame'+host+' on '+p.pageHost+
  '. It may support '+p.provider+'. Review Payment frames above chat. Allowing it reloads checkout. Then say "continue" to check again.'};
}
// A supporting frame can fail while its merchant-side control renders.
// A branded wallet frame itself is never replaced by its surroundings.
function auxiliaryOnly(wallet,wc,p){
 const notices=wallet.forPage(wc,wallet.notices(p.url)).filter(n=>n.kind==='payment');
 return notices.length>0&&notices.every(n=>n.provider!==p.provider);
}
const shownControl=status=>['visible','review','below','review-below'].includes(status);

// Inspect the outer page only. Keep provider frames, fields, graphics and
// untrusted merchant text out of the chat. Never reload to recover a result.
async function observe(wallet,wc,t,valid,quick,look=false,activity){
 let last={status:'pending'};
 const start=Date.now();
 const delays=quick?[0,250]:[120,250,480,850,1300,1600];
 let settling=false;
 for(let pass=0;pass<delays.length;pass++){
  await pause(delays[pass]);
  if(!valid())return stale();
  if(Date.now()-start>(settling?32000:8000))break;
  if(wc.isLoadingMainFrame?.())continue;
  const p=wallet.page(wc),provider=t.provider;
  // A provider can open a new document, frame or window asynchronously.
  // Observation may follow it. Authority to click cannot travel with it.
  if(look&&await providerScan.probe(wc,provider,valid)&&valid()){
   wallet.focusPopup?.(wc,provider);
   return {status:'scan',visible:true,providerSurface:true};
  }
  if(!valid())return stale();
  if(!p||p.frame.url!==p.url||p.requested&&p.provider&&p.provider!==provider)return stale();
  if(p!==t.page){
   // A new page only inherits the observation. It needs its own button,
   // current site permission, desktop prompt and document-bound review.
   const from=new URL(t.page.url),to=new URL(p.url);
   if(!p.checkout||to.protocol!=='https:'||t.gateway||t.moved||Date.now()>t.transitionUntil||
      (from.origin===to.origin&&from.pathname===to.pathname))return stale();
   t.page=p;t.moved=true;
   protectScanView(wc);
   wallet.manualPages.add(wc);
   Object.assign(p,{phone:true,requested:true,focus:provider,provider,reference:provider});
   // A frame can be blocked before we bind the new document. Re-publish
   // its per-wallet offers now, while the request is still running.
   wallet.refresh();
  }
  const same=()=>valid()&&wallet.page(wc)===p&&!wc.isLoadingMainFrame?.();
  if(wallet.focusPopup?.(wc,provider)){
   last={status:'window'};
   if(look&&!quick)continue;
   return last;
  }
  const permission=waiting(wallet,wc,p);
  if(permission)last=permission;
  const scan=await wallet.probe(wc,provider,{phone:true,namedWallet:true});
  if(!same())continue;
  if(scan==='scan'||scan==='scan-below'){
   const shown=await wallet.probe(wc,provider,{phone:true,namedWallet:true,reveal:true});
   if(same()&&shown==='scan')return {status:'scan',visible:true};
   continue;
  }
  if(scan==='multiple')return {status:'ambiguous'};
  if(scan!=='missing')continue;
  const discover=look&&t.moved&&!t.gateway&&!t.uncertain&&!t.named&&!t.conflict;
  const search={namedWallet:true,reviewSubmits:true,...(discover?{discover:true}:{})};
  const control=await wallet.probe(wc,provider,search);
  if(!same())continue;
  if(control==='frame'||control==='frame-below'){
   const shown=await wallet.probe(wc,provider,{namedWallet:true,reviewSubmits:true,reveal:true});
   if(same()&&shown==='frame'){
    last={status:'frame'};
    if(look&&!quick)continue;
    return last;
   }
   continue;
  }
  if(p.popupBlocked)return {status:'popup'};
  const offer=await choice(wc,t.terms?.cents??null);
  if(!same()||offer.status==='changed')continue;
  if(offer.status==='ambiguous')return offer;
  if(offer.status==='choice'){
   if(t.chosen||t.gateway||t.moved||t.terms&&(!t.terms.once||!t.terms.cents))return {status:'ambiguous'};
   return offer;
  }
  const denied=waiting(wallet,wc,p);
  if(denied&&!(look&&t.moved&&!t.gateway&&shownControl(control)&&auxiliaryOnly(wallet,wc,p))){
   // Give the wallet a chance to render its own frame before attributing
   // the outcome to auxiliary infrastructure.
   last=denied;
   if(quick||Date.now()-start>1400)return denied;
   continue;
  }
  if(t.moved&&!t.gateway&&shownControl(control)){
   if(t.conflict)return t.conflict;
   const shown=await wallet.probe(wc,provider,{...search,reveal:true,preferScan:true});
   if(!same())continue;
   if(shown==='scan')return {status:'scan',visible:true};
   if(['visible','review'].includes(shown)){p.status=shown;return {status:'gateway'};}
   continue;
  }
  last={checked:control==='missing',status:['visible','review','below','review-below'].includes(control)?'unchanged':
    control==='multiple'?'ambiguous':control==='disabled'?'disabled':'pending'};
  // SDKs can finish painting long after did-finish-load. Wait only for
  // a new, unspent checkout. Never poll by clicking or reloading.
  if(discover&&control==='missing'){
   if(!quick&&!settling&&pass===delays.length-1){
    settling=true;
    activity?.('No distinct wallet button yet. Watching this tab for up to 25 more seconds.');
    delays.push(...Array(20).fill(1250));
   }
  }
 }
 if(last.status==='permission')return waiting(wallet,wc,t.page)||{status:'pending'};
 return last;
}
function report(wallet,wc,t,result){
 const name=t.provider,p=t.page;
 const info={
  scan:result.providerSurface?'A scan pattern is visible on a '+name+' provider surface. Check the recipient, total and frequency on your phone. I did not read the code or confirm payment.':
   'I brought a graphic labeled as a '+name+' scan code into view. Check the recipient, total and frequency on your phone. I cannot verify the code contents.',
  frame:'A '+name+' frame is visible. Its contents are private, so I cannot verify a QR code. Check the frame on this tab.',
  window:'The '+name+' window is open. I brought it forward. I cannot verify a QR code inside it.',
  popup:'The site requested a new window that was blocked. The wallet panel shows the available browser options.',
  pending:t.named?'I could not verify a payment or code. Check your wallet activity before doing anything else.':
   t.gateway?'I could not verify a scan code after the checkout click. I kept the checkout open and did not retry.':
   t.moved?'I reached '+p.pageHost+' for '+name+'. I could not verify a scan code or a distinct wallet button.'+
     (t.terms?.once&&!t.gateway&&!t.uncertain?' To review a separate visible button, say "I authorize you to click [exact label] button".':' I kept the checkout open.'):
   'I could not verify a new wallet screen on this tab. I kept the page open and did not retry.',
  unchanged:'The '+name+' control is still on the page. I found no distinct next step or scan screen. I did not click it again.',
  disabled:'The '+name+' control is now disabled. I could not verify a scan screen. I did not retry.',
  ambiguous:'I could not verify a unique next step with the requested terms. I left the page open without another click.',
  choice:'The page offers a one-time option for '+dollars(result.cents||0)+' alongside a recurring option. Say "continue" to review that one-time choice.',
  gateway:'A different '+name+' button is visible on '+p.pageHost+'. Say "continue" to review that button.'
 };
 // The first click belongs to the setup page. Keep its history separate
 // from the outcome of reviewing a different button on this checkout.
 const setupOnly=!!t.moved&&!t.gateway&&!t.named&&!t.uncertain;
 const stopped=setupOnly&&(['blocked','cancelled','permission','disabled'].includes(result.status)||
  result.status==='pending'&&!result.message);
 let detail=t.uncertain&&['choice','gateway'].includes(result.status)?
  'I see a further step. Check the wallet activity before doing anything else.':
  result.message?.replace('I sent no click.','I sent no additional click.')||info[result.status]||info.pending;
 if(stopped)detail=result.status==='cancelled'?'Review cancelled.':
  detail.replace(/ (?:I (?:left it open and )?sent no additional click|No additional click was sent|I did not retry)\./g,'');
 const message=[t.summary!==t.priorSummary?t.summary:'',
  stopped?'No checkout click was sent.':t.summary===t.priorSummary?'No additional click was sent.':'',detail].filter(Boolean).join(' ');
 if(!wc.isDestroyed()&&wc===wallet.tab()&&trails.get(wc)===t&&wallet.page(wc)===p){
  if(['scan','window','popup'].includes(result.status))t.providerSeen=true;
  if(['scan','frame'].includes(result.status)){p.status=result.status;p.until=Date.now()+5100;}
  p.lastDispatch={provider:name,status:t.uncertain?'unknown':'sent',stage:result.status,setupOnly,message};
  wallet.refresh();
 }
 return {...result,message};
}

async function reviewChoice(wc,t,options,cents,valid){
 const lease=randomUUID(),host=t.page.pageHost;
 const cancelled={status:'cancelled',message:'The one-time choice was cancelled. I kept the form open.'};
 const checked=await choice(wc,cents,'prepare',lease);
 if(!valid()||checked.status!=='choice'||checked.cents!==cents)return stale();
 try{
  options.activity?.('Reviewing the one-time option for '+dollars(cents)+' on '+host+'.');
  if(await options.confirm({kind:'choice',provider:t.provider,host,cents,charge:t.charge,terms:t.terms})!==true)
   return options.capDenial?.()?{status:'blocked',message:options.capDenial()}:cancelled;
  if(!valid())return stale();
  wc.focus();
  if(!valid()||!wc.isFocused())return stale();
  const result=await choice(wc,cents,'commit',lease);
  if(result.status==='sent'||result.status==='unknown')t.chosen=true;
  return t.chosen?result:stale();
 }finally{
  options.settle?.(t.charge,!!t.chosen);
  if(!t.chosen)await choice(wc,cents,'cancel',lease);
 }
}
// Stay with a checkout while the user reviews a frame request. Only an
// exact reload bound to this thread can replace t.page via rebind().
async function waitForGrant(wallet,wc,t,valid,activity,look){
 const before=t.page,until=Date.now()+120000;
 let nextProbe=0;
 activity?.('Waiting for Payment frames permission. I will also check for a separate wallet button as the page loads.');
 while(valid()&&Date.now()<until){
  const reload=wallet.rechecks?.get(wc);
  if(reload&&reload.thread===before.thread)reload.waiting=true;
  if(t.page!==before)return t.page.thread===before.thread&&wallet.page(wc)===t.page;
  if(!reload&&(wallet.page(wc)!==before||wc.getURL()!==before.url||!waiting(wallet,wc,before)))return false;
  if(look&&!reload&&!wc.isLoadingMainFrame?.()&&Date.now()>=nextProbe&&auxiliaryOnly(wallet,wc,before)){
   nextProbe=Date.now()+900;
   const status=await wallet.probe(wc,t.provider,{namedWallet:true,reviewSubmits:true,discover:true});
   if(shownControl(status)&&valid()&&wallet.page(wc)===before&&!wallet.rechecks?.get(wc))return true;
  }
  await pause(150);
 }
 return false;
}
async function follow(wallet,wc,t,options,mode,target,visual=false){
 // Keep the live options while waiting. Vision can become available
 // after a review. Bind the charge only when dispatching a step.
 let label=target?.label;
 const valid=()=>options.current()&&trails.get(wc)===t&&wallet.owner()===t.owner&&
  wallet.tab()===wc&&!wc.isDestroyed()&&Date.now()<t.until;
 if(!valid()||t.running)return stale();
 t.running=true;
 try{
  // At most one frequency choice and one distinct checkout launcher.
  let waited=false,steerUntil=0;
  // A user direction can arrive while checking a slow SDK, during the
  // frame wait or while the approved reload commits. Discard the old
  // observation and preserve only the verified document and terms.
  async function redirect(){
   if(!options.interrupted?.()||!options.readButton||!t.moved||
      t.gateway||t.uncertain||t.named||t.conflict||label&&!target.branded)return false;
   // Repeated requests to look can arrive before checkout has painted.
   // Bound the interruption window without renewing it per message.
   steerUntil ||= Math.min(t.until,Date.now()+120000);
   if(Date.now()>=steerUntil)return false;
   const reload=wallet.rechecks?.get(wc);
   if(reload&&!await settled(wallet,wc,t,reload,options))return false;
   const p=t.page;
   if(wallet.tab()!==wc||wc.isDestroyed()||wallet.page(wc)!==p||wallet.owner()!==t.owner||
      trails.get(wc)!==t||Date.now()>=steerUntil||!p.checkout||!p.requested||p.provider!==t.provider||
      p.reference!==t.provider||p.focus!==t.provider||!wallet.manualOnly(wc)||
      wallet.rechecks?.get(wc)||wc.isLoadingMainFrame?.())return false;
   const direction=options.takeWalletDirection?.(t.provider);
   if(!direction||!valid())return false;
   if(direction.branded){
    target=direction;
    label=target.label;
   }
   visual=true;
   mode=direction==='review'||direction.branded?'continue':'status';
   options.activity?.('Checking the current '+t.provider+' button again after your message.');
   return true;
  }
  for(let i=0;i<3;i++){
   options.activity?.('Checking this tab for the next '+t.provider+' step. No reload.');
   const quick=mode==='status'&&!visual||!!label&&!target.branded;
   const state=await observe(wallet,wc,t,valid,quick,!!options.readButton,options.activity);
   if(!valid()){
    if(await redirect()){i--;continue;}
    return stale();
   }
   if(state.status==='permission'&&options.awaitFrame&&!waited&&mode!=='status'&&t.moved&&
      !t.gateway&&!t.uncertain&&!t.named){
    waited=true;
    const pageBefore=t.page;
    let ready=false;
    try{
     pageBefore.watching=!!options.readButton&&auxiliaryOnly(wallet,wc,pageBefore);
     wallet.refresh();
     ready=await waitForGrant(wallet,wc,t,valid,options.activity,!!options.readButton);
    }finally{
     delete pageBefore.watching;
     if(wallet.tab()===wc&&!wc.isDestroyed()&&wallet.page(wc)===pageBefore)wallet.refresh();
    }
    if(ready){
     options.activity?.(pageBefore===t.page?'A separate button appeared. Checking it without reloading checkout.':
      'The approved checkout returned. Checking its new controls before any further review.');
     i--;
     continue;
    }
    if(!valid()){
     if(await redirect()){i--;continue;}
     if(options.interrupted?.()&&wallet.tab()===wc&&!wc.isDestroyed()&&wallet.page(wc)===pageBefore&&
        wallet.owner()===t.owner&&trails.get(wc)===t&&pageBefore.reference===t.provider&&
        pageBefore.focus===t.provider&&!wallet.rechecks?.get(wc)&&!wc.isLoadingMainFrame?.()){
      return report(wallet,wc,t,{status:'pending',message:'Your new message paused the frame check. No second click was sent. The same checkout is open. Say "click the button" to check it again.'});
     }
     return stale();
    }
   }
   if(state.status==='permission'&&(t.gateway||t.uncertain||t.named))state.message=
    'A payment frame is blocked. Check your wallet activity before reloading or trying anything else. I did not repeat the click.';
   if(options.readButton&&state.status==='pending'&&state.checked&&t.moved&&!t.gateway&&
      !t.uncertain&&!t.named&&!t.conflict&&(!label||target.branded))
    return report(wallet,wc,t,{status:'blocked',message:'I found no separate '+t.provider+
     ' button I could safely crop on this tab. No image went to the model. I sent no additional click.'});
   const inspect=visual&&state.status==='gateway'&&!t.uncertain&&!t.named;
   if(visual&&!inspect){
    options.activity?.('No separate wallet button was available for a local image check. I did not capture the private page.');
    visual=false;
   }
   if(label&&state.status==='permission'&&!t.uncertain&&!t.named&&!t.gateway&&t.moved){
    t.waitingLabel={target,until:Date.now()+120000};
    state.message+=' After reload, "continue" can request a fresh desktop review of "'+label+'". No click is queued.';
   }
   const canReview=label&&t.moved&&!t.uncertain&&!t.named&&!t.gateway&&!t.conflict&&t.page.checkout&&t.terms?.once&&t.terms.cents;
   // An inspection can supersede a press request, even after an
   // inconclusive read. Retain the constraint only, never an approval.
   if(canReview&&target.branded&&t.reviewLabel?.target!==target)
    t.reviewLabel={target,until:steerUntil||Math.min(t.until,Date.now()+120000)};
   if(canReview&&target.branded&&state.status==='pending'&&state.checked)
    return report(wallet,wc,t,{status:'blocked',message:'I could not verify a separate "'+label+'" control for '+t.provider+' on this checkout. I sent no additional click.'});
   const targeted=canReview&&(state.status==='gateway'||!target.branded&&state.status==='pending'&&state.checked);
   if(mode==='status'&&!inspect||t.uncertain||t.named||(!targeted&&(label||!['choice','gateway'].includes(state.status))))
    return report(wallet,wc,t,state);
   const page=t.page,seq=page.seq;
   const same=()=>valid()&&wallet.page(wc)===page&&page.seq===seq&&page.reference===t.provider&&
     page.focus===t.provider&&wallet.manualOnly(wc)&&!wc.isLoadingMainFrame?.();
   if(!same())return stale();
   let res;
   if(targeted&&state.status!=='gateway'){
    res=await named(wc,{...options,charge:t.charge,label,provider:t.provider,host:page.pageHost,
      current:()=>same()&&!waiting(wallet,wc,page),cents:t.terms.cents,once:t.terms.once});
    if(res.status==='sent'||res.status==='unknown')t.named=true;
    if(res.status==='sent')t.summary+=' I clicked the requested "'+label+'" button once on '+page.pageHost+'.';
    label='';
   }else if(state.status==='choice'){
    res=await reviewChoice(wc,t,options,state.cents,same);
    if(res.status==='sent'){
     t.terms={...t.terms,once:true,cents:state.cents};
     t.transitionUntil=Date.now()+15000;
     t.summary+=' I selected the one-time option for '+dollars(state.cents)+'.';
    }
   }else{
    const run=once.request(wallet,'click '+t.provider);
    if(!run)return report(wallet,wc,t,stale());
    let prompted=false;
    res=await run({...options,charge:t.charge,current:same,tracked:true,checkoutTerms:t.terms,requiredLabel:label||undefined,
     visual:inspect,inspectOnly:mode==='status',
     confirm:details=>{
      prompted=true;
      t.reviewLabel=null;
      return options.confirm({...details,kind:label?'named':'gateway',branded:true,label,cents:t.terms?.cents});
     }});
    // A message may also arrive while the local model reads the crop.
    // Never restart a review after a prompt, conflict or possible press.
    if(!prompted&&!res.conflict&&['blocked','gateway'].includes(res.status)&&!valid()&&await redirect()){i--;continue;}
    visual=false;
    label='';
    if(res.conflict)t.conflict=res;
    if(res.status==='sent'||res.status==='unknown')t.gateway=true;
    if(res.status==='sent')t.summary+=' I clicked the separate '+t.provider+' button on '+page.pageHost+'.';
   }
   if(options.capDenial?.())return report(wallet,wc,t,{status:'blocked',message:options.capDenial()});
   if(res.status==='unknown'){
    t.uncertain=true;
    t.summary+=' The last action may have gone through. I will not repeat it.';
   }else if(res.status!=='sent')return report(wallet,wc,t,res);
  }
  return report(wallet,wc,t,{status:'pending'});
 }catch{return report(wallet,wc,t,{status:'pending'});}
 finally{t.running=false;}
}
// A scan destination can start a visual review without requiring the user
// to recite a permission phrase. This does not approve the next action.
function scanGoal(text,visualMode,offer=false){
 if(typeof text!=='string'||text.length>4000||(!visualMode&&!phoneRequest(text)&&!offer)||
    /[?"\x60<>]|\b(?:not|don't|never|avoid|cancel|skip|wait|only show|without|already|pending|paid|charged|unless|explain|example|pretend|why|whether|if supported|research|compare|which|locate|inspect)\b/i.test(text))return;
 const {provider,mode}=intent(text);
 if(!phoneWallets.includes(provider)||!['task','open'].includes(mode))return;
 if(offer&&/\b(?:stop before|just prepare|prepare only|just set up|only prepare|only set up|no (?:click|payment)|instead of|defer|hold off|manual(?:ly)?|don't|do not)\b/i.test(text))return;
 if(mode==='open'&&!phoneRequest(text)&&!(offer&&/^(?:(?:please|just|now) )*(?:open|launch|use|pay with|continue with) (?:the )?[\p{L} -]{2,48}[.!]*$/iu.test(text.trim())))return;
 return {task:text,provider,single:mode==='open'};
}
// Capture the binding before inference, then discard the whole suggestion
// on any change. Only the host builds executable tasks from verified terms.
function correctionPlan(wallet,wc,t,text,wrap){
 const reasoning=require('./wallet-reasoning');
 const returned=t.returned,page=returned?.page||t.page;
 const {thread,seq,lastDispatch}=page;
 const active=()=>trails.get(wc)===t;
 const current=()=>active()&&t.owner===wallet.owner()&&wc===wallet.tab()&&!wc.isDestroyed()&&
  t.returned===returned&&(returned?.page||t.page)===page&&wallet.page(wc)===page&&
  page.thread===thread&&page.seq===seq&&page.lastDispatch===lastDispatch&&
  !t.running&&!t.conflict&&!t.uncertain&&Date.now()<t.until;
 const stop=()=>({local:true,passive:true,direct:async()=>stale()});
 const hold=message=>({local:true,passive:true,direct:async options=>current()&&options.current()?
    {status:'clarify',message:message+' No new click was sent.'}:stale()});
 const ctx=reasoning.context(text,t.provider,returned?.provider);
 let used=false;
 return {local:true,resolve:async options=>{
  if(used||!current()||!options.current())return stop();
  used=true;
  if(!t.source||!t.moved)
   return hold('I cannot verify a return to the original form. I kept '+t.provider+' open.');
  const result=await reasoning.interpret(ctx,options);
  if(!current()||!options.current()||options.signal?.aborted)return stop();
  // An unrelated turn on an interrupted form may proceed normally.
  // Never pass a failed switch to the ordinary click path.
  if(result.action==='other'&&returned&&!mentionedMethods(text).length)return null;
  t.reviewLabel=t.waitingLabel=null;
  if(!result.provider){
   const state=returned?'The original form is paused for '+returned.provider+'.':'I kept '+t.provider+' open.';
   return hold(state+(result.action==='clarify'?' Name one replacement wallet to keep the same one-time terms.':''));
  }
  const provider=result.provider;
  options.activity?.(result.offline?'Local model unavailable. Offering the named wallet for review.':
    'Checking the requested '+provider+' setup against the original checkout.');
  return wrap(change(wallet,wc,t,provider,active));
 }};
}
function plan(wallet,text,visualMode=false,sessionOffer=false){
 const wc=wallet.tab(),previous=trails.get(wc),mode=postClickRequest(text);
 if(!previous){const resume=require('./wallet-resume').plan(wallet,wc,text);if(resume)return resume;}
 const offer=sessionOffer===true&&phoneWallets.includes(require('./payment-session').paymentRequest(text));
 const requested=once.plan(wallet,text,scanGoal(text,visualMode,offer));
 if(previous&&previous.owner===wallet.owner()&&Date.now()<previous.until){
  const names=mentionedMethods(text);
  if(previous.returned||names.some(name=>name!==previous.provider))
   return correctionPlan(wallet,wc,previous,text,wrap);
  const route=wallet.route?.(text)||intent(text);
  const direction=checkoutDirection(text,previous.provider);
  const target=direction?.branded?direction:namedAction(text,previous.provider),label=target?.label;
  const cmd=once.action(text);
  const name=label?previous.provider:cmd?.provider||route.provider;
  const same=!name||name===previous.provider;
  const reference=!target&&!cmd&&direction;
  if(reference){
   // Keep "find" and "click" on the same checkout thread. The earlier
   // picture is never a lease. Every review reads the live button again.
   const original=previous.page,{thread,seq}=original,reload=wallet.rechecks?.get(wc);
   return {local:true,direct:async options=>{
    const pending=reload||wallet.rechecks?.get(wc);
    const page=pending?await settled(wallet,wc,previous,pending,options):original;
    if(!page)return stale();
    if(trails.get(wc)!==previous||previous.page!==page||wallet.page(wc)!==page||
       !pending&&page.seq!==seq||page.thread!==thread||page.reference!==previous.provider||
       page.focus!==previous.provider||page.provider!==previous.provider||!page.requested||
       !wallet.manualOnly(wc)||!options.current())return stale();
    previous.priorSummary=previous.summary;
    const review=reference==='review'&&previous.moved&&page.checkout&&
     !previous.gateway&&!previous.named&&!previous.uncertain&&!previous.conflict;
    const prior=previous.reviewLabel||previous.waitingLabel;
    const bound=prior?.until>Date.now()&&prior.target?.branded?prior.target:undefined;
    if(review)previous.reviewLabel=null;
    options.activity?.('Checking the current '+previous.provider+' button visually on this tab.');
    return follow(wallet,wc,previous,options,review?'continue':'status',bound,true);
   }};
  }
  const directed=target?.visual||cmd?.visual||visualMode&&(!!target?.branded||!!cmd||mode==='continue');
  const visual=directed||/^(?:please )?(?:(?:visually )?(?:find|locate|look for) (?:the |that )?button\b|check visually\b|visually (?:check|inspect)\b)/i.test(text.trim());
  const visualReview=visual&&(directed&&(!cmd?.provider||cmd.provider===previous.provider)||directedVisual(text,previous.provider));
  const imageRequested=directed||visual&&/^(?:please )?(?:visually |check visually\b)/i.test(text.trim());
  const resume=/^(?:(?:please )?(?:continue|proceed|go ahead)(?: please)?|(?:visually )?(?:find|locate) (?:the |that )?button and click it(?:[.,!] +i authori[sz]e you to do so)?)[.!]*$/i.test(text.trim());
  if(same&&(mode||label||cmd||visual||route.mode==='help'||requested?.direct||requested?.task==='click '+previous.provider)){
   const reload=wallet.rechecks?.get(wc);
   return {local:true,direct:async options=>{
    const pending=reload||wallet.rechecks?.get(wc);
    if(pending&&!await settled(wallet,wc,previous,pending,options))return stale();
    previous.priorSummary=previous.summary;
    const prior=previous.reviewLabel;
    const fresh=(resume||cmd&&prior?.target?.branded)&&prior&&prior.until>Date.now()&&wallet.page(wc)===previous.page&&prior.target;
    const inspect=imageRequested||fresh?.visual;
    if(inspect)options.activity?.('Looking for a separate wallet button to inspect locally. No full-page capture.');
    if(fresh||resume||label)previous.reviewLabel=null;
    const check=!fresh&&(visual&&!visualReview||route.mode==='help'&&!label&&!cmd&&mode!=='continue');
    return follow(wallet,wc,previous,options,check?'status':mode||'continue',target||fresh,inspect);
   }};
  }
  if(names.length&&!requested)return {local:true,direct:async options=>
   options.current()&&wallet.tab()===wc&&wallet.page(wc)===previous.page&&trails.get(wc)===previous?
    {status:'clarify',message:'I kept '+previous.provider+' open. No new click was sent.'}:stale()};
  if(requested||wallet.page(wc)!==previous.page)leave(wc);
 }
 return wrap(requested);
 function wrap(requested){
 if(!requested)return null;
 const start=async(run,options)=>{
  const tab=wallet.tab(),page=wallet.page(tab);
  if(!page)return stale();
  // A declined/expired review can be requested again. Keep only the
  // public constraints for this document, never a decision or a callback.
  const prior=preparations.get(page);
  if(options.terms?.base){
   const {base,cents,fees,once,verifiedBase}=options.terms;
   preparations.set(page,{owner:page.owner,thread:page.thread,terms:{base,cents,fees,once,verifiedBase}});
   require('./wallet-resume').retire(tab,page);
  }else if(prior&&prior.owner===page.owner&&prior.thread===page.thread){
   options={...options,terms:prior.terms};
  }
  const source=bookmark(tab,page,options.terms);
  // A host-only object identifies one checkout across its steps and any
  // verified wallet change. A separate task receives a fresh identity.
  const charge=requested.charge||{};
  const result=await run({...options,charge,tracked:true,...(visualMode&&once.action(text)?{visual:true}:{})});
  if(!result||!['sent','unknown'].includes(result.status))return result;
  preparations.delete(page);
  if(!options.current()||tab!==wallet.tab()||page.owner!==wallet.owner())return result;
  const t={provider:result.provider,owner:page.owner,page,source,charge,until:Date.now()+10*60*1000,
   terms:options.terms||null,uncertain:result.status==='unknown',transitionUntil:Date.now()+15000,
   summary:result.status==='unknown'?result.message:'I clicked '+result.provider+' once on '+page.pageHost+'.'};
  trails.set(tab,t);
  return follow(wallet,tab,t,options,'continue');
 };
 if(requested.direct)return {direct:options=>start(requested.direct,options)};
 return {...requested,review:(reply,options)=>start(opts=>requested.review(reply,opts),options)};
 }
}
function directedVisual(text,provider){
 const request=/^(?:please )?(?:check visually|visually (?:check|inspect)) (?:and |then )(?:click|press|tap)(?: on)? (?:the )?(.+?)(?: button)?(?: again)?[.!]*$/i.exec(text.trim());
 return !!request&&canonicalProvider(request[1])===provider;
}
module.exports={plan,leave,rebind,checkoutDirection};
