'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {stripImages,stripPriorPageImages}=require('../attachments');

const url='https://museum.example/give',start='https://museum.example/home';
const goal="Let's donate to the museum. 15 bucks one time. Cover the fees. Venmo if possible.";
const open={action:'open_site',url},read={action:'read_page'};
const stale={action:'click_control',number:2,expected_label:'Continue'};
const ask={tool:'ask_user',question:'How should I proceed?',options:['Open the panel','Stop']};
const panel='Open the Payment frames panel / wallet check to route the Venmo approval';
const image='data:image/png;base64,iVBORw0KGgo=';
function exercise(script,{answer,hand,context='',behavior,overrides={}}={}){
 const control=new RunControl(),guard=boundary(new SecretVault());
 const c={url:start,tab:{},context,control,tools:[],events:[],checks:[],requests:[],shots:[],saved:[]};
 let frame=null;
 const deps={
  desktopTools:true,profileJson:'{}',model:'fixture',modelContext:131072,endpoint:'http://127.0.0.1:8081/v1',
  maxSteps:8,history:[],control,activeSignal:control.signal,guardGenerated:guard.check,stripImages,stripPriorPageImages,
  getViewUrl:()=>c.url,cartTab:()=>c.tab,paymentContext:()=>c.context,
  event:(k,v)=>c.events.push([k,v]),saveHistory:async h=>c.saved.push(structuredClone(h)),
  walletHandoff:async req=>{c.checks.push(req);return hand?hand(req,c):
    req.phase==='transition'?{inspectPublic:true}:req.phase==='finish'?{message:'This is a preparation page only.'}:null;},
  observeControlMiss:async target=>{
   c.shots.push(target);frame={data:image,url:target,automatic:true};
   behavior?.(c);
   return {width:760,height:480,visibleControls:[]};
  },
  takePendingPageImage:()=>{const previous=frame;frame=null;return previous;},
  fetchFn:async(url,init)=>{
   guard.beforeModel(url,init);c.requests.push(JSON.parse(init.body));
   const step=script.shift();assert.ok(step,'unexpected inference');
   return Response.json(typeof step==='string'?{role:'assistant',content:step}:{role:'assistant',content:'',
     tool_calls:[step].flat().map(({tool,...args},i)=>({id:'t'+c.requests.length+'_'+i,type:'function',
       function:{name:tool||'browse',arguments:JSON.stringify(args)}}))});
  },
  readCompletion:async res=>res.json(),
  runLegacyTool:async(name,args)=>{
   c.tools.push(name);
   if(name==='ask_user')return JSON.stringify({answer:typeof answer==='function'?answer(c):answer});
   if(name==='open_site')c.url=url;
   return JSON.stringify({url:c.url,title:'Public page',text:'One-time option. More details below.',controls:[]});
  },...overrides
 };
 return Object.assign(c,{run:(input=goal)=>runUnitAgent(deps,input)});
}
test('a wallet preference on a public form triggers a real view before handoff and never runs a stale batch',async()=>{
 const c=exercise([[open,stale],read,'The form still needs a choice.']);
 const out=await c.run();
 assert.deepEqual(c.tools,['open_site','read_page']);
 assert.deepEqual(c.shots,[url]);assert.equal(c.requests.length,3);
 const after=c.requests[1].messages;
 assert.ok(after.some(m=>m.role==='tool'&&m.content.includes('Not executed')));
 assert.equal(after.at(-1).content[1].image_url.url,image);
 assert.match(after.at(-1).content[0].text,/public setup page/i);
 assert.ok(!JSON.stringify([c.requests.at(-1),c.events,c.saved,out.history]).includes(image));
 assert.equal(out.trace.status,'incomplete');
});
test('public visual recovery is not a loop and a protected surface never reaches the model',async()=>{
 for(const context of ['checkout','embedded']){
  const c=exercise([open,'Waiting for a choice.'],{context});
  const out=await c.run();
  assert.deepEqual(c.shots,[]);assert.equal(out.trace.status,'incomplete');
  assert.ok(!JSON.stringify(c.requests).includes(image));
 }
 const c=exercise([open,'Not found.'],{behavior:state=>{state.context='checkout';}});
 await c.run();
 assert.deepEqual(c.shots,[url]);assert.ok(!JSON.stringify(c.requests).includes(image));
});
test('visual recovery respects cancellation, no-screenshot instructions and replacement tabs',async()=>{
 for(const behavior of [s=>s.control.stop(),s=>{s.tab={};}]){
  const c=exercise([open,'Not available.'],{behavior});
  await c.run();
  assert.deepEqual(c.shots,[url]);assert.ok(!JSON.stringify(c.requests).includes(image));
 }
 const c=exercise([open,'I could not find the option.']);
 await c.run(goal+' Do not take screenshots.');
 assert.deepEqual(c.shots,[]);
});
test('an absent link in a successful public page read gets one visual check before surrender',async()=>{
 const c=exercise([open,'I could not locate the link.','The link is visible in the lower right.']);
 const out=await c.run('Find the membership link on the museum page.');
 assert.deepEqual(c.shots,[url]);assert.deepEqual(c.tools,['open_site']);
 assert.equal(c.requests.at(-1).messages.at(-1).content[1].image_url.url,image);
 assert.doesNotMatch(JSON.stringify(out.history),/could not locate|image\/png/);
 assert.match(out.answer,/lower right/);
});
test('a direct wallet reply is inspected by the host without another model request or queued input',async()=>{
 for(const answer of ['click the Venmo button dude.',panel,'Open the Payment frames panel']){
  const c=exercise([[ask,stale]],{answer,context:'embedded',hand:()=>({message:'The provider needs your review.',focusShown:true})});
  const out=await c.run();
  assert.equal(c.requests.length,1);assert.deepEqual(c.tools,['ask_user']);
  assert.deepEqual(c.checks,[{input:answer,phase:'start'}]);
  assert.equal(c.control.walletTarget,'Venmo');
  assert.equal(out.trace.status,'incomplete');assert.deepEqual(c.shots,[]);
  assert.match(out.answer,/provider needs your review/);
  assert.ok(out.history.some(m=>m.role==='tool'&&m.content.includes('Not executed')));
 }
});
test('a wallet reply does not transfer to another tab even at the same URL',async()=>{
 const c=exercise([[ask,stale]],{answer:s=>{s.tab={};return panel;},context:'embedded'});
 const out=await c.run();
 assert.equal(c.requests.length,1);assert.deepEqual(c.tools,['ask_user']);
 assert.deepEqual(c.checks,[]);assert.deepEqual(c.shots,[]);
 assert.equal(out.trace.status,'incomplete');assert.match(out.answer,/tab changed/i);
});

