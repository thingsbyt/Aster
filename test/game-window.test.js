'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {allowResource,secureSession,page,partition}=require('../game-window');

test('Pip Arcade allows only the player and its bundled resources in the correct frame',()=>{
  const frame={url:page,parent:null},guest={url:'about:srcdoc',parent:frame};
  const request=(name,type,origin=frame)=>allowResource({url:new URL(name,page).href,resourceType:type,frame:origin});
  assert.ok(request('pip-arcade.html','mainFrame'));
  assert.ok(request('pip-core.js','script'));
  assert.ok(request('pip-arcade.css','stylesheet'));
  const hostHTML=fs.readFileSync(path.join(__dirname,'..','pip-arcade.html'),'utf8');
  for(const [,tag,src] of hostHTML.matchAll(/<(script|link)\b[^>]*? (?:src|href)="([^"]+)"/g)){
    assert.ok(request(src,tag==='script'?'script':'stylesheet'),src+' must be on the player allowlist');
  }
  assert.ok(request('about:srcdoc','subFrame'));
  assert.ok(request('data:image/png;base64,AA==','image',guest));
  for(const [url,type] of [
    ['main.js','script'],['pip-core.js','xhr'],['pip-core.js?foo','script'],
    ['pip-arcade.html','subFrame'],['pip-arcade.css','script'],['data:text/javascript,','script'],
    ['https://example.org','subFrame'],['https://example.org','image'],
    ['http://127.0.0.1:8081/v1/models','xhr'],['file:///etc/passwd','xhr'],
    ['https://example.org/pip-arcade.html','mainFrame'],['ws://example.org','webSocket']
  ])assert.equal(request(url,type),false,url);
  assert.equal(request('pip-arcade.js','script',guest),false);
  assert.equal(request('pip-arcade.js','script',null),false);
  assert.equal(request('pip-core.js','script',{url:page,parent:frame}),false);
});
test('Pip Arcade denies permission requests and downloads on its own session',()=>{
  let installed=0;
  const s={
    setPermissionRequestHandler(f){this.request=f},setPermissionCheckHandler(f){this.check=f},
    setDevicePermissionHandler(f){this.device=f},setDisplayMediaRequestHandler(f){this.display=f},
    on(k,f){this[k]=f},webRequest:{onBeforeRequest(f){installed++;this.hook=f}}
  };
  secureSession(s);secureSession(s);
  assert.equal(partition,'persist:aster-desktop-arcade-v1');
  assert.equal(installed,1);
  assert.equal(s.check(),false);
  assert.equal(s.device(),false);
  let allowed;s.request({},'media',v=>allowed=v);assert.equal(allowed,false);
  s.display({},v=>allowed=v);assert.deepEqual(allowed,{});
  s['will-download']({preventDefault(){allowed=false}});assert.equal(allowed,false);
  s.webRequest.hook({get frame(){throw Error('gone')}},v=>allowed=v);
  assert.deepEqual(allowed,{cancel:true});
});
test('Pip Arcade sidebar button opens only the fixed player entry point',()=>{
  const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
  assert.match(read('index.html'),/id="aster-arcade"/);
  assert.match(read('renderer.js'),/aster-arcade'\)\.onclick=.*fieldwork\.openPipArcade\(\)/);
  assert.match(read('preload.js'),/openPipArcade: \(\) => ipcRenderer\.invoke\('pip-arcade-open'\)/);
  assert.match(read('main.js'),/ipcMain\.handle\('pip-arcade-open',e=>\{trusted\(e\);return require\('\.\/game-window'\)\.launchArcade\(\)/);
});

test('Pip Arcade uses one window and denies network, popups, and subframe escapes',async()=>{
  const {EventEmitter}=require('node:events');
  const modulePath=require.resolve('../game-window');
  const factory=require('node:vm').runInThisContext(require('node:module').wrap(fs.readFileSync(modulePath,'utf8')));
  const mod={exports:{}};
  let count=0,loaded;
  const session={
    setPermissionRequestHandler(){},setPermissionCheckHandler(){},
    setDevicePermissionHandler(){},setDisplayMediaRequestHandler(){},
    on(){},webRequest:{onBeforeRequest(){}}
  };
  class Window extends EventEmitter{
    constructor(options){
      super();count++;this.options=options;
      this.webContents=Object.assign(new EventEmitter(),{setWindowOpenHandler(fn){this.tryPopup=fn}});
    }
    removeMenu(){}
    show(){this.shown=true}
    focus(){this.focused=true}
    isMinimized(){return false}
    isDestroyed(){return false}
    async loadURL(url){loaded=url}
  }
  const electron={BrowserWindow:Window,session:{fromPartition(name){assert.equal(partition,name);return session}}};
  factory(mod.exports,key=>key==='electron'?electron:require(key),mod,modulePath,path.dirname(modulePath));
  const {openArcade}=mod.exports;
  const [win,again]=await Promise.all([openArcade(),openArcade()]);
  assert.equal(win,again);
  assert.equal(count,1);
  assert.equal(loaded,page);
  assert.ok(win.shown);
  const prefs=win.options.webPreferences;
  assert.ok(prefs.sandbox&&prefs.contextIsolation&&prefs.webSecurity&&!prefs.preload&&!prefs.nodeIntegration);
  assert.equal(win.webContents.tryPopup().action,'deny');
  function blocked(name,url,isMainFrame=false){
    let stopped=false;
    win.webContents.emit(name,{url,isMainFrame,preventDefault(){stopped=true}});
    return stopped;
  }
  assert.equal(blocked('will-frame-navigate','about:srcdoc'),false);
  assert.equal(blocked('will-frame-navigate','about:srcdoc',true),true);
  assert.equal(blocked('will-frame-navigate','https://example.org'),true);
  assert.equal(blocked('will-frame-navigate','file:///local.html'),true);
  assert.equal(blocked('will-navigate','https://example.org',true),true);
  assert.equal(blocked('will-attach-webview'),true);
  assert.equal(await openArcade(),win);assert.ok(win.focused);
  win.emit('closed');
  assert.notEqual(await openArcade(),win);assert.equal(count,2);
});
