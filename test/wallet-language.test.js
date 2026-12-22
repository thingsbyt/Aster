'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {intent,canonicalProvider,providerKey,walletDefaults,walletFollowup,isProcessor}=require('../wallet-intent');

test('explicit launch names use an exact short target across known and unfamiliar wallets',()=>{
 const cases=[
  ['please click the Apple Pay button','Apple Pay'],
  ['open gpay for my approval','Google Pay'],
  ['launch the Pay-Pal payment sheet','PayPal'],
  ['you can click the venmo button for me.','Venmo'],
  ['please continue to the Horizon Wallet','Horizon Wallet'],
  ['open the Acme Pay wallet','Acme Pay'],
  ['could you open ExamplePay for my approval?','ExamplePay'],
  ['take me to final approval with Rivière Pay','Rivière Pay'],
  ['continue to the final approval via RiverPay','RiverPay'],
  ['take me all the way to my final approval using CoinBoat','CoinBoat'],
  ['open the 星河支付 wallet','星河支付 wallet'],
  ['open the Klarna wallet','Klarna'],
  ['open the Afterpay wallet','Afterpay'],
  ['open the M-Pesa wallet','M-Pesa wallet']
 ];
 for(const [input,name] of cases){
  assert.deepEqual(intent(input),{mode:'open',provider:name},input);
 }
 assert.equal(providerKey('ACME-Pay'),providerKey('Acme Pay'));
 assert.equal(providerKey('GPay'),'googlepay');
 assert.equal(isProcessor('klarna'),true);
 assert.equal(isProcessor('ExamplePay'),false);
 assert.equal(Object.isFrozen(walletDefaults),true);
});

test('pronouns and unnamed approval navigation require a pending provider from the current checkout',()=>{
 for(const input of ['click it please','alright. you can click it now','press that highlighted button','open the wallet',
   'take me to final approval','continue to the final approval','get me all the way to my final approval']){
  assert.equal(walletFollowup(input,true),true,input);
  assert.equal(intent(input).mode,'',input);
 }
});

test('unfamiliar preferences can locate a provider but never request activation',()=>{
 for(const [input,name] of [
  ['use ExamplePay','ExamplePay'],['pay with Mercury','Mercury'],['pay with RiverPay','RiverPay'],
  ['show me the Acme Pay button','Acme Pay'],['use Horizon Wallet for checkout','Horizon Wallet']
 ]){
  assert.equal(intent(input).provider,name,input);
  assert.equal(walletFollowup(input,true),false,input);
 }
 assert.deepEqual(intent('prepare a one-time donation using RiverPay'),{provider:'RiverPay',mode:'task'});
 assert.equal(intent('use Apple Pay or RiverPay').provider,'');
 assert.equal(intent('use Acme Pay or Horizon Wallet').provider,'');
 assert.equal(intent('open Wallet check').provider,'');
 assert.equal(intent('Where is my holiday pay?').mode,'');
});

test('a question, conditional, private input, ambiguous destination or commitment never requests opening',()=>{
 for(const input of ['never click it','do not open Apple Pay','did you click the Venmo button?',
   'please click it if possible','click it and pay','click it then submit payment','click it to pay now',
   'please click the final approval button','approve the payment','open PayPal and confirm','pay with Google Pay',
   'click Venmo or Apple Pay','open RiverPay or OtherPay','open the PayPal code prompt','use the same wallet',
   'please open the wallet panel','find the GPay button','select PayPal','how do I open ExamplePay?',
   'open the payment page','open my card for approval','open password wallet','open the API token wallet',
   'click this button to order','proceed with Apple Pay','please open a different tab','open ExamplePay\nclick it',
   'open the payment frame','open the cart for my approval','open the checkout page','open the signed URL',
   'open my saved wallet','open the approval button','take me to final approval with my card','open AppPay if ready']){
  assert.equal(walletFollowup(input,true),false,input);
 }
 for(const bad of [false,null,{},42,'','pay','password','wallet','credit card','https://pay.example/checkout','<b>Wallet</b>',
   'someone@example.org','token=example','9000000000123456','f'.repeat(60),'Alpha\u202ePay','__proto__','A. Pay','Name#42']){
  assert.equal(canonicalProvider(bad),'',String(bad));
  assert.equal(providerKey(bad),'',String(bad));
 }
});
