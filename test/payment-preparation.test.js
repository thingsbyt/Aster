'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {publicSetup,requested}=require('../payment-preparation');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
test('an unfinished fee request requires fresh public evidence before a later wallet review',async()=>{
 const resume=require('../wallet-resume'),progress=require('../wallet-progress');
 for(const scenario of ['ready','blank','unchecked','hidden','changed','unrelated','new document','new thread','expired','cancelled']){
  const {x,page:form,read}=blankSetup();
  const wc={isDestroyed:()=>false,getURL:()=>start};
  let document={owner:'run',url:start,thread:Symbol()};
  const wallet={tab:()=>wc,page:()=>document,owner:()=>document.owner,manualOnly:()=>false};
  read({status:'blank'});
  resume.remember(wallet,wc,start,x.constraints(tab,start));
  if(scenario==='new document')document={...document,thread:Symbol()};
  if(scenario==='new thread')document.thread=Symbol();
  const input=scenario==='unrelated'?'Switch to Google Pay instead.':scenario==='cancelled'?'Do not click it.':
   scenario==='ready'?'Keep going. Use vision if needed.':scenario==='blank'?'Keep going. Click Apple Pay. I authorize you.':'click it';
  if(['unrelated','new document','new thread','cancelled'].includes(scenario)){
   assert.equal(resume.plan(wallet,wc,input),undefined);
   if(scenario!=='unrelated')assert.equal(resume.plan(wallet,wc,'continue'),undefined);
   continue;
  }
  const request=progress.plan(wallet,input);
  assert.equal(typeof request.begin,'function',scenario);
  const options={current:()=>true};
  if(scenario==='expired'){
   resume.retire(wc,document);
   assert.equal(request.begin(options).status,'blocked');continue;
  }
  const actions=[],reviews=[],control=new RunControl();
  let amount=scenario==='blank'?'blank':'matched';
  if(scenario==='hidden')Object.assign(form.controls[2],{disabled:true,unavailable:'protected'});
  const result=await runUnitAgent({model:'fixture',endpoint:'http://127.0.0.1:8081/v1',modelContext:65536,
    desktopTools:true,control,activeSignal:control.signal,stripImages,stripPriorPageImages,profileJson:'{}',history:[],maxSteps:8,
    event:()=>{},getViewUrl:()=>start,cartTab:()=>wc,paymentContext:()=>'',
    walletHandoff:async()=>({message:'Wallet check',provider:'Apple Pay',status:'review'}),
    walletReview:{task:request.task,begin:()=>request.begin(options),run:async(reply,terms)=>{
     reviews.push(terms);return {message:'Desktop review requested.'};
    }},
    amountEvidence:async()=>({status:amount,number:1}),
    fetchFn:async()=>{throw Error('A restoration cannot fall through to model actions');},
    runLegacyTool:async(name,a)=>{
     actions.push(name);
     if(name==='fill_field'){assert.equal(a.text,'23.79');amount='matched';}
     else if(name==='click_control'){
      assert.equal(a.expected_label,fee);assert.equal(amount,'matched');
      form.controls[2].checked=scenario!=='unchecked';
      if(scenario==='changed')form.text='Total $26.00';
      form.unit_action={status:'observed',target:fee,expected:a.verify,actual:String(form.controls[2].checked)};
     }else assert.equal(name,'read_page');
     return JSON.stringify(form);
    }
   },input);
  assert.equal(actions[0],'read_page',scenario+': '+result.answer);
  if(['ready','blank'].includes(scenario)){
   assert.equal(reviews.length,1,scenario+': '+result.answer);
   assert.deepEqual(reviews[0],{once:true,base:2379,cents:2439,fees:true,verifiedBase:true});
  }else assert.deepEqual(reviews,[],scenario);
 }
});
test('even an unfamiliar follow-up routes a private view request through the local checker before any screenshot',async()=>{
 let probes=0,model=0,calls=0;
 const control=new RunControl();
 const result=await runUnitAgent({model:'fixture',endpoint:'http://127.0.0.1:8081/v1',modelContext:65536,
   desktopTools:true,control,activeSignal:control.signal,stripImages,stripPriorPageImages,profileJson:'{}',history:[],maxSteps:4,
   event:()=>{},getViewUrl:()=>end,cartTab:()=>tab,paymentContext:()=>'checkout',
   walletHandoff:async data=>{assert.equal(data.phase,'inspect');probes++;return {message:'The merchant has a visible control. No image taken.'}},
   fetchFn:async()=>{model++;return Response.json({role:'assistant',content:'',tool_calls:['view_page','read_page'].map((action,i)=>({id:'f'+i,type:'function',function:{name:'browse',arguments:JSON.stringify({action})}}))})},
   readCompletion:r=>r.json(),runLegacyTool:async()=>{calls++;throw Error('Unexpected checkout tool call');}
  },'How about trying that from here now?');
 assert.equal(calls,0);assert.equal(probes,1);assert.equal(model,1);
 assert.match(result.answer,/visible control/);assert.equal(result.trace.status,'incomplete');
});
const goal="Donate to our library. 15 bucks one time. Include the extra pennies to cover their charges. Venmo if possible.";
const start='https://museum.example/give',end='https://payments.museum.example/review',tab={};
const fee='Add $0.60 to cover processing fees';
const form=(checked,single=true,total=checked?'15.60':'15.00')=>JSON.stringify({
 url:start,text:'Donation total $'+total,controls:[
  {number:1,type:'radio',text:'Once',checked:single},
  {number:2,type:'radio',text:'Monthly',checked:!single},
  {number:3,type:'checkbox',text:fee,checked},
  {number:4,text:'Venmo'}
 ]});
