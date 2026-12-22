'use strict';
// Assemble an offline, unpacked Windows copy using the same runtime file
// selection as the installer. No npm download or user profile is involved.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),pkg=require('../package.json');
const lock=require('../package-lock.json');
function selected(file){
 const globs=pkg.build.files;
 return globs.some(g=>!g.startsWith('!')&&path.matchesGlob(file,g))&&
  !globs.some(g=>g.startsWith('!')&&path.matchesGlob(file,g.slice(1)));
}
function sources(){
 const candidates=fs.readdirSync(root,{withFileTypes:true}).filter(e=>e.isFile()).map(e=>e.name);
 for(const folder of ['scripts','assets','vendor']){
  for(const file of fs.readdirSync(path.join(root,folder),{recursive:true})){
   const name=folder+'/'+file.replaceAll('\\','/');
   if(fs.lstatSync(path.join(root,name)).isFile())candidates.push(name);
  }
 }
 return candidates.filter(selected).sort();
}
function dependencies(platform,arch){
 return Object.entries(lock.packages).filter(([name,d])=>name&&!d.dev&&
  (!d.os||d.os.includes(platform))&&(!d.cpu||d.cpu.includes(arch))).map(([name,d])=>{
   if(!/^node_modules\/(?:@[\w.-]+\/)?[\w.-]+(?:\/node_modules\/(?:@[\w.-]+\/)?[\w.-]+)*$/.test(name)||
      name.split('/').some(k=>k==='.'||k==='..'))throw Error('Invalid package path.');
   return {name,version:d.version};
  });
}
// Only package runtime assets. A local Electron launch can add debug logs.
function runtimeAsset(name){
 return /^(?:electron\.exe|[\w.-]+\.(?:dll|bin|pak)|icudtl\.dat|version|LICENSE|LICENSES\.chromium\.html|vk_swiftshader_icd\.json|locales(?:\/[\w-]+\.pak)?)$/.test(name);
}
function stage(){
 if(process.platform!=='win32')throw Error('Stage the Windows runtime on Windows.');
 const host=path.join(root,'node_modules/electron/dist');
 if(fs.readFileSync(path.join(host,'version'),'utf8').trim()!==pkg.devDependencies.electron)
  throw Error('Run npm ci and install the locked Electron runtime.');
 const dest=path.join(root,'dist','Aster-'+pkg.version+'-win-'+process.arch);
 fs.mkdirSync(path.dirname(dest),{recursive:true});
 fs.mkdirSync(dest); // An existing distribution is never overwritten.
 for(const name of fs.readdirSync(host)){
  if(!runtimeAsset(name))continue;
  fs.cpSync(path.join(host,name),path.join(dest,name==='electron.exe'?'Aster.exe':name),{recursive:true,filter:from=>{
   if(fs.lstatSync(from).isSymbolicLink())throw Error('Linked desktop runtime is unsupported.');
   return runtimeAsset(path.relative(host,from).replaceAll('\\','/'));
  }});
 }
 const app=path.join(dest,'resources','app');
 const files=sources(),deps=dependencies(process.platform,process.arch);
 for(const file of files){
  const target=path.join(app,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(path.join(root,file),target);
 }
 for(const {name,version} of deps){
  const src=path.join(root,name);
  if(JSON.parse(fs.readFileSync(path.join(src,'package.json'),'utf8')).version!==version)
   throw Error('Package does not match the lockfile - '+name);
  fs.cpSync(src,path.join(app,name),{recursive:true,filter:from=>{
   if(path.basename(from)==='node_modules')return false;
   if(fs.lstatSync(from).isSymbolicLink())throw Error('Linked dependency is unsupported.');
   return true;
  }});
 }
 console.log(dest,files.length,'application files and',deps.length,'production packages');
}
module.exports={sources,selected,dependencies,runtimeAsset};
if(require.main===module)stage();
