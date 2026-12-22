const {execFile}=require('node:child_process');
const {wslExecutable}=require('./desktop-platform');
function stopLauncher(args){
 const wsl=wslExecutable();
 if(!wsl)return Promise.reject(new Error('Stop the model in the app or terminal that started it. Only Windows WSL launchers can be stopped from Aster.'));
 return new Promise((resolve,reject)=>{
  execFile(wsl,args,{timeout:45000,windowsHide:true,maxBuffer:64000},(error,stdout,stderr)=>
   error?reject(new Error(String(stderr||error.message).trim().slice(0,500))):resolve(String(stdout||'').trim().slice(0,500)));
 });
}
function stopQwen4Launch(){return stopLauncher(['-e','bash','-lc','bash ~/qwen4/stop.sh']);}
function stopStrataLaunch(){return stopLauncher(['-d','Ubuntu-24.04','-e','sh','-lc','strata launch --stop']);}
async function emergencyStop({stopWork,stopServer=stopQwen4Launch,probe}){
 let workError=null,serverError=null;try{await stopWork();}catch(e){workError=String(e.message||e);}
 try{await stopServer();}catch(e){serverError=String(e.message||e);}
 let state='unknown';try{state=await probe();}catch{}
 return {workStopped:!workError,workError,serverState:state,serverError};
}
module.exports={emergencyStop,stopQwen4Launch,stopStrataLaunch};
