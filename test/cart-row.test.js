'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./unit-control-dom-fixture.cjs');
const {UnitControlSession}=require('../unit-control-surface');

function cart(){
 const f=fixture(),{el,doc,loc,wc}=f;
 loc.href='https://fixture.example/cart';
 const label='Increment or Decrement Number';
 const item=el('li'),sku=el('p',{},'Item #5220845'),model=el('p',{},'Model # DCD793D1');
 const plus=el('button',{'aria-label':label},'+'),minus=el('button',{'aria-label':label},'\u2212');
 const field=el('input',{type:'number','aria-label':'Quantity',value:'2'});
 const group=el('div',{'data-testid':'quantity-stepper'}).append(plus,field,minus);
 doc.body.append(el('h1',{},'Shopping cart'),item.append(sku,model,group));
 const review=[],view={};
 const s=new UnitControlSession({current:()=>true,location:()=>({wc,url:loc.href,preview:false,view}),domains:()=>['fixture.example'],
   review:async(...a)=>{review.push(a);return f.review?f.review(...a):true;},destinations(){},wait:async()=>{}});
 const read=query=>s.read(0,query);
 const click=(control,label=control.text)=>s.click({number:control.number,expected_label:label},async()=>JSON.stringify(await read()));
 const lower=page=>page.controls.find(c=>c.cartRow?.direction==='decrease');
 return Object.assign(f,{item,sku,model,plus,minus,field,group,read,click,lower,reviewCalls:review});
}

test('ambiguous steppers bind to direction, item identifiers and quantity and use ordinary click review',async()=>{
 const c=cart(),{plus,minus,field}=c;
 for(let i=0;i<50;i++)c.doc.body.append(c.el('button',{},'Other '+i));
 const page=await c.read(),dec=c.lower(page);
 assert.equal(dec.number,2);
 assert.equal(dec.text,'Decrease quantity for model DCD793D1 (2 to 1)');
 assert.deepEqual(dec.cartRow,{kind:'model',id:'DCD793D1',quantity:2,direction:'decrease',identifiers:{item:'5220845',model:'DCD793D1'}});
 await assert.rejects(c.click(dec,'\u2212'));await assert.rejects(c.click(dec,'Increment or Decrement Number'));
 await assert.rejects(c.click({...dec,number:1}));
 assert.equal(c.reviewCalls.length,0);
 minus.onClick=()=>{field.value='1';minus.disabled=true;};
 const outcome=JSON.parse(await c.click(dec));
 assert.equal(c.reviewCalls[0][0],dec.text);assert.equal(c.reviewCalls[0][3].cartReview,true);
 assert.equal(plus.clicks,0);assert.equal(minus.clicks,1);
 assert.equal(outcome.unit_action.status,'dispatched');
 assert.equal(c.lower(outcome).disabled,true);assert.equal(c.lower(outcome).cartRow.quantity,1);
 assert.equal(outcome.controls.find(x=>x.cartRow?.direction==='increase').cartRow.quantity,1);
 minus.remove();assert.equal((await c.read()).controls[0].cartRow.quantity,1);
});

test('visible metadata, text readouts and labeled button icons support unambiguous fields without inferring button order',async()=>{
 for(const type of ['icons','visible','spin','labels','data','nested','compact']){
  const c=cart();
  if(type==='nested')c.group.attrs['data-sku']='S-222';
  if(type==='compact'){
   c.sku.remove();c.model.remove();
   c.item.append(c.el('span',{},'Item #5220845'),c.el('span',{},'Model #DCD793D1'));
  }
  if(type==='icons'){
   for(const [node,symbol] of [[c.minus,'minus'],[c.plus,'plus']]){
    node.setText('');node.append(c.el('svg',{'aria-hidden':'true','data-testid':'icon-'+symbol}));
   }
  }
  if(type==='visible'){c.field.remove();c.group.append(c.el('span',{},'2'));}
  if(type==='spin'){c.field.remove();c.group.append(c.el('span',{role:'spinbutton','aria-valuenow':'2','aria-label':'Quantity'}));}
  if(type==='labels'){
   c.minus.setText('');c.minus.attrs['aria-label']='Decrease quantity';
   c.plus.setText('');c.plus.attrs['aria-label']='Increase quantity';
  }
  if(type==='data'){
   c.sku.remove();c.model.remove();c.item.attrs['data-sku']='A109-2';
  }
  const dec=c.lower(await c.read());assert.ok(dec,type);
  assert.equal(dec.cartRow.quantity,2);assert.equal(dec.cartRow.id,type==='data'?'A109-2':'DCD793D1');
  if(type==='nested')assert.equal(dec.cartRow.identifiers.sku,'S-222');
  if(type==='compact')assert.equal(dec.cartRow.identifiers.item,'5220845');
  c.review=()=>false;
  assert.match(await c.click(dec),/did not approve/);assert.equal(c.minus.clicks,0);
 }
});

test('unknown, ambiguous, multiple, conflicting or protected rows provide no quantity evidence',async()=>{
 for(const change of [
  c=>c.field.attrs['name']='donate',c=>c.group.attrs['data-testid']='gift-payment-quantity',
  c=>c.minus.setText(''),c=>c.plus.setText('\u2212'),c=>c.minus.attrs['title']='Plus',
  c=>c.minus.attrs['aria-label']='Checkout',c=>c.field.attrs.step='2',
  c=>c.minus.attrs['data-icon']='plus',c=>c.field.attrs['aria-valuenow']='1',
  c=>c.field.value='2.5',c=>c.field.remove(),c=>c.field.hidden=true,
  c=>c.item.attrs['data-model']='OTHER-782',c=>{c.model.remove();c.sku.remove();},
  c=>c.doc.body.append(c.el('li',{},'Item #5220845')),c=>c.doc.body.append(c.el('p',{},'Model #XYZ950')),
  c=>c.doc.body.append(c.el('input',{type:'number',value:'2','aria-label':'Quantity'})),
  c=>c.doc.body.append(c.el('h2',{},'Cart with 4 items')),
  c=>c.doc.body.append(c.el('input',{type:'password'})),c=>c.doc.body.append(c.el('input',{type:'text',autocomplete:'cc-number'})),
  c=>c.loc.href='https://fixture.example/cart/checkout',c=>c.loc.href='https://fixture.example/product',
  c=>c.doc.body.append(c.el('dialog',{'aria-modal':'true',open:''}).append(c.item))
 ]){
  const c=cart();
  change(c);const a=await c.read();
  assert.equal(a.controls.some(x=>!!x.cartRow),false,change.toString());
 }
});

test('a changed quantity, control binding, direction or product during approval invalidates the one-use click',async()=>{
 for(const change of [
  c=>c.field.value='1',c=>c.minus.setText('+'),c=>c.sku.setText('Item #5211952'),c=>c.model.setText('Model #12345'),
  c=>{c.field.remove();c.group.append(c.el('input',{type:'number','aria-label':'Quantity',value:'2'}));},
  c=>c.doc.body.append(c.el('input',{type:'password'})),
  c=>{c.minus.setText('');c.minus.attrs['data-icon']='minus';c.minus.attrs['aria-label']='Decrease quantity';}
 ]){
  const c=cart(),dec=c.lower(await c.read());c.review=()=>{change(c);return true;};
  await assert.rejects(c.click(dec),undefined,change.toString());
  assert.equal(c.reviewCalls.length,1);assert.equal(c.minus.clicks+c.plus.clicks,0);
 }
});
