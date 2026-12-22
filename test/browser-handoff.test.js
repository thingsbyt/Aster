'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runUnitAgent,buildContinuationOptions}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {SiteGate}=require('../site-gate');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const {grant}=require('../payment-handoff');
const {assertPublicSurface}=require('../private-surface');
const checkpoint=require('../checkpoint-context');
const url='https://shop.example/product',frame='data:image/png;base64,iVBORw0KGgo=';
const label='Reserve a table',verify={label:'Party size',value:'4'};
const click={action:'click_control',expected_label:label,verify};
const read={action:'read_page'},broken={action:'click_control',number:3};
const call=(i,a)=>({role:'assistant',tool_calls:[{type:'function',id:'call_'+i,function:{name:'browse',arguments:JSON.stringify(a)}}]});
const miss=()=>Object.assign(Error('The control changed. No input sent.'),{unitControlKind:'intent-conflict'});
const privateError=()=>Object.assign(Error('Withheld'),{code:'PRIVATE_INPUT'});
const page=(attrs={})=>JSON.stringify({url,title:'Availability',text:'Check the current seating selection.',controls:[{number:7,text:label}],control_scope:{kind:'page'},...attrs});
const proof=status=>page({unit_action:{status,actual:status==='observed'?'4':'1',target:label,expected:verify}});
function sim(script,{onClick,blocked=false,changed=false,params={}}={}){
 const requests=[],events=[],tools=[],records=[],control=new RunControl();
 let n=0,pending,looks=0,current=url,clicks=0;
 const guard=boundary(new SecretVault());
 const deps={endpoint:'http://127.0.0.1:8081/v1',model:'fixture',desktopTools:true,profileJson:'{}',modelContext:131072,
   activeSignal:control.signal,control,getViewUrl:()=>current,event:(t,v)=>events.push([t,v]),
   recordTaskAction:async(...args)=>records.push(args),
   observeControlMiss:async()=>{looks++;if(blocked)return null;pending={data:frame,url,automatic:true};if(changed)current=url+'/other';return {width:560,height:400};},
   takePendingPageImage:()=>{const x=pending;pending=null;return x;},stripImages,stripPriorPageImages,
   guardGenerated:guard.check,
   fetchFn:async(u,init)=>{
    guard.beforeModel(u,init);
    const wire=JSON.parse(init.body);requests.push(wire);
    if(wire.tool_choice==='none')return Response.json({role:'assistant',content:'There was no independent confirmation on this page.'});
    const x=script[n++];assert.ok(x,'unexpected inference '+n);
    if(x==='HELD')throw privateError();
    return Response.json(typeof x==='string'?{role:'assistant',content:x}:call(n,x));
   },
   readCompletion:async r=>r.json(),runLegacyTool:async(name,args)=>{
    tools.push([name,args]);
    if(name==='click_control'){clicks++;if(onClick)return onClick(clicks,args);if(clicks===1)throw miss();return proof('observed');}
    assert.equal(name,'read_page');return page();
   },saveHistory:async h=>guard.check(h,'history'),...params};
 return {requests,events,tools,records,looks:()=>looks,receipt:()=>events.findLast(([k])=>k==='unit-receipt')?.[1],
    run:(input='Select the requested setting and verify the result.')=>runUnitAgent(deps,input)};
}
const hasPixels=b=>JSON.stringify(b.messages).includes(frame);
test('the first unchanged-page stall obtains one safe view, never sends a stale view or persists pixels',async()=>{
 for(const mode of ['available','blocked','changed']){
  const tools=[];
  const c=sim([{action:'open_site',url},read,read,'The page lists available seating.'],{
   [mode]:true,params:{runLegacyTool:async name=>{tools.push(name);return page();}}});
  const result=await c.run('Read the available seating.');
  assert.equal(c.looks(),1,mode);
  assert.deepEqual(c.requests.map(hasPixels),[false,false,false,mode==='available']);
  assert.deepEqual(tools,['open_site','read_page','read_page']);
  assert.doesNotMatch(JSON.stringify(result.history),/data:image|Repeated reads did not change|Defender snapped/);
 }
});
test('changed controls, fresh read, missing label: visual rescue reaches the model before a partial and retires its image',async()=>{
 const c=sim([click,read,broken,click,'The selected setting shows 4.']);
 const result=await c.run();
 assert.equal(c.looks(),1);assert.equal(result.trace.status,'completed');
 assert.deepEqual(c.requests.map(hasPixels),[false,false,false,true,false]);
 assert.deepEqual(c.tools.map(x=>x[0]),['click_control','read_page','click_control']);
 assert.deepEqual(c.tools[2][1].verify,verify);
 assert.ok(c.records.some(x=>x[0]==='view_page'&&x[1]));
 assert.doesNotMatch(JSON.stringify(result.history),/data:image|Defender snapped/);
});
test('a model trying to give up on a recoverable control gets a visual turn and three choices if still stuck',async()=>{
 const c=sim([click,'I cannot identify the right control.','I still cannot verify this.']);
 const result=await c.run();
 assert.equal(c.looks(),1);assert.ok(c.requests.some(hasPixels));
 assert.equal(result.trace.status,'incomplete');assert.equal(c.receipt().continuations.length,3);
 assert.match(c.receipt().continuations[0].prompt,/view_page/);
 assert.doesNotMatch(JSON.stringify(result.history),/I cannot identify/);
});
test('an unverified effect gets visual inspection without a second dispatch or a repeat suggestion',async()=>{
 const c=sim([click,read,broken,click],{onClick:()=>proof('unverified')});
 const result=await c.run();
 assert.equal(result.trace.status,'incomplete');assert.equal(c.looks(),1);
 assert.equal(c.tools.filter(x=>x[0]==='click_control').length,1);
 assert.match(c.receipt().continuations[0].prompt,/Do not repeat/);
});
test('a withheld or stale view does not reach the model and the action tray survives',async()=>{
 for(const flag of ['blocked','changed']){
  const c=sim([click,read,broken],{[flag]:true});
  assert.equal((await c.run()).trace.status,'incomplete');
  assert.equal(c.looks(),1);assert.ok(!c.requests.some(hasPixels));
  assert.equal(c.receipt().continuations.length,3);
 }
});
test('declined action stays declined. No visual rerouting or permission transfer',async()=>{
 const c=sim([click],{onClick:()=>'The user did not approve this click.'});
 await c.run();assert.equal(c.looks(),0);
 assert.ok(!c.receipt().continuations.some(x=>x.prompt.includes('view_page')));
});
test('privacy refusal produces three followups without resending the rejected request',async()=>{
 const c=sim([read,'HELD']);
 await assert.rejects(c.run(),{code:'PRIVATE_INPUT'});
 assert.equal(c.requests.length,2);
 assert.equal(c.receipt().status,'failed');assert.equal(c.receipt().continuations.length,3);
 assert.match(c.receipt().continuations[0].prompt,/view_page/);
 assert.match(c.receipt().continuations[0].prompt,/Do not repeat/);
});
test('a stale private observation and optional tab note do not poison the next questions',async()=>{
 const value='my password is BadExample123';
 const prior=[{role:'user',content:'Remember the table size.'},call(1,read),{role:'tool',tool_call_id:'call_1',content:value}];
 for(const q of ['How do I allow payment frame?','hello']){
  const c=sim(['Ready.'],{params:{history:prior,pinnedSystemPrompt:'Local model',profileJson:JSON.stringify({currentPage:{url,title:value}})}});
  const result=await c.run(q);
  assert.equal(result.trace.status,'completed');assert.equal(c.requests.length,1);
  assert.ok(JSON.stringify(c.requests).includes(q));assert.match(JSON.stringify(result.history),/table size/);
  assert.doesNotMatch(JSON.stringify([result.history,c.requests,c.events]),/BadExample123/);
  assert.equal(prior.at(-1).content,value);
 }
 const b=sim(['must never arrive']);
 await assert.rejects(b.run(value),{code:'PRIVATE_INPUT'});assert.equal(b.requests.length,0);
 assert.throws(()=>checkpoint.restore(prior,()=>{throw Error('unavailable');},()=>{}),/unavailable/);
});
test('recovery cannot mutate an accepted checkpoint through a shared object',()=>{
 const history=[{role:'tool',content:'public result'}];
 checkpoint.restore(history,null,()=>{})[0].content='uncommitted';assert.equal(history[0].content,'public result');
});
test('payment permission requires the observed provider, current approved merchant and exact tab',async()=>{
 const gate=new SiteGate({list:()=>['shop.example','elsewhere.example']});
 const item={kind:'payment',tabId:18,pageHost:'shop.example',provider:'Apple Pay',domain:'applepay.cdn-apple.com'};
 const scope={items:[item],gate,tabId:18,pageUrl:url};
 for(const diff of [{tabId:19},{domain:'different.example'},{pageHost:'elsewhere.example'},{provider:'Different'}]){
  assert.throws(()=>grant(scope,{...item,...diff}));
 }
 assert.throws(()=>grant({...scope,items:[]},item));
 assert.throws(()=>grant({...scope,pageUrl:'https://elsewhere.example'},item));
 assert.equal(gate.paymentFrames.size,0);
 assert.equal(grant(scope,item).provider,'Apple Pay');
 const resource='https://applepay.cdn-apple.com/frame';
 assert.equal(gate.isPaymentFrameAllowed(resource,url),true);
 assert.equal(gate.isPaymentFrameAllowed(resource,'https://elsewhere.example'),false);
 assert.equal(gate.allowed(resource),false);
 assert.equal(await gate.decide({url:resource,resourceType:'subFrame',webContents:{getURL:()=>url}}),true);
 gate.clearPaymentFrames();assert.equal(gate.isPaymentFrameAllowed(resource,url),false);
});
test('a rendered payment frame cannot be captured or queried even with empty fields',async()=>{
 let reads=0;
 const top={},child={url:'https://applepay.cdn-apple.com/frame',executeJavaScript:()=>{reads++;return false;}};
 top.framesInSubtree=[top,child];
 await assert.rejects(assertPublicSurface({mainFrame:top,getURL:()=>url,executeJavaScriptInIsolatedWorld:()=>false,isDestroyed:()=>false}),{reason:'protected'});
 assert.equal(reads,0);
});