const click=expected_label=>({action:'click_control',expected_label});
function blankSetup(){
 const x=publicSetup('Please contribute $23.79 once, cover the fees and use Apple Pay.');
 const page=JSON.parse(form(false));delete page.text;
 page.control_scope={kind:'page',truncated:false};
 page.controls[2].feeOption=true;
 Object.assign(page.controls[3],{text:'Apple Pay',unavailable:'protected'});
 const read=proof=>{x.observe(JSON.stringify(page),start,tab);x.recordAmount(tab,start,proof);};
 return {x,page,read};
}
test('recovery advances at most once per proven setup milestone',()=>{
 const {x,read}=blankSetup(),budget=()=>[x.canRecover(),x.canRecover(),x.canRecover()];
 read({status:'blank',other:{number:9,expected_label:'Custom amount'}});
 assert.deepEqual(budget(),[true,true,false]);
 read({status:'blank'});
 assert.equal(x.canRecover(),false);
 read({status:'blank',number:3});
 assert.deepEqual(budget(),[true,true,false]);
 read({status:'unknown'});read({status:'blank',number:4});
 assert.equal(x.canRecover(),false);
 read({status:'matched',number:3});
 assert.deepEqual(budget(),[true,true,false]);
 read({status:'blank',number:3});read({status:'matched',number:3});
 assert.equal(x.canRecover(),false);
});
test('after a missed choice, read the full form again without carrying any old approvals or values',()=>{
 const {x,page,read}=blankSetup();
 page.fields=[{label:'Gift amount'}];
 const proof={status:'blank',other:{number:8,expected_label:'Custom amount',exposed:true}};
 read(proof);x.invalidate();
 assert.equal(x.keepFullRead(tab,start),true);
 assert.equal(x.keepFullRead({},start),false);
 assert.equal(x.keepFullRead(tab,end),false);
 assert.equal(x.pendingAmount(tab,start),null);
 assert.equal(x.receipt(tab,start),'');
 read(proof);
 const draft={number:1,text:'23.79'};
 const plan=(args=draft,same=true,fresh=proof)=>x.planAmount(tab,start,fresh,'fill_field',args,false,false,same);
 assert.ok(plan(draft,false).issue);
 assert.ok(plan(draft,true,{status:'blank',other:{number:8,expected_label:'Custom amount'}}).issue);
 for(const bad of [{submit:true},{text:'41.05'},{number:4},{expected_label:'Zip code'}])
  assert.ok(plan({...draft,...bad}).issue);
 assert.deepEqual(plan().args,{action:'click_control',number:8,expected_label:'Custom amount'});
 page.fields.push({label:'Second amount'});read(proof);
 assert.ok(plan().issue);
});
test('automatic continuation binds just one empty field and never overwrites a change',()=>{
 const blank={status:'blank',number:2};
 for(const proof of [blank,{...blank,status:'mismatch'},{...blank,number:1},{status:'unknown'},null]){
  const {x,read}=blankSetup();read(blank);
  const next=x.pendingAmount(tab,start);
  assert.deepEqual(next,{action:'fill_field',number:2,text:'23.79'});
  assert.equal(x.pendingAmount({},start),null);assert.equal(x.pendingAmount(tab,end),null);
  const plan=x.planAmount(tab,start,proof,'fill_field',next,false,true);
  if(proof===blank){
   assert.deepEqual(plan.binding,{number:2,cents:2379,status:'blank'});
   read(blank);assert.equal(x.pendingAmount(tab,start),null);
  }else assert.ok(plan.issue);
 }
});
test('partial, ambiguous or conflicting readings cannot trigger an inferred edit',()=>{
 for(const change of [p=>p.control_scope.truncated=true,p=>p.control_scope.kind='dialog',
    p=>p.controls[0].checked=false,p=>p.controls[1].checked=true,p=>p.controls[2].disabled=true,
    p=>p.controls.push({...p.controls[2],number:5}),p=>p.controls.pop(),p=>p.text='Total $91.37']){
  const {x,page,read}=blankSetup();change(page);read({status:'blank',number:2});
  assert.equal(x.pendingAmount(tab,start),null,String(change));
 }
});
test('a public fee quote never proves coverage, including when the host withheld its state',()=>{
 const x=publicSetup(goal),page=JSON.parse(form(false));
 page.controls[2].text="I'll generously add $0.60 to cover the transaction fees";
 delete page.text;
 for(const unavailable of ['protected','disabled']){
  Object.assign(page.controls[2],{type:'checkbox',disabled:true,unavailable,checked:false});
  const note=x.observe(JSON.stringify(page),start,tab);
  assert.match(note,/\$0\.60 fee option is unchecked.*cannot change/i);
  assert.match(x.summary(tab,start),/One-time selected.*unchecked.*Total unverified/);
  assert.doesNotMatch(x.summary(tab,start),/15\.60|Fee option selected/);
  assert.equal(x.feeChoice(tab,start),null);
  assert.match(x.check('click_control',click('Venmo'),start,tab),/unchecked/);
  assert.match(x.check('visual_pointer',{x:5,y:5},start,tab),/unchecked/);
  assert.match(x.check('click_control',click(page.controls[2].text),start,tab),/cannot change/);
  page.controls[2].checked=true;
  x.observe(JSON.stringify(page),start,tab);
  assert.match(x.summary(tab,start),/Fee option selected.*Total unverified/);
  assert.equal(x.feeChoice(tab,start),null);
  delete page.controls[2].type;delete page.controls[2].checked;
  x.observe(JSON.stringify(page),start,tab);
  assert.match(x.issue(tab,start),/checked state is unverified/);
  assert.doesNotMatch(x.summary(tab,start),/unchecked|Fee option selected/);
 }
});
test('suggest only an unambiguous opt-in on the current public form, never a competing action',()=>{
 const x=publicSetup('Please contribute $8.45 once and cover the processing costs with Apple Pay.');
 const label='Include $0.37 for processing costs';
 const base={url:start,text:'Total $8.45',controls:[
  {number:2,type:'radio',text:'One-off',checked:true},
  {number:7,type:'checkbox',text:label,checked:false}
 ]};
 x.observe(JSON.stringify(base),start,tab);
 assert.deepEqual(x.feeChoice(tab,start),{number:7,expected_label:label});
 assert.equal(x.feeChoice({},start),null);
 assert.equal(x.feeChoice(tab,end),null);
 for(const change of [
  p=>p.controls[1].checked=true,p=>delete p.controls[1].checked,
  p=>p.controls[1].disabled=true,p=>p.controls[1].unavailable='protected',
  p=>p.controls[1].number=2,p=>p.controls[1].type='button',
  p=>p.controls[1].text='Do not '+label,p=>p.controls[1].text=label+' and subscribe',
  p=>p.controls[1].text=label+' monthly',p=>p.controls.push({...p.controls[1],number:8}),
  p=>p.controls.push({text:label,number:8}),
  p=>p.controls[0].checked=false,p=>p.controls[0].text='Annual recurring',
  p=>p.text='Total $9.45',p=>p.text='Fees included. Total $8.82',p=>p.text='Total $8.45. Total $13.55'
 ]){
  const p=structuredClone(base);change(p);
  x.observe(JSON.stringify(p),start,tab);
  assert.equal(x.feeChoice(tab,start),null,String(change));
 }
 x.observe(JSON.stringify(base),start,tab);
 x.observe(JSON.stringify({url:start,controls:[],control_scope:{kind:'dialog'}}),start,tab);
 assert.equal(x.feeChoice(tab,start),null);
 const no=publicSetup('Please contribute $8.45 once without processing fees.');
 no.observe(JSON.stringify(base),start,tab);
 assert.equal(no.feeChoice(tab,start),null);
});
test('conflicting, stale and incomplete public reads cannot preserve a successful fee summary',()=>{
 const x=publicSetup(goal),page=JSON.parse(form(true));
 page.text='Fees not included. Total $15.60';
 x.observe(JSON.stringify(page),start,tab);
 assert.match(x.issue(tab,start),/disagree/);
 assert.doesNotMatch(x.summary(tab,start),/fee option selected|\+ \$0\.60/i);
 x.observe(form(true,true,'14.80'),start,tab);
 assert.match(x.summary(tab,start),/14\.80.*conflicts/);
 x.observe(form(true),start,tab);
 assert.equal(x.summary(tab,end),'');
 const overlay=JSON.parse(form(false));delete overlay.text;
 overlay.control_scope={kind:'dialog'};
 x.observe(JSON.stringify(overlay),start,tab);
 assert.match(x.summary(tab,start),/unchecked.*Total unverified/);
 x.observe(form(true),start,tab);
 x.observe(JSON.stringify({url:start,control_scope:{kind:'dialog'},controls:[{text:'One-time $12.50'}]}),start,tab);
 assert.doesNotMatch(x.summary(tab,start),/15\.60/);
 x.observe(JSON.stringify({url:start,text:'No fees included',controls:[]}),start,tab);
 assert.match(x.issue(tab,start),/excluded/);
 for(const raw of ['invalid',JSON.stringify({url:start}),JSON.stringify({url:end,controls:[]})]){
  x.observe(form(true),start,tab);
  x.observe(raw,start,tab);
  assert.equal(x.summary(tab,start),'');
 }
 x.observe(form(false),start,tab);
 x.invalidate();
 assert.equal(x.issue(tab,start),'');assert.equal(x.summary(tab),'');assert.equal(x.feeChoice(tab,start),null);
});
test('contribution setup uses the original request, integer cents and form state',()=>{
 assert.deepEqual(requested(goal),{fees:true,single:true,base:1500,provider:'venmo'});
 assert.equal(requested('How do I donate $15 and cover the fees?'),null);
 assert.equal(requested('Please contribute $7.25 once via Apple Pay without any extra fees.').fees,false);
 assert.equal(requested('Please contribute $7.25 once via Apple Pay and cover the processing costs.').base,725);
 const x=publicSetup(goal),check=label=>x.check('click_control',click(label),start,tab);
 x.observe(form(false),start,tab);
 assert.match(check('Venmo'),/unchecked/);assert.equal(check(fee),'');
 assert.equal(check('Other'),'');assert.equal(check('Once'),'');
 x.observe(form(true,false),start,tab);
 assert.match(check('Venmo'),/recurring/);
 x.observe(form(true,true,'15.90'),start,tab);
 assert.match(check('Continue'),/15\.90.*15\.60/);
 x.observe(form(true),start,tab);
 assert.equal(check('Venmo'),'');assert.match(check(fee),/already on/);
 assert.equal(x.receipt({}),'');assert.equal(x.check('click_control',click('Continue'),start,{}),'');
 assert.match(x.receipt(tab),/One-time selected.*Fee option selected.*15\.60/);
 x.observe(JSON.stringify({url:start,controls:[],control_scope:{kind:'dialog'}}),start,tab);
 assert.match(check("No thanks! I'll make a one-time donation of $15.00"),/15\.00.*15\.60/);
 assert.equal(check("No thanks! I'll make a one-time donation of $15.60"),'');
 assert.match(check('Switch to $2.50/month'),/recurring/);
});
test('recheck a missed checkbox before advancing a batch, then retire the public visit at private review',async()=>{
 let current=start,covered=false,attempts=0;
 const actions=[],events=[],sent=[],control=new RunControl();
 const script=[[{action:'read_page'}],[click('Venmo'),click('Monthly')],[click(fee)],[click('Venmo')]];
 const result=await runUnitAgent({model:'fixture',endpoint:'http://127.0.0.1:8081/v1',modelContext:65536,
  desktopTools:true,control,activeSignal:control.signal,stripImages,stripPriorPageImages,profileJson:'{}',history:[],maxSteps:7,
  event:(t,v)=>events.push([t,v]),getViewUrl:()=>current,cartTab:()=>tab,paymentContext:()=>current===end?'checkout':'',
  walletHandoff:async()=>current===end?{status:'visible',checkout:true,reachedWallet:true,provider:'Venmo',message:'Wallet highlighted for review.'}:null,
  runLegacyTool:async(name,a)=>{
    actions.push(a.expected_label||name);
    assert.equal(current,start);
    if(name==='read_page')return form(covered);
    assert.equal(name,'click_control');
    if(a.expected_label===fee){covered=true;return form(true);}
    assert.equal(a.expected_label,'Venmo');assert.equal(covered,true);
    current=end;attempts++;return JSON.stringify({url:end,controls:[]});
  },
  fetchFn:async(_u,opt)=>{
    sent.push(JSON.parse(opt.body));assert.equal(current,start);
    const batch=script.shift();assert.ok(batch,'unexpected inference');
    return Response.json({role:'assistant',content:'',tool_calls:batch.map((a,i)=>({id:'r'+sent.length+'_'+i,type:'function',function:{name:'browse',arguments:JSON.stringify(a)}}))});
  },readCompletion:r=>r.json()
 },goal);
 assert.equal(attempts,1);assert.deepEqual(actions,['read_page','read_page',fee,'Venmo']);
 assert.match(JSON.stringify(sent[2]),/fee option is unchecked/);
 assert.equal(result.trace.status,'incomplete');assert.match(result.answer,/15\.60.*highlighted/);
 assert.equal(events.find(x=>x[0]==='unit-receipt')?.[1].paymentReview,true);
});

