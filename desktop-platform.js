'use strict';

// Use Electron's native application and documents folders. Keep profile names
// stable across updates and source launches. This edition never looks up or
// migrates profiles or workspaces from the earlier private builds.
const fs = require('node:fs');
const path = require('node:path');
const profiles = Object.freeze({
  desktop: {name:'Aster', folder:'aster-desktop-v1', workspace:'Aster Desktop', id:'local.aster.desktop'},
  practice: {name:'Aster Practice', folder:'aster-desktop-practice-v1', workspace:'Aster Desktop Practice', id:'local.aster.desktop.practice'},
  arcade: {name:'Pip Arcade', folder:'aster-desktop-arcade-v1', id:'local.aster.desktop.arcade'}
});

function setProfilePaths(app, directory) {
  fs.mkdirSync(directory, {recursive:true, mode:0o700});
  app.setPath('userData',directory);
  app.setPath('sessionData',directory);
}

function configureProfile(app, kind, platform=process.platform) {
  if(!Object.hasOwn(profiles,kind))throw Error('Unknown desktop profile.');
  const profile=profiles[kind];
  const userData=path.join(app.getPath('appData'),profile.folder);
  app.setName(profile.name);
  if(platform==='win32')app.setAppUserModelId(profile.id);
  setProfilePaths(app,userData);
  return {appName:profile.name,appUserModelId:platform==='win32'?profile.id:null,userData};
}

function workspace(app, practice=false) {
  const profile=practice?profiles.practice:profiles.desktop;
  return path.join(app.getPath('documents'), profile.workspace, 'Aster Workspace');
}

function configureDesktop(app, focus, platform=process.platform) {
  if(platform==='win32')app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  if(platform==='darwin')app.on('activate',focus);
}

// Only the WSL backend has the isolation required to run generated Python.
// An ordinary host Python installation is never a substitute for this.
function wslExecutable(platform=process.platform,env=process.env) {
  if(platform!=='win32')return null;
  return path.win32.join(env.SystemRoot||'C:\\Windows','System32','wsl.exe');
}

function encoderPython(home,platform=process.platform,io=fs) {
  if(platform==='win32'){
    const parent=path.join(home,'AppData','Local','Programs','Python');
    const versions=io.readdirSync(parent).filter(x=>/^Python3\d{1,2}$/.test(x))
      .sort((a,b)=>Number(b.slice(6))-Number(a.slice(6)));
    for(const version of versions){
      const dir=path.join(parent,version),python=path.join(dir,'python.exe');
      if(io.existsSync(python)&&['torch','safetensors','tokenizers','numpy'].every(n=>io.existsSync(path.join(dir,'Lib','site-packages',n))))return python;
    }
    return null;
  }
  // macOS /usr/bin/python3 can present a developer tools installation prompt.
  const paths=platform==='darwin'
    ? ['/opt/homebrew/bin/python3','/usr/local/bin/python3','/Library/Frameworks/Python.framework/Versions/Current/bin/python3']
    : ['/usr/local/bin/python3','/usr/bin/python3'];
  return paths.find(p=>io.existsSync(p))||null;
}

// Native processes cannot use an ASAR path as a working directory or script.
function nativeFile(base,...parts){
  return path.join(base.endsWith('.asar')?base+'.unpacked':base,...parts);
}
module.exports={configureProfile,setProfilePaths,workspace,configureDesktop,wslExecutable,encoderPython,nativeFile};
