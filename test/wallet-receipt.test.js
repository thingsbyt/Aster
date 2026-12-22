'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {navigationMet,unresolvedWallet}=require('../wallet-receipt');
const {RunControl}=require('../run-control');
const {runUnitAgent}=require('../unit-loop');
const {stripImages,stripPriorPageImages}=require('../attachments');

const reached={message:'I highlighted the wallet button. No authorization was sent.',
 provider:'Venmo',status:'visible',reachedWallet:true,focusShown:true,checkout:true};

test('receipt reports only the requested destination and needs a live host check',()=>{
 for(const text of ['Show me the Venmo button.','Go to the Venmo payment page.','Take me to the Venmo checkout screen, do not pay.',
  'Get me all the way to checkout.','Open the Payment frames panel','Bring up Wallet check',
  'Show me the Venmo button so I can click it myself.','Take me to the page where I can pay with Venmo.']){
  assert.equal(navigationMet(text,reached),true,text);
  assert.equal(navigationMet(text,{message:'I think it is open.'}),false,text);
 }
 assert.equal(navigationMet('Go to the Venmo payment page.',{...reached,checkout:false}),false);
 assert.equal(navigationMet('Show me the Venmo button.',{...reached,checkout:false}),true);
 assert.equal(navigationMet('Open Wallet check.',{...reached,focusShown:false}),false);
 assert.equal(navigationMet('Show me PayPal.',reached),false);
 assert.equal(navigationMet('Show me the Venmo button.',{...reached,reachedWallet:false}),false);
 for(const status of ['frame','disabled','multiple','frame-found','missing','below','unavailable']){
  assert.equal(navigationMet('Show me the Venmo button.',{...reached,status}),false,status);
 }
});

test('a question or provider widget cannot finish a broader request',()=>{
 for(const objective of ['Click the Venmo button.','Find Venmo and press it.','Open Venmo.',
  'Open the panel and allow the frames.','Buy a book and show me the Venmo button.',
  'Set the amount, then go to the Venmo checkout page.','Show me the checkout page for $25.',
  'Please donate via Venmo.','Did you take a visual of the screen?','Why did the wallet prompt not open?',
  'Go to the payment page and pay with Venmo.']){
  assert.equal(navigationMet(objective,reached),false,objective);
  assert.equal(navigationMet('Open the payment frames panel.',reached,objective),false,objective);
 }
});

test('clarification or a public text read cannot substitute for a protected control check',()=>{
 const held={name:'view_page',ok:false,protectedWalletMiss:true};
 const actions=[{name:'open_site',ok:true},held,{name:'read_page',ok:true,observedPage:'merchant'},
  {name:'handbook',ok:true},{name:'ask_user',ok:true}];
 assert.equal(unresolvedWallet(actions),true);
 assert.equal(unresolvedWallet(actions,actions.length-1),false);
 assert.equal(unresolvedWallet([...actions,{name:'click_control',ok:true,verified:false}]),true);
 assert.equal(unresolvedWallet([...actions,{name:'view_page',ok:true}]),false);
 assert.equal(unresolvedWallet([...actions,{name:'open_site',ok:true,observedPage:'new'}]),false);
 assert.equal(unresolvedWallet([{name:'view_page',ok:false},{name:'ask_user',ok:true}]),false);
});

async function request(text,reply){
 const control=new RunControl(),events=[],history=[],tools=[];
 const result=await runUnitAgent({control,activeSignal:control.signal,model:'local-fixture',modelContext:131072,
  endpoint:'http://127.0.0.1:8081/v1',profileJson:'{}',desktopTools:true,history:[],maxSteps:4,
  getViewUrl:()=>'https://merchant.example/checkout',paymentContext:()=>'checkout',walletHandoff:async()=>reply,
  stripImages,stripPriorPageImages,saveHistory:async h=>history.push(h),event:(k,d)=>events.push([k,d]),
  runLegacyTool:async n=>tools.push(n),fetchFn:()=>{throw Error('No model step expected');}},text);
 assert.deepEqual(tools,[]);
 assert.equal(history.at(-1).at(-1).content,reply.message);
 const receipt=events.findLast(([name])=>name==='unit-receipt')?.[1];
 assert.equal(receipt.status,result.trace.status);
 return receipt.status;
}
test('the Unit receipt and persisted answer agree for navigation-only and unfinished handoffs',async()=>{
 assert.equal(await request('Show me the Venmo button.',reached),'completed');
 assert.equal(await request('Click the Venmo button.',reached),'incomplete');
 assert.equal(await request('Show me the Venmo button.',{...reached,status:'frame',reachedWallet:false}),'incomplete');
 assert.equal(await request('Open the Payment frames panel.',reached),'completed');
});

test('a protected view followed by a question cannot yield a completed receipt or fabricated proof',async()=>{
 const control=new RunControl(),events=[],history=[],tools=[],tab={};
 const script=[['browse',{action:'view_page'}],['ask_user',{question:'Which step do you want me to verify?'}]];
 const result=await runUnitAgent({control,activeSignal:control.signal,model:'local-fixture',modelContext:131072,
  endpoint:'http://127.0.0.1:8081/v1',profileJson:'{}',desktopTools:true,history:[],maxSteps:6,cartTab:()=>tab,
  getViewUrl:()=>'https://merchant.example/embedded',paymentContext:()=>'embedded',walletHandoff:async()=>null,
  stripImages,stripPriorPageImages,saveHistory:async h=>history.push(h),event:(k,d)=>events.push([k,d]),
  runLegacyTool:async n=>{
   tools.push(n);
   if(n==='view_page')throw Object.assign(Error('Private payment area'),{code:'SURFACE_WITHHELD',reason:'protected',paymentFrame:true});
   if(n==='ask_user')return JSON.stringify({answer:'Verify this step.'});
   throw Error('Unexpected tool');
  },
  fetchFn:async()=>{
   const call=script.shift();
   return Response.json(call?{role:'assistant',content:'',tool_calls:[{
    type:'function',id:'call_'+script.length,function:{name:call[0],arguments:JSON.stringify(call[1])}
   }]}:{role:'assistant',content:'Finished. I verified complete payment.'});
  },
  readCompletion:async r=>r.json()
 },'Verify whether the visible payment option is available before continuing.');
 assert.deepEqual(tools,['view_page','ask_user']);
 assert.equal(result.trace.status,'incomplete');
 assert.equal(events.findLast(([k])=>k==='unit-receipt')[1].status,'incomplete');
 assert.doesNotMatch(JSON.stringify(history.at(-1)),/I verified complete payment/);
 assert.match(result.answer,/could not verify/);
});