test('public one-time quote must independently agree with the selected fee and frequency',()=>{
 const message='No thanks! I will make a one-time gift of $15.60';
 for(const [checked,labels,ok] of [[true,[message],true],[false,[message],false],[true,[message,message.replace('60','90')],false],[true,['Recurring $15.60/month'],false],[true,['One-time $15.00'],false]]){
  const x=publicSetup(goal),base=JSON.parse(form(checked));delete base.text;
  x.observe(JSON.stringify(base),start,tab);
  const read=at=>x.observe(JSON.stringify({url:at,control_scope:{kind:'dialog'},controls:labels.map(text=>({type:'button',text}))}),at,tab);
  read(start);
  assert.equal(x.summary(tab).includes('$15.60'),ok);
  if(ok)assert.match(x.summary(tab),/One-time.*\$15\.00.*\$0\.60.*15\.60/);
  assert.equal(x.summary({}),'');
  read(start+'/new');assert.doesNotMatch(x.summary(tab),/15\.60/);
 }
});
test('an unfamiliar follow-up that prompts a checkout read cannot finish on a speculative reply',async()=>{
 let probes=0,model=0,calls=0;
 const control=new RunControl();control.walletPending=Symbol();
 const result=await runUnitAgent({model:'fixture',endpoint:'http://127.0.0.1:8081/v1',modelContext:65536,
   desktopTools:true,control,activeSignal:control.signal,stripImages,stripPriorPageImages,profileJson:'{}',history:[],maxSteps:4,
   event:()=>{},getViewUrl:()=>end,cartTab:()=>tab,paymentContext:()=>'checkout',
   walletHandoff:async data=>{assert.equal(data.localCheck,true);probes++;return {message:'Checked locally. Nothing clicked.'}},
   fetchFn:async()=>{model++;return Response.json({role:'assistant',content:'',tool_calls:['read_page','click_control'].map((action,i)=>({id:'f'+i,type:'function',function:{name:'browse',arguments:JSON.stringify({action})}}))})},
   readCompletion:r=>r.json(),runLegacyTool:async()=>{calls++;throw Error('Unexpected checkout tool call');}
 },'How about trying the thing we discussed yesterday?');
 assert.equal(calls,0);assert.equal(probes,1);assert.equal(model,1);
 assert.match(result.answer,/Nothing clicked/);assert.equal(result.trace.status,'incomplete');
});