test('a setup task cannot end in instructions when the host has no review evidence',async()=>{
 const c=exercise([open,'Click the payment option yourself.','Done.'],{hand:({phase})=>phase==='transition'?{inspectPublic:true}:null});
 const out=await c.run();
 assert.equal(c.requests.length,3);assert.deepEqual(c.shots,[url]);
 assert.equal(out.trace.status,'incomplete');assert.match(out.answer,/could not verify arrival/);
 assert.doesNotMatch(JSON.stringify(out.history),/Click the payment option yourself/);
});
test('a stop reply retires queued setup actions instead of triggering another look',async()=>{
 const c=exercise([[ask,stale]],{answer:'Stop'});
 const out=await c.run();
 assert.deepEqual(c.tools,['ask_user']);assert.deepEqual(c.shots,[]);
 assert.equal(c.requests.length,1);assert.equal(out.trace.status,'incomplete');
 assert.match(out.answer,/stopped as requested/i);
});
test('current checkout destination can finish with live local evidence, never from URL alone',async()=>{
 const c=exercise([],{context:'checkout',hand:()=>({checkout:true,checkoutVisible:true,message:'The checkout page is open.'})});
 const out=await c.run('Get me all the way to checkout.');
 assert.equal(c.requests.length,0);assert.equal(out.trace.status,'completed');
 const d=exercise([],{context:'checkout',hand:()=>({checkout:true,message:'Checkout not visible.'})});
 assert.equal((await d.run('Go to the payment page, do not pay.')).trace.status,'incomplete');
});
test('a generated menu cannot offer to authorize a merchant click or run a queued tool',async()=>{
 const offer={tool:'ask_user',question:'How should I proceed?',options:[
  'Authorize me to click the wallet once without pre-verification. It may submit the form immediately.','Stop']};
 const c=exercise([[offer,stale]],{context:'embedded',answer:offer.options[0]});
 const out=await c.run();
 assert.deepEqual(c.tools,[]);assert.deepEqual(c.shots,[]);
 assert.match(out.answer,/desktop review/);
 assert.ok(!JSON.stringify(c.saved).includes('Authorize me'));
 assert.equal(c.requests.length,1);
});
test('a dispatched wallet click without an observed destination remains incomplete',async()=>{
 for(const [status,providerSurface] of [['sent'],['unknown'],['cancelled'],['scan',false],['scan',true]]){
  let reviews=0;
  const c=exercise([],{context:'checkout',overrides:{walletClick:async()=>{
   reviews++;
   return {status,visible:status==='scan',providerSurface,message:'Desktop result '+status};
  }}});
  const out=await c.run('I authorize you to click Google Pay once.');
  assert.equal(out.trace.status,providerSurface?'completed':'incomplete');
  assert.equal(out.answer,'Desktop result '+status);
  assert.equal(reviews,1);assert.equal(c.requests.length,0);assert.deepEqual(c.tools,[]);
 }
});
