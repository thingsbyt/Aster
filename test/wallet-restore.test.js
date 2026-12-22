'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {amountInput}=require('../field-submit');
const {formObserver}=require('../payment-preparation');

test('only successful observations adjust the next wait, timeouts and cancellation grant nothing',async()=>{
 let now=0,current=true;
 const settle=formObserver(()=>now,async ms=>{now+=ms;});
 async function observe(until,final){
  const start=now,reads=[];
  await settle(()=>current,()=>now-start<until?{waiting:true}:final,()=>reads.push(now-start));
  return reads;
 }
 const slow=await observe(1800,{ready:true});
 assert.ok(slow.at(-1)>=1800);
 const blocked=await observe(1,{issue:'changed'});
 assert.ok(blocked[0]>slow[0]);
 const timeout=await observe(Infinity);
 assert.equal(timeout[0],blocked[0]);
 assert.ok(timeout.at(-1)>=2000&&timeout.at(-1)<=4000);
 const fast=await observe(1,{action:{}});
 assert.equal(fast[0],timeout[0]);
 assert.ok((await observe(1,{ready:true}))[0]<fast[0]);
 assert.deepEqual(await observe(0,{issue:'changed'}),[]);
 const cancelled=formObserver(()=>now,async ms=>{now+=ms;current=false;});
 await cancelled(()=>current,()=>({waiting:true}),()=>assert.fail('read after cancellation'));
});

// A browser can restore checkbox and radio states while leaving an
// autocomplete=off field blank and the initial fee label unchanged.
async function restored(scenario){
 const control=new RunControl(),tab={},url='https://gallery.example.org/contribute';
 const terms=Object.freeze({once:true,base:2468,fees:true,cents:2557});
 const price=fee=>'Add $'+fee+' to cover processing costs';
 const fee={number:3,type:'checkbox',text:price('0.23'),checked:true,feeOption:true};
 const form={url,control_scope:{kind:'page',truncated:false},fields:[{number:1,label:'Custom amount'}],controls:[
  {number:1,type:'radio',text:'Once',checked:true},{number:2,type:'radio',text:'Monthly',checked:false},
  fee,{number:4,text:'Google Pay',unavailable:'protected'}]};
 const actions=[],reviews=[],phases=[];
 let status='blank',checks=0,valid=true,readyAt;
 if(['matched','unchecked','replaced during review'].includes(scenario)){status='matched';fee.text=price('0.89');}
 if(scenario==='unchecked')fee.checked=false;
 if(scenario==='changed')status='mismatch';
 if(scenario==='monthly')form.controls[1].checked=true;
 if(scenario==='hidden')fee.disabled=true;
 if(scenario==='truncated')form.control_scope.truncated=true;
 if(scenario==='two fees')form.controls.push({...fee,number:5});
 if(scenario==='zero')fee.text=price('0.00');
 if(scenario==='no quote')fee.text='Please cover processing costs';
 if(scenario==='absent')form.controls.splice(2,1);
 const result=await runUnitAgent({
  model:'fixture',endpoint:'http://127.0.0.1:8081/v1',modelContext:65536,
  desktopTools:true,control,activeSignal:control.signal,stripImages,stripPriorPageImages,
  profileJson:'{}',history:[],maxSteps:7,event:()=>{},getViewUrl:()=>url,cartTab:()=>tab,paymentContext:()=>'',
  needsControlRead:()=>scenario==='controls never current',
  walletHandoff:async({phase})=>{
   phases.push(phase);
   if(scenario==='replaced during review')valid=false;
   return phase==='blocked'?{message:'Wallet check',provider:'Google Pay',status:'review'}:null;
  },
  walletReview:{task:'Prepare a one-time payment of $24.68. Cover the fees. Use Google Pay.',
   begin:()=>({ready:true,terms,current:()=>valid}),
   run:async(reply,live)=>{reviews.push(live);return {message:'Verified public setup.'};}},
  amountEvidence:async()=>{
   checks++;
   if(scenario==='settling')readyAt??=performance.now()+250;
   if(readyAt&&performance.now()<readyAt||scenario==='unavailable')return {status:'unknown'};
   if(scenario==='edit during check'&&checks>1)status='mismatch';
   return {status,number:1};
  },
  fetchFn:async()=>{throw Error('A switch must not delegate edits to the model.');},
  runLegacyTool:async(name,args)=>{
   actions.push(name);
   if(name==='fill_field'){
    assert.equal(args.text,'24.68');
    assert.deepEqual(args[amountInput],{number:1,cents:2468,status:'blank'});
    status='matched';
    if(scenario==='absent')form.controls.splice(2,0,fee);
    if(scenario==='stale quote'||scenario==='quote remount')return JSON.stringify({...form,fieldReadback:'matched'});
    fee.text=price(scenario==='higher fee'?'1.39':'0.89');
    if(scenario==='lost document')valid=false;
    if(scenario==='conflicting total')form.text='Total $29.01';
    if(scenario==='changed frequency')form.controls[1].checked=true;
    return JSON.stringify({...form,fieldReadback:'matched'});
   }
   if(name==='click_control'){
    assert.equal(scenario,'unchecked');
    assert.equal(args.expected_label,fee.text);
    fee.checked=true;form.unit_action={status:'observed',target:fee.text,expected:args.verify,actual:'true'};
   }else{
    assert.equal(name,'read_page');
    if(scenario==='stale quote'&&status==='matched')fee.text=price('0.89');
    if(scenario==='quote remount'&&status==='matched'){
     if(form.controls.includes(fee))form.controls.splice(form.controls.indexOf(fee),1);
     else {fee.text=price('0.89');form.controls.splice(2,0,fee);}
    }
   }
   return JSON.stringify(form);
  }
 },'Switch to Google Pay.');
 return {actions,reviews,terms,phases,result};
}

