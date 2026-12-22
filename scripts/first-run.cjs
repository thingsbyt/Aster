'use strict';
// Source checkouts only. Installed apps carry their own runtime.
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');

function run(command,args,cwd){
 // Keep Electron and npm's native dependencies on the same architecture,
 // including when the Mac is running an Intel build of Node under Rosetta.
 const env=command===process.execPath?{...process.env,npm_config_arch:process.arch,ELECTRON_INSTALL_ARCH:process.arch,ELECTRON_INSTALL_PLATFORM:process.platform}:process.env;
 const child=spawnSync(command,args,{cwd,env,stdio:'inherit'});
 if(child.error||child.status!==0)throw Error('Setup failed. Check npm, network access and disk space, then reopen the launcher.');
}

function installedVersion(file){
 try{return JSON.parse(fs.readFileSync(file,'utf8')).version;}catch{return null;}
}
function prepare(root,{platform=process.platform,arch=process.arch,node=process.versions.node,execute=run}={}){
 const binary={win32:'electron.exe',darwin:'Electron.app/Contents/MacOS/Electron'}[platform];
 if(!binary)throw Error('These launchers support Windows and macOS.');
 const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 const lock=JSON.parse(fs.readFileSync(path.join(root,'package-lock.json'),'utf8'));
 const version=pkg.devDependencies.electron;
 if(!version||version!==lock.packages['node_modules/electron']?.version)throw Error('The Electron pin and lockfile disagree. Use a clean checkout.');
 const modules=path.join(root,'node_modules');
 // Read manifests directly. A require() cache can retain the previous version after a swap.
 const required=['electron',...Object.keys(pkg.dependencies)].map(name=>'node_modules/'+name);
 const applicable=Object.entries(lock.packages).filter(([name,p])=>name&&
  (!p.os||p.os.includes(platform))&&(!p.cpu||p.cpu.includes(arch)));
 for(const [name,p] of applicable)if(p.os&&p.cpu)required.push(name);
 const complete=dir=>{
  if(!required.every(name=>lock.packages[name]?.version&&
    installedVersion(path.join(dir,name.slice('node_modules/'.length),'package.json'))===lock.packages[name].version))return false;
  // npm's single installation record catches a changed transitive lock without
  // opening every nested module at startup.
  const file=path.join(dir,'.package-lock.json');
  if(!fs.existsSync(file))return true;
  try{
   const index=JSON.parse(fs.readFileSync(file,'utf8')).packages;
   return applicable.every(([name,p])=>index[name]?.version===p.version);
  }catch{return false;}
 };
 const ready=dir=>{
  try{
   return fs.statSync(path.join(dir,'electron/dist',binary)).isFile()&&
    fs.readFileSync(path.join(dir,'electron/dist/version'),'utf8').trim().replace(/^v/,'')===version;
  }catch{return false;}
 };
 const installRuntime=(dir,cwd)=>{
  console.log('Preparing Electron '+version+' for this computer...');
  execute(process.execPath,[path.join(dir,'electron/install.js')],cwd);
  if(!ready(dir))throw Error('The Electron download did not produce the locked runtime for this computer.');
 };
 const installed=complete(modules);
 if(installed&&ready(modules))return;
 if(Number(node.split('.')[0])<24)throw Error('Install Node.js 24 or newer with npm, then reopen the launcher.');
 // A fresh npm ci has no runtime yet. Never run the installer over a previous distribution.
 if(installed&&!fs.existsSync(path.join(modules,'electron/dist')))return installRuntime(modules,root);

 // npm ci removes its target tree. Build off to the side so an interrupted
 // download cannot erase any part of an existing checkout.
 const tmp=path.join(root,'.tmp');
 fs.mkdirSync(tmp,{recursive:true});
 if(fs.lstatSync(tmp).isSymbolicLink())throw Error('Use a checkout without a linked .tmp folder.');
 const stage=fs.mkdtempSync(path.join(tmp,'setup-'));
 const fresh=path.join(stage,'node_modules');
 let keep=false;
 try{
  for(const name of ['package.json','package-lock.json'])fs.copyFileSync(path.join(root,name),path.join(stage,name));
  console.log('Preparing Aster with the locked npm dependencies. The first launch may take a few minutes.');
  const ci=['ci','--include=dev','--include=optional','--ignore-scripts','--no-audit','--no-fund'];
  // cmd receives only a fixed command. Checkout paths are passed through cwd.
  if(platform==='win32')execute('cmd.exe',['/d','/c','npm.cmd',...ci],stage);
  else execute('npm',ci,stage);
  if(!complete(fresh))throw Error('npm did not install all locked dependencies for this computer.');
  installRuntime(fresh,stage);
  if(complete(modules)&&ready(modules))return;
  const backup=path.join(stage,'previous');
  if(fs.existsSync(modules)){
   fs.renameSync(modules,backup);
   keep=true;
   console.log('Kept the previous dependencies in '+backup);
  }
  try{fs.renameSync(fresh,modules);}
  catch(error){
   if(keep&&!fs.existsSync(modules)){fs.renameSync(backup,modules);keep=false;}
   throw error;
  }
 }finally{
  if(!keep&&path.dirname(stage)===tmp)fs.rmSync(stage,{recursive:true,force:true,maxRetries:2});
 }
}
if(require.main===module){
 try{prepare(path.resolve(__dirname,'..'));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={prepare};
