'use strict';
// Run on the target CPU, before packaging and against the actual unpacked app.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {sources}=require('./stage-windows.cjs');
const pkg=require('../package.json'),lock=require('../package-lock.json');
const root=path.join(__dirname,'..'),dist=path.join(root,'dist');

function target(platform=process.platform,arch=process.arch){
 if(platform==='win32'&&arch==='x64')return {platform,arch,name:'Aster-Windows-x64.exe',native:'win32-x64-msvc'};
 if(platform==='darwin'&&['arm64','x64'].includes(arch))return {platform,arch,name:'Aster-Mac-'+arch+'.dmg',native:'darwin-'+arch};
 throw Error('Build on Windows x64, Apple Silicon or an Intel Mac.');
}
function checkEnvironment(t,expected,env=process.env){
 if(expected!==t.platform&&expected!==t.platform+'-'+t.arch)throw Error('Wrong build host for '+expected);
 if(env.GITHUB_EVENT_NAME==='push'&&env.GITHUB_REF!=='refs/heads/main'&&env.GITHUB_REF!=='refs/tags/v'+pkg.version)
  throw Error('The pushed version tag must match package.json.');
}
function nativeHeader(header,{platform,arch}){
 if(header.length<64)return false;
 if(platform==='win32'){
  const offset=header.readUInt32LE(0x3c);
  return arch==='x64'&&header.readUInt16LE(0)===0x5a4d&&offset>=64&&offset+6<=header.length&&
   header.readUInt32LE(offset)===0x4550&&header.readUInt16LE(offset+4)===0x8664;
 }
 return platform==='darwin'&&header.readUInt32LE(0)===0xfeedfacf&&
  header.readUInt32LE(4)===(arch==='arm64'?0x0100000c:0x01000007);
}
function verifyNative(file,t){
 const fd=fs.openSync(file,'r');
 try{
  const bytes=Buffer.alloc(4096);
  const n=fs.readSync(fd,bytes,0,bytes.length,0);
  if(!nativeHeader(bytes.subarray(0,n),t))throw Error('Unexpected binary architecture in '+file);
 }finally{fs.closeSync(fd);}
}
function manifest(dir){
 return JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
}
function checkCanvas(app,t){
 const scope=path.join(app,'node_modules','@napi-rs');
 const native='canvas-'+t.native;
 const names=fs.readdirSync(scope).filter(name=>name.startsWith('canvas-'));
 if(names.length!==1||names[0]!==native)throw Error('Expected just '+native+' in '+scope);
 for(const name of ['canvas',native]){
  const installed=manifest(path.join(scope,name));
  if(installed.version!==lock.packages['node_modules/@napi-rs/'+name].version)throw Error('Wrong version of '+name);
 }
 const binary=path.join(scope,native,'skia.'+t.native+'.node');
 verifyNative(binary,t);
 // Exercise the bundled bridge, and catch accidental fallback to the source checkout.
 const canvas=require(path.join(scope,'canvas')).createCanvas(2,2);
 if(canvas.width!==2||!require.cache[require.resolve(binary)])throw Error('Cannot load bundled PDF backend.');
}
function checkStage(dir,t){
 const mac=t.platform==='darwin';
 const binary=mac?path.join(dir,'Contents','MacOS','Aster'):path.join(dir,'Aster.exe');
 const app=mac?path.join(dir,'Contents','Resources','app'):path.join(dir,'resources','app');
 verifyNative(binary,t);
 const staged=manifest(app);
 if(staged.version!==pkg.version||staged.main!==pkg.main||staged.name!==pkg.name)throw Error('Wrong staged app.');
 for(const name of sources()){
  if(name==='package.json')continue; // electron-builder removes development metadata.
  if(!fs.readFileSync(path.join(root,name)).equals(fs.readFileSync(path.join(app,name))))
   throw Error('Unexpected packaged file - '+name);
 }
 for(const name of Object.keys(pkg.dependencies)){
  const dep='node_modules/'+name;
  if(manifest(path.join(app,dep)).version!==lock.packages[dep].version)throw Error('Wrong staged package - '+name);
 }
 checkCanvas(app,t);
}
function smoke(binary,execute=execFileSync){
 // --smoke creates its own ephemeral workspace and exits on renderer load.
 // The full --aster-check suite depends on fixtures excluded from releases.
 const env={...process.env};
 delete env.ELECTRON_RUN_AS_NODE;
 const out=execute(binary,['--smoke'],{env,encoding:'utf8',timeout:90000,windowsHide:true});
 if(!out.includes('Fieldwork window loaded'))throw Error('No desktop launch receipt.');
}
async function digest(file){
 const hash=crypto.createHash('sha256');
 for await(const chunk of fs.createReadStream(file))hash.update(chunk);
 return hash.digest('hex');
}
async function run(action,expected){
 const t=target();
 if(action==='prepare'){
  checkEnvironment(t,expected);
  checkCanvas(root,t);
  console.log('Verified installed dependencies for '+t.native);
  return;
 }
 if(action!=='verify')throw Error('Choose prepare or verify.');
 const file=path.join(dist,t.name);
 if(!fs.statSync(file).isFile()||!fs.statSync(file).size)throw Error('Missing installer.');
 if(t.platform==='darwin'){
  const folder=t.arch==='arm64'?'mac-arm64':'mac';
  const bundle=path.join(dist,folder,'Aster.app');
  checkStage(bundle,t);
  execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',bundle],{stdio:'inherit'});
  execFileSync('/usr/bin/hdiutil',['verify',file],{stdio:'inherit'});
  smoke(path.join(bundle,'Contents','MacOS','Aster'));
 }else{
  const folder=path.join(dist,'win-unpacked');
  checkStage(folder,t);
  smoke(path.join(folder,'Aster.exe'));
 }
 fs.writeFileSync(file+'.sha256',(await digest(file))+'  '+t.name+'\n');
 console.log('Verified the staged runtime, resources and PDF backend for '+t.name);
}
module.exports={target,checkEnvironment,nativeHeader,checkCanvas,checkStage,smoke,digest};
if(require.main===module)run(...process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
