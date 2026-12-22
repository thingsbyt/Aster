'use strict';
const path=require('node:path');
const {randomUUID}=require('node:crypto');
// The chat renderer can request a prompt. It cannot read or submit its contents.
let pending=false;
async function enterToken({parent,manager,id,BrowserWindow,ipcMain}){
  if(pending)throw Error('A credential window is already open.');
  const server=manager.listServers().find(s=>s.id===id);
  if(!server)throw Error('Choose a saved service first.');
  const local=server.transport==='stdio';
  if(local&&!server.envVarName)throw Error('Set the credential environment variable first.');
  const destination=local?[server.command,...server.args].map(x=>JSON.stringify(x)).join(' '):server.url;
  const policy=(server.readOnly?'Read-only tools':'Read and write tools')+' / '+(local?server.envVarName:[server.authHeaderName,server.authScheme].join(' '));
  const win=new BrowserWindow({parent,modal:true,width:520,height:520,minWidth:460,minHeight:460,show:false,
    title:'Aster / Private token',autoHideMenuBar:true,backgroundColor:'#0b151c',
    webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,devTools:false,spellcheck:false,
      partition:'token-'+randomUUID(),preload:path.join(__dirname,'token-preload.js')}});
  pending=true;
  const wc=win.webContents;
  win.setMenu(null);win.setContentProtection?.(true);
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',e=>e.preventDefault());
  wc.session.setPermissionRequestHandler((_w,_p,done)=>done(false));
  wc.session.setPermissionCheckHandler(()=>false);
  return new Promise((resolve,reject)=>{
    let done=false;
    const finish=(value,err)=>{
      if(done)return;done=true;pending=false;
      clearTimeout(timer);
      ipcMain.removeListener('private-token-submit',accept);
      if(!win.isDestroyed())win.destroy();
      if(err)reject(Error('Token was not saved. Check the service settings and OS encryption.'));else resolve(value);
    };
    function accept(e,value){
      if(done||wc.isDestroyed()||e.sender!==wc||e.senderFrame!==wc.mainFrame)return;
      if(value===null)return finish(null);
      if(typeof value!=='string'||value.trim().length<8||value.length>8192||/[\r\n]/.test(value))return finish(null,true);
      try{
        const now=manager.listServers().find(s=>s.id===id);
        if(!now||now.updatedAt!==server.updatedAt||now.transport!==server.transport||
          (local?JSON.stringify([now.command,now.args,now.envVarName])!==JSON.stringify([server.command,server.args,server.envVarName]):
            now.url!==server.url||now.authHeaderName!==server.authHeaderName||now.authScheme!==server.authScheme)||
          now.readOnly!==server.readOnly)return finish(null,true);
        finish(manager.setServerSecret(id,value));
      }catch{finish(null,true);}
    }
    const timer=setTimeout(()=>finish(null),120000);
    ipcMain.on('private-token-submit',accept);
    win.once('closed',()=>finish(null));
    wc.once('render-process-gone',()=>finish(null));
    win.loadFile(path.join(__dirname,'token.html')).then(()=>{
      if(done)return;
      wc.send('private-token-target',{destination,policy,local});
      win.show();
    }).catch(()=>finish(null,true));
  });
}
module.exports={enterToken};
