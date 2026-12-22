'use strict';
const {currentPaymentContext}=require('./payment-handoff');
const {siteDomain}=require('./site-gate');
const opening=new WeakSet();

// Payment widgets often need a true opener. Replacing their parent with a
// popup URL or replaying its POST as a GET can lose the user's transaction.
// A requested child URL never enters this helper, a log, or the external app.
function interceptCheckoutWindow(wc,active,wallet,announce){
 try{
  if(wc.isDestroyed())return true;
  const checkout=currentPaymentContext(wc.getURL(),wc.mainFrame)==='checkout';
  const page=active&&wallet.page(wc);
  if(!checkout&&!page?.checkout&&!wallet.manualOnly?.(wc))return false;
  if(page&&(page.checkout||wallet.manualOnly?.(wc))&&!page.popupBlocked&&!wc.isLoadingMainFrame()&&page.frame?.url===page.url){
   wallet.popup(wc);
   announce(page.checkout?'Checkout requested a new window. The merchant page stayed open. Choose Open in browser to continue.':'The wallet requested a new window. I left the merchant page open for you and sent no further input.');
  }
 }catch{} // A missing or changing document never supplies a destination.
 return true;
}

// Only a current merchant page is eligible. Do not relay credentials, named
// sessions, callbacks or action links to a second browser profile. Refuse an
// ambiguous URL as a whole, rather than changing the amount or other options.
function transferable(pageUrl,publicUrl,vault){
 const clean=publicUrl(pageUrl),u=new URL(clean);
 if(clean!==pageUrl||u.protocol!=='https:'||u.port||u.username||u.password||u.hash||
    clean.length>2048||vault.inspect(clean,true))return false;
 const sensitive=/(?:token|secret|passw|passcode|session|auth|signature|key|nonce|credential|cookie|csrf|xsrf|bearer|callback|redirect|returnurl|transactionid|paymentintent|payer|customer|email|phone|address|cardnumber|ssn|(?:^|_)(?:sid|sig|code|pin|cvv|otp|jwt|next|url|state|hash|ticket|id)(?:$|_))/i;
 const action=/^(?:charge|approve|authorize|authorise|submit|confirm|finalize|complete|execute|transfer|capture|payout|refund|cancel|delete|paynow)$/i;
 const opaque=s=>/[a-z0-9_-]{28,}/i.test(s)||/\d{10,}/.test(s)||/\b[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s);
 const path=decodeURIComponent(u.pathname);
 if(!/^\/[a-z0-9._~\/-]*$/i.test(path)||opaque(path)||vault.inspect(path,true)||
    path.split('/').some(s=>sensitive.test(s)||action.test(s.split('.')[0])))return false;
 for(const [key,value] of u.searchParams){
  if(!/^[a-z][a-z0-9_.-]{0,63}$/i.test(key)||sensitive.test(key.replace(/[.-]/g,'_'))||
     sensitive.test(key.replace(/[-_.]/g,''))||!/^[-a-z0-9 ._:~]{0,96}$/i.test(value)||
     opaque(value)||action.test(value)||vault.inspect(value,true))return false;
 }
 return true;
}

async function openMerchant({payload,wallet,activeChatId,controller,gate,publicUrl,vault,shell}){
 let wc,page,ready=false;
 try{
  wc=wallet.tab();
  page=wallet.page(wc);
  ready=!!activeChatId&&!controller&&!!wc&&!opening.has(wc)&&!wc.isDestroyed()&&!wc.isLoadingMainFrame()&&
    payload?.action==='browser'&&typeof payload.id==='string'&&Object.keys(payload).length===2&&
    page?.id===payload.id&&page.checkout===true&&page.owner===activeChatId&&wc.mainFrame===page.frame&&
    wc.getURL()===page.url&&page.frame.url===page.url&&!gate.denied.has(siteDomain(page.url));
 }catch{}
 if(!ready)throw Error('Wait for Aster to finish and reopen Wallet check on the current checkout page.');
 let safe=false;
 try{safe=transferable(page.url,publicUrl,vault);}catch{}
 if(!safe)throw Error('This checkout address cannot be transferred safely. Continue on this page or open the merchant in your browser separately.');
 opening.add(wc);
 try{
  // No await between validating the live tab and handing its address to the OS.
  await shell.openExternal(page.url);
  return {ok:true};
 }catch{throw Error('The system browser could not open checkout. Your original page is still here.');}
 finally{opening.delete(wc);}
}
module.exports={interceptCheckoutWindow,openMerchant};