test('ambiguous user amounts cannot become automatic base fills',()=>{
 for(const value of ['1,500 dollars','-9 bucks','15 to 20 dollars','12-14 bucks','$7 or $11','6 dollars or 18']){
  const x=publicSetup('Please donate '+value+' once and cover their fees.');
  assert.equal(x.base,null,value);
  const page=JSON.parse(form(false));page.controls[2].feeOption=true;
  x.observe(JSON.stringify(page),start,tab);
  assert.ok(x.planAmount(tab,start,{status:'blank',number:1},'click_control',click(fee),true).issue);
 }
});
test('only one permitted base correction survives a batch, with a separately checked total',()=>{
 const x=publicSetup('Contribute $17.09 once and cover the fees via Google Pay.');
 const page=JSON.parse(form(false,true,'17.09'));page.controls[2].feeOption=true;
 const read=()=>x.observe(JSON.stringify(page),start,tab);
 const fill={text:'23',number:1},blank={status:'blank',number:1};
 read();
 assert.ok(x.planAmount(tab,start,blank,'fill_field',{...fill,submit:true},false).issue);
 assert.ok(x.planAmount(tab,start,blank,'fill_field',{...fill,number:3},false).issue);
 assert.ok(x.planAmount(tab,start,blank,'click_control',click('$9'),false).issue);
 const plan=x.planAmount(tab,start,blank,'click_control',click(fee),true);
 assert.deepEqual(plan.args,{action:'fill_field',number:1,text:'17.09'});
 assert.ok(x.planAmount(tab,start,blank,'click_control',click(fee),true).issue);
 assert.match(x.issue(tab,start),/empty/);
 x.recordAmount(tab,start,{status:'matched'});
 assert.match(x.issue(tab,start),/unchecked/);
 page.controls[2].checked=true;
 read();
 assert.match(x.issue(tab,start),/verify the base amount/);
 x.recordAmount(tab,start,{status:'matched'});
 assert.match(x.issue(tab,start),/conflicts/);
 page.text='Total $17.69';read();
 x.recordAmount(tab,start,{status:'matched'});
 assert.equal(x.issue(tab,start),'');
 x.invalidate();assert.match(x.issue(tab,start),/verify/);
 assert.equal(x.summary(tab,start),'');
});
