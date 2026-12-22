'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {pathToFileURL}=require('node:url');
const {state}=require('../transfer-profiles');
const {transfer,prompt}=require('../transfer-window');
const {PipHabitat}=require('../unit-pip-habitat');
const {ChatStore}=require('../chat-store');
const {database}=require('../private-record');
const pass='A portable test phrase';
async function setup(t){
 const tmp=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'aster-transfer-dialog-'));
 t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
 const home=path.join(tmp,'profile'),file=path.join(tmp,'backup.aster');
 await fs.mkdir(home);
 const profiles=state(home),habitat=await new PipHabitat(home).load();
 const storage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'gnome_libsecret',
  encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
 const log=[];
 const app={relaunch(){log.push('relaunch');},quit(){log.push('quit');}};
 const dialog={showSaveDialog:async()=>({filePath:file}),showOpenDialog:async()=>({filePaths:[file]}),
  showMessageBox:async(_,d)=>{log.push(d);return {response:1};}};
 return {home,blocked:[home],file,storage,log,profiles,habitat,app,dialog,ask:async()=>pass,check:async()=>{}};
}
test('native requests require opt-in before a restart and support coming back',async t=>{
 const ctx=await setup(t);
 assert.equal((await transfer({...ctx,action:'export'})).ok,true);
 assert.deepEqual(await fs.readdir(ctx.home),[]);
 const bytes=await fs.readFile(ctx.file);
 assert.ok(!bytes.includes(Buffer.from(ctx.habitat.passport.thing_id)));
 assert.match((await transfer({...ctx,action:'export'})).message,/already exists/);
 assert.deepEqual(await fs.readFile(ctx.file),bytes);
 const original={...ctx,action:'import'};
 const result=await transfer({...original,ask:async()=>'Incorrect test words'});
 assert.match(result.message,/passphrase/);
 assert.equal(ctx.log.length,0);
 assert.ok((await transfer({...original,dialog:{...ctx.dialog,showMessageBox:async()=>({response:0})}})).cancelled);
 assert.deepEqual(await fs.readdir(ctx.home),[]);
 assert.ok((await transfer(original)).ok);
 assert.match(ctx.log[0].detail,/Pip identity/);
 assert.equal(ctx.log[0].defaultId,0);
 assert.deepEqual(ctx.log.slice(1),['relaunch','quit']);
 const next=state(ctx.home);
 assert.equal((await new PipHabitat(next.dir).load()).passport.thing_id,ctx.habitat.passport.thing_id);
 next.confirm();
 assert.ok((await transfer({...ctx,profiles:next,action:'back'})).ok);
 const old=state(ctx.home);
 assert.equal(old.id,'original');old.confirm();assert.ok(old.canSwitchBack);
});
test('cancel, busy, unsaved drafts, bad paths, unavailable restart and damaged data never replace the current profile',async t=>{
 const ctx=await setup(t),opts={...ctx,action:'export'};
 assert.ok((await transfer({...opts,ask:async()=>null})).cancelled);
 assert.equal((await transfer({...opts,action:'arbitrary'})).ok,false);
 assert.equal((await transfer({...opts,dialog:{showSaveDialog:async()=>({filePath:path.join(ctx.home,'never')})}})).ok,false);
 assert.deepEqual(await fs.readdir(ctx.home),[]);
 for(const code of ['ASTER_BUSY','ASTER_DRAFT']){
  const check=async()=>{throw Object.assign(Error(pass),{code});};
  const denied=await transfer({...opts,check});
  assert.ok(!denied.ok&&!JSON.stringify(denied).includes(pass));
 }
 assert.ok((await transfer(opts)).ok);
 const restored={...ctx,action:'import'};
 assert.ok(!(await transfer({...restored,app:{relaunch(){throw Error(pass);}}})).ok);
 assert.equal(state(ctx.home).id,'original');
 assert.deepEqual(await fs.readdir(path.join(ctx.home,'transfers')),[]);
 const bytes=await fs.readFile(ctx.file);bytes[bytes.length-1]^=1;await fs.writeFile(ctx.file,bytes);
 assert.match((await transfer(restored)).message,/verified/);
 assert.equal(state(ctx.home).id,'original');
});
test('omitting sensitive chats requires a separate prompt and never changes the original',async t=>{
 const ctx=await setup(t),opts={...ctx,action:'export'};
 const chats=await new ChatStore(ctx.home,database(ctx.storage,'chats')).load();
 await chats.append(chats.data.activeId,'user','I saved a note in /home/sample/notes.md');
 const before=await fs.readFile(path.join(ctx.home,'fieldwork-chats.json'));
 assert.ok((await transfer({...opts,dialog:{...ctx.dialog,showMessageBox:async(_,d)=>{
  assert.match(d.message,/1 chat/);assert.doesNotMatch(d.detail,/sample/);
  return {response:0};
 }}})).cancelled);
 await assert.rejects(fs.stat(ctx.file),{code:'ENOENT'});
 assert.ok((await transfer(opts)).ok);
 assert.equal(ctx.log.length,1);
 assert.deepEqual(await fs.readFile(path.join(ctx.home,'fieldwork-chats.json')),before);
});
test('passphrase submission is restricted to the local modal main frame, then the listener is removed',async()=>{
 const ipcMain=new EventEmitter();
 let win;
 class FakeWindow extends EventEmitter{
  constructor(opts){
   super();win=this;this.opts=opts;
   this.webContents=Object.assign(new EventEmitter(),{
    mainFrame:{},session:{setPermissionCheckHandler(){},setPermissionRequestHandler(){}},
    getURL:()=>this.url,isDestroyed:()=>!!this.dead,setWindowOpenHandler(){},send(){}});
  }
  setMenu(){}setContentProtection(){}show(){}
  isDestroyed(){return !!this.dead;}destroy(){this.dead=true;this.emit('closed');}
  async loadFile(file){this.url=pathToFileURL(file).href;}
 }
 const p=prompt({ipcMain,BrowserWindow:FakeWindow,action:'import'});
 const wc=win.webContents,request={sender:wc,senderFrame:wc.mainFrame};
 assert.equal(win.opts.webPreferences.sandbox,true);
 ipcMain.emit('transfer-submit',{...request,sender:{}},pass);
 ipcMain.emit('transfer-submit',{...request,senderFrame:{}},pass);
 const local=win.url;win.url='https://example.invalid/';
 ipcMain.emit('transfer-submit',request,pass);win.url=local;
 ipcMain.emit('transfer-submit',request,'short');
 assert.ok(!win.dead);
 ipcMain.emit('transfer-submit',request,pass);
 assert.equal(await p,pass);assert.ok(win.dead);
 assert.equal(ipcMain.listenerCount('transfer-submit'),0);
});
