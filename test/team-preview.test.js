'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {EventEmitter}=require('node:events');
const {verifyHtml}=require('../team-preview');
function fixture({fail=false,hang=false}={}){
  const partition=new EventEmitter(),wc=new EventEmitter(),data={};
  const register=(key)=>f=>data[key]=f;
  Object.assign(partition,{setPermissionCheckHandler:register('permissionCheck'),setPermissionRequestHandler:register('permissionRequest'),
    setDevicePermissionHandler:register('devicePermission'),setDisplayMediaRequestHandler:register('displayRequest'),
    webRequest:{onBeforeRequest(cb){if(cb)data.before=cb;else data.unregistered=true}},
    protocol:{handle(protocol,fn){data.protocol=protocol;data.serve=fn},unhandle(){data.unhandled=true}}});
  Object.assign(wc,{setAudioMuted:register('muted'),setWindowOpenHandler:register('popup'),
    async executeJavaScriptInIsolatedWorld(id,scripts){data.world=id;data.script=scripts[0].code;return [5,0,0,0,0]},
    async loadURL(url){
      data.url=url;
      if(fail)throw Error('sensitive details');
      if(hang)await new Promise(()=>{});
    },
    async capturePage(){
      const c=Buffer.alloc(4*12*12,255);
      for(let i=0;i<8;i++)c[i*8]=0;
      return {isEmpty:()=>false,resize:()=>({getSize:()=>({width:12,height:12}),toBitmap:()=>c,toJPEG:()=>Buffer.from('host capture')})};
    }});
  class BrowserWindow{
    constructor(options){data.opts=options;this.webContents=wc}
    isDestroyed(){return !!data.destroyed}
    destroy(){data.destroyed=true}
  }
  const electron={BrowserWindow,session:{fromPartition(name){data.partition=name;return partition}}};
  const script=fs.readFileSync(path.resolve(__dirname,'../team-preview.js'),'utf8');
  const out={exports:{}};
  vm.runInNewContext(script,{module:out,Buffer,Response,AbortController,setTimeout,clearTimeout,
    require:name=>name==='electron'?electron:name==='./preview'?require('../preview'):require(name)});
  return {run:out.exports.verifyHtml,data,wc,partition};
}
test('rejects empty and oversized candidates without opening a browser', async()=>{
  const noStart={newContext(){throw Error('unexpected context')}};
  for(const h of [null,' ','z'.repeat(4*1024*1024+1)]){
    const r=await verifyHtml(h,{browser:noStart});assert.equal(r.ok,false);assert.match(r.summary,/oversized/);
    assert.deepEqual(r.images,[]);
  }
  const abort=new AbortController();abort.abort();
  await assert.rejects(verifyHtml('<p>Hi</p>',{browser:noStart,signal:abort.signal}),{name:'AbortError'});
});
test('offscreen player denies external requests and permissions and returns only raster data and counts',async()=>{
  const {run,data:d,partition}=fixture();
  const r=await run('<p>hello</p>');
  assert.equal(r.ok,true);assert.equal(r.images.length,1);assert.match(r.images[0],/^data:image\/jpeg;base64,/);
  assert.equal(r.diagnostics.textChars,5);assert.equal(r.diagnostics.changedPercent,0);
  assert.ok(d.world>0);assert.doesNotMatch(d.script,/hello/);
  assert.ok(d.unregistered&&d.unhandled&&d.destroyed);
  assert.ok(d.partition&&!d.partition.startsWith('persist:'));
  assert.ok(d.opts.show===false&&d.opts.webPreferences.offscreen&&d.opts.webPreferences.sandbox);
  assert.ok(d.opts.webPreferences.contextIsolation&&d.opts.webPreferences.webSecurity);
  assert.equal(d.opts.webPreferences.session,partition);assert.equal(d.opts.webPreferences.preload,undefined);
  for(const k of ['nodeIntegration','nodeIntegrationInSubFrames','nodeIntegrationInWorker','webviewTag','devTools'])assert.equal(d.opts.webPreferences[k],false);
  assert.equal(d.permissionCheck(),false);assert.equal(d.devicePermission(),false);
  assert.equal(d.popup().action,'deny');d.permissionRequest({},'camera',v=>assert.equal(v,false));
  let denied=false;partition.emit('will-download',{preventDefault(){denied=true}});assert.ok(denied);
  const allowed=(url,resourceType,method='GET')=>{let v;d.before({url,resourceType,method},x=>v=!x.cancel);return v};
  assert.ok(!allowed(d.url,'xhr'));assert.ok(!allowed(d.url,'mainFrame','POST'));
  assert.ok(allowed(d.url,'mainFrame'));assert.ok(!allowed(d.url,'mainFrame'));
  assert.ok(allowed('data:image/png;base64,A','image'));
  for(const u of ['file:///C:/private.txt','https://example.invalid/','http://localhost:8081/','blob:a','data:text/javascript,'])assert.ok(!allowed(u,'script'));
  const response=d.serve({url:d.url,method:'GET'});assert.equal(response.status,200);
  assert.equal(await response.text(),'<p>hello</p>');
  const csp=response.headers.get('Content-Security-Policy');
  for(const directive of ["default-src 'none'","connect-src 'none'","frame-src 'none'","worker-src 'none'","sandbox allow-scripts;"])assert.ok(csp.includes(directive));
  assert.doesNotMatch(csp,/allow-same-origin|unsafe-eval/);
  assert.equal(d.serve({url:d.url+'foo',method:'GET'}).status,404);
});
test('a failed render and an interrupted render both destroy their offscreen windows',async()=>{
  const broken=fixture({fail:true}),failed=await broken.run('<p>hello</p>');
  assert.equal(failed.ok,false);assert.doesNotMatch(failed.summary,/sensitive/);assert.ok(broken.data.destroyed);
  const stuck=fixture({hang:true}),timeout=await stuck.run('<p>hello</p>',{timeoutMs:120});
  assert.equal(timeout.ok,false);assert.match(timeout.summary,/timed out/);assert.ok(stuck.data.destroyed&&stuck.data.unhandled&&stuck.data.unregistered);
  const stopped=fixture({hang:true}),controller=new AbortController(),task=stopped.run('<p>hello</p>',{signal:controller.signal});
  await new Promise(resolve=>setImmediate(resolve));controller.abort();
  await assert.rejects(task,{name:'AbortError'});assert.ok(stopped.data.destroyed);
});
test('script diagnostics do not copy page-controlled console text into the host result',async()=>{
  const {run,wc}=fixture(),task=run('<p>hello</p>');
  await new Promise(resolve=>setImmediate(resolve));
  wc.emit('console-message',{level:'error',message:'ReferenceError: PRIVATE_TEST_VALUE',lineNumber:19});
  const r=await task;assert.equal(r.ok,false);assert.match(r.summary,/ReferenceError at line 19/);
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE_TEST_VALUE/);
});
