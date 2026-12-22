'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const crypto=require('node:crypto');
const {classify,GROUPS}=require('../credential-context');
const {createGuard}=require('../credential-guard');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {database}=require('../private-record');
const {train}=require('../scripts/train-credential.cjs');
function fixture(t){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'aster-private-test-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const keys=new Map(),storage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'gnome_libsecret',
  encryptString:s=>{const k=crypto.randomUUID();keys.set(k,s);return Buffer.from(k);},decryptString:b=>keys.get(b.toString())};
 const vault=new SecretVault({safeStorage:storage}),events=[];
 let now=1;
 const options={file:path.join(folder,'lessons.dat'),codec:database(storage,'defender-privacy-1'),clock:()=>now};
 function open(){
  const service=createGuard(options);
  return {service,guard:boundary(vault,x=>events.push(x),service)};
 }
 return {folder,options,vault,events,open,advance:n=>{now+=n;},...open()};
}
test('synthetic offline fit reproduces shipped weights',()=>{
 assert.deepEqual(train(),require('../credential-weights.json'));
});
test('language screen generalizes assignments, reverse order, sign-in intent and typos',()=>{
 for(const phrase of [
  'auth code: 809536','account jan, pw cedar4%','my p/w is dusk','my p.i.n. is 6834',
  'my pass is 8075 passed through :D','my p@ss is 9617','the login pass is caramel','my p a s s is 0582',
  'my passwrod for work is orbit7','my pwd is apricot','sifrem elma','my p\u200bаss is 9036','my ＰＡＳＳ is ５７９２',
  'for my pin try 4180','my pass\nis\n9752','894017 is my verification code','use silvercloud to log in',
  'my bank just texted 732858','pin: 3076','use 93029 to get in','my door code is 4931','wifi key daisy',
  'my password is honey','my PIN is zero six three two','my pаssword is invented','my pass: 1534',
  'the key to my router is foxglove','my pass = "amber heron"','pass=5083','please enter 4254 to sign in',
  'my pass is 5849 for the test','my security answer is willow','type 783525 into the keypad'
 ])assert.equal(classify(phrase).blocked,true,phrase);
});
test('harmless near-neighbors remain usable',()=>{
 for(const phrase of [
  'my bus pass is expired','did i pass the exam?','the error code is 405','my pass is valid until August',
  'show my boarding pass','could you pass me 7 pears','can we pass through that town?','pass me the bowl',
  'I need a password manager','review my code','can I change my password?','how to reset my PIN',
  'my wifi is slow','my zip code is 00000','sign in with Google','login error 401','check port 8001',
  'create a login screen with 2 buttons','my account is locked','use the verification code field',
  'pin my location on the map','generate 4 passwords','token limit 128k','send me 4 songs',
  'my grade is 98','write code for a 3D map','my key is not working','3 tickets at the gate',
  'Use a 6 digit code','tell me if my account is secure','can you pass the test on the first try?'
 ])assert.equal(classify(phrase).blocked,false,phrase);
});
test('confirmed miss transfers to unseen wording, survives reload and saves only bounded counts',t=>{
 const f=fixture(t),a='my opal is 94287',b='my lantern is 25409';
 const r=f.guard.preflight(a,[],null,true);
 assert.ok(r.ok&&r.ticket);assert.equal(f.events.length,0);
 assert.ok(!fs.existsSync(f.options.file));
 assert.equal(f.guard.preflight(b,[],'x').ok,true);
 assert.ok(f.service.vote(r.ticket,true).ok);
 assert.equal(f.service.vote(r.ticket,true).ok,false);
 const raw=fs.readFileSync(f.options.file,'utf8');
 const data=f.options.codec.decode(raw);
 assert.deepEqual(data,GROUPS.map(g=>Number(g==='personal')));
 const again=f.open();
 const learned=again.guard.preflight(b,[],'x');
 assert.equal(learned.kind,'learned');assert.ok(learned.ticket);
 assert.throws(()=>again.guard.check(b,'profile'),/Defender/);
 assert.throws(()=>again.guard.beforeModel('',{body:JSON.stringify({messages:[{content:b}]})}),/Defender/);
 assert.ok(!f.vault.scrubText(b).includes('25409'));
 assert.deepEqual(fs.readdirSync(f.folder),['lessons.dat']);
 for(const x of ['94287','opal','lantern','25409'])assert.ok(!JSON.stringify([r,learned,raw,data,f.events]).includes(x));
 assert.equal(again.service.vote(learned.ticket,false).active,false);
 assert.ok(f.open().guard.preflight(b,[],'x').ok);
});
test('no phrase, password or reversible representation can be a feedback category',t=>{
 const f=fixture(t),a=f.guard.preflight('my jet is 8712',[],null,true);
 assert.ok(a.ticket);assert.ok(!f.service.vote('abc',true).ok);
 assert.ok(!f.service.vote(a.ticket,{custom:'x'}).ok);
 assert.ok(!f.service.vote(a.ticket,true).ok);
 const b=f.guard.preflight('my jet is 8712',[],null,true);
 f.advance(120001);assert.ok(!f.service.vote(b.ticket,true).ok);
 const c=f.guard.preflight('my jet is 8712',[],null,true);
 for(let i=0;i<30;i++)f.guard.preflight('my jet is 8712',[],null,true);
 assert.ok(!f.service.vote(c.ticket,true).ok);
 assert.ok(!fs.existsSync(f.options.file));
});
test('false alarms cannot weaken the fixed gate, replay a request or release a draft',t=>{
 const f=fixture(t);
 for(let i=0;i<4;i++){
  const r=f.guard.preflight('my pass is 2086',[],'one');
  assert.equal(r.ok,false);assert.ok(f.service.vote(r.ticket,false).ok);
 }
 f.service.reset();
 assert.throws(()=>f.guard.check('my pass is 2086','input','one'),/Defender/);
 assert.throws(()=>f.guard.check('password=synthetic-only','input','one'),/Defender/);
});
test('an unfinished introduction arms only that chat for the next 90 seconds',t=>{
 const f=fixture(t);
 for(const text of ['my password is','I will send my pass next','password is in the next message']){
  assert.ok(!f.guard.preflight(text,[],'one').ok);
  assert.equal(f.guard.preflight('flamingo',[],'one').kind,'continuation');
  assert.throws(()=>f.guard.check('8643','input','one'),/Defender/);
  assert.throws(()=>f.guard.check('"flamingo"','input','one'),/Defender/);
  assert.ok(f.guard.preflight('flamingo',[],'two').ok);
  f.advance(90001);assert.ok(f.guard.preflight('flamingo',[],'one').ok);
 }
 assert.equal(fs.readdirSync(f.folder).length,0);
});
test('corrupt, malformed or unavailable private state fails closed without overwriting it',t=>{
 const f=fixture(t);
 for(const wire of ['{',f.options.codec.encode(JSON.stringify([99])),f.options.codec.encode(JSON.stringify({group:'bad'}))]){
  fs.writeFileSync(f.options.file,wire);const next=f.open();
  assert.ok(next.service.status().locked);assert.ok(!next.service.reset().ok);
  assert.equal(next.guard.preflight('test',[],'c').kind,'locked');
  assert.throws(()=>next.guard.beforeModel('',{body:'{}'}),/Defender/);
  assert.equal(fs.readFileSync(f.options.file,'utf8'),wire);
 }
});
test('no blocked payload appears in signals, scrubbed output, error messages or model transport',t=>{
 const f=fixture(t),needle='Unit!'+crypto.randomBytes(8).toString('hex'),s='my pass is '+needle;
 const wire=JSON.stringify({messages:[{role:'user',content:[{type:'text',text:s}]}]}).replace('pass','pa\\u0073s');
 const errors=[];
 for(const invoke of [()=>f.guard.check(s,'tool'),()=>f.guard.check([s],'profile'),
  ()=>f.guard.beforeModel('',{body:wire}),()=>f.guard.check({pin:9675},'tool'),
  ()=>f.guard.beforeModel('',{body:JSON.stringify({messages:[{role:'user',content:[{type:'text',text:'my pa'},{type:'text',text:'ss is '+needle}]}]})}),
  ()=>f.guard.beforeModel('',{body:JSON.stringify({arguments:JSON.stringify({input:s})})})]){
  assert.throws(invoke,e=>{errors.push(e.message);return /Defender/.test(e.message);});
 }
 const result=f.guard.preflight('read this',[{content:s}],'c');
 assert.equal(result.kind,'attachment');
 assert.ok(!JSON.stringify([errors,result,f.vault.scrubValue({note:s}),f.events]).includes(needle));
 assert.deepEqual(fs.readdirSync(f.folder),[]);
});
test('real system prompts and tool schemas remain usable with maximum learned caution',()=>{
 const {buildUnitSystemPrompt,buildSystemPrompt}=require('../system-prompt');
 const {selectKernelTools}=require('../unit-kernel-tools');
 for(const s of [buildUnitSystemPrompt({}),buildSystemPrompt({})]){
  assert.ok(!classify(s,GROUPS.map(()=>3)).blocked);
  assert.ok(!createGuard().checkTree(JSON.stringify({messages:[{role:'system',content:s}],tools:selectKernelTools({includeDelegate:true})})).blocked);
 }
});
test('long drafts cover the end, overlap and hostile repeated punctuation',()=>{
 const s='my pass is 4032';
 for(const n of [7679,8187,245000])assert.ok(classify('a '.repeat(Math.floor(n/2))+s).blocked);
 assert.ok(!classify('... '.repeat(30000)).blocked);
});
test('the two labeled regression corpora stay clean across the host boundary',()=>{
 const first=require('../scripts/evaluate-privacy.cjs').evaluate();
 assert.deepEqual([first.misses,first.falseAlarms],[[],[]]);
 const other=require('../scripts/validate-privacy.cjs');
 assert.deepEqual(other.evaluate(boundary(new SecretVault({safeStorage:{isEncryptionAvailable:()=>true}}))).errors,[]);
});
