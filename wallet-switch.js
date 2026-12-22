'use strict';
// Return to the public form the user actually used, without retaining a
// URL, rebuilding checkout parameters, or using a private page as a source.
const {createHash}=require('node:crypto');
const {restricted}=require('./private-surface');
const {siteDomain}=require('./site-gate');
const digest=s=>createHash('sha256').update(s).digest('hex');
function bookmark(wc,page,terms){
 try{
  if(!terms?.once||!Number.isSafeInteger(terms.base)||terms.base<=0||
    !Number.isSafeInteger(terms.cents)||terms.cents<terms.base||page.checkout||restricted(page.url))return;
  const h=wc.navigationHistory,index=h.getActiveIndex();
  if(index<0||h.getEntryAtIndex(index)?.url!==page.url)return;
  return {index,hash:digest(page.url),host:page.pageHost};
 }catch{}
}
function change(wallet,wc,t,provider,active){
 const mark=t.source,terms=t.terms,h=wc.navigationHistory;
 const stop=message=>({status:'blocked',message});
 const invalid=()=>stop('The original form or tab changed. I did not start a second payment.');
 const valid=()=>active()&&wallet.owner()===t.owner&&wallet.tab()===wc&&!wc.isDestroyed()&&
  !t.uncertain&&!t.running&&!t.conflict&&Date.now()<t.until;
 const permitted=url=>{
  const gate=wallet.gate();
  return gate.allowed(url)&&gate.inScope(url)&&!gate.authDenied(url)&&
   !gate.isSessionDemoted(url)&&!gate.denied?.has(siteDomain(url));
 };
 const entry=()=>{
  const url=h.getEntryAtIndex(mark.index)?.url;
  return !!url&&digest(url)===mark.hash&&permitted(url)&&!restricted(url);
 };
 let form,used=false;
 // Capture the checkout at planning time. A reload can replace t.page
 // while retaining both its URL and the trail object.
 const returned=t.returned,initial=returned?.page||t.page;
 const {thread,seq,lastDispatch:prior}=initial||{};
 const unchanged=()=>initial&&t.returned===returned&&(returned?.page||t.page)===initial&&
   initial.thread===thread&&initial.seq===seq&&initial.lastDispatch===prior;
 function onForm(p,options){
  // Inspecting the new wallet advances the form's sequence. Its thread
  // must survive, and the inspection must supply the live payment ID.
  const formThread=p.thread;
  const current=()=>valid()&&options.current()&&wallet.page(wc)===p&&p.thread===formThread&&!p.lastDispatch&&
    h.getActiveIndex()===mark.index&&entry()&&!wc.isLoadingMainFrame()&&
    p.frame===wc.mainFrame&&p.frame.url===p.url&&digest(p.url)===mark.hash&&!p.checkout;
  if(!current()||wallet.manualOnly(wc))return invalid();
  form={page:p,current};
  const {base,fees,once,cents}=terms;
  return {ready:true,terms:Object.freeze({base,fees,once,cents}),current};
 }
 const task='Prepare a one-time payment of $'+(terms.base/100).toFixed(2)+'. '+
   (terms.fees?'Cover the fees. ':'')+'Use '+provider+'.';
 return {task,provider,local:true,charge:t.charge,
  async begin(options){
   try{
    // Back already completed. A new explicit request can re-read this
    // unfinished form, never replay the old checkout or its approval.
    const supported=require('./wallet-intent').phoneWallets;
    if(!supported.includes(provider)||!supported.includes(t.provider)||provider===t.provider)return invalid();
    if(returned){
     if(used||!unchanged()||returned.provider!==provider||
        returned.page.thread!==returned.thread||returned.lifetime?.aborted||
        options.paymentLifetime!==returned.lifetime||options.preapproved?.()!==true)return invalid();
     used=true;
     if(!onForm(returned.page,options).ready)return invalid();
     form=null;
     if(!await options.confirmResume?.(provider,terms.cents))return stop('I left the original form paused. No wallet click was sent.');
     if(!unchanged()||returned.lifetime?.aborted||!options.preapproved())return invalid();
     const result=onForm(returned.page,options);
     if(result.ready)options.activity?.('Rechecking the original form for '+provider+' on this tab. No second back navigation.');
     return result;
    }
    const index=h.getActiveIndex();
    const same=()=>valid()&&options.current()&&unchanged()&&index>mark.index&&h.getActiveIndex()===index&&
     entry()&&wallet.page(wc)===t.page&&wc.mainFrame.url===t.page.url&&permitted(t.page.url)&&!wc.isLoadingMainFrame();
    if(used||!same()||!t.moved)return invalid();
    used=true;
    const signed=options.preapproved?.()===true;
    // A model proposal, a typed claim and a missing scan are all
    // insufficient evidence that a prior attempt is no longer pending.
    let clear=false;
    if(signed){
     clear=await options.confirmCancelled?.(t.provider,provider,terms.cents)===true;
     if(!same()||!options.preapproved())return invalid();
     if(!clear)return stop('Your session approval is still on. '+t.provider+' may still be pending. I did not start '+provider+'.');
    }
    if(await options.confirm({kind:'change',host:new URL(t.page.url).hostname,sourceHost:mark.host,
       previous:t.provider,provider,cents:terms.cents,ready:signed&&clear,charge:t.charge,terms})!==true)
     return stop(options.capDenial?.()||'I kept the previous checkout open. No new payment was started.');
    if(!same())return invalid();
    options.activity?.('Returning to the original form to recheck the amount, fee and frequency for '+provider+'.');
    await options.back(wc,mark.index,same);
    if(!valid()||!options.current()||!entry()||h.getActiveIndex()!==mark.index||wc.isLoadingMainFrame()||wallet.manualOnly(wc))return invalid();
    const p=wallet.page(wc);
    if(!p||p===t.page||p.checkout||p.frame.url!==p.url||digest(p.url)!==mark.hash)return invalid();
    const result=onForm(p,options);
    if(result.ready&&signed&&clear)
     t.returned={page:p,thread:p.thread,provider,lifetime:options.paymentLifetime};
    return result;
   }catch{return invalid();}
  },
  review(reply,options){
   const {page:p,current}=form||{};form=null;
   if(!p||!current()||!options.current()||reply.paymentId!==p.id||
      reply.provider!==provider||!reply.reachedWallet||!['visible','review','found','review-found'].includes(reply.status))return invalid();
   const checked=options.terms;
   if(!checked?.once||checked.base!==terms.base||checked.fees!==terms.fees||checked.cents!==terms.cents)
    return stop('The new setup does not match the previous amount, fees and frequency. I sent no wallet click.');
   // End recovery before any action that might dispatch.
   delete t.returned;
   const run=require('./wallet-once').request(wallet,'click '+provider);
   return run?run({...options,current:()=>current()&&options.current()}):invalid();
  }};
}
module.exports={bookmark,change};
