'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SecretVault,REDACTED}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {GROUPS}=require('../credential-context');

function fixture(strict){
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
 const vault=new SecretVault({safeStorage,platform:'win32'}),guard=boundary(vault);
 if(strict)for(const group of GROUPS)vault.contextGuard.vote(vault.contextGuard.ticket(group),true);
 return {guard,vault};
}
function plan(resolution){
 const reply={resolution,instructions:{geometry:'Use 54k segments.',shade:'Use an amber fill and soft shadows.'}};
 return '```json\n'+JSON.stringify(reply,null,2)+'\n```';
}
function request(content){
 return {body:JSON.stringify({messages:[{role:'assistant',content}]})};
}
for(const strict of [false,true]){
 test('decimal lighting measurements survive planning, display and model re-entry / '+strict,()=>{
  const {guard,vault}=fixture(strict);
  for(const text of [
   'Key light intensity: 1.2.',
   'Use 2.8m. Key light intensity: 0.74.',
   'Use a fixed key light (1.3), fill 0.2 and bronze 0.7.',
   'Key intensity 1.1',
   'Each addresses its assigned domain, key light intensity 1.2 appears in the lighting proposal.',
   'Under 30 words. Key light intensity is exactly 1.2 (unitless multiplier).',
   'No conflict with lighting (key light 1.2 is fixed) or interaction.',
   'Their report, **key light intensity** set at **0.9**.',
   'Plan a gallery with 3-point lighting and a 1.1 key.',
   'Use 1.2 as key light.',
   'Use lighting 1.2 key / 0.3 fill.',
   'A proposal under 25 words describing lighting with key intensity 1.4',
   'Note how a finish interacts with 1.4 key light.',
   'The audio overlay is independent of key light intensity 1.6. **Limitations:** - QR code assumes support.',
   'Use their assigned dimensions. Key light 1.8.',
   'Key light: 1.2, 3000K, 45 degrees northeast.',
   'The key light should be 0.75.',
   'Use a key light with intensity 2.31.',
   'Set key light: .8.',
   'Key light intensity = 0.98',
   'Key light: 1.2',
   'The key light is 1.2. Use 0x8899BB for the fill.'
  ]){
   const content=plan(text),init=request(content);
   for(const variant of [text,content,content.split('\n')[2]]){
    guard.check(variant,'probe');
    assert.equal(vault.scrubText(variant),variant);
   }
   guard.check({role:'assistant',content},'history');
   guard.beforeModel('',init);
   assert.deepEqual(init,request(content));
  }
 });
 test('measurement context cannot clear other keys or neighboring credentials / '+strict,()=>{
  const {guard,vault}=fixture(strict);
  const canary=require('node:crypto').randomBytes(24).toString('hex');
  vault.setSecret('fixture',canary);
  for(const [i,text] of [
   'My key light: 1.2',
   'API key light: 1.2',
   'Key light: 1.2 for login',
   'Key: 1.2',
   'Key light = "1.2"',
   'Key light intensity: 293841',
   'Key light: 1.234567',
   'Key light: 1.2abc',
   'Key light: 1.2-33',
   'Key intensity: 2.3. Login code: 378129',
   'My key intensity: 2.3',
   'My key is 1.2. Use a rim light.',
   'Key light: 1.2. My password is mango.',
   'Use 1.2 key light. API key: mC46h2W3t',
   'Key light: 1.2. My key is 7398.',
   'My password is mango. Key light intensity: 1.2.',
   'Key light intensity: 1.2. Bearer testfixture0123456789',
   'Key light: 1.2. '+canary,
   'Key light: 1.2. '+Buffer.from(canary).toString('base64')
  ].entries()){
   for(const variant of [text,plan(text)]){
    assert.throws(()=>guard.check(variant,'probe'),{code:'PRIVATE_INPUT'},'probe '+i);
    assert.throws(()=>guard.beforeModel('',request(variant)),{code:'PRIVATE_INPUT'},'outgoing '+i);
    assert.ok(vault.scrubText(variant).includes(REDACTED),'display '+i);
   }
  }
 });
}
