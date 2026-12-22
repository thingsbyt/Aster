'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SecretVault,REDACTED}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {GROUPS}=require('../credential-context');
const {screen}=require('../generated-privacy');
require('../game-sample');
function fixture(strict){
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
 const vault=new SecretVault({safeStorage,platform:'win32'});
 const guard=boundary(vault);
 if(strict)for(const group of GROUPS)vault.contextGuard.vote(vault.contextGuard.ticket(group),true);
 return {guard,vault};
}
const light='const key = new THREE.DirectionalLight(0xffe7cb, 1.35);';
const examples=[
 light,
 ' '.repeat(8150)+light,
 'var key=new THREE.PointLight(0xffffee,1.1); key.position.set(2,4,3); scene.add(key);',
 'let key = new DirectionalLight(0xffffff, .9); scene.add( key, fill, rim );',
 'const lamp = new THREE.DirectionalLight(0xffffff,1); // key light\nlamp.position.set(2,3,4);',
 'const mat = new THREE.MeshStandardMaterial({color: 0x333333, roughness: 0.58});',
 'const k = 11; const key = e.key.toLowerCase(); if(key === "a") move(1);',
 'const code = event.code; if(code === "ArrowRight") move(1);',
 'let key = (input) => input.key ?? input.code;',
 'const code = k => k.code || ({a:"KeyA",s:"KeyS"})[k.key] || k.key;',
 globalThis.PipSample,
 '<html><script>'+light+'\nkey.position.set(3,5,1); scene.add(key);\ncamera.lookAt(0,-0.01,0);\n'+
 'addEventListener("resize",()=>{camera.aspect = innerWidth/innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);});'+
 ' applyView(); renderer.setAnimationLoop(()=>renderer.render(scene,camera)); </script></html>'
];
function generated(content){
 return {role:'assistant',content:'',tool_calls:[{id:'demo',type:'function',function:{
  name:'draft',arguments:JSON.stringify({action:'start_new',filename:'scene.html',content})
 }}]};
}
for(const strict of [false,true]){
 test('public graphics code survives the generated-call, history, request and display screens / '+strict,()=>{
  const {guard,vault}=fixture(strict);
  for(const [i,s] of examples.entries()){
   const msg=generated(s),body=JSON.stringify({messages:[msg]});
   assert.deepEqual(screen(msg,'stop',guard.check),{},'scene '+i);
   guard.check(s,'history');guard.check(body,'model');
   assert.equal(vault.scrubText(s),s);
   assert.equal(JSON.stringify({messages:[msg]}),body);
  }
 });
 test('adjacent secrets never inherit the context of a lamp or keyboard event / '+strict,()=>{
  const {guard,vault}=fixture(strict);
  const canary=require('node:crypto').randomBytes(24).toString('hex');
  vault.setSecret('fixture',canary);
  for(const [i,s] of [
   'const key = "demo-fixture-8901";',
   'const key = new THREE.PointLight("opaque-fixture-9876");',
   'const key = new THREE.DirectionalLight(0xff9933, "opaque-fixture-9876");',
   'const code = "493812";',
   'const code = k => k.code || "123456";',
   'const code = e => e.code || ({a:"KeyA",s:"394582"})[e.key];',
   'my key is 7398',
   'my key === "Enter"',
   'my code == "ArrowDown"',
   ' '.repeat(8128)+'const key = "not-a-lamp-10565";',
   'my PIN is 4938',
   'const settings={password:"TEST_CANARY_9876"};',
   'const text="my password is peach";',
   'const box = new Widget({note:"Bearer AbcdEfgh06543821"});',
   '// sk-proj-abcdefghijk012345678910',
   canary,
   Buffer.from(canary).toString('base64')
  ].entries()){
   const content=light+'\n'+s+'\nconst code = e.code;';
   const msg=generated(content);
   assert.throws(()=>guard.check(content,'tool'),{code:'PRIVATE_INPUT'},'credential fixture '+i);
   assert.ok(screen(msg,'stop',guard.check).retry,'screen fixture '+i);
   assert.equal(msg.tool_calls.length,0);
   assert.ok(vault.scrubText(content).includes(REDACTED));
  }
 });
}
