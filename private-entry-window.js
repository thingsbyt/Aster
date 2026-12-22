'use strict';
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {pathToFileURL}=require('node:url');

// Chat may ask to open the modal. It supplies no values, labels, destinations
// or actions. Only a result code ever returns to the requesting window.
let pending=false;
async function openPrivateEntry({parent,ipcMain,BrowserWindow,secretVault}){
 if(pending)return {status:'busy'};
 if(!parent||parent.isDestroyed())return {status:'unavailable'};
 const file=path.join(__dirname,'private-entry.html'),url=pathToFileURL(file).href;
 const allowed=new Set([url,...['profile.css','private-entry.css'].map(f=>pathToFileURL(path.join(__dirname,f)).href)]);
 let entries,win;
 try{
  entries=secretVault.listPrivateEntries();
  win=new BrowserWindow({parent,modal:true,show:false,width:570,height:726,minWidth:440,minHeight:530,
   title:'Aster / Private entries',autoHideMenuBar:true,backgroundColor:'#0b1115',
   webPreferences:{partition:'private-entry-'+randomUUID(),preload:path.join(__dirname,'private-entry-preload.js'),
    contextIsolation:true,sandbox:true,nodeIntegration:false,devTools:false,spellcheck:false,webSecurity:true}});
 }catch{return {status:'unavailable'}}
 pending=true;
 const wc=win.webContents;
 return new Promise(resolve=>{
  let ready=false,done=false;
  function finish(status='cancelled'){
   if(done)return;
   done=true;pending=false;clearTimeout(timer);
   ipcMain.removeListener('private-entry-action',apply);
   if(!win.isDestroyed())win.destroy();
   resolve({status});
  }
  function apply(event,op,data){
   if(done||!ready||wc.isDestroyed()||event.sender!==wc||event.senderFrame!==wc.mainFrame||
     wc.getURL()!==url||!win.isFocused())return;
   try{
    if(op==='close')return finish();
    if(op==='save'){
     secretVault.savePrivateEntry(data);
     return finish('saved');
    }
    if(!entries.some(e=>e.id===data?.id))return;
    if(op==='forget'){
     secretVault.forgetPrivateEntry(data.id);
     return finish('removed');
    }
    if(op==='reveal'&&Number.isSafeInteger(data.seq)){
     const {value}=secretVault._privateEntry(data.id);
     if(win.isFocused()&&wc.getURL()===url)event.reply('private-entry-show',data.seq,value);
    }
   }catch{if(!wc.isDestroyed())wc.send('private-entry-error')}
  }
  const timer=setTimeout(()=>finish(),180000);
  try{
   win.setMenu(null);
   win.setContentProtection?.(true);
   wc.setWindowOpenHandler(()=>({action:'deny'}));
   wc.on('will-navigate',e=>e.preventDefault());
   wc.on('will-attach-webview',e=>e.preventDefault());
   wc.session.setPermissionRequestHandler((_w,_p,done)=>done(false));
   wc.session.setPermissionCheckHandler(()=>false);
   wc.session.on('will-download',e=>e.preventDefault());
   wc.session.webRequest.onBeforeRequest((request,cb)=>cb({cancel:!allowed.has(request.url)}));
   ipcMain.on('private-entry-action',apply);
   win.once('closed',()=>finish());
   wc.once('render-process-gone',()=>finish('unavailable'));
   win.loadFile(file).then(()=>{
    if(done||wc.getURL()!==url||parent.isDestroyed())return finish();
    ready=true;
    wc.send('private-entry-list',entries);
    win.show();
   }).catch(()=>finish('unavailable'));
  }catch{finish('unavailable')}
 });
}
module.exports={openPrivateEntry};
