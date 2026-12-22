'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runUnitAgent,buildContinuationOptions}=require('../unit-loop');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const {RunControl}=require('../run-control');
const {UnitControlSession}=require('../unit-control-surface');
const {fixture}=require('./unit-control-dom-fixture.cjs');
const {stripImages,stripPriorPageImages}=require('../attachments');
const click=(expected_label,number)=>({action:'click_control',expected_label,number});
const read={action:'read_page'},view={action:'view_page'};
const choice=buildContinuationOptions({status:'incomplete',pageUrl:'https://fixture.example/',controlMiss:true,uncertain:true});
function setup(script,options={}){
 const {el,doc,loc,wc}=fixture(),tab={},control=new RunControl(),guard=boundary(new SecretVault());
 const tools=[],events=[],requests=[],reviews=[],saves=[],advisories=[],out=el('output',{},'No choice yet');
 const buttons=(options.labels||['$100','$10','Venmo']).map(label=>{
  const b=el('button',{},label);b.onClick=()=>out.setText('Selected '+label);return b;
 });
 doc.body.append(out,...buttons);
 const session=new UnitControlSession({current:()=>true,location:()=>({view:tab,wc,url:loc.href,preview:false}),
   domains:()=>options.domains||[],destinations:()=>{},activity:v=>events.push(['activity',v]),
   review:async label=>{reviews.push(label);return options.approve!==false;},wait:async()=>{}});
 const snapshot=async q=>JSON.stringify(await session.read(0,q));
 const history=[{role:'user',content:'What choices are there?'},{role:'assistant',content:'The public form is open.'}];
 let frame;
 const deps={takePendingPageImage:()=>{const f=frame;frame=null;return f;},endpoint:'http://127.0.0.1:8081/v1',model:'fixture',desktopTools:true,modelContext:131072,maxSteps:8,
  getViewUrl:()=>loc.href,profileJson:'{}',history,control,activeSignal:control.signal,stripImages,stripPriorPageImages,
  needsControlRead:()=>!session.reading,getSlots:()=>options.slots||1,
  guardGenerated:guard.check,saveHistory:async h=>{guard.check(h,'history');saves.push(structuredClone(h));},
  event:(t,v)=>events.push([t,v]),recordTaskAction:async()=>{},
  fetchFn:async(u,init)=>{
   guard.beforeModel(u,init);const wire=JSON.parse(init.body);
   if(wire.id_slot===1){
    advisories.push(wire);
    if(options.reviewer)return Response.json({choices:[{message:{content:JSON.stringify(options.reviewer)}}]});
    throw Error('timeout');
   }
   requests.push(wire);const next=typeof script==='function'?script(wire,requests.length):script.shift();
   assert.ok(next,'Unexpected model retry #'+requests.length);
   if(typeof next==='string')return Response.json({role:'assistant',content:next});
   return Response.json({role:'assistant',content:options.narration||'',tool_calls:[next].flat().map((a,i)=>({
    id:'t'+requests.length+'_'+i,type:'function',function:{name:a.tool||'browse',arguments:JSON.stringify(a)}}))});
  },readCompletion:async r=>r.json(),
  runLegacyTool:async(name,a)=>{
   tools.push(name);
   if(options.intercept){const x=await options.intercept(name,a,tools.length);if(x!=null)return x;}
   if(name==='view_page')frame={url:loc.href,data:'data:image/png;base64,iVBORw0KGgo='};
   if(name==='read_page'||name==='view_page')return snapshot(a.query);
   if(name==='click_control')return session.click(a,()=>snapshot());
   throw Error('Unexpected side effect');
  },...options.deps};
 return {deps,tools,events,requests,reviews,saves,advisories,buttons,
  receipt:()=>events.findLast(([k])=>k==='unit-receipt')?.[1],
  run:(input="yeah let's do 10 bucks and let's do venmo.")=>runUnitAgent(deps,input)};
}