test('a visual finding survives a partial handoff and never verifies a missing action',async()=>{
 const c=sim([click,read,broken,'Visible: Section 21']);
 const r=await c.run();
 assert.equal(r.trace.status,'incomplete');assert.equal(c.receipt().status,'incomplete');
 assert.match(r.answer,/Visual reading \(unverified\)/);
 assert.match(r.answer,/Section 21/);
 assert.doesNotMatch(JSON.stringify(r.history),/data:image/);
 assert.equal(c.receipt().continuations.length,3);
});
test('payment help is retrievable and connects to the actual provider chooser',async()=>{
 const desk=require('../aster-tools').createDesk({});
 const help=JSON.parse(await desk.call('handbook',{action:'search',query:'how do i allow payment frame?'}));
 assert.equal(help.settings[0].label,'Payment frames');
 assert.match(help.settings[0].path,/above the chat box/);
 const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
 assert.ok(html.indexOf('id="frame-switch"')>html.indexOf('id="messages"'));
 assert.ok(html.indexOf('id="frame-switch"')<html.indexOf('id="composer"'));
});

test('top document only can be inspected without reading or imaging a wallet or its descendants',async()=>{
 let queried=0,privateForm=false;
 const top={url},wallet={url:'https://checkout.paypal.com/pay',parent:top},child={url:'about:blank',parent:wallet};
 const forbidden=()=>{queried++;throw Error('No child access');};
 wallet.executeJavaScript=child.executeJavaScript=forbidden;
 top.framesInSubtree=[top,wallet,child];
 const wc={mainFrame:top,getURL:()=>top.url,isDestroyed:()=>false,executeJavaScriptInIsolatedWorld:async()=>privateForm};
 await assert.rejects(assertPublicSurface(wc),e=>e.paymentFrame===true);
 await assertPublicSurface(wc,{merchantDOM:true});
 privateForm=true;await assert.rejects(assertPublicSurface(wc,{merchantDOM:true}));
 privateForm=false;top.url='https://shop.example/checkout';await assert.rejects(assertPublicSurface(wc,{merchantDOM:true}));
 assert.equal(queried,0);
});
test('a protected control cannot fall through to a visual dispatch',async()=>{
 const t=sim([click],{onClick:()=>{throw Object.assign(Error('Protected form'),{controlRefusal:'protected'});}});
 const r=await t.run();
 assert.equal(r.trace.status,'incomplete');assert.equal(t.looks(),0);
 assert.match(r.answer,/did not send this click/);
});
