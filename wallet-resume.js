'use strict';
// Only unfinished public setup terms live here. Never retain control numbers,
// field values, the user's message, an approval or an executable callback.
const {canonicalProvider,phoneWallets,postClickRequest,checkoutReference}=require('./wallet-intent');
const pending=new WeakMap();
function retire(wc,page){if(pending.get(wc)?.page===page)pending.delete(wc);}
function remember(wallet,wc,url,goal){
 if(!goal?.single||!goal.fees||!Number.isSafeInteger(goal.base)||goal.base<=0||
    !wc||wc!==wallet.tab()||wc.isDestroyed()||wc.isLoadingMainFrame?.())return;
 const page=wallet.page(wc),provider=canonicalProvider(goal.provider);
 if(!page?.owner||page.checkout||page.url!==url||page.owner!==wallet.owner()||
    wallet.manualOnly(wc)||!phoneWallets.includes(provider))return;
 pending.set(wc,{page,thread:page.thread,owner:page.owner,provider,base:goal.base,until:Date.now()+600000});
}
function continuation(text,provider){
 if(typeof text!=='string'||text.length>320||/[\r\n\d$?<>]/.test(text))return false;
 const s=text.trim().replace(/^(?:(?:hey|ok|okay|dude|please|alright|just)[.,!]* +)+/i,'');
 const parts=s.split(/[.!]+ */).filter(Boolean);
 let next=false;
 for(const part of parts){
  if(postClickRequest(part)==='continue'||checkoutReference(part,provider)==='review'){next=true;continue;}
  const action=require('./wallet-once').action(part);
  if(action&&(!action.provider||action.provider===provider)){next=true;continue;}
  if(!/^(?:(?:use|try) (?:your )?vision(?: if (?:necessary|needed))?|you(?:'ll| will| can) (?:do|handle|manage|solve|figure|work) (?:it|this|that)(?: out)?|i authori[sz]e you|please|thanks)$/i.test(part))return false;
 }
 return next;
}
function plan(wallet,wc,text){
 const saved=pending.get(wc);
 if(!saved)return;
 const {page,thread,owner,provider,base,until}=saved;
 const bound=()=>pending.get(wc)===saved&&wc===wallet.tab()&&!wc.isDestroyed()&&
  wallet.owner()===owner&&page.owner===owner&&page.thread===thread&&wallet.page(wc)===page&&!page.checkout&&!wc.isLoadingMainFrame?.()&&
  !page.lastDispatch&&Date.now()<until;
 if(!bound()){pending.delete(wc);return;}
 if(typeof text==='string'&&/\b(?:cancel|stop|never mind|nevermind|forget it|do not click|don't click)\b/i.test(text)){
  pending.delete(wc);return;
 }
 if(!continuation(text,provider))return;
 const stop=()=>({status:'blocked',message:'I could not recheck the one-time amount and requested fee on the original form. No wallet click was sent.'});
 const task='Prepare a one-time payment of $'+(base/100).toFixed(2)+'. Cover the fees. Use '+provider+'.';
 const review=require('./wallet-progress').plan(wallet,task,true);
 let started=false;
 return {local:true,task,provider,
  begin(options){
   if(started||!bound()||!options.current()||wallet.manualOnly(wc)||!review?.review)return stop();
   started=true;
   options.activity?.('Rechecking the original amount, frequency and fee selection on the current form.');
   return {ready:true,current:()=>bound()&&options.current()};
  },
  review(reply,options){
   const terms=options.terms;
   if(!started||!bound()||!options.current()||!terms?.verifiedBase||!terms.once||!terms.fees||
      terms.base!==base||!Number.isSafeInteger(terms.cents)||terms.cents<=base)return stop();
   started=false;
   return review.review(reply,options);
  }
 };
}
module.exports={remember,plan,continuation,retire};
