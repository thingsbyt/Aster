'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {randomUUID}=require('node:crypto');
const archive=require('./transfer-archive');
const {snapshot,validate}=require('./transfer-profiles');
const cancelled={ok:false,cancelled:true};
const failure=message=>({ok:false,message});
const filters=[{name:'Encrypted Aster profile',extensions:['aster']}];

// Password entry belongs to a separate local window with no desktop bridge.
// Never return the passphrase or the profile payload to the main renderer.
function prompt({parent,BrowserWindow,ipcMain,action}){
 const file=path.join(__dirname,'transfer.html');
 const window=new BrowserWindow({parent,modal:true,show:false,width:520,height:565,
  minWidth:410,minHeight:420,autoHideMenuBar:true,backgroundColor:'#0b1115',
  webPreferences:{partition:'transfer-'+randomUUID(),preload:path.join(__dirname,'transfer-preload.js'),
   contextIsolation:true,sandbox:true,nodeIntegration:false,devTools:false,spellcheck:false,webSecurity:true}});
 const wc=window.webContents;
 window.setMenu(null);window.setContentProtection(true);
 wc.session.setPermissionCheckHandler(()=>false);
 wc.session.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false));
 wc.setWindowOpenHandler(()=>({action:'deny'}));
 for(const name of ['will-navigate','will-attach-webview','will-redirect'])wc.on(name,e=>e.preventDefault());
 return new Promise(resolve=>{
  let done=false;
  function finish(value){
   if(done)return;
   done=true;
   clearTimeout(timer);
   ipcMain.removeListener('transfer-submit',submit);
   if(!window.isDestroyed())window.destroy();
   resolve(value);
  }
  function submit(e,value){
   if(e.sender!==wc||wc.isDestroyed()||e.senderFrame!==wc.mainFrame||wc.getURL()!==pathToFileURL(file).href)return;
   if(value===null||archive.passwordOK(value))finish(value);
  }
  const timer=setTimeout(()=>finish(null),5*60*1000);
  ipcMain.on('transfer-submit',submit);
  window.once('closed',()=>finish(null));
  wc.once('render-process-gone',()=>finish(null));
  window.loadFile(file).then(()=>{
   if(!done){window.show();wc.send('transfer-mode',action);}
  }).catch(()=>finish(null));
 });
}
function preview(data){
 const {memory,chats,wiki,library}=data.content;
 const groups=Object.keys(data.learning['defender-journal.json']?.groups||{}).length;
 return [
  'Aster '+data.build+'  /  '+new Date(data.created).toLocaleString(),
  memory.memories.length+' saved memories, '+chats.chats.length+' chats, '+memory.skills.length+' custom skills',
  wiki.pages.length+' wiki pages, '+library.entries.length+' Library entries',
  'Pip identity and learning included. '+groups+' journal groups.'
 ].join('\n');
}
async function outsideFolders(file,blocked){
 const dir=await fs.realpath(path.dirname(file));
 for(const location of blocked){
  const relative=path.relative(await fs.realpath(location),dir);
  if(!relative||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)))return false;
 }
 return true;
}
async function transfer(options){
 const {action,parent,dialog,profiles,storage,habitat,app,check,blocked=[],ask=prompt}=options;
 if(!['export','import','back'].includes(action)||profiles.switching||profiles.opening)return failure('Profile transfer is unavailable right now.');
 const approve=async(message,detail,button)=>(await dialog.showMessageBox(parent,{
  type:'question',title:'Aster',message,detail,buttons:['Cancel',button],cancelId:0,defaultId:0,noLink:true
 })).response===1;
 const switching=action!=='export';
 let queued=false;
 try{
  await check(switching);
  if(action==='export'){
   const pick=await dialog.showSaveDialog(parent,{title:'Export Aster',defaultPath:'Aster-'+new Date().toISOString().replace(/[:.]/g,'-')+'.aster',filters});
   if(pick.canceled||!pick.filePath)return cancelled;
   const file=/\.aster$/i.test(pick.filePath)?pick.filePath:pick.filePath+'.aster';
   if(!await outsideFolders(file,blocked))return failure('Choose a location outside the Aster profile and workspace.');
   const pass=await ask(options);
   if(!pass)return cancelled;
   await check(false);
   let omitted=0;
   const data=await snapshot(profiles.dir,storage,habitat,{omitSensitiveChats:true,onOmit:n=>{omitted=n;}});
   if(omitted&&!await approve('Leave '+omitted+(omitted===1?' chat':' chats')+' on this computer?', 'Aster found possible credentials or local paths. The flagged content will stay in the original profile and be excluded from the backup.\n\n'+preview(data),'Export the rest'))return cancelled;
   const bytes=await archive.seal(data,pass);
   await check(false);
   await archive.saveNew(file,bytes);
   return {ok:true,message:'Encrypted backup saved and verified.'+(omitted?' Chats left on this computer for privacy - '+omitted+'.':'')};
  }
  const restart='Restarting closes open tabs. Your current profile stays here. Use Switch back in Preferences to return.';
  if(action==='import'){
   const pick=await dialog.showOpenDialog(parent,{title:'Import Aster',properties:['openFile'],filters});
   if(pick.canceled||pick.filePaths?.length!==1)return cancelled;
   const bytes=await archive.readFile(pick.filePaths[0]);
   const pass=await ask(options);
   if(!pass)return cancelled;
   const data=validate(await archive.open(bytes,pass));
   if(!await approve('Open this backup as a separate profile?',preview(data)+'\n\nSign-ins, permissions and workspace files stay separate. Only import a backup you trust.\n\n'+restart,'Import and restart'))return cancelled;
   await check(true);
   await profiles.stage(data,storage,()=>check(true));
  }else{
   if(!profiles.canSwitchBack)return failure('There is no previous profile on this computer.');
   if(!await approve('Return to the previous profile?',restart,'Switch and restart'))return cancelled;
   await check(true);
   profiles.back();
  }
  queued=true;
  app.relaunch();app.quit();
  return {ok:true,message:'Restarting Aster...'};
 }catch(err){
  if(queued)try{profiles.cancel();}catch{}
  if(err?.code==='ASTER_DRAFT')return failure('Save or clear your draft and attachments before restarting.');
  if(err?.code==='ASTER_BUSY')return failure('Finish the current task or practice run, then try again.');
  if(action==='export'&&err?.code==='EEXIST')return failure('That file already exists. Choose a new name so the old backup is preserved.');
  if(err?.code==='ENOSPC')return failure('There is not enough disk space. Free up space and try again.');
  if(err?.message==='Check the passphrase and file. The backup could not be verified.')return failure(err.message);
  if(action==='export'&&/^(?:Review [a-zA-Z0-9 .-]+ for credentials or local paths before transferring\. No text was copied\.|Invalid learning record in [\w.-]+\. The original profile is unchanged\.|Invalid or unsupported transfer content in [\w .-]+\.|This profile exceeds the 128 MiB transfer limit\.|Profile is changing\. Wait for learning to finish and try again\.)$/.test(err?.message))return failure(err.message);
  return failure(switching?'Could not verify or switch profiles. Your current profile was not replaced.':'Could not export this profile. Check disk access, device encryption and the saved records.');
 }
}
module.exports={transfer,prompt};
