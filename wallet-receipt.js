'use strict';
const {intent,panelRequest,checkoutDestination,phoneRequest}=require('./wallet-intent');

// A host observation can satisfy "show me" without satisfying "click",
// "authorize" or "donate". Never infer completion from an answer, an
// approved frame, the checkout URL alone, or the absence of an error.
function objective(text){
 return String(text||'').toLowerCase().replace(/\u2019/g,"'").replace(/\s+/g,' ').trim()
  .replace(/\b(?:(?:do not|don't|never|without|no need to)\s+(?:actually\s+)?(?:pay(?:ing)?|confirm(?:ing)?|authoriz(?:e|ing)|submitt?ing|submit|finaliz(?:e|ing)|purchas(?:e|ing)|click(?:ing)?)|(?:i(?:'ll| will| can)|let me)\s+(?:pay|confirm|authorize|submit|finalize|purchase|click))\b/g,'').trim();
}
function moreThanNavigation(text){
 return /\b(?:donate|contribute|pledge|send|buy|purchase|order|reserve|renew|submit|confirm|authorize|finalize|pay (?:now|with|using|via|for|it|by|the|them|that)|make (?:a |the )?(?:(?:one[ -]time|monthly) )?(?:payment|donation|contribution)|click|press|hit|activate|select|choose|tap|approve|allow|grant|reload|retry|fill|add|remove|change|set|toggle|check the box|why|explain|research|compare|what|how|don't|do not|avoid|never)\b/.test(text)||
  /(?:[$£€]\s*\d|\b\d+\s*(?:usd|dollars?|pounds?|euros?)\b)/.test(text);
}
function matchesGoal(request,reply){
 const target=objective(request);
 if(!target||phoneRequest(request)||moreThanNavigation(target))return false;
 // An explicit UI request is met by actually focusing that UI. This
 // says nothing about the merchant or any transfer of money.
 if(panelRequest(request))return reply.focusShown===true;
 const command=/\b(?:open|show|display|highlight|locate|find|reveal|point (?:out|to)|(?:go|navigate|(?:get|take|bring) me) (?:all the way )?to)\b/;
 if(!command.test(target))return false;
 const named=intent(request).provider;
 if(!named&&reply.checkout===true&&checkoutDestination(request))
  return reply.checkoutVisible===true||reply.reachedWallet===true&&['visible','review','found','review-found'].includes(reply.status);
 if(!named||reply.provider!==named||reply.reachedWallet!==true||
    !['visible','review','found','review-found'].includes(reply.status))return false;
 if(/\b(?:page|screen|checkout|check out)\b/.test(target)){
  // A visible wallet button on a product or cart page does not prove
  // checkout. A merchant page cannot be called a provider's own website.
  return reply.checkout===true&&/\b(?:checkout|check out|payment|donation|review|where (?:i|we) can pay)\b/i.test(request);
 }
 if(/\b(?:open|launch|go to|navigate to)\b/.test(target))return false;
 return /\b(?:show|highlight|locate|find|reveal|point (?:out|to))\b/.test(target)||
  /\b(?:button|control|option)\b/.test(target);
}
function navigationMet(request,reply,original=request){
 if(typeof request!=='string'||typeof original!=='string'||typeof reply?.message!=='string'||!reply.message.trim())return false;
 // An answer to a clarification can narrow the job but cannot turn a
 // previously unmet objective into completed work just by opening UI.
 return matchesGoal(request,reply)&&(request===original||matchesGoal(original,reply));
}

// Only host-recorded observations can retire a protected read. Answering
// a question, reading a guide, or changing a plan is not such evidence.
function unresolvedWallet(actions,since=0){
 let held=false;
 for(let i=since;i<actions.length;i++){
  const a=actions[i];
  if(a.protectedWalletMiss){held=true;continue;}
  if(!held||!a.ok)continue;
  if(a.name==='view_page'||a.observedPage&&['open_site','click_link','go_back'].includes(a.name)||
     a.verified===true&&['click_control','visual_pointer','fill_field','select_option'].includes(a.name))held=false;
 }
 return held;
}
module.exports={navigationMet,unresolvedWallet};