test('a rejected field update retires queued clicks before the next decision',async()=>{
 for(const fieldReadback of ['different','changed','inactive','invalid']){
  const c=setup([[{action:'fill_field',text:'13',number:1},click('Continue',1)],read,'The form still needs review.'],{
   labels:['Continue'],deps:{needsControlRead:()=>false},
   intercept:name=>name==='fill_field'?JSON.stringify({fieldReadback,notice:'The form value was not verified.'}):null
  });
  await c.run('Enter 13 in the custom field, then continue.');
  assert.deepEqual(c.tools,['fill_field','read_page']);
  assert.match(c.requests[1].messages.find(m=>m.tool_call_id==='t1_1').content,/Not executed/);
  assert.deepEqual(c.reviews,[]);
 }
});
test('a stale number refreshes without dispatch, retires the batch and requires a fresh decision',async()=>{
 const c=setup([[click('$10',1),click('Venmo',3)],click('$10',2),'The current form shows the selected amount.'],{slots:2});
 await c.run();
 assert.deepEqual(c.tools,['read_page','click_control']);
 assert.match(c.requests[1].messages.find(m=>m.tool_call_id==='t1_0').content,/No input was sent/);
 assert.match(c.requests[1].messages.find(m=>m.tool_call_id==='t1_1').content,/Not executed/);
 assert.deepEqual(c.reviews,['$10']);assert.deepEqual(c.buttons.map(x=>x.clicks),[0,1,0]);
 assert.equal(c.advisories.length,0);
});
test('fresh numbers do not bypass the review or replay declined actions',async()=>{
 const c=setup([click('Set alarm',1),click('Set alarm',1),'The action was declined.'],{approve:false,labels:['Set alarm']});
 await c.run('Select the alarm option.');assert.deepEqual(c.reviews,['Set alarm']);assert.equal(c.buttons[0].clicks,0);
});

test('a missing label during a stale lookup rereads without clicking the distractor or the rest of the batch',async()=>{
 const labels=['Index','Show schedule','Another route'];
 const c=setup([read,click(labels[1],1),[{action:'click_control',number:1},click(labels[2],3)],
   click(labels[1],2),'The page shows the selected schedule.'],{labels});
 await c.run('Show the schedule on this page.');
 assert.deepEqual(c.tools,['read_page','click_control','read_page','click_control']);
 assert.deepEqual(c.buttons.map(b=>b.clicks),[0,1,0]);
 assert.deepEqual(c.reviews,[labels[1]]);
 const notices=c.events.filter(([k,v])=>k==='activity'&&/Requesting approval/.test(v));
 assert.equal(notices.length,1);
 const turns=c.requests[3].messages;
 assert.match(turns.find(m=>m.tool_call_id==='t3_0').content,/No input was sent.*exact visible expected_label/);
 assert.match(turns.find(m=>m.tool_call_id==='t3_1').content,/Not executed/);
});

