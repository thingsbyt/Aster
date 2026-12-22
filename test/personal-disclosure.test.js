'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {detectDisclosureKind,detectsDisclosure,privateField}=require('../personal-disclosure');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const {ModelPort}=require('../model-port');

function host(){
 const signals=[],arrived=[];
 const b=boundary(new SecretVault(),code=>signals.push(code));
 const port=new ModelPort(async(url,init)=>{arrived.push(init.body);return new Response('{}')});
 const endpoint='http://127.0.0.1:8081/v1',model='Qwen4';
 port.route={model,endpoint,dialect:'qwen4',pref:{stream:false}};
 port.beforeModel=b.beforeModel;
 const send=content=>port.fetch(endpoint+'/chat/completions',{method:'POST',
  body:JSON.stringify({model,messages:[{role:'user',content}]})});
 return {b,signals,arrived,send};
}

test('conversation about the user passes preflight and reaches the adapted model request',async()=>{
 const {b,send,arrived}=host();
 const ordinary=[
  'My name is Sam and I have three cats.', 'I work in a bank and I want to tell you about myself.',
  'my phone is 202-555-0100','my email is nobody@example.invalid', 'My address is 123 Example Lane, Springfield.',
  'I was born on June 11, 1998', 'My date of birth is 1998-05-21.', 'My passport number is AB123456.',
  'My birthday is 01/02/1999', 'My driver license number is Z-123456','My routing number is 123456789',
  'How can I change my password?', 'The order ID is 123456789.', 'My social security statement arrived today.',
  'timestamp=1766030400001','+4920155512341','My order ID is 1234567890123452'
 ];
 for(const text of ordinary){
  assert.equal(detectDisclosureKind(text),null,text);
  assert.equal(b.preflight(text,[],'chat').ok,true,text);
  b.check(text,'input','chat');
  await send(text);
 }
 assert.deepEqual(arrived.map(wire=>JSON.parse(wire).messages[0].content),ordinary);
});

test('standalone SSNs need the grouping, while labelled SSNs also allow nine contiguous digits',()=>{
 for(const text of [
  '123-45-6789','123 45 6789','use 123-45-6789.', 'My SSN is 123456789',
  'Social Security Number: 123456789','social_security_number="123456789"',
  'ＳＳＮ：１２３４５６７８９','123\u201145\u20116789','SS\u200bN: 123456789'
 ]){
  assert.equal(detectDisclosureKind(text),'ssn',text);
  assert.equal(detectsDisclosure(text),true,text);
 }
});

test('unlabelled cards require a Luhn checksum; labelled payment numbers can have a typo',()=>{
 for(const text of [
  '4111111111111111', '4111 1111 1111 1111','4111-1111-1111-1111', '3782 822463 10005',
  'ID card number: 4111 1111 1111 1111','My credit card is 1234567890123452',
  'Use 5555 5555 5555 4444.', 'my credit card number is 4111 1111 1111 1112',
  'debit_card_number="4111111111111112"','paymentCardNumber: 4111111111111112'
 ])assert.equal(detectDisclosureKind(text),'card',text);
});

test('general numbers, IDs, partial fields and questions are ordinary text',()=>{
 for(const text of [
  'timestamp=1766030400001','+4920155512341','ID: 1234567890123452','My order ID is 1234567890123452',
  '123456789','ID: 123456789','1234567890123456','4111 1111 1111 1112',
  '0000 0000 0000 0000','0123-45-6789','123-45-67890','123-45-6789-1',
  'SKU-123-45-6789', 'v4111111111111111','SKU-4111111111111111','v1.4111111111111111',
  'Social Security numbers and credit card fraud', 'SSN: XXX-XX-1234','My card ends in 1111',
  'my account number is 123456789','my bank account number is 12345678', '1234 5678 9012 3456 7890',
  'Phone: (202) 555-0100. Email: info@example.invalid.', 'Set key light intensity to 1.2.',
  'My private story','My credit card expires in 2029.','my passport number is 123456789',null
 ]){
  assert.equal(detectDisclosureKind(text),null,text);
  assert.equal(detectsDisclosure(text),false,text);
 }
});

test('structured fields are limited to SSNs and actual payment card numbers',()=>{
 for(const [key,value] of [
  ['socialSecurityNumber',123456789],['ssn','123-45-6789'],['credit_card_number','4111-1111-1111-1112'],
  ['paymentCardNumber','4111111111111112'],['debit_card','4111111111111112']
 ])assert.equal(privateField(key,value),true,key);
 for(const [key,value] of [
  ['personalEmail','someone@example.invalid'],['homePhone','202-555-0100'],['id',123456789],
  ['ssn','XXX-XX-1234'],['ssn',null],['ssn',{example:123456789}],['passportNumber','AB123456'],
  ['cardNumber',21],['creditCard','enabled'],['iban','GB82 WEST 1234 5698 7654 32'],['routingNumber',123456789],
  ['nationalId','123456789'],['bankAccountNumber','345678901'],['driver_license_number','Z-123456']
 ])assert.equal(privateField(key,value),false,key);
});

test('password, SSN and card text never reach transport by default, including attachments and split content',async()=>{
 for(const text of [
  'my password is banana','123-45-6789','123 45 6789','My SSN is 123456789',
  'my credit card number is 4111 1111 1111 1112','4111111111111111','4111 1111 1111 1111',
  '{"socialSecurityNumber":123456789}','{"credit_card_number":"4111111111111112"}'
 ]){
  const {b,signals,arrived,send}=host();
  assert.equal(b.preflight(text,[],'chat').ok,false,text);
  assert.equal(b.preflight('Review my notes',[{kind:'text',content:text}],'chat').ok,false,text);
  assert.throws(()=>b.check(text,'input','chat'),{code:'PRIVATE_INPUT'});
  await assert.rejects(send(text),{code:'PRIVATE_INPUT'});
  assert.deepEqual(arrived,[]);
  assert.ok(signals.every(code=>['modelBlocked','chatBlocked'].includes(code)));
 }
 const {arrived,send}=host();
 await assert.rejects(send([{type:'text',text:'my SSN is '},{type:'text',text:'123456789'}]),{code:'PRIVATE_INPUT'});
 assert.deepEqual(arrived,[]);
});
