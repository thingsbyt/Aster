'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {fixture}=require('./unit-control-dom-fixture.cjs');
const {UnitControlSession}=require('../unit-control-surface');
const {inspectionScript}=require('../visual-inspection');
const {financialAction}=require('../payment-risk');
test('a donation amount is editable only as a host-bound native field without other payment signals',()=>{
 const {el}=fixture();
 for(const attrs of [{name:'donation_amount'},{'aria-label':'Your donation amount'}]){
  const field=el('input',{type:'text',...attrs});
  assert.equal(financialAction(field),'review');
  assert.equal(financialAction(field,'',field,'amount'),'');
 }
 for(const attrs of [{type:'submit'},{'data-wallet':'new'},{'data-payment-method':'card'},
    {role:'button'},{'aria-label':'Confirm donation amount'},{'aria-label':'Donation amount and payment'},
    {'data-action':'pay'},{id:'checkout'}]){
  const field=el('input',{type:'number',name:'donation_amount',...attrs});
  assert.ok(financialAction(field,'',field,'amount'),JSON.stringify(attrs));
 }
});

function setup(opts={}){
 const f=fixture(),view={},reviews=[];
 const session=new UnitControlSession({
  current:()=>true,location:()=>({view,wc:f.wc,url:f.loc.href,preview:false}),domains:()=>['fixture.example'],
  review:async(label,url,targets,o)=>{reviews.push(o);return opts.approve===true;},
  destinations:()=>{},wait:async()=>{},capture:opts.capture
 });
 const read=()=>session.read(0);
 const click=label=>session.click({expected_label:label},async()=>JSON.stringify(await read()));
 return {...f,read,click,reviews};
}
test('generic final controls cannot use ordinary or approved clicks, even on an interactive site',async()=>{
 for(const label of ['Place my order','Confirm payment','Subscribe and pay','Pay $8.50','Pay now','Authorize transfer','Complete purchase']){
  const {el,doc,read,click,reviews}=setup({approve:true}),button=el('button',{},label);
  doc.body.append(button);const page=await read();
  assert.equal(page.controls[0].unavailable,'protected',label);
  await assert.rejects(click(label),e=>e.controlRefusal==='protected');
  assert.equal(reviews.length,0);assert.equal(button.clicks,0);
 }
});
test('an unfamiliar express method requires manual handling independently of site approval',async()=>{
 for(const [attrs,label] of [[{},'Open NorthwindPay'],[{'data-wallet':'Northwind'},'Continue'],[{'data-funding-source':'Foobar'},'Express'],[{id:'digital_wallet'},'Continue']]){
  const {el,doc,read,click,reviews}=setup({approve:true}),button=el('button',attrs,label);
  doc.body.append(button);await read();await assert.rejects(click(label),e=>e.controlRefusal==='protected');
  assert.equal(reviews.length,0,label);assert.equal(button.clicks,0);
 }
});
test('a payment marker appearing between inspection and dispatch invalidates the action',async()=>{
 let button;
 const {el,doc,read,click,reviews}=setup({approve:true,capture:()=>{button.attrs['data-wallet']='Changed';}});
 button=el('button',{},'Continue');doc.body.append(button);
 await read();await assert.rejects(click('Continue'));assert.equal(reviews.length,0);assert.equal(button.clicks,0);
});
test('reversible amount and frequency choices and ordinary navigation stay usable',async()=>{
 const {el,doc,read,click,reviews}=setup(),form=el('form',{id:'checkout-form'});
 const controls=[
  el('input',{type:'radio',name:'frequency','aria-label':'Once'}),
  el('input',{type:'checkbox','aria-label':'Cover fees $0.60'}),
  el('button',{type:'button'},'One-time'),el('button',{type:'button'},'Other'),
  el('button',{type:'button'},'Review details')
 ];
 form.append(...controls);doc.body.append(form);
 for(const node of controls){
  await read();await click(node.getAttribute('aria-label')||node.innerText);assert.equal(node.clicks,1);
 }
 assert.equal(reviews.length,0);
});
test('the rendered target and its declared action both contribute, including a generic final endpoint',()=>{
 const {el}=fixture();
 const inspect=(attrs,label)=>{
  const node=el('button',attrs,label);
  return vm.runInNewContext(inspectionScript([{x:1,y:2}]),{
   document:{elementFromPoint:()=>node},location:{origin:'https://fixture.example',href:'https://fixture.example/checkout'},URL
  })[0];
 };
 assert.equal(inspect({'data-wallet':'Northwind'},'Continue').blocked,true);
 assert.equal(inspect({'data-action':'submitPayment'},'Continue').blocked,true);
 assert.equal(inspect({formaction:'/confirm-order?ref=another'},'Continue').blocked,true);
 assert.equal(inspect({},'Approve').blocked,true);
 assert.equal(inspect({},'Change address').blocked,false);
 assert.equal(inspect({},'Select shipping').blocked,false);
 assert.equal(financialAction(el('button',{},'Open account settings')),'');
});

test('input roles and payment wrappers never confer approval',async()=>{
 for(const [tag,attrs,label] of [
  ['input',{type:'radio',name:'payment_method'},'NorthwindPay'],
  ['input',{type:'checkbox','data-wallet':'Origin'},'Choose'],
  ['button',{role:'radio'},'Confirm order'],
  ['button',{role:'switch','data-funding-source':'card'},'Turn on'],
  ['button',{role:'option'},'Select method']
 ]){
  const {el,doc,read,click,reviews}=setup({approve:true});
  const wrapper=el('div',attrs.role==='option'?{'data-payment-provider':'Agent'}:{});
  const target=el(tag,{...attrs,'aria-label':label},label);
  wrapper.append(target);doc.body.append(wrapper);
  const state=await read();
  assert.equal(state.controls[0].unavailable,'protected',label);
  await assert.rejects(click(label),e=>e.controlRefusal==='protected');
  assert.equal(target.clicks,0);assert.equal(reviews.length,0);
 }
});
