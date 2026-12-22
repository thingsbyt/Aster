'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const {GROUPS}=require('../credential-context');
const {recovery}=require('../generated-privacy');
const {detectDisclosureKind}=require('../personal-disclosure');
const fenced=record=>'```json\n'+JSON.stringify(record,null,2)+'\n```';
function fixtures(strict=false){
 const vault=new SecretVault(),events=[],checks=boundary(vault,event=>events.push(event));
 if(strict)for(const group of GROUPS)vault.contextGuard.vote(vault.contextGuard.ticket(group),true);
 const screen=recovery(checks.check,event=>events.push(event));
 return {vault,checks,events,screen};
}
for(const strict of [false,true]){
 test('keyboard records and timestamps pass through repeated generations unchanged / '+strict,()=>{
  const {vault,checks,events,screen}=fixtures(strict);
  for(const content of [
   fenced({key:'ArrowLeft',durationMs:200}),fenced({seed:1234,key:'ArrowUp'}),
   fenced({code:'Enter',key:'Enter',action:'accept'}),
   JSON.stringify({timestamp:'1766030400001',result:'ok'}),
   JSON.stringify({data:{epoch:'1766030400001'}})
  ]){
   const msg={role:'assistant',content},body=JSON.stringify({messages:[msg]});
   assert.deepEqual(screen(msg,'stop'),{});
   checks.check(msg,'history');
   assert.equal(vault.scrubText(content),content);
   const init={body};
   checks.beforeModel('',init);
   assert.equal(init.body,body);
  }
  assert.ok(events.every(e=>e==='modelChecked'));
 });
 test('a whole form hint contains no supplied password and does not stall later chat / '+strict,()=>{
  const {checks,screen}=fixtures(strict);
  for(const content of ['Enter your password','Please enter your PIN.', 'Type your passcode to sign in.',
    'Enter your username and password to continue']){
   assert.equal(checks.preflight(content,[],'session').ok,true);
   assert.equal(checks.preflight('continue',[],'session').ok,true);
   assert.deepEqual(screen({role:'assistant',content},'stop'),{});
   checks.beforeModel('',{body:JSON.stringify({messages:[{role:'assistant',content}]})});
  }
  assert.equal(checks.preflight('my password is',[],'session').ok,false);
  assert.equal(checks.preflight('continue',[],'session').kind,'continuation');
 });
 test('nearby private fields and actual assignments still stop before inference / '+strict,()=>{
  for(const content of [
   fenced({key:'ArrowUp',password:'peach'}),fenced({key:'KeyA',note:'my login code is 456832'}),
   JSON.stringify({timestamp:'1766030400001',card:4111111111111112}),
   JSON.stringify({epoch:'4111111111111111'}),'Enter your password: peach',
   'Enter your PIN 1234', 'Type your password now: testing345'
  ]){
   const {checks,screen}=fixtures(strict);
   assert.equal(checks.preflight(content,[],'session').ok,false);
   assert.ok(screen({role:'assistant',content},'stop').retry);
   assert.throws(()=>checks.beforeModel('',{body:JSON.stringify({messages:[{role:'user',content}]})}),{code:'PRIVATE_INPUT'});
  }
 });
}
test('punctuation after the label and a copied expiry preserve the private field boundary',()=>{
 for(const [kind,examples] of [
  ['ssn',['my SSN is: 123456789', 'My social security number is #123456789']],
  ['card',['my card is: 4111111111111112','4111 1111 1111 1111 03/27',
    '4111111111111111 12/2030','4111111111111111 123 08/31',
    '4111-1111-1111-1111 1234 08/31']]
 ])for(const content of examples){
  const {checks}=fixtures();
  assert.equal(detectDisclosureKind(content),kind);
  assert.equal(checks.preflight(content,[],'test').ok,false);
  assert.equal(checks.preflight('Review',[{kind:'text',content}],'test').ok,false);
  assert.throws(()=>checks.beforeModel('',{body:JSON.stringify({messages:[{role:'user',content}]})}),{code:'PRIVATE_INPUT'});
 }
 for(const content of ['1234 5678 9012 3456 7890', 'My card expires 03/27', 'My SSN is: XXX-XX-1234',
  'timestamp=1766030400001 12/30', 'My order ID is 1234567890123452 03/27'])
  assert.equal(detectDisclosureKind(content),null);
});