test('unlabeled clicks never become guessed input and an already permitted action does not announce a review',async()=>{
 const bad={action:'click_control',number:2};
 const c=setup([[bad,click('Other',1)],click('Show timetable',2),'The timetable is open.'],
   {labels:['Other','Show timetable'],domains:['fixture.example']});
 await c.run('Show the timetable on this public site.');
 assert.deepEqual(c.tools,['read_page','click_control']);
 assert.deepEqual(c.buttons.map(b=>b.clicks),[0,1]);
 assert.deepEqual(c.reviews,[]);
 assert.ok(c.events.some(([k,v])=>k==='activity'&&/Automatically approved/.test(v)));
 assert.ok(!c.events.some(([k,v])=>k==='activity'&&/Requesting approval/.test(v)));
 const r=setup([bad,bad,bad,...Array(6).fill('Unable to verify the control.')],{labels:['Other','Show timetable']});
 await r.run('Show the timetable on this public site.');
 assert.equal(r.tools.filter(n=>n==='read_page').length,1);
 assert.deepEqual(r.buttons.map(b=>b.clicks),[0,0]);
 assert.deepEqual(r.reviews,[]);
});
test('an on-page check advertised as read-only cannot click, run another tool or send a parallel search',async()=>{
 assert.equal(choice[0].scope,'inspect');
 for(const bad of [[click('$10',2),click('Venmo',3)],[{action:'search_web',query:'a'},{action:'search_web',query:'b'}],
   [{tool:'sandbox',action:'run_python',code:'pass'}],[{action:'visual_pointer',x:20,y:20}]]){
   let searches=0;
   const c=setup([read,bad,'I checked the current view. No input was sent.'],{deps:{
    observationMode:choice[0].scope,runParallelSearches:async()=>{searches++;return [];}}});
   await c.run(choice[0].prompt);
   assert.deepEqual(c.tools,['view_page','read_page']);assert.equal(searches,0);assert.equal(c.reviews.length,0);
   assert.deepEqual(c.requests[0].tools.map(t=>t.function.name),['browse']);
   assert.deepEqual(c.requests[0].tools[0].function.parameters.properties.action.enum,['read_page','view_page']);
   assert.equal(c.requests.length,3);
   assert.ok(c.saves.length>0);assert.doesNotMatch(JSON.stringify(c.saves),/click_control|run_python|visual_pointer/);
 }
});
test('a persistent off-menu response is bounded and a takeover cannot run any tool',async()=>{
 for(const mode of ['inspect','summary','research']){
  const c=setup([click('Venmo',3),click('$10',2)],{deps:{observationMode:mode}});
  const r=await c.run('Use the permitted scope.');
  assert.deepEqual(c.tools,mode==='inspect'?['view_page']:[]);assert.equal(c.requests.length,2);
  assert.equal(r.trace.status,'incomplete');assert.match(r.answer,/No page input/);
  if(mode==='summary')assert.deepEqual(c.requests[0].tools,[]);
 }
});
test('visual inspection starts with current pixels and no leaked images in the checkpoint',async()=>{
 const c=setup(['The three buttons are visible. Nothing is selected.'],{deps:{observationMode:'inspect'}});
 const r=await c.run(choice[0].prompt);assert.equal(r.trace.status,'completed');
 assert.deepEqual(c.tools,['view_page']);assert.match(JSON.stringify(c.requests[0]),/data:image/);
 assert.doesNotMatch(JSON.stringify(c.saves),/data:image/);
});
test('a private visual check returns to the user before any inference',async()=>{
 const c=setup([],{deps:{observationMode:'inspect'},intercept:()=>{throw protectedPage(true);}});
 const r=await c.run(choice[0].prompt);assert.equal(r.trace.status,'incomplete');
 assert.deepEqual(c.tools,['view_page']);assert.equal(c.requests.length,0);assert.match(r.answer,/payment area is private/);
});
test('an unsupported claim about an action is dropped and receives only one chance to check',async()=>{
 for(const next of [read,'It is disabled.']){
  const c=setup(['It was disabled.',next],{intercept:()=>{throw protectedPage(true);}});
  const r=await c.run(typeof next==='string'?'Click the visible control.':'The form is open. click the visible control.');
  assert.equal(c.requests.length,2);assert.equal(r.trace.status,'incomplete');
  assert.doesNotMatch(JSON.stringify(c.saves),/disabled/);
 }
});
const protectedPage=paymentFrame=>Object.assign(Error('Private surface'),{code:'SURFACE_WITHHELD',reason:'protected',paymentFrame});
test('a later-sentence action with an active frame grant cannot succeed on model text alone',async()=>{
 const c=setup(['It is ready to authorize.'],{deps:{paymentContext:()=>'granted'}});
 const r=await c.run("let's donate now. click venmo");
 assert.equal(c.requests.length,1);assert.equal(r.trace.status,'incomplete');
 assert.deepEqual(c.tools,[]);assert.match(r.answer,/can't verify/);
 assert.doesNotMatch(JSON.stringify(c.saves),/ready to authorize/);
 const chat=setup(['Four.'],{deps:{paymentContext:()=>'granted'}});
 assert.equal((await chat.run('What is two plus two?')).trace.status,'completed');
});
test('a protected wallet produces one unverified handoff, even after frame access is allowed',async()=>{
 for(const state of ['blocked','granted','']){
  const c=setup([[read,click('Venmo',3)]],{deps:{paymentContext:()=>state},intercept:()=>{throw protectedPage(!state);}});
  const r=await c.run("let's donate now. click venmo");
  assert.equal(r.trace.status,'incomplete');assert.equal(c.requests.length,1);
  assert.deepEqual(c.tools,['read_page']);assert.match(r.answer,/can.t verify/);
  assert.equal(r.answer.includes('Payment frames'),state==='blocked');assert.doesNotMatch(r.answer,/fully set up|payment is ready/i);
  assert.deepEqual(c.receipt().continuations.map(x=>x.scope),['summary','inspect','summary']);
  assert.match(JSON.stringify(c.saves.at(-1)),/No content returned/);
 }
});
test('a private page after a dispatched action never triggers another input or a fabricated receipt',async()=>{
 const c=setup([read,click('Continue',1),[read,click('Continue',1)]],{labels:['Continue'],
  intercept:(name,a,index)=>{if(index===3)throw protectedPage(false);}});
 const r=await c.run('Select Continue and check the result.');
 assert.equal(c.buttons[0].clicks,1);assert.equal(c.requests.length,3);
 assert.equal(r.trace.status,'incomplete');assert.match(r.answer,/private/);
});
test('an unrelated protected source does not prevent research using a different document',async()=>{
 const c=setup([read,read,'The other document was readable.'],{intercept:(name,a,i)=>{if(i===1)throw protectedPage(false);}});
 await c.run('Compare public sources for a report.');assert.equal(c.tools.length,2);
});
test('the original missing-reading error triggers recovery without the optional second slot',async()=>{
 const c=setup([click('$10'),read,click('$10',2),'The form now shows the selected amount.'],{slots:2,
  intercept:(name,a,i)=>{if(i===1)throw Object.assign(Error('No numbered reading existed for this action. Read the current controls first.'),{unitControlKind:'intent-conflict'});}});
 await c.run();assert.equal(c.advisories.length,0);assert.equal(c.buttons[1].clicks,1);
 assert.doesNotMatch(JSON.stringify(c.saves),/Unit host recovery check/);
});
test('critic timeout and private reviewer replies cannot poison model input or the next checkpoint',async()=>{
 const guard=boundary(new SecretVault());
 assert.throws(()=>guard.check([{role:'user',content:' Slot-1 Critic (caution): Critic timed out; host verification is still required.'}],'history'),{code:'PRIVATE_INPUT'});
 for(const reviewer of [null,{verdict:'caution',reason:'my password is BadExample123'}]){
  const c=setup([{...click('Continue'),verify:{label:'Current count',value:'4'}},read,click('Continue',1),'The count is not verified.','The result is unverified.'],{
    slots:2,labels:['Continue'],reviewer,intercept:(name,a,i)=>{if(i===1)throw Object.assign(Error('Control missing'),{unitControlKind:'not-found'});}});
  await c.run('Select Continue and verify the result.');
  assert.equal(c.advisories.length,1);assert.ok(c.requests.length>=2);assert.ok(c.saves.length>0);
  assert.doesNotMatch(JSON.stringify([c.requests,c.saves]),/Critic timed out|BadExample123/);
  assert.doesNotMatch(JSON.stringify(c.events),/BadExample123/);
  assert.doesNotMatch(JSON.stringify(c.saves),/Unit host recovery check|Unit Slot-1 Critic/);
 }
});

test('a background provider with a public top page allows a named read instead of ending the task',async()=>{
 const c=setup([view,read,'I checked the visible buttons.'],{deps:{paymentContext:()=>'embedded'},intercept:name=>{if(name==='view_page')throw protectedPage(true);}});
 const r=await c.run('Check the public buttons.');
 assert.deepEqual(c.tools,['view_page','read_page']);assert.doesNotMatch(r.answer,/payment area is private/);
});

test('one redundant continuation prompt after a confirmed same-site reading is skipped without answering for the user',async()=>{
 const base='https://fixture.example/docs',dest=base+'/schedule';
 const next={action:'click_link',number:1,expected_url:dest};
 const ask={tool:'ask_user',question:'Should I continue with the search?'};
 for(const mode of ['read','choice','redirect','hold','other-site','failed','no-destination']){
  let active=base;
  const q=mode==='choice'?{...ask,question:'Which date should I check?'}:ask;
  const link=mode==='no-destination'?{action:'click_link',number:1}:next;
  const c=setup([read,link,q,read,'The page contains a public schedule.'],{
   deps:{getViewUrl:()=>active,paymentContext:()=>''},
   intercept:name=>{
    if(name==='ask_user')return 'Check Friday.';
    if(name==='click_link'){
     if(mode==='failed')throw Error('The link could not be opened.');
     active=mode==='redirect'?dest+'/redirect':mode==='other-site'?'https://elsewhere.example/schedule':dest;
    }
    return JSON.stringify({url:active,title:'Timetable',text:'The timetable lists the public schedule for several dates in May.',links:[{number:1,text:'Schedule',href:dest}],control_scope:{kind:'page'}});
   }});
  await c.run('Read the public timetable.'+(mode==='hold'?' Ask me before continuing.':''));
  assert.equal(c.tools.includes('ask_user'),mode!=='read',mode);
  if(mode==='read')assert.match(JSON.stringify(c.requests[3].messages),/No user reply\. No new approval/);
 }
});
test('coaching on a past pause offers one observation only after the ordinary routes run out',async()=>{
 const {Companion}=require('../defender-companion'),P=require('../pip-bridge');
 const c=new Companion({policy:()=>({learn:true,act:true})});
 c.start('test',false,'chat');const id=c.decide('pause').id;c.settle('incomplete',false);
 await P.change(c,'chat',{id,vote:-1});
 for(const untrusted of [false,true]){
  const notes=[];c.start('test',false,'chat');
  const stuck='I cannot verify the requested detail.';
  // Wait for the actual one-observation menu. A fixed number of refusals
  // would require repeating a generic redirect without any new evidence.
  let offered=0;
  const t=setup((wire,n)=>{
   if(n===1)return read;
   if(wire.tool_choice==='none'||!wire.tools?.length||wire.messages.some(m=>/proposed batch was discarded/i.test(m.content)))
    return 'Only the visible amounts were checked.';
   const tool=wire.tools[0].function;
   if(wire.tools.length!==1||tool.name!=='browse')return stuck;
   assert.deepEqual(tool.parameters.properties.action.enum.slice().sort(),['read_page','view_page']);
   offered++;
   return untrusted?click('$10',2):{action:'read_page',query:'Public'};
  },{deps:{maxSteps:10,companion:c,pipDecision:r=>notes.push(r),paymentContext:()=>''}});
  await t.run('Read the public page to verify pickup today at the Lakeside store.');
  assert.equal(notes.filter(x=>x.kind==='check').length,1,JSON.stringify(notes.map(x=>x.kind)));
  assert.deepEqual(notes.filter(x=>['pivot','check'].includes(x.kind)).map(x=>x.kind),['pivot','check']);
  assert.equal(offered,1);
  assert.deepEqual(t.tools,untrusted?['read_page']:['read_page','read_page']);
  assert.equal(t.reviews.length,0);
 }
});
