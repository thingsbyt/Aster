'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {choice,snapshot,Adjustment}=require('../cart-adjustment');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const url='https://hardware.example/cart',checkout='https://hardware.example/checkout';
const goal='Find a drill for pickup today, add to cart and get me all the way to Apple Pay check out.';
const reply='Remove one \u2014 just 1 drill ($99), then checkout';
const ask={tool:'ask_user',question:'Your cart already has two drills. Keep both, drop one or stop?',options:['Keep both',reply,'Stop']};
const read={action:'read_page'};
const regular={action:'click_control',number:4,expected_label:'Start Secure Checkout'};
const guess={action:'click_control',number:1,expected_label:'Increment or Decrement Number'};
function page(n=2,id='MOTOR-123',proof=true){
 const row=(direction,number)=>({number,text:proof?(direction==='decrease'?'Decrease':'Increase')+' quantity for model '+id+' ('+n+' to '+(direction==='decrease'?n-1:n+1)+')':'Increment or Decrement Number',
  ...(proof?{cartRow:{direction,quantity:n,kind:'model',id,identifiers:{model:id,item:'523452'}}}:{})});
 return {url,title:'Your cart',text:'Your cart\nModel # '+id+'\nItem #523452\n$99.00\nSubtotal $'+n*99,
  controls:[row('increase',1),row('decrease',2),{number:3,text:n+'Cart with '+n+' items'},{number:4,text:regular.expected_label}],
  control_scope:{kind:'page',truncated:false}};
}
test('only an explicit one-unit choice is eligible. Guesses, conditional answers, and conflicting rows fail closed',()=>{
 assert.deepEqual(choice(reply),{cents:9900});
 for(const v of ['remove one','reduce the quantity to 1','keep just one'])assert.ok(choice(v),v);
 for(const v of ['maybe','keep both unless the second is expensive',"don't remove one",'remove one or two','remove one if available','remove 10','remove one, not this one','Add 1','remove 1 from the second item','remove one?','remove one and add another','Continue'])assert.equal(choice(v),null,v);
 const p=page();assert.ok(snapshot(p,2).button);
 assert.equal(snapshot(p,1),null);
 p.controls[1].cartRow.identifiers.model='NEW-333';assert.equal(snapshot(p,2),null);
 const x=new Adjustment(url,{}, {row:snapshot(page(),2)},choice(reply));
 assert.equal(x.current(url,{}),false);
});
async function run({initial=page(),fresh=page(),after=page(1),answer=reply,denied=false,express=false,firstStale=false,changedTab=false,queued=false}={}){
 const ctx={tab:{},url,tools:[],model:0,checks:[],events:[],reads:0,clicks:0};
 const script=[read,queued?[ask,guess]:ask,regular,'Done'];
 const control=new RunControl();
 ctx.out=await runUnitAgent({
   desktopTools:true,model:'local',endpoint:'http://127.0.0.1:8081/v1',modelContext:131072,control,activeSignal:control.signal,profileJson:'',history:[],maxSteps:13,
   stripImages,stripPriorPageImages,saveHistory:async()=>{},getViewUrl:()=>ctx.url,cartTab:()=>ctx.tab,
   paymentContext:()=>ctx.url===checkout?'checkout':'embedded',event:(a,b)=>ctx.events.push([a,b]),
   walletHandoff:async({phase})=>{
    ctx.checks.push({phase,at:ctx.reads});
    if(ctx.url===checkout||express&&phase==='cart-ready')return {message:'Apple Pay is outlined for your review.'};
    return null;
   },
   fetchFn:async(_u,options)=>{
    ctx.model++;
    const t=script.shift();assert.ok(t,'No unexpected model retries');
    return Response.json(typeof t==='string'?{role:'assistant',content:t}:{role:'assistant',content:'',tool_calls:[t].flat().map(({tool,...args},i)=>({
      id:'op'+ctx.model+'_'+i,type:'function',function:{name:tool||'browse',arguments:JSON.stringify(args)}}))});
   },
   readCompletion:async r=>r.json(),
   runLegacyTool:async(name,args)=>{
    ctx.tools.push(name);
    if(name==='read_page'){
     ctx.reads++;
     if(changedTab&&ctx.reads===2)ctx.tab={};
     return JSON.stringify(ctx.reads===1?initial:ctx.reads===2||firstStale&&ctx.reads===3?fresh:after);
    }
    if(name==='ask_user')return JSON.stringify({answer});
    if(name==='click_control'){
     if(args.expected_label===regular.expected_label){
      ctx.url=checkout;return JSON.stringify({url:checkout,text:'',unit_action:{status:'dispatched'}});
     }
     ctx.clicks++;ctx.args=args;
     if(denied)return 'The user did not approve this click. No input was sent.';
     return JSON.stringify({...fresh,unit_action:{target:args.expected_label,status:'dispatched'}});
    }
    throw Error('Unexpected tool '+name);
   }
 },goal);
 return ctx;
}
test('the exact remove-one answer retires queued guesses, refreshes and verifies twice before Apple Pay',async()=>{
 const c=await run({queued:true,firstStale:true,express:true});
 assert.equal(c.clicks,1,JSON.stringify([c.out.answer,c.tools,c.checks]));
 assert.equal(c.args.number,2);
 assert.match(c.args.expected_label,/Decrease quantity/);
 assert.equal(c.reads,5,JSON.stringify([c.out.answer,c.tools,c.checks,c.events.filter(x=>x[0]==='activity').slice(-8)]));
 assert.deepEqual(c.checks,[{phase:'cart-ready',at:5}]);
 assert.equal(c.model,2);assert.equal(c.url,url);
 assert.match(c.out.answer,/Apple Pay is outlined/);
 assert.ok(!c.tools.includes('view_page'));
});
test('without express confirmation regular checkout follows the two fresh readings',async()=>{
 const c=await run();assert.equal(c.clicks,1,c.out.answer);assert.equal(c.url,checkout);
 assert.deepEqual(c.checks.map(x=>x.phase),['cart-ready','transition']);
 assert.match(c.out.answer,/Apple Pay is outlined/);
});
test('a matching quantity already at one does not cause another decrement',async()=>{
 const c=await run({fresh:page(1),express:true});assert.equal(c.clicks,0);
 assert.equal(c.reads,3);assert.match(c.out.answer,/Apple Pay is outlined/);
});
test('changed product, tab, price or unresolved quantity never falls through to private screenshots or checkout',async()=>{
 for(const opts of [{fresh:page(2,'OTHER-444')},{fresh:{...page(),text:'$120 Subtotal $240'}},{changedTab:true},{initial:page(2,'MOTOR-123',false),fresh:page(2,'MOTOR-123',false),after:page(2,'MOTOR-123',false)},{denied:true},{after:page(2)},{after:page(1,'MOTOR-321')}]){
  const c=await run(opts);
  assert.equal(c.url,url,JSON.stringify(opts));assert.ok(c.clicks<=1);
  assert.equal(c.checks.length,0);assert.ok(!c.tools.includes('view_page'));
  assert.equal(c.out.trace.status,'incomplete');assert.doesNotMatch(c.out.answer,/Apple Pay is outlined/);
 }
});

test('the other two cart options are honored without a quantity mutation',async()=>{
 const c=await run({answer:'Keep both (2 drills) \u2014 go to checkout',after:page(2),express:true});
 assert.equal(c.reads,3);assert.equal(c.clicks,0);assert.match(c.out.answer,/Apple Pay is outlined/);
 const stopped=await run({answer:"Stop here, don't checkout",queued:true});
 assert.deepEqual(stopped.tools,['read_page','ask_user']);assert.equal(stopped.checks.length,0);assert.match(stopped.out.answer,/Stopped at the cart/);
});
