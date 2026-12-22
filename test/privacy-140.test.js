'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {seal,unseal,available,LocalProfile}=require('../private-record'),{SecretVault}=require('../secret-vault'),{boundary}=require('../defender-boundary');
const {assertPublicSurface,restricted}=require('../private-surface');
const {EventEmitter}=require('node:events');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aster-140-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const keys=new Map();
 const store={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'gnome_libsecret',
  encryptString:s=>{const k=require('node:crypto').randomUUID();keys.set(k,s);return Buffer.from(k);},
  decryptString:b=>keys.get(b.toString())};
 const file=path.join(dir,'private.dat'),vaultFile=path.join(dir,'vault.dat');
 const vault=new SecretVault({filePath:vaultFile,safeStorage:store});
 const events=[],guard=boundary(vault,e=>events.push(e));
 return {store,vault,events,file,vaultFile,guard,profile:new LocalProfile(file,store,v=>guard.check(v,'profile'))};
}
test('private profile uses fresh keys, no cleartext on disk and no bio in renderer summary',t=>{
 const {profile,file,store}=fixture(t);
 const p={name:'private-person-123',bio:'very private note 5810'};
 const exported=profile.save(p),a=fs.readFileSync(file,'utf8');
 assert.equal(exported.name,p.name);assert.ok(!JSON.stringify(exported).includes(p.bio));
 assert.ok(!a.includes(p.bio)&&!a.includes(p.name));
 profile.save(p);const b=fs.readFileSync(file,'utf8');
 assert.notEqual(JSON.parse(a).k,JSON.parse(b).k);
 assert.notEqual(JSON.parse(a).i,JSON.parse(b).i);
 assert.deepEqual(new LocalProfile(file,store,()=>{}).read(),p);
 assert.equal(profile.remove().configured,false);assert.equal(fs.existsSync(file),false);
});
test('a record from a different scope, version, key, IV, tag or payload is rejected',t=>{
 const {store}=fixture(t),v=seal(store,'x',{name:'a'});
 assert.throws(()=>unseal(store,'y',v));
 for(const field of ['k','t','i','c','v']){
  const copy={...v};copy[field]=field==='v'?2:(v[field][0]==='A'?'B':'A')+v[field].slice(1);
  assert.throws(()=>unseal(store,'x',copy));
 }
});
test('tampered profile cannot be opened or replaced during a save',t=>{
 const {profile,file}=fixture(t);profile.save({name:'t',bio:'abc'});
 const broken=JSON.parse(fs.readFileSync(file));broken.t='!';fs.writeFileSync(file,JSON.stringify(broken));
 assert.equal(profile.summary().available,false);
 assert.throws(()=>profile.save({name:'other',bio:''}));assert.throws(()=>profile.remove());
 assert.deepEqual(JSON.parse(fs.readFileSync(file)),broken);
});
test('unavailable or insecure OS storage has no fallback',t=>{
 const {profile,store,file}=fixture(t);
 for(const backend of ['unknown','basic_text','',null]){
  store.getSelectedStorageBackend=()=>backend;
  assert.equal(available(store,'linux'),false);
 }
 store.isEncryptionAvailable=()=>false;
 assert.throws(()=>profile.save({name:'t',bio:'secure'}));assert.ok(!fs.existsSync(file));
});
test('known credentials and common password forms do not enter chat, profile or model traffic',t=>{
 const {vault,profile,guard,events,file}=fixture(t);vault.setSecret('one','A!b!C9Z_%var');
 for(const s of ['password: demo1234','my password is test-value','pwd="one two"','OTP: 000000','A!b!C9Z_%var','Bearer ABCdEF1234567890','client_secret=1234567890123456']){
  assert.throws(()=>guard.check(s,'chat'));
  assert.throws(()=>profile.save({name:'bob',bio:s}));
  assert.throws(()=>guard.beforeModel('',{body:JSON.stringify({messages:[{role:'user',content:s}]})}));
  assert.ok(!JSON.stringify(events).includes(s));
 }
 assert.ok(!fs.existsSync(file));
 for(const s of ['How can I reset a password?','research password managers','pick the store near me','calculate 18% of 250'])guard.check(s,'chat');
});
test('vault scope and handle binding survive restart and ciphertext substitution',async t=>{
 const {vault,vaultFile,store}=fixture(t);
 vault.setSecret('one','test-value-1234','target');vault.setSecret('two','second-test-credential','target');
 const reopen=()=>new SecretVault({filePath:vaultFile,safeStorage:store});
 assert.equal(await reopen().withSecret('one',v=>v.length,'target'),15);
 await assert.rejects(reopen().withSecret('one',()=>1,'different'));
 const data=JSON.parse(fs.readFileSync(vaultFile));data.entries.one=data.entries.two;fs.writeFileSync(vaultFile,JSON.stringify(data));
 await assert.rejects(reopen().withSecret('one',()=>1,'target'));
 assert.equal(reopen().scrubText('arbitrary text'),'[REDACTED_SECRET]');
});
test('read and capture guards reject protected, uncertain, changed and nested sensitive pages',async()=>{
 const f={},wc={mainFrame:f,getURL:()=> 'https://example.org/',isDestroyed:()=>false,executeJavaScriptInIsolatedWorld:async()=>false};
 f.framesInSubtree=[f];await assertPublicSurface(wc);
 for(const url of ['https://a.test/login','https://a.test/checkout','https://a.test/#access_token=1'])assert.ok(restricted(url));
 for(const result of [true,undefined,null])await assert.rejects(assertPublicSurface({...wc,executeJavaScriptInIsolatedWorld:async()=>result}));
 f.framesInSubtree=[f,{url:'https://id.test',executeJavaScript:async()=>true}];
 await assert.rejects(assertPublicSurface(wc));
 f.framesInSubtree=[f];wc.executeJavaScriptInIsolatedWorld=async()=>{f.framesInSubtree=[f,{}];return false;};
 await assert.rejects(assertPublicSurface(wc));
});
test('only the isolated editor and its main frame can save a profile, never via chat IPC',async t=>{
 const {profile}=fixture(t),ipcMain=new EventEmitter();let instance;
 class Win extends EventEmitter{
  constructor(opts){super();instance=this;this.opts=opts;this.webContents=Object.assign(new EventEmitter(),{mainFrame:{},session:{setPermissionCheckHandler(){},setPermissionRequestHandler(){}},isDestroyed:()=>false,send(){},setWindowOpenHandler(){},getURL:()=>this.url});}
  setMenu(){}show(){}destroy(){}isDestroyed(){return false;}
  async loadFile(file){this.url=require('node:url').pathToFileURL(file).href;}
 }
 const pending=require('../profile-window').editProfile({profile,ipcMain,BrowserWindow:Win});
 await new Promise(r=>setImmediate(r));
 const wc=instance.webContents,send=(sender,senderFrame)=>ipcMain.emit('profile-change',{sender,senderFrame},'save',{name:'t',bio:'only in the private editor'});
 send({},wc.mainFrame);send(wc,{});assert.equal(profile.summary().configured,false);
 send(wc,wc.mainFrame);const summary=await pending;
 assert.equal(summary.name,'t');assert.equal(summary.bio,undefined);assert.equal(ipcMain.listenerCount('profile-change'),0);
 assert.ok(instance.opts.webPreferences.sandbox);assert.equal(instance.opts.webPreferences.devTools,false);
 const text=fs.readFileSync(path.join(__dirname,'../preload.js'),'utf8');
 assert.doesNotMatch(text,/profile-change|profile-fill|private-token-submit/);
});
test('the desktop chat and memory stores persist encrypted snapshots and reject swapping or tampering',async t=>{
 const {store,file}=fixture(t),dir=path.dirname(file),{ChatStore}=require('../chat-store'),{Store}=require('../store');
 const {database}=require('../private-record');
 const c=database(store,'chats'),m=database(store,'memory');
 const text='private text '+require('node:crypto').randomUUID()+' word'.repeat(30000);
 const chats=await new ChatStore(dir,c).load(),id=chats.data.activeId;
 await chats.append(id,'user',text);
 const mem=await new Store(dir,m).load();
 await mem.setPreferences('never public 781924');
 for(const f of [chats.file,mem.file]){
  const raw=fs.readFileSync(f,'utf8');
  assert.ok(!raw.includes('private text')&&!raw.includes('never public'));
 }
 const reopened=await new ChatStore(dir,c).load();
 assert.equal((await reopened.get(id)).entries[0].text,text);
 assert.equal((await new Store(dir,m).load()).list().settings.preferences,'never public 781924');
 await assert.rejects(new ChatStore(dir,m).load());
 const invalid='{"chats":[]}';fs.writeFileSync(chats.file,invalid);
 await assert.rejects(new ChatStore(dir,c).load());
 assert.equal(fs.readFileSync(chats.file,'utf8'),invalid);
});

test('desktop control sessions enforce the privacy check before inspection or dispatch, including re-reads',async()=>{
 const {UnitControlSession}=require('../unit-control-surface');
 const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
 assert.match(main,/new UnitControlSession\(\{\s*inspectSurface:async\(wc,options\)=>\{\s*await assertPublicSurface\(wc,options\);\s*if\(options.input\)requireAgentInput\(wc\);/);
 const {wc,doc,el}=require('./unit-control-dom-fixture.cjs').fixture();
 const frame={};frame.framesInSubtree=[frame];wc.mainFrame=frame;
 const session=new UnitControlSession({inspectSurface:assertPublicSurface});
 const field=el('input',{type:'password',value:'mock'});doc.body.append(field);
 for(const op of ['read','dispatch','landmarks'])await assert.rejects(session.renderer(wc,op,{}),/Defender withheld/);
});
