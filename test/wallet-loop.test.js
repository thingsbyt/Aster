'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {intent,screenRequest}=require('../wallet-intent');
const {RunControl}=require('../run-control');
const {runUnitAgent}=require('../unit-loop');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const task='Find a good drill for pickup, add to cart and get me all the way to Apple Pay check out page.';
const why="then why didn't the payment frame ask for my permission when we were on the right page. this is crazy!";
const followups=[
 'actually, i want to pay with apple pay is that possible?',
 'just find the apple pay button and click it so i can actually make the payment myself.',
 'go to cart, find apple pay and click it.',
 'go to cart and click apple pay',
 why
];
const checkout='https://store.example/checkout',cart='https://store.example/cart';
const trusted='No blocked Apple Pay frame was detected for this tab. Payment remains unverified.';
const fake='The Apple Pay provider was definitely blocked. Open Payment frames and allow it. You are ready to pay.';
const read={action:'read_page'},click={action:'click_control',expected_label:'Checkout',number:1};
function fixture(script,{url=checkout,handle=async()=>({message:trusted}),intercept,history=[],beforeTurn,overrides={}}={}){
 const control=new RunControl(),guard=boundary(new SecretVault());
 const ctx={url,tools:[],events:[],requests:[],checks:[],history:[],control};
 const deps={
  model:'wallet-test',endpoint:'http://127.0.0.1:8081/v1',modelContext:131072,
  desktopTools:true,profileJson:'{}',control,activeSignal:control.signal,maxSteps:5,history,
  getViewUrl:()=>ctx.url,paymentContext:()=>ctx.url===checkout?'checkout':'',
  walletHandoff:async request=>{ctx.checks.push(request);return handle(request,ctx);},
  stripImages,stripPriorPageImages,guardGenerated:guard.check,
  saveHistory:async h=>{guard.check(h,'history');ctx.history.push(structuredClone(h));},
  event:(kind,data)=>ctx.events.push([kind,data]),
  fetchFn:async(url,init)=>{
   guard.beforeModel(url,init);ctx.requests.push(JSON.parse(init.body));
   beforeTurn?.(ctx);
   const step=script.shift();assert.ok(step,'Unexpected model turn');
   return Response.json(typeof step==='string'?{role:'assistant',content:step}:{
    role:'assistant',content:'',tool_calls:[step].flat().map(({tool,...x},i)=>({
     type:'function',id:'call_'+ctx.requests.length+'_'+i,
     function:{name:tool||'browse',arguments:JSON.stringify(x)}
    }))
   });
  },
  readCompletion:async(r,thought,token)=>{const message=await r.json();if(message.content)token?.(message.content);return message;},
  runLegacyTool:async(name,args)=>{
   ctx.tools.push(name);
   const reply=await intercept?.(name,ctx);
   if(reply!==undefined)return reply;
   return JSON.stringify({url:ctx.url,title:'Cart',text:'Check the selected items.',controls:[{number:1,text:'Checkout'}],control_scope:{kind:'page'}});
  }
 };
 Object.assign(deps,overrides);
 return Object.assign(ctx,{run:q=>runUnitAgent(deps,q),receipt:()=>ctx.events.findLast(([kind])=>kind==='unit-receipt')?.[1]});
}
test('wallet retries and short requests to change provider reach the host even on unrecognized checkout paths',async()=>{
 const overrides={paymentContext:()=> 'embedded'};
 for(const provider of ['Venmo','Apple Pay','PayPal']){
  for(const input of ['can you actually do '+provider+'?', 'could we do '+provider+' instead?', 'try clicking '+provider+' again','go click '+provider,'retry tapping on the '+provider+' button']){
   assert.deepEqual(intent(input),{provider,mode:'open'});
   const c=fixture([],{url:'https://merchant.example/index.php',overrides,handle:()=>({message:'Checked '+provider+' without sending input.'})});
   const out=await c.run(input);
   assert.deepEqual(c.checks,[{input,phase:'start'}]);assert.equal(out.trace.status,'incomplete');
   assert.deepEqual(c.tools,[]);assert.deepEqual(c.requests,[]);assert.equal(c.receipt().status,'incomplete');
  }
 }
 for(const q of ["don't try clicking Venmo",'avoid tapping PayPal','can you do Venmo integration?','Can you do Venmo research?','what can you do for Apple Pay?'])
  assert.equal(intent(q).mode,'',q);
});
test('a steered wallet change retires the stale batch and selects only the new provider',async()=>{
 const q='can you actually do Venmo?';
 const c=fixture([[click,read]],{url:cart,beforeTurn:ctx=>ctx.control.steer(q),
  handle:()=>({message:'Checked the selected wallet.'})});
 const out=await c.run(task);
 assert.equal(c.control.walletTarget,'Venmo');assert.equal(out.trace.status,'incomplete');
 assert.deepEqual(c.checks,[{input:q,phase:'start'}]);assert.deepEqual(c.tools,[]);
 assert.equal(c.requests.length,1);
});
test('current screen requests use read-only host inspection before models, private screenshots or questions',async()=>{
 for(const input of ['dude. look at the screen. jeez',"take a screenshot of the tab you're on",'Screenshot this tab','please look at the current browser window','check the screen again','what do you see on this page?']){
  assert.equal(screenRequest(input),true,input);
  const c=fixture([],{url:'https://merchant.example/index.php',overrides:{paymentContext:()=> 'embedded'}});
  const out=await c.run(input);
  assert.deepEqual(c.checks,[{input,phase:'inspect'}]);assert.equal(out.answer,trusted);
  assert.deepEqual(c.tools,[]);assert.deepEqual(c.requests,[]);assert.equal(c.receipt().status,'incomplete');
 }
 for(const input of ['how do I take a screenshot?', 'look at the screenshot I attached','never look at the screen','create a screen capture utility','open a different page and inspect the screen','check the page for updates','make this tab wider']){
  assert.equal(screenRequest(input),false,input);
 }
 const ui=fixture([],{overrides:{observationMode:'inspect'}});
 assert.equal((await ui.run('Check current view')).trace.status,'incomplete');
 assert.deepEqual(ui.checks,[{input:'Check current view',phase:'inspect'}]);
 assert.deepEqual(ui.tools,[]);assert.deepEqual(ui.requests,[]);
});
test('screen steering retains a prior user-selected provider, never a brand chosen by a model',async()=>{
 const input='look at the screen';
 const c=fixture([[click,read]],{url:cart,beforeTurn:ctx=>ctx.control.steer(input)});
 assert.equal((await c.run(task)).trace.status,'incomplete');
 assert.deepEqual(c.checks,[{input,provider:'Apple Pay',phase:'inspect'}]);
 assert.deepEqual(c.tools,[]);assert.equal(c.requests.length,1);
});
test('public view falls through while an unavailable embedded screenshot cannot become a successful receipt',async()=>{
 const input='take a screenshot of the current tab',view={action:'view_page'};
 const normal=fixture([view,'I checked the visible public page.'],{url:cart,handle:()=>null});
 assert.equal((await normal.run(input)).trace.status,'completed');
 assert.deepEqual(normal.tools,['view_page']);
 const embedded=fixture([],{url:cart,handle:()=>null,overrides:{paymentContext:()=> 'embedded'}});
 assert.equal((await embedded.run(input)).trace.status,'incomplete');
 assert.deepEqual(embedded.tools,[]);assert.deepEqual(embedded.requests,[]);
 const c=fixture([[view,click]],{url:cart,handle:()=>null,
  intercept:()=>{throw Object.assign(Error('Protected checkout'),{code:'SURFACE_WITHHELD',reason:'protected',paymentFrame:true});}});
 const out=await c.run(input);
 assert.deepEqual(c.tools,['view_page']);assert.equal(c.requests.length,1);
 assert.equal(out.trace.status,'incomplete');assert.match(out.answer,/protected view/);
 assert.match(out.history.at(-2).content,/Not executed/);
});
test('stale, stopped and superseded screen inspections do not release old answers',async()=>{
 const text='look at the screen',tab={};let current=tab;
 for(const handle of [()=>{throw Error('private')},()=>{current={};return {message:fake}},(_req,ctx)=>{ctx.control.stop();return {message:fake}}]){
  const c=fixture([],{handle,overrides:{cartTab:()=>current}});
  const out=await c.run(text);
  assert.ok(['stopped','incomplete'].includes(out.trace.status));
  assert.doesNotMatch(JSON.stringify([c.events,c.history]),/definitely blocked/);
  assert.deepEqual(c.requests,[]);assert.deepEqual(c.tools,[]);
 }
 const next='try clicking Venmo again';
 const c=fixture([],{handle:({phase},ctx)=>{
  if(phase==='inspect'){ctx.control.steer(next);return {message:fake}}
  return {message:trusted};
 }});
 const out=await c.run(text);
 assert.deepEqual(c.checks,[{input:text,phase:'inspect'},{input:next,phase:'start'}]);
 assert.equal(out.answer,trusted);assert.doesNotMatch(JSON.stringify([c.events,c.history]),/definitely blocked/);
});
test('wallet routing distinguishes follow-ups, explicit providers and shopping tasks from general questions',()=>{
 assert.deepEqual(intent(task),{mode:'task',provider:'Apple Pay'});
 assert.deepEqual(intent(why),{mode:'help',provider:''});
 for(const q of followups.slice(0,-1))assert.ok(['help','open'].includes(intent(q).mode));
 assert.deepEqual(intent('Please click google-pay.'),{mode:'open',provider:'Google Pay'});
 assert.equal(intent('Is PayPal or Apple Pay available?').provider,'');
 for(const q of ['Where is my order?','Open my cart','Implement Apple Pay button for my app','find me the best drill for pickup','What is Apple Pay?',"Don't click Apple Pay."])
  assert.equal(intent(q).mode,'',q);
});
test('checkout follow-ups receive host status without another model request, private read, click or handbook lookup',async()=>{
 for(const input of followups){
  const c=fixture([]);
  const out=await c.run(input);
  assert.equal(out.answer,trusted);assert.equal(out.trace.status,'incomplete');
  assert.deepEqual(c.checks,[{input,phase:'start'}]);assert.deepEqual(c.tools,[]);assert.deepEqual(c.requests,[]);
  assert.equal(c.receipt().status,'incomplete');
  assert.equal(c.history.at(-1).at(-1).content,trusted);
 }
});
test('after a checkout transition, grounded handoff retires later calls in the batch without another read',async()=>{
 const c=fixture([read,[click,read]],{url:cart,handle:(req,current)=>current.url===checkout?{message:trusted}:null,
  intercept:(name,current)=>{if(name==='click_control'){current.url=checkout;return JSON.stringify({unit_action:{status:'dispatched'}});}}});
 const out=await c.run(task);
 assert.deepEqual(c.tools,['read_page','click_control']);
 assert.deepEqual(c.checks,[{input:task,phase:'transition'}]);
 assert.equal(out.answer,trusted);assert.equal(out.trace.status,'incomplete');
 assert.match(out.history.find(m=>m.tool_call_id==='call_2_1').content,/Not executed/);
});
test('a handbook answer cannot invent a provider denial or mark an unverified checkout complete',async()=>{
 const c=fixture([{tool:'handbook',action:'search',query:'payment frames'},fake],{
  handle:req=>req.phase==='finish'?{message:trusted}:null,
  intercept:name=>name==='handbook'?JSON.stringify({hint:'If a provider is blocked, check the notice.'}):undefined
 });
 const out=await c.run(why);
 assert.deepEqual(c.tools,['handbook']);assert.equal(out.answer,trusted);
 assert.deepEqual(c.checks.map(x=>x.phase),['start','finish']);
 assert.equal(c.receipt().status,'incomplete');
 assert.doesNotMatch(JSON.stringify([c.history,c.events,out.answer]),/definitely blocked/);
});
test('a protected read invokes host diagnostics once and cancels dependent clicks',async()=>{
 const c=fixture([[read,click]],{handle:req=>req.phase==='blocked'?{message:trusted}:null,
  intercept:()=>{throw Object.assign(Error('Protected checkout'),{code:'SURFACE_WITHHELD',reason:'protected'});}});
 const out=await c.run(task);
 assert.deepEqual(c.tools,['read_page']);assert.deepEqual(c.checks,[{input:task,phase:'blocked'}]);
 assert.equal(out.answer,trusted);assert.match(JSON.stringify(out.history),/No content returned/);
});
test('host failure or a switched tab cannot turn into false payment instructions',async()=>{
 for(const handle of [()=>{throw Error('stale');},(_req,current)=>{current.url=cart;return {message:fake};}]){
  const c=fixture([],{handle});const out=await c.run(why);
  assert.equal(out.trace.status,'incomplete');assert.deepEqual(c.requests,[]);
  assert.doesNotMatch(out.answer,/definitely blocked|Payment frames/);
 }
});
test('an unrelated chat and permitted merchant navigation can still complete normally',async()=>{
 const chat=fixture(['Four.']);
 assert.equal((await chat.run('What is 2 + 2?')).trace.status,'completed');
 assert.deepEqual(chat.checks,[]);
 const c=fixture([read,'There is no wallet choice in this public cart view.'],{url:cart,handle:()=>null});
 const out=await c.run('Can I use Apple Pay?');
 assert.deepEqual(c.tools,['read_page']);
 assert.equal(out.answer,'There is no wallet choice in this public cart view.');
});
test('a late checkout redirect during model inference retires its stale batch before dispatch',async()=>{
 const c=fixture([[read,click]],{url:cart,beforeTurn:ctx=>{ctx.url=checkout;}});
 const out=await c.run(task);
 assert.equal(out.answer,trusted);assert.deepEqual(c.tools,[]);
 assert.deepEqual(c.checks,[{input:task,phase:'transition'}]);
 assert.equal(out.history.filter(m=>m.role==='tool'&&/Not executed/.test(m.content)).length,2);
});
test('an unobserved merchant and a handbook alone cannot prove frame state',async()=>{
 const c=fixture([{tool:'handbook',action:'index'},fake],{url:cart,handle:()=>null});
 const out=await c.run(why);
 assert.match(out.answer,/couldn't verify/);assert.doesNotMatch(JSON.stringify(c.history),/definitely blocked/);
 assert.equal(out.trace.status,'incomplete');
});
test('a user stop during host diagnostics prevents the handoff from being recorded as complete',async()=>{
 const c=fixture([],{handle:(_req,ctx)=>{ctx.control.stop();return {message:fake};}});
 const out=await c.run(why);
 assert.equal(out.trace.status,'stopped');assert.match(out.answer,/stopped/i);
 assert.equal(c.receipt().status,'stopped');
 assert.deepEqual(c.tools,[]);assert.doesNotMatch(JSON.stringify(c.events),/definitely blocked/);
});

test('direct and steered visual wallet requests cannot fall into standard checkout',async()=>{
 for(const provider of ['Apple Pay','PayPal','Google Pay']){
  for(const verb of ['hit','try','find','visually find','look for','point to','locate','check for']){
   const q=verb+' '+provider+' again';
   assert.deepEqual(intent(q),{mode:'open',provider});
   const c=fixture([],{url:cart});assert.equal((await c.run(q)).answer,trusted);
   assert.deepEqual(c.tools,[]);assert.deepEqual(c.requests,[]);
  }
 }
 for(const q of ['hit apple pay','try apple pay again','dude. visually find apple pay','visually find the apple pay button']){
  const c=fixture([],{url:cart,handle:()=>null});
  const result=await c.run(q);
  assert.match(result.answer,/no payment input/i);assert.equal(result.trace.status,'incomplete');
  assert.deepEqual(c.tools,[]);assert.deepEqual(c.requests,[]);
 }
 const c=fixture([[click]],{url:cart,beforeTurn:ctx=>ctx.control.steer('dude. visually find apple pay')});
 const res=await c.run('Check the current cart.');
 assert.equal(res.answer,trusted);assert.deepEqual(c.tools,[]);assert.equal(c.requests.length,1);
 for(const q of ['do not hit Apple Pay','where do I find a good drill?','test fixture find Apple Pay','do not try apple pay']){
  assert.equal(intent(q).mode,'',q);
 }
});