test('a quote which depends on the amount can be missing, unpriced or zero before the verified fill',async()=>{
 for(const scenario of ['zero','no quote','absent','settling','stale quote','quote remount']){
  const {actions,reviews,terms,result}=await restored(scenario);
  assert.equal(actions[0],'read_page');
  assert.deepEqual(actions.filter(a=>a!=='read_page'),['fill_field'],scenario+' '+result.answer);
  if(['stale quote','quote remount'].includes(scenario))assert.equal(actions.at(-1),'read_page');
  assert.deepEqual(reviews,[{...terms,verifiedBase:true}]);
 }
});
test('settling is bounded, never edits unknown fields or turns them into a generic stall receipt',async()=>{
 const {actions,reviews,result}=await restored('unavailable');
 assert.ok(actions.length>1&&actions.every(a=>a==='read_page'));
 assert.deepEqual(reviews,[]);
 assert.match(result.answer,/could not verify the base amount/i);
});
test('an invalid control list cannot cause a read loop and a replacement document cannot start review',async()=>{
 const stale=await restored('controls never current');
 assert.deepEqual(stale.actions,['read_page']);
 assert.deepEqual(stale.reviews,[]);
 const replaced=await restored('replaced during review');
 assert.deepEqual(replaced.phases,['blocked']);
 assert.deepEqual(replaced.reviews,[]);
 assert.match(replaced.result.answer,/original form changed/i);
});

test('a verified switch restores a blank field once, preserves checked fees and rechecks the public wallet',async()=>{
 for(const [scenario,edits] of [['blank',['fill_field']],['matched',[]],['unchecked',['click_control']]]){
  const {actions,reviews,terms,phases,result}=await restored(scenario);
  assert.deepEqual(actions,['read_page',...edits],scenario+' '+result.answer);
  assert.deepEqual(phases,['blocked'],scenario+' '+result.answer);
  assert.deepEqual(reviews,[{...terms,verifiedBase:true}],scenario+' '+result.answer);
 }
});
test('restoration never overwrites an amount or proceeds on ambiguous, changed or mismatched evidence',async()=>{
 for(const scenario of ['changed','monthly','hidden','truncated','two fees','edit during check',
   'higher fee','lost document','conflicting total','changed frequency']){
  const {actions,reviews,phases,result}=await restored(scenario);
  const filled=['higher fee','lost document','conflicting total','changed frequency'].includes(scenario);
  assert.deepEqual(actions,filled?['read_page','fill_field']:['read_page'],scenario+' '+result.answer);
  assert.deepEqual(phases,[],scenario);assert.deepEqual(reviews,[],scenario);
  const reason={changed:/amount differs/,monthly:/one-time selection/,hidden:/fee checkbox/,
   truncated:/complete public form/,'higher fee':/fee differs/}[scenario];
  if(reason)assert.match(result.answer,reason,scenario);
 }
});

// Exercise the host constructor too. A planner-only fixture cannot catch a
// mismatch between a short follow-up and the host's original public terms.
test('desktop amount evidence follows a bound wallet change, never a bare wallet name',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),{createRequire}=require('node:module');
 const file=require.resolve('../main.js'),main=fs.readFileSync(file,'utf8');
 const start=main.indexOf('const unitControls=new UnitControlSession(');
 const end=main.indexOf('const unitTool=bindRecovery(',start);
 assert.ok(start>=0&&end>start);
 const build=new vm.Script(main.slice(start,end)+'\nunitControls');
 const {UnitControlSession}=require('../unit-control-surface');
 const {change}=require('../wallet-switch');
 const terms={once:true,base:2468,cents:2557,fees:true};
 const request='Start over with Google Pay';
 const review=change({}, {}, {terms}, 'Google Pay',()=>false);
 for(const [input,walletReview,enabled] of [
   [request,review,true],['Continue',review,true],
   [request,null,false],['Find the bus timetable',null,false],
   ['Prepare a one-time payment of $24.68. Cover the fees. Use Venmo.',null,true]
 ]){
  const unit=build.runInNewContext({input,walletReview,UnitControlSession,require:createRequire(file)});
  const url='https://gallery.example.org/contribute',wc={isDestroyed:()=>false},view={};
  unit.current=()=>true;
  unit.location=()=>({url,wc,view,preview:false});
  const seen=[];
  unit.renderer=async(_wc,op,args)=>{
   seen.push(op);
   if(op==='amount')return {status:'blank',number:1};
   assert.equal(args.guardChoices===true,enabled,input);
   return {url,controls:[],control_scope:{kind:'page',truncated:false}};
  };
  await unit.read();
  assert.equal((await unit.amountEvidence(terms.base)).status,enabled?'blank':'unknown',input);
  assert.deepEqual(seen,enabled?['read','amount']:['read']);
  unit.detach();
 }
});
