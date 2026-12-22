'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'),{EventEmitter}=require('node:events'),vm=require('node:vm');
const {capturePrivatePreview}=require('../private-tab-preview');
function setup(){
 const tab=new EventEmitter(),log=[];
 const picture={isEmpty:()=>false,getSize:()=>({width:3200,height:1600}),
  resize:opts=>{log.push(opts);return picture},toJPEG:quality=>{log.push(quality);return Buffer.from('fixture')}};
 Object.assign(tab,{id:41,isDestroyed:()=>false,isLoadingMainFrame:()=>false,mainFrame:{url:'https://vendor.example/checkout?reference=private-marker'},
  getURL:()=>tab.mainFrame.url,capturePage:async()=>{log.push('captured');return picture}});
 return {wc:tab,picture,log,valid:()=>true};
}
test('local snapshot captures only visible tab, bounds output and releases listeners',async()=>{
 const f=setup();
 const result=await capturePrivatePreview(f);
 assert.equal(result,'data:image/jpeg;base64,'+Buffer.from('fixture').toString('base64'));
 assert.deepEqual(f.log,['captured',{width:1600,height:800,quality:'good'},84]);
 assert.equal(f.wc.eventNames().length,0);
});
test('snapshot rejects stale, insecure, loading, locked or invalid sources without retaining raw errors',async()=>{
 for(const change of [
  f=>{f.wc.mainFrame.url='http://shop.example'},
  f=>{f.wc.mainFrame.url='https://account:user@shop.example'},
  f=>{f.wc.mainFrame=null},
  f=>{f.wc.isDestroyed=()=>true},
  f=>{f.wc.isLoadingMainFrame=()=>true},
  f=>{f.valid=()=>false},
  f=>{f.valid=async()=>true},
  f=>{f.picture.isEmpty=()=>true},
  f=>{f.picture.toJPEG=()=>Buffer.alloc(1500001)},
  f=>{f.picture.toJPEG=()=>{throw Error('private-marker')}},
  f=>{f.wc.capturePage=async()=>{throw Error('private-marker')}}
 ]){
  const f=setup();change(f);
  await assert.rejects(capturePrivatePreview(f),err=>/Snapshot unavailable/.test(err.message)&&!/private-marker/.test(err.message));
  assert.deepEqual(f.wc.eventNames(),[]);
 }
});
test('an in-flight capture cannot be repeated or survive a reload, switch, or navigation away and back',async()=>{
 for(const change of [
  f=>{f.active=false},
  f=>f.wc.emit('did-start-navigation',{}, {isMainFrame:true}),
  f=>f.wc.emit('did-navigate-in-page',{},'https://shop.example',true),
  f=>f.wc.emit('did-navigate'),
  f=>f.wc.emit('destroyed'),
  f=>f.wc.emit('render-process-gone'),
  f=>{f.wc.mainFrame={...f.wc.mainFrame}},
  f=>{f.wc.mainFrame.url='https://other.example/'}
 ]){
  const f=setup();let done;f.active=true;f.valid=()=>f.active;
  f.wc.capturePage=()=>new Promise(resolve=>done=resolve);
  const pending=capturePrivatePreview(f);await assert.rejects(capturePrivatePreview(f));
  assert.ok(f.wc.listenerCount('did-navigate'));change(f);done(f.picture);
  await assert.rejects(pending);assert.deepEqual(f.log,[]);assert.deepEqual(f.wc.eventNames(),[]);
 }
});
test('the desktop IPC rechecks sender, chat, tab and panel identity before releasing pixels',async()=>{
 const main=readFileSync(require.resolve('../main.js'),'utf8');
 const s=main.indexOf("ipcMain.handle('private-tab-preview'"),end=main.indexOf('\n});',s);
 assert.ok(s>=0&&end>s);
 const f=setup(),page={id:'safe',frame:f.wc.mainFrame,url:f.wc.getURL(),requested:true};
 let call;
 const ctx={ipcMain:{handle:(_,cb)=>{call=cb}},activeChatId:'one',
  trusted:e=>{if(e!==1)throw Error('untrusted')},
  checkoutWallet:{tab:()=>f.wc,page:()=>page},
  require:p=>{assert.equal(p,'./private-tab-preview');return {capturePrivatePreview}}};
 vm.runInNewContext(main.slice(s,end+4),ctx);
 await assert.rejects(call(0,'safe'));await assert.rejects(call(1,'stale'));
 page.requested=false;await assert.rejects(call(1,'safe'));page.requested=true;
 assert.deepEqual(f.log,[]);
 const capture=call(1,'safe');ctx.activeChatId='two';await assert.rejects(capture);
 assert.deepEqual(f.log,['captured']);
 const valid=await call(1,'safe');assert.match(valid,/^data:image\/jpeg;base64,/);
});
