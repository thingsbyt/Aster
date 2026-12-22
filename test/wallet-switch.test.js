'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {bookmark,change}=require('../wallet-switch');
const {requested}=require('../payment-preparation');
function setup(){
 const url='https://studio.example.test/gift?campaign=private-record';
 const original={url,frame:{url},pageHost:'studio.example.test'};
 const checkout={url:'https://pay.example.test/checkout',checkout:true};
 const terms={once:true,fees:true,base:2643,cents:2708};
 const state={history:url,index:3,page:checkout,owner:5,active:true,approve:true,reviews:0,back:0};
 const wc={navigationHistory:{getActiveIndex:()=>state.index,getEntryAtIndex:()=>({url:state.history})},
   isDestroyed:()=>false,isLoadingMainFrame:()=>false,mainFrame:{url:checkout.url}};
 const gate={allowed:()=>!state.denied,inScope:()=>true,authDenied:()=>false,isSessionDemoted:()=>false};
 const wallet={owner:()=>state.owner,tab:()=>wc,gate:()=>gate,page:()=>state.page,manualOnly:()=>false};
 const t={terms,owner:5,provider:'Venmo',page:checkout,moved:true,until:Date.now()+600000,source:bookmark(wc,original,terms)};
 state.index=4;
 const plan=change(wallet,wc,t,'Apple Pay',()=>state.active);
 const options={current:()=>true,confirm:async details=>{
  state.reviews++;assert.equal(details.previous,'Venmo');assert.equal(details.cents,2708);
  assert.doesNotMatch(JSON.stringify(details),/private-record/);state.onConfirm?.();return state.approve;
 },back:async(tab,index,valid)=>{
  assert.equal(tab,wc);assert.equal(valid(),true);state.back++;state.index=index;
  state.page={...original,id:'returned'};wc.mainFrame=state.page.frame;
  if(state.redirect)state.page.url='https://studio.example.test/different';
 }};
 return {state,t,plan,options,wallet,wc,gate};
}
test('a typed cancellation never clears a previous dispatch',async()=>{
 const {context,decode}=require('../wallet-reasoning');
 const ctx=context('I cancelled Venmo and use Apple Pay','Venmo');
 assert.equal(decode({content:'{"action":"switch","provider":"Apple Pay","cancelled":true}'},ctx),undefined);
 const {state,plan,options}=setup();
 const result=await plan.begin({...options,preapproved:()=>true});
 assert.equal(result.status,'blocked');assert.equal(state.back,0);
});
test('a proposed method requires an actual decision, including when the old wallet seems missing',async()=>{
 for(const scenario of ['cancelled','no','no session','missing','changed']){
  const {state,wc,t,wallet,options}=setup();
  let answered=false;
  t.page.lastDispatch={provider:'Venmo',status:'sent',stage:'gateway',setupOnly:true};
  wallet.probe=()=>assert.fail('a probe is not a user decision');
  const confirmCancelled=async(previous,next,cents)=>{
   assert.deepEqual([previous,next,cents],['Venmo','Apple Pay',2708]);
   answered=true;
   if(scenario==='changed')state.owner++;
   return scenario!=='no';
  };
  const plan=change(wallet,wc,t,'Apple Pay',()=>true);
  if(scenario==='no session')state.approve=false;
  const result=await plan.begin({...options,preapproved:()=>scenario!=='no session',
   confirmCancelled:scenario==='missing'?undefined:confirmCancelled});
  assert.equal(!!result.ready,scenario==='cancelled',scenario);
  assert.equal(state.back,scenario==='cancelled'?1:0,scenario);
  assert.equal(state.reviews,scenario==='no session'?1:state.back);
  assert.equal(answered,!['no session','missing'].includes(scenario));
 }
});
test('session switch validates both hosts, checks pending activity, keeps one-time terms',async()=>{
 const {PaymentSession}=require('../payment-session');
 for(const variant of ['setup','revoked','hidden-scan','handoff','pending','declared','wrong-host','denied-source','denied-checkout','unknown']){
  const {state,t,wallet,wc,gate,options}=setup();
  const session=new PaymentSession({prompt:()=>assert.fail()});session.enable();
  t.gateway=['pending','declared','unknown'].includes(variant);t.uncertain=variant==='unknown';
  t.providerSeen=variant==='handoff';
  t.page.lastDispatch={provider:t.provider,status:'sent',stage:'gateway',setupOnly:!t.gateway};
  gate.denied=new Set(variant==='denied-source'?['studio.example.test']:variant==='denied-checkout'?['pay.example.test']:[]);
  wallet.probe=async()=>{if(variant==='revoked')session.revoke();return variant==='hidden-scan'?'scan':'missing';};
  const flow=session.flow({current:()=>true,permit:d=>d.sourceHost==='studio.example.test'&&
    d.host==='pay.example.test'&&variant!=='wrong-host'});
  const plan=change(wallet,wc,t,'Apple Pay',()=>true);
  let dialogs=0;
  const out=await plan.begin({...options,current:flow.current,preapproved:flow.approved,confirmCancelled:()=>{
   if(variant==='revoked')session.revoke();
   return ['declared','wrong-host','denied-source','denied-checkout','unknown'].includes(variant);
  },confirm:d=>flow.confirm(d,()=>{dialogs++;return false;})});
  assert.equal(dialogs,0,variant);
  if(variant==='declared'){
   assert.ok(out.ready&&out.current(),variant);assert.equal(state.back,1);
   assert.deepEqual(out.terms,t.terms);assert.ok(Object.isFrozen(out.terms));
  }else{
   assert.equal(state.back,0,variant);assert.equal(out.status,'blocked',variant);
   if(variant==='pending')assert.match(out.message,/still on.*may still be pending/);
  }
 }
});
test('switch keeps terms only and requires a fresh, matching public form',async()=>{
 const {state,t,plan,options}=setup();
 assert.doesNotMatch(JSON.stringify(t.source),/private-record|https:/);
 assert.deepEqual(requested(plan.task),{single:true,fees:true,base:2643,provider:'apple pay'});
 const result=await plan.begin(options);
 assert.ok(result.ready&&result.current());
 assert.equal(state.back,1);
 const mismatch=plan.review({paymentId:'returned',provider:'Apple Pay',reachedWallet:true,status:'review'},
  {...options,terms:{...t.terms,cents:2800}});
 assert.equal(mismatch.status,'blocked');assert.match(mismatch.message,/does not match/);
 assert.equal((await plan.begin(options)).status,'blocked');
 assert.equal(state.reviews,1);
});
test('an inline cancellation answer cannot migrate to a different tab, checkout or session',async()=>{
 for(const scenario of ['cancelled','no','changed','nav','revoke','other-owner']){
  const {state,t,wallet,wc,options}=setup();
  t.gateway=true;
  t.page.lastDispatch={provider:'Venmo',stage:'pending',setupOnly:false,status:'sent'};
  const plan=change(wallet,wc,t,'Apple Pay',()=>state.active);
  let signed=true;
  const result=await plan.begin({...options,preapproved:()=>signed,confirmCancelled:async(prev,next)=>{
   assert.equal(prev,'Venmo');assert.equal(next,'Apple Pay');
   if(scenario==='changed')t.page.lastDispatch={...t.page.lastDispatch};
   if(scenario==='nav')state.index++;
   if(scenario==='other-owner')state.owner++;
   if(scenario==='revoke')signed=false;
   return scenario!=='no';
  }});
  assert.equal(!!result.ready,scenario==='cancelled',scenario);
  assert.equal(state.back,scenario==='cancelled'?1:0,scenario);
 }
});
test('a switch cannot inherit a new document, inspection or dispatch at any decision boundary',async()=>{
 for(const phase of ['before begin','cancellation','confirmation']){
  for(const reason of ['page','thread','seq','dispatch']){
   const {state,t,wallet,wc,options}=setup();
   t.gateway=true;
   Object.assign(t.page,{thread:Symbol(),seq:1,lastDispatch:{status:'sent'}});
   const plan=change(wallet,wc,t,'Apple Pay',()=>true);
   const invalidate=()=>{
    if(reason==='page')state.page=t.page={...t.page};
    if(reason==='thread')t.page.thread=Symbol();
    if(reason==='seq')t.page.seq++;
    if(reason==='dispatch')t.page.lastDispatch={status:'unknown'};
   };
   if(phase==='before begin')invalidate();
   if(phase==='confirmation')state.onConfirm=invalidate;
   const result=await plan.begin({...options,preapproved:()=>true,confirmCancelled:async()=>{
    if(phase==='cancellation')invalidate();
    return true;
   }});
   assert.equal(result.status,'blocked',phase+' '+reason);
   assert.equal(state.reviews,phase==='confirmation'?1:0,phase+' '+reason);
   assert.equal(state.back,0,phase+' '+reason);
  }
 }
});
test('a fresh wallet inspection must still belong to the returned public form',async()=>{
 for(const reason of ['inspection','thread','history','permission','dispatch','frame']){
  const {state,t,plan,options}=setup();
  const flow={...options,preapproved:()=>true,confirmCancelled:async()=>true};
  const result=await plan.begin(flow);
  assert.equal(result.ready,true);
  const p=state.page;
  p.seq=1;p.id='fresh';
  if(reason==='thread')p.thread=Symbol();
  if(reason==='history')state.history+='&other';
  if(reason==='permission')state.denied=true;
  if(reason==='dispatch')p.lastDispatch={status:'unknown'};
  if(reason==='frame')p.frame={url:p.url};
  assert.equal(result.current(),reason==='inspection',reason);
  // The stub has no actionable wallet. Only an in-scope inspection can
  // retire recovery and reach the separate one-click review.
  const out=await plan.review({paymentId:p.id,provider:'Apple Pay',reachedWallet:true,status:'review'},
    {...flow,terms:t.terms});
  assert.equal(out.status,'blocked');
  assert.equal(!!t.returned,reason!=='inspection',reason);
 }
});
test('unconfirmed or stale switches cannot navigate or prepare a second payment',async()=>{
 for(const mutate of [
  s=>s.approve=false,s=>s.active=false,s=>s.denied=true,s=>s.history+='&other',
  (s,t)=>t.uncertain=true,(s,t)=>t.until=0,(s,t)=>t.conflict=true,(s,t)=>t.running=true,
  s=>s.onConfirm=()=>s.owner++,s=>s.onConfirm=()=>s.history+='&other',s=>s.onConfirm=()=>s.index++
 ]){
  const {state,t,plan,options}=setup();mutate(state,t);
  assert.equal((await plan.begin(options)).status,'blocked');
  assert.equal(state.back,0);
 }
 const {state,plan,options}=setup();state.redirect=true;
 assert.equal((await plan.begin(options)).status,'blocked');
});
test('resuming a return before dispatch is bound to this form, session, wallet, owner and original budget',async()=>{
 for(const reason of ['valid','expired','revoked','new grant','other owner','changed thread','new document',
    'history','other wallet','permission','dispatch','moved','off','cancel resume','during resume']){
  const {state,t,wallet,wc,options}=setup();
  const life=new AbortController();
  t.charge={};
  const flow={...options,preapproved:()=>true,paymentLifetime:life.signal,confirmCancelled:async()=>true};
  const first=change(wallet,wc,t,'Apple Pay',()=>true);
  assert.equal((await first.begin(flow)).ready,true);
  if(reason==='expired')t.until=0;
  if(reason==='revoked')life.abort();
  if(reason==='new grant')flow.paymentLifetime=new AbortController().signal;
  if(reason==='other owner')state.owner++;
  if(reason==='changed thread')state.page.thread=Symbol();
  if(reason==='new document')state.page={...state.page};
  if(reason==='history')state.history+='&changed';
  if(reason==='permission')state.denied=true;
  if(reason==='dispatch')state.page.lastDispatch={status:'unknown'};
  if(reason==='moved')state.index++;
  if(reason==='off')flow.preapproved=()=>false;
  const next=change(wallet,wc,t,reason==='other wallet'?'Google Pay':'Apple Pay',()=>true);
  assert.equal(next.charge,t.charge);
  const result=await next.begin({...flow,confirmCancelled:()=>assert.fail('asked twice'),confirmResume:(method,cents)=>{
    assert.equal(method,'Apple Pay');assert.equal(cents,t.terms.cents);
    if(reason==='during resume')state.page.seq=15;
    return reason!=='cancel resume';
   }});
  assert.equal(!!result.ready,reason==='valid',reason);
  if(result.ready){
   assert.deepEqual(result.terms,t.terms);
   assert.equal(result.current(),true);
   state.page.thread=Symbol();
   assert.equal(result.current(),false);
  }
  assert.equal(state.back,1);
  assert.equal(state.reviews,1);
 }
});
