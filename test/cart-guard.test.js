'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {CartGuard}=require('../cart-guard');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const shop='https://outlet.example',product=shop+'/details/one',cart=shop+'/cart';
const task='Find a good drill for pickup, add to cart and get me to Apple Pay checkout.';
const add={number:2,expected_label:'Add to Cart'},step={number:6,expected_label:'Increment or Decrement Number'};
const buy={number:10,expected_label:'Start Secure Checkout'};
const productPage={url:product,title:'A quality cordless drill',text:'Model # ZX-8420. $55',controls:[{text:'Add to Cart',number:2}]};
const cartPage={url:cart,title:'Your cart',text:'1 item in cart\nModel # ZX-8420\nQuantity 1\nSubtotal $55',links:[{url:product}],controls:[{number:6,text:step.expected_label},{number:10,text:buy.expected_label}]};
const observe=(g,p)=>g.observe('read_page',p,true,p.url);
const act=(g,a=add,u=product,dirs=[])=>g.before('click_control',a,u,dirs);
const initial=(text='Cart (1)',input=task)=>{
 const g=new CartGuard(input);
 observe(g,{url:shop+'/',controls:[{text}]});observe(g,productPage);return g;
};
test('positive cart badges survive a pickup timing steer, without inferring the contents from a badge',()=>{
 for(const badge of ['Cart (1)','1Cart with 1 item','Cart: 1 item','1 item in your basket','Bag [2]']){
  const g=initial(badge);
  assert.match(act(g,add,product,['tomorrow is fine, the stores are closed']),/visible cart link/,badge);
  assert.equal(act(g,{number:8,expected_label:'View Cart'}),'');
  observe(g,cartPage);observe(g,productPage);
  assert.match(act(g),/may already be/);
  assert.match(g.before('visual_pointer',{action:'click'},product),/named control/);
 }
 for(const badge of ['Cart 0','Add 1 item to cart','Cart','2 available today'])assert.equal(act(initial(badge)),'');
});
test('review must be tied to the current merchant, not a bad page, offer, other tab or truncated excerpt',()=>{
 const other={...cartPage,text:'Your cart\nModel # QQ-1345\nQuantity 1\nSubtotal $100',links:[]};
 for(const page of [{...other,readable:false},{...other,url:'https://different.example/cart'},{...other,url:product,title:'Product page',text:'Added to cart. 1 item'}, {...other,nextOffset:100},{...other,access_denied:true},{...other,offset:3},{...other,control_scope:{kind:'dialog'}}]){
  const g=initial();observe(g,page);observe(g,productPage);assert.ok(act(g));
 }
 const g=initial();observe(g,other);observe(g,productPage);
 assert.equal(act(g),'');
 g.dispatched(product,add.expected_label);
 observe(g,{...cartPage,text:'Cart with 2 items. Model # QQ-1345. Model # ZX-8420. Quantity 1. Quantity 1.'});
 assert.match(act(g,buy,cart),/extra items/);
 assert.equal(act(g,buy,cart,['I want to include both items']),'');
});
test('matching items can be added once more only on explicit additional-unit directions after a review',()=>{
 const g=initial();
 observe(g,cartPage);observe(g,productPage);
 assert.match(act(g),/may already/);
 assert.match(act(g,add,product,["don't add another one"]),/may already/);
 assert.equal(act(g,add,product,['add one more of this item']),'');
 g.dispatched(product,add.expected_label);
 assert.match(act(g,add,product,['tomorrow is fine']),/already have been sent/);
});
test('ambiguous quantity input cannot be inferred from control number or repeated by a field or a pointer',()=>{
 const g=initial();
 observe(g,{...cartPage,fields:[{number:2,label:'Quantity'}]});
 assert.match(act(g,step,cart),/single direction/);
 assert.match(act(g,{number:6,expected_label:'Plus'},cart,['decrease cart quantity']),/single direction/);
 assert.match(g.before('fill_field',{number:2,text:'1'},cart),/held a change/);
 assert.match(g.before('visual_pointer',{action:'click'},cart),/named control/);
 assert.equal(g.before('visual_pointer',{action:'scroll'},cart),'');
 assert.match(act(g,{number:4,expected_label:'Save for later'},cart),/held a change/);
 assert.equal(act(g,{number:4,expected_label:'Check other stores'},cart),'');
});
test('a newly observed empty cart can clear a stale badge, never a pending addition',()=>{
 const g=initial();
 assert.ok(act(g));
 observe(g,{url:cart,text:'Your cart is empty'});observe(g,productPage);assert.equal(act(g),'');
 g.dispatched(product,add.expected_label);
 observe(g,{url:cart,text:'Your cart is empty'});observe(g,productPage);assert.ok(act(g));
});
test('checkout respects the requested quantity and requires the selected product in the reviewed basket',()=>{
 for(const input of [task,'Add two drills to my cart and check out']){
  const g=initial('Cart with 2 items',input);
  observe(g,{...cartPage,text:'Your cart\nModel # ZX-8420\nQuantity 2\nSubtotal $110'});
  assert.equal(g.needsReview(cart),input===task);
  assert.equal(!!act(g,buy,cart),input===task);
 }
 const g=initial();
 observe(g,{...cartPage,text:'Your cart\nModel # HY-6030\nQuantity 1\nSubtotal $99',links:[]});
 assert.match(act(g,buy,cart),/extra items/);
 const h=initial('Cart with 1 item','Find a drill set and add to cart');
 observe(h,cartPage);
 assert.match(act(h,{expected_label:'Remove item',number:13},cart),/held a change/);
 assert.equal(act(h,buy,cart),'');
});
test('a fresh SKU mismatch or a changed count invalidates an earlier review',()=>{
 const g=initial();
 observe(g,{...cartPage,text:'Your cart\nModel # RR-2015\nQuantity 1\nSubtotal $90',links:[]});
 observe(g,productPage);
 assert.equal(act(g),'');
 observe(g,{...productPage,links:[{text:'Basket (2)'}]});
 assert.match(act(g),/visible cart link/);
});
test('Unit holds an unsafe batch, verifies an existing item, and an invented success cannot convert a withheld action into a receipt',async()=>{
 const click={action:'click_control',...add},checkout={action:'click_control',...buy},read={action:'read_page'};
 const script=[read,[click,checkout],{action:'click_control',number:3,expected_label:'View Cart'},{action:'click_control',...step},'I changed the quantity.'];
 const control=new RunControl(),calls=[],events=[];
 let url=product;
 const out=await runUnitAgent({model:'local',endpoint:'http://127.0.0.1:8081/v1',desktopTools:true,modelContext:131072,
   history:[],control,activeSignal:control.signal,profileJson:'{}',stripImages,stripPriorPageImages,getViewUrl:()=>url,
   saveHistory:async()=>{},event:(key,v)=>events.push([key,v]),maxSteps:7,
   fetchFn:async ()=>{
    const op=script.shift();assert.ok(op);
    return Response.json(typeof op==='string'?{role:'assistant',content:op}:{role:'assistant',content:'',
     tool_calls:[op].flat().map((x,i)=>({id:'test'+script.length+'_'+i,type:'function',function:{name:'browse',arguments:JSON.stringify(x)}}))});
   },
   readCompletion:async r=>r.json(),
   runLegacyTool:async(name,args)=>{
    calls.push(args.expected_label||name);
    if(name==='read_page')return JSON.stringify({...productPage,controls:[...productPage.controls,{text:'1Cart with 1 item',number:3}]});
    assert.equal(args.expected_label,'View Cart');
    url=cart;return JSON.stringify({...cartPage,unit_action:{status:'dispatched'}});
   }
 },task);
 assert.deepEqual(calls,['read_page','View Cart']);
 assert.equal(out.trace.status,'incomplete');
 assert.ok(events.some(([k,v])=>k==='activity'&&String(v).includes('visible cart link')));
 assert.match(out.answer,/single direction/);
});
