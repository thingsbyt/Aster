'use strict';

// This is an offline player. Games never get Aster's preload, browser session,
// model, or any IPC capability. Only the local player can request its assets.
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const partition='persist:aster-desktop-arcade-v1';
const asset=name=>pathToFileURL(path.join(__dirname,name)).href;
const page=asset('pip-arcade.html');
const scripts=new Set(['pip-arcade.js','game-controls.js','game-senses.js',
  'pip-core.js','pip-play.js','game-coach.js','game-contract.js','game-sample.js',
  'pip-game-prompt.js','game-wiring.js'].map(asset));
const style=asset('pip-arcade.css');
function allowResource({url,resourceType,frame}){
  if(resourceType==='mainFrame')return url===page;
  if(resourceType==='subFrame')return url==='about:srcdoc'||url==='about:blank';
  // Data images/audio are embedded in single-file games, never fetched.
  if(url.startsWith('data:'))return ['image','media','font'].includes(resourceType);
  if(!frame||frame.parent!==null||frame.url!==page)return false;
  return resourceType==='stylesheet'&&url===style||resourceType==='script'&&scripts.has(url);
}
const installed=new WeakSet();
function secureSession(s){
  if(installed.has(s))return;
  s.setPermissionRequestHandler((_wc,_name,answer)=>answer(false));
  s.setPermissionCheckHandler(()=>false);
  s.setDevicePermissionHandler(()=>false);
  s.setDisplayMediaRequestHandler((_request,answer)=>answer({}));
  s.on('will-download',event=>event.preventDefault());
  s.webRequest.onBeforeRequest((details,answer)=>{
    let allowed=false;
    try{allowed=allowResource(details)}catch{} // A frame may already be detached.
    answer({cancel:!allowed});
  });
  installed.add(s);
}
let player,opening;
async function openArcade({icon,show=true}={}){
  if(opening)return opening;
  if(player&&!player.isDestroyed()){
    if(show){if(player.isMinimized())player.restore();player.show();player.focus()}
    return player;
  }
  const {session,BrowserWindow}=require('electron');
  secureSession(session.fromPartition(partition));
  const win=new BrowserWindow({
    show:false,icon,title:'Pip Arcade',width:1360,height:860,minWidth:880,minHeight:610,
    autoHideMenuBar:true,backgroundColor:'#0b1018',
    webPreferences:{partition,sandbox:true,contextIsolation:true,nodeIntegration:false,
      nodeIntegrationInWorker:false,nodeIntegrationInSubFrames:false,webviewTag:false,
      webSecurity:true,devTools:false,disableDialogs:true,spellcheck:false,
      navigateOnDragDrop:false,allowRunningInsecureContent:false}
  });
  player=win;
  win.removeMenu();
  const wc=win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',event=>event.preventDefault());
  wc.on('will-frame-navigate',event=>{
    if(event.isMainFrame||!['about:blank','about:srcdoc'].includes(event.url))event.preventDefault();
  });
  wc.on('will-attach-webview',event=>event.preventDefault());
  wc.on('will-prevent-unload',event=>event.preventDefault());
  win.once('closed',()=>{if(player===win)player=null});
  opening=win.loadURL(page).then(()=>{
    if(show&&!win.isDestroyed())win.show();
    return win;
  }).catch(err=>{
    if(!win.isDestroyed())win.destroy();
    throw err;
  }).finally(()=>{opening=null});
  return opening;
}
// A dedicated process keeps the player available if the workspace closes and
// allows this shortcut to coexist with older Aster installations. No paths or
// switches from an imported game ever reach the launch command.
function launchArcade(){
  const {app}=require('electron');
  const args=app.isPackaged?[]:[app.getAppPath()];
  args.push('--pip-arcade');
  return new Promise((resolve,reject)=>{
    const player=require('node:child_process').spawn(process.execPath,args,{
      detached:true,stdio:'ignore'
    });
    player.once('error',reject);
    player.once('spawn',()=>{player.unref();resolve(true)});
  });
}
function standalone(){
  const {app,dialog,Menu}=require('electron');
  require('./desktop-platform').configureProfile(app,'arcade');
  if(!app.requestSingleInstanceLock()){app.quit();return}
  const show=()=>app.whenReady().then(()=>{
    Menu.setApplicationMenu(null);
    return openArcade({icon:require('./lumen-brand').resolveLumenIconPath(__dirname)});
  }).catch(()=>{
    dialog.showErrorBox('Pip Arcade could not start','Check that the player files are in the Aster installation.');
    app.quit();
  });
  app.on('second-instance',show);
  app.on('activate',show);
  app.on('window-all-closed',()=>app.quit());
  show();
}
module.exports={openArcade,allowResource,secureSession,partition,page,launchArcade,standalone};
