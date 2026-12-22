'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {EventEmitter}=require('node:events'),{pathToFileURL}=require('node:url');
const {SecretVault,REDACTED}=require('../secret-vault');
const {openPrivateEntry}=require('../private-entry-window');

const password={kind:'password',label:'Example account',value:'  sYnthetic!Pass+"/  '};
const number={kind:'ssn',label:'Example number',value:'000-00-1234'};
const card={kind:'card',label:'Test payments',value:'4111 1111 1111 1111'};
function create(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aster-private-entry-test-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const filePath=path.join(dir,'vault.json');
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('fake.'+s),
  decryptString:b=>b.toString().slice(5)};
 function reload(){return new SecretVault({filePath,safeStorage,platform:'win32'})}
 return {reload,filePath,safeStorage,vault:reload()};
}

test('private entries survive encrypted restart without appearing in service APIs or chat',async t=>{
 const {vault,filePath,reload}=create(t);
 const rows=[password,number,card];
 vault.setSecret('mcp_service','synthetic-service-credential','destination');
 for(const row of rows)assert.equal(vault.savePrivateEntry(row),undefined);
 const disk=fs.readFileSync(filePath,'utf8'),fresh=reload(),entries=fresh.listPrivateEntries();
 assert.equal(entries.length,rows.length);
 assert.deepEqual(fresh.listHandles().map(x=>x.handle),['mcp_service']);
 for(const [i,{id}] of entries.entries()){
  const row=rows[i];
  assert.ok(!disk.includes(row.value)&&!disk.includes(row.label));
  assert.ok(!JSON.stringify(entries).includes(row.value));
  assert.equal(fresh.hasSecret(id),false);
  assert.throws(()=>fresh.deleteSecret(id));
  assert.throws(()=>fresh.setSecret(id,'replacement'));
  await assert.rejects(fresh.withSecret(id,()=>assert.fail(),'personal'),/No encrypted secret/);
  assert.equal(fresh._privateEntry(id).value,row.value);
  for(const value of [row.value,encodeURIComponent(row.value),Buffer.from(row.value).toString('base64')]){
   assert.equal(fresh.inspect({input:{text:value}}),true);
   assert.equal(fresh.maskKnown(value),REDACTED);
  }
 }
 for(const value of ['000001234','000 00 1234','4111111111111111','4111-1111-1111-1111']){
  assert.equal(fresh.inspect('pasted '+value),true);
  assert.equal(fresh.maskKnown('pasted '+value),'pasted '+REDACTED);
 }
 assert.throws(()=>fresh._privateEntry('mcp_service'));
 assert.throws(()=>fresh.forgetPrivateEntry('mcp_service'));
 assert.equal(fresh.forgetPrivateEntry(entries[0].id),true);
 assert.equal(reload().inspect(password.value),false);
 assert.equal(reload().listPrivateEntries().length,2);
 assert.equal(await fresh.withSecret('mcp_service',token=>!!token,'destination'),true);
});
test('short words are screened as complete values without blocking unrelated longer words',t=>{
 const {vault}=create(t);
 vault.savePrivateEntry({...password,value:'pass'});
 assert.equal(vault.inspect('A passing grade on the compass exercise.'),false);
 assert.equal(vault.inspect({text:'The password field is blank.'}),false);
 assert.equal(vault.inspect({text:'pass'}),true);
 assert.equal(vault.maskKnown('compass pass, pass.'),'compass '+REDACTED+', '+REDACTED+'.');
});
test('private entries fail closed on bad inputs, duplicated labels, tamper and failed encryption',t=>{
 const {vault,reload,filePath,safeStorage}=create(t);
 for(const row of [{...password,value:'x'},{...password,label:'\n'}, {...password,kind:'service'},
   {...number,value:'1234'}, {...card,value:'4111 0000 +111 1111'}, {...number,label:number.value}]){
  assert.throws(()=>vault.savePrivateEntry(row));
 }
 assert.equal(fs.existsSync(filePath),false);
 vault.savePrivateEntry(password);
 const raw=fs.readFileSync(filePath,'utf8');
 assert.throws(()=>vault.savePrivateEntry({...password,value:'different'}));
 safeStorage.isEncryptionAvailable=()=>false;
 assert.throws(()=>vault.savePrivateEntry(number));assert.throws(()=>vault.listPrivateEntries());
 assert.equal(fs.readFileSync(filePath,'utf8'),raw);
 safeStorage.isEncryptionAvailable=()=>true;
 const modified=JSON.parse(raw);
 Object.values(modified.entries)[0].ciphertext='invalid';
 fs.writeFileSync(filePath,JSON.stringify(modified));
 const bad=reload();
 assert.throws(()=>bad.savePrivateEntry(card));assert.throws(()=>bad.inspect('anything'));
 assert.equal(bad.maskKnown('anything'),REDACTED);
 assert.equal(fs.readFileSync(filePath,'utf8'),JSON.stringify(modified));
});

