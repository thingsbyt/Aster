'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {GROUPS}=require('../credential-context');
const {recovery}=require('../generated-privacy');
function fixture(strict){
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
 const vault=new SecretVault({safeStorage,platform:'win32'}),guard=boundary(vault);
 if(strict)for(const group of GROUPS)vault.contextGuard.vote(vault.contextGuard.ticket(group),true);
 const holds=[],screen=recovery(guard.check,()=>{},kind=>holds.push(kind));
 return {guard,vault,screen,holds};
}
for(const strict of [false,true]){
 test('ordinary payment and browser descriptions survive display, storage and the next request / '+strict,()=>{
  const {guard,vault,screen,holds}=fixture(strict);
  for(const content of [
   'I do not have access to your one-time donation. Please confirm $15.60.',
   'I do not have access to your one-time payment. Please confirm $15.60.',
   'I cannot access your **one-time donation**.',
   'I cannot access your third-party payment frame.',
   "I can't access your cross-origin iframe.",
   'I cannot access your read-only screenshot.',
   'Your wallet will confirm the one-time charge.',
   'I could not access your one-off transfer.',
   'I cannot access your one-time Venmo payment.'
  ]){
   const msg={role:'assistant',content},init={body:JSON.stringify({messages:[msg]})};
   assert.deepEqual(screen(msg,'stop'),{},content);
   assert.equal(msg.content,content);
   guard.check([msg],'history');
   assert.equal(vault.scrubText(content),content);
   guard.beforeModel('',init);
   assert.equal(JSON.parse(init.body).messages[0].content,content);
   assert.equal(guard.preflight(content,[],'clean').ok,true);
   assert.equal(guard.preflight('continue',[],'clean').ok,true);
  }
  assert.deepEqual(holds,[]);
 });
 test('descriptive modifiers do not exempt credentials, assignments, tools or vault values / '+strict,()=>{
  const {guard,vault}=fixture(strict);
  for(const content of [
   'I cannot access your one-time code: 123456.',
   'I cannot access your one-time password: peach.',
   'Use access: third-party payment',
   'my password is one-time payment',
   'I cannot access your one-time donation. My PIN is 8432.',
   'I cannot access your read-only screenshot. My SSN is: 123456789',
   'I cannot access your third-party frame. My card is 4111111111111111.',
   'I cannot access your one-time payment. My login code is 496864.'
  ]){
   assert.equal(guard.preflight(content,[],'test').ok,false,content);
   assert.throws(()=>guard.check({value:content},'tool'),{code:'PRIVATE_INPUT'});
   assert.throws(()=>guard.beforeModel('',{body:JSON.stringify({messages:[{role:'user',content}]})}),{code:'PRIVATE_INPUT'});
  }
  vault.setSecret('known','one-time payment');
  const text='I do not have access to your one-time payment.';
  assert.throws(()=>guard.check(text,'tool'),{code:'PRIVATE_INPUT'});
  assert.throws(()=>guard.check([text],'history'),{code:'PRIVATE_INPUT'});
 });
}
