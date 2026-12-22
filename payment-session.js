'use strict';
// One main-process grant. Only the trusted Session control and the
// desktop choice can enable it. A settings patch or chat cannot.
const {phoneWallets,walletDefaults,intent,checkoutDestination,preparation}=require('./wallet-intent');

function paymentRequest(text,review){
 if(review?.review&&phoneWallets.includes(review.provider))return review.provider;
 if(typeof text!=='string'||text.length>4000)return '';
 const input=text.trim().replace(/[\u2018\u2019]/g,"'").replace(/\s+/g,' ');
 if(!input||/^(?:how|where|why|which|when|what|can i|could i|is|does|tell me|explain|check if|find out|research|compare|describe)\b/i.test(input)||
    /\b(?:do not|don't|never|avoid|cancel|skip|without|only (?:show|find|inspect|prepare|set up)|just (?:prepare|set up|inspect)|prepare only|stop before|already paid|example|pretend|tutorial|implement|documentation|test fixture)\b/i.test(input))return '';
 const {mode,provider}=intent(input);
 if(mode==='help')return '';
 const target=walletDefaults.includes(provider)?provider:'';
 const directive=input.replace(/^(?:(?:please|now|just|ok|okay|let's|can you|could you|would you|i want to|i need to)[, ]+)+/i,'');
 if(/^(?:checkout|check out)(?:[.! ]*$| (?:with|using|via|now|please)\b)|^pay (?:for |(?:the |my |this |that |our )?(?:bill|invoice|balance|order|fee|subscription)s?\b|(?:[$€£]|\d))|^make (?:a |the )?payment\b/i.test(directive))
  return target||'checkout';
 if(checkoutDestination(input)||preparation(input)&&/\b(?:donate|contribute|payment|donation|billing|checkout|pay|venmo|paypal)\b/i.test(input))
  return target||'checkout';
 if(!['open','task'].includes(mode))return '';
 return /\b(?:click|tap|press|launch|open|use|pay (?:with|using|via)|check ?out|bring me to|get me to|take me to|continue with|proceed with)\b/i.test(input)?
  target||'checkout':'';
}

function eligibleStep(d){
 if(!d||!phoneWallets.includes(d.provider)||!d.host)return false;
 if(d.kind==='change')return d.ready===true&&phoneWallets.includes(d.previous)&&d.previous!==d.provider&&
   !!d.sourceHost&&Number.isSafeInteger(d.cents)&&d.cents>0;
 if(d.kind==='named'&&d.branded!==true)return false;
 if(d.kind==='choice'&&!(Number.isSafeInteger(d.cents)&&d.cents>0))return false;
 return [undefined,'choice','gateway','named'].includes(d.kind);
}

// Only integer cents cross the budget boundary. An approval covers the
// whole checkout, including its continuation on another merchant host.
const dollars=n=>'$'+Math.floor(n/100)+'.'+String(n%100).padStart(2,'0');
function limitFrom(input){
 if(input===undefined)return null;
 const {amount,scope}=input||{};
 if(typeof amount!=='string'||!['checkout','session'].includes(scope))
  throw Error('Invalid wallet cap settings.');
 if(amount==='')return null;
 const match=/^(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
 if(!match||amount.length>32||match[1].replace(/^0+/,'').length>9)
  throw Error('Enter a positive USD cap with up to two decimal places.');
 const cents=Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'));
 if(!Number.isSafeInteger(cents)||!cents)throw Error('The cap must be at least $0.01.');
 return {cents,scope,remaining:cents,charges:new WeakMap()};
}
function budgetIssue(limit,d){
 const amount=d?.cents,terms=d?.terms;
 if(!eligibleStep(d)||typeof d.charge!=='object'||!d.charge||
    !Number.isSafeInteger(amount)||amount<=0||amount!==terms?.cents||
    terms.once!==true||terms.verifiedBase!==true||!Number.isSafeInteger(terms.base)||terms.base<=0||
    (terms.fees===true?amount<=terms.base:terms.fees!==false||amount!==terms.base))
  return 'The wallet cap needs a verified one-time USD amount including fees. I sent no wallet click.';
 const held=limit.charges.get(d.charge);
 if(held&&held.cents!==amount)return 'The checkout amount changed. I kept the existing cap reservation and sent no further click.';
 const available=held?held.cents:limit.remaining;
 if(amount>available)return dollars(amount)+' including fees exceeds '+(limit.scope==='session'?
  'the '+dollars(available)+' left under your session cap':'your '+dollars(available)+' checkout cap')+'. I sent no wallet click.';
 return '';
}
class PaymentSession{
 #mode='off';
 #epoch=0;
 #pending=null;
 #limit=null;
 #lifetime=new AbortController();
 constructor({prompt,changed=()=>{}}){this.prompt=prompt;this.changed=changed;}
 get active(){return this.#mode==='session';}
 get limit(){
  if(!this.active||!this.#limit)return null;
  const {cents,scope,remaining}=this.#limit;
  return {cents,scope,remaining};
 }
 enable(input){
  if(this.#pending)return false;
  const next=limitFrom(input);
  if(this.active)return next?.cents===this.#limit?.cents&&next?.scope===this.#limit?.scope;
  // A review that started with a different policy cannot finish under
  // a newly selected cap without fresh evidence.
  this.#epoch++;
  this.#limit=next;
  this.#mode='session';
  try{this.changed(true);return this.active;}
  catch{this.revoke();return false;}
 }
 revoke(){
  this.#epoch++;
  this.#mode='off';
  this.#limit=null;
  this.#lifetime.abort();
  this.#lifetime=new AbortController();
  this.changed(false);
 }
 flow({current,activity=()=>{},permit=()=>true}){
  const epoch=this.#epoch;
  const valid=()=>this.#epoch===epoch&&current()===true;
  const approved=()=>valid()&&this.active;
  const capped=()=>approved()&&!!this.#limit;
  let denial='',reservation=null;
  const settle=(key,attempted)=>{
   const entry=reservation,limit=this.#limit;
   if(!entry||entry.key!==key||!limit||limit.charges.get(key)!==entry)return;
   reservation=null;
   if(attempted){entry.committed=true;return;}
   limit.charges.delete(key);
   limit.remaining+=entry.cents;
   this.changed(true);
  };
  const begin=async provider=>{
   if(!valid())return false;
   if(this.#mode!=='off')return true;
   // A late dialog response must never migrate into another task.
   if(this.#pending)return false;
   const token=this.#pending={};
   try{
    const name=walletDefaults.includes(provider)?provider:'checkout';
    activity('Waiting for your payment session choice.');
    const response=await this.prompt({
     type:'warning',title:'Payment session',
     message:'Allow payment screens until you quit Aster?',
     detail:'Starting with '+name+'. On approved sites, Aster can load payment screens including Adyen, Apple Pay and PayPal and click the supported wallet you request without asking again. This applies across tasks and tabs, with no spending limit.'+
      '\n\nA merchant button can charge a saved payment method immediately, before a QR code or phone prompt. Aster will not enter credentials or press a separate final confirmation.'+
      '\n\nTurn this off in Session at any time.',
     buttons:['Cancel','Ask each time','Allow for session'],defaultId:0,cancelId:0,noLink:true
    });
    if(!valid()||![1,2].includes(response))return false;
    this.#mode=response===2?'session':'manual';
    this.changed(this.active);
    activity(this.active?'Payment screens allowed until you quit Aster. Revoke in Session.':'Payment actions will ask each time.');
    if(valid())return true;
    if(this.#epoch===epoch)this.revoke();
    return false;
   }catch{
    if(this.#epoch===epoch&&this.#mode!=='off')try{this.revoke();}catch{}
    return false;
   }
   finally{if(this.#pending===token)this.#pending=null;}
  };
  const confirm=async(details,manual)=>{
   denial='';
   if(!valid())return false;
   if(capped()){
    denial=budgetIssue(this.#limit,details);
    if(denial){activity(denial);return false;}
   }
   if(eligibleStep(details)){
    if(this.#mode==='off'&&!await begin(details.provider))return false;
    if(approved()){
     if(permit(details)!==true||!valid())return false;
     const limit=this.#limit;
     if(limit?.scope==='session'&&details.kind!=='change'){
      const key=details.charge,held=limit.charges.get(key);
      if(held&&!held.committed)return false;
      if(!held){
       reservation={key,cents:details.cents,committed:false};
       limit.charges.set(key,reservation);
       limit.remaining-=reservation.cents;
       try{this.changed(true);}catch{settle(key,false);return false;}
       if(!approved()){settle(key,false);return false;}
      }
     }
     activity('Using your session approval for '+details.provider+' on '+details.host+'.');
     return true;
    }
   }
   // A pending-payment assertion or an unbranded submission is not a
   // wallet screen. Keep the existing independent decision for those.
   return valid()&&await manual()===true&&valid();
  };
  return {begin,current:valid,approved,capped,confirm,settle,denial:()=>denial,signal:this.#lifetime.signal};
 }
}
module.exports={PaymentSession,paymentRequest};