async function modal(t,vault){
 const ipcMain=new EventEmitter(),parent={isDestroyed:()=>false};
 const sent=[],responses=[];
 let win;
 class BrowserWindow extends EventEmitter{
  constructor(options){
   super();win=this;this.options=options;
   const session=Object.assign(new EventEmitter(),{setPermissionCheckHandler(){},setPermissionRequestHandler(){},
    webRequest:{onBeforeRequest:fn=>this.filter=fn}});
   this.webContents=Object.assign(new EventEmitter(),{session,mainFrame:{},setWindowOpenHandler:fn=>this.popups=fn,
    isDestroyed:()=>!!this.closed,getURL:()=>this.url,send:(...data)=>sent.push(data)});
  }
  isFocused(){return !!this.focus}
  isDestroyed(){return !!this.closed}
  setMenu(){}
  show(){this.focus=true}
  destroy(){this.closed=true;this.emit('closed')}
  async loadFile(file){this.url=pathToFileURL(file).href}
 }
 const opts={ipcMain,parent,BrowserWindow,secretVault:vault},result=openPrivateEntry(opts);
 t.after(()=>win?.destroy());
 await new Promise(resolve=>setImmediate(resolve));
 const trusted=win&&{sender:win.webContents,senderFrame:win.webContents.mainFrame,reply:(...args)=>responses.push(args)};
 const send=(op,data,overrides)=>ipcMain.emit('private-entry-action',{...trusted,...overrides},op,data);
 return {win,opts,sent,responses,send,result,ipcMain};
}
test('only the focused, isolated modal can save, reveal or forget an entry',async t=>{
 const {vault}=create(t);
 const save=await modal(t,vault),prefs=save.win.options.webPreferences;
 assert.ok(prefs.sandbox&&prefs.contextIsolation&&prefs.webSecurity&&!prefs.devTools&&!prefs.nodeIntegration);
 assert.ok(!prefs.partition.startsWith('persist:'));
 assert.equal(save.win.popups().action,'deny');
 save.win.filter({url:'https://example.invalid/'},({cancel})=>assert.equal(cancel,true));
 assert.deepEqual(await openPrivateEntry(save.opts),{status:'busy'});
 save.send('save',password,{sender:{}});
 save.send('save',password,{senderFrame:{}});
 assert.equal(vault.listPrivateEntries().length,0);
 save.send('save',password);
 assert.deepEqual(await save.result,{status:'saved'});
 assert.equal(save.ipcMain.listenerCount('private-entry-action'),0);
 const view=await modal(t,vault),{id}=view.sent[0][1][0];
 assert.notEqual(prefs.partition,view.win.options.webPreferences.partition);
 assert.ok(!JSON.stringify(view.sent).includes(password.value));
 const req={id,seq:1};
 view.send('reveal',req,{sender:{}});
 view.send('reveal',req,{senderFrame:{}});
 view.send('reveal',{id:'mcp_service',seq:1});
 view.win.focus=false;view.send('reveal',req);view.win.focus=true;
 const url=view.win.url;view.win.url='about:blank';view.send('reveal',req);view.win.url=url;
 assert.equal(view.responses.length,0);
 view.send('reveal',req);
 assert.deepEqual(view.responses,[['private-entry-show',1,password.value]]);
 view.send('forget',req,{sender:{}});
 assert.equal(vault.listPrivateEntries().length,1);
 view.send('forget',req);
 assert.deepEqual(await view.result,{status:'removed'});
 assert.equal(vault.listPrivateEntries().length,0);
});
test('modal cancellation, renderer failure and unavailable OS key leave the vault unchanged',async t=>{
 const {vault,safeStorage}=create(t);
 const closed=await modal(t,vault);closed.send('close');
 assert.deepEqual(await closed.result,{status:'cancelled'});
 const failed=await modal(t,vault);failed.win.webContents.emit('render-process-gone');
 assert.deepEqual(await failed.result,{status:'unavailable'});
 assert.equal(failed.ipcMain.listenerCount('private-entry-action'),0);
 assert.equal(vault.listPrivateEntries().length,0);
 safeStorage.isEncryptionAvailable=()=>false;
 const denied=await modal(t,vault);
 assert.equal(denied.win,undefined);
 assert.deepEqual(await denied.result,{status:'unavailable'});
});
