'use strict';
// A release cannot claim native success from renderer or unit tests alone.
const {spawn}=require('node:child_process'),path=require('node:path');
const executable=require('electron'),root=path.resolve(__dirname,'..');
async function run(label,args,timeout){
 const env={...process.env,ELECTRON_ENABLE_STACK_DUMPING:'true',ELECTRON_ENABLE_LOGGING:'1'};
 delete env.ELECTRON_RUN_AS_NODE;
 return new Promise((resolve,reject)=>{
  const p=spawn(executable,args,{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let out='',timer=setTimeout(()=>p.kill(),timeout);
  p.on('error',e=>{clearTimeout(timer);reject(e);});
  for(const stream of [p.stdout,p.stderr])stream.on('data',b=>{out=(out+b).slice(-8000);});
  p.on('close',(code,signal)=>{
   clearTimeout(timer);
   const value=code===null?signal:'0x'+(code>>>0).toString(16);
   if(code!==0)return reject(Error(label+' failed with '+value+'\n'+out.slice(-480)));
   resolve(out);
  });
 });
}
(async()=>{
 const version=await run('Electron version check',['--version'],20000);
 if(!version.match(/v\d+\.\d+\.\d+/))throw Error('No native version receipt');
 const log=await run('Isolated Aster desktop',[root,'--aster-check'],150000);
 if(!log.includes('ASTER UI PASS')||!log.includes('ARENA NATIVE PASS'))throw Error('Missing native UI or Arena receipt');
 console.log('Native checks passed',version.trim());
})().catch(e=>{console.error(e.message);process.exitCode=1;});
