'use strict';
const path=require('node:path'),{randomUUID}=require('node:crypto');
const {pathToFileURL}=require('node:url');
let pending=false;
function editProfile({parent,profile,ipcMain,BrowserWindow}){
 if(pending)throw Error('The profile editor is already open.');
 const file=path.join(__dirname,'profile.html'),url=pathToFileURL(file).href;
 const win=new BrowserWindow({parent,modal:true,show:false,width:544,height:644,minWidth:430,minHeight:510,
  title:'Your profile',autoHideMenuBar:true,backgroundColor:'#0b1115',
  webPreferences:{partition:'profile-'+randomUUID(),preload:path.join(__dirname,'profile-preload.js'),
   contextIsolation:true,sandbox:true,nodeIntegration:false,devTools:false,spellcheck:false,webSecurity:true}});
 const wc=win.webContents;
 pending=true;
 win.setMenu(null);
 win.setContentProtection?.(true);
 wc.setWindowOpenHandler(()=>({action:'deny'}));
 wc.on('will-navigate',e=>e.preventDefault());
 wc.on('will-attach-webview',e=>e.preventDefault());
 wc.session.setPermissionRequestHandler((_w,_p,done)=>done(false));
 wc.session.setPermissionCheckHandler(()=>false);
 return new Promise(resolve=>{
  let done=false;
  function finish(){
   if(done)return;
   done=true;pending=false;clearTimeout(timer);
   ipcMain.removeListener('profile-change',apply);
   if(!win.isDestroyed())win.destroy();
   resolve(profile.summary());
  }
  function apply(e,op,data){
   if(done||wc.isDestroyed()||e.sender!==wc||e.senderFrame!==wc.mainFrame||wc.getURL()!==url)return;
   try{
    if(op==='cancel')return finish();
    if(op==='save')profile.save(data);
    else if(op==='remove')profile.remove();
    else return;
    finish();
   }catch{wc.send('profile-error');}
  }
  const timer=setTimeout(finish,300000);
  ipcMain.on('profile-change',apply);
  win.once('closed',finish);
  wc.once('render-process-gone',finish);
  win.loadFile(file).then(()=>{
   if(done||wc.getURL()!==url)return finish();
   const p=profile.read();
   wc.send('profile-fill',p);win.show();
  }).catch(finish);
 });
}
module.exports={editProfile};