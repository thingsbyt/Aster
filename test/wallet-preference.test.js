'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {reviewInstruction,phoneWallets}=require('../wallet-intent');
const {context,decode}=require('../wallet-reasoning');
const {namedRequest,namedAction}=require('../wallet-named');

test('resolve a correction independently of the order of allowed methods',()=>{
 for(const first of phoneWallets)for(const second of phoneWallets)if(second!==first){
  const task='Donate 26 bucks one time. '+first+', actually '+second+'. ';
  for(const list of [phoneWallets,[...phoneWallets].reverse()]){
   const r=reviewInstruction(task+'I authorize you to make payments with '+list.join(', ')+' for this session.');
   assert.equal(r?.provider,second);
   assert.match(r.task,/26 bucks one time/);
   assert.equal(r.single,false);
   assert.ok(!r.task.includes(first));
  }
  assert.equal(reviewInstruction(task+'I authorize you to click '+first+'.'),null);
  assert.deepEqual(context("I forgot I don't have "+first+". I need "+second+" for this transaction.",first).candidates,[second]);
  assert.deepEqual(context('Please replace '+first+' with '+second+' and keep the amount.',first).candidates,[second]);
 }
});
test('list scope, negative preferences and changed terms cannot authorize a switch',()=>{
 const list='I authorize you to make payments with Apple Pay, Venmo and Google Pay for this session.';
 for(const s of ['No Venmo','Without Venmo','Venmo is unavailable','Skip Venmo','Venmo or Apple Pay','']){
  assert.equal(reviewInstruction('Donate $83 once. '+s+'. '+list),null,s);
 }
 for(const s of ['I already paid with Google Pay',"I didn't want Apple Pay","I want Apple Pay but don't click it",
  'Use Apple Pay and change the total to fifty','Use Google Pay instead and make it monthly',
  'Try Apple Pay after lunch','Change it to Google Pay for $93','I want Apple Pay and Venmo',
  'How do I use Google Pay?','What if I use Apple Pay instead?','Use Apple Pay or Google Pay']){
  const ctx=context(s,'Venmo');
  assert.equal(decode({content:JSON.stringify({action:'switch',provider:ctx.candidates[0],approved:true})},ctx),undefined,s);
 }
 assert.equal(reviewInstruction(list),null);
 assert.equal(reviewInstruction('I authorize you to pay with Google Pay')?.single,true);
 assert.equal(reviewInstruction('I authorize you to pay with Google Pay for this session'),null);
});
test('named checkout actions stay with the active wallet and a complete request',()=>{
 assert.equal(namedRequest('Click Donate with Venmo. Thanks.','Venmo'),'Donate');
 for(const s of ['Click Donate with Apple Pay','Click Donate','Click Donate with Venmo. Then click again.',
   'Approve the payment with Venmo','Click Donate with Venmo. Wait.'])
  assert.equal(namedRequest(s,'Venmo'),'',s);
});
test('follow-up keeps the action, current wallet and local image requirement together',()=>{
 for(const provider of phoneWallets){
  const compact=provider.toLowerCase().replace(' ','');
  for(const label of ['Donate','Continue','Review gift']){
   const plain={label,visual:false,branded:true};
   const visual={...plain,visual:true};
   assert.deepEqual(namedAction('click '+label+' with '+provider+'. authorized.',provider),plain);
   assert.deepEqual(namedAction('Please press the "'+label+' via '+provider+'" button. Thanks.',provider),plain);
   assert.deepEqual(namedAction("just use vision and click the "+label+" with "+compact+" button that's on the browser",provider),visual);
   assert.deepEqual(namedAction('could you use your vision to tap '+label+' using '+provider+' on a different page',provider),null);
   assert.deepEqual(namedAction('visually inspect then press the '+label+' using '+compact+' control in this tab',provider),visual);
   for(const other of phoneWallets.filter(name=>name!==provider))
    assert.equal(namedAction('use vision and click '+label+' with '+provider,other),null);
  }
 }
 assert.deepEqual(namedAction('I authorize you to click the Review gift button','Apple Pay'),
   {label:'Review gift',visual:false,branded:false});
});
test('authorization alone, questions and extra conditions cannot request a named review',()=>{
 for(const s of ['authorized.', 'use vision and click it', 'tap a different button', 'do not click Donate with Apple Pay. authorized.',
  'Click Donate with Apple Pay. Wait.', 'Click Donate with Apple Pay and then confirm.',
  'Click Donate with Apple Pay. Never mind. Authorized.', 'What if I click Donate with Apple Pay?',
  'Try to click Donate with Apple Pay if available', 'Click Donate using Apple Pay or Google Pay.',
  'click Donate with Apple Pay. Authorized for the session.', 'click Donate with Apple Pay twice',
  'click Donate with Apple Pay button in another window', 'Click Donate with Apple Pay and change to monthly.',
  'click Donate with Apple Pay\nAuthorized.', 'Click Donate with Apple Pay at $48.75', 'Click Donate with PayPal.',
  'Click Pay now with Apple Pay. Authorized.', 'Click Confirm with Apple Pay. Authorized.'])
  assert.equal(namedAction(s,'Apple Pay'),null,s);
});
