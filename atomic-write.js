'use strict';
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const {setTimeout:wait}=require('node:timers/promises');
// A short-lived Windows file handle can delay replacement. Keep the same
// private temp file through retries. Never remove or truncate the destination.
async function atomic(file,text,{io=fs,platform=process.platform,sleep=wait}={}){
 const tmp=file+'.'+randomUUID()+'.tmp';
 await io.writeFile(tmp,text,{flag:'wx',mode:0o600});
 try{
  const pauses=[20,50,100,200,400];
  for(let i=0;;i++){
   try{await io.rename(tmp,file);return;}
   catch(e){
    if(platform!=='win32'||!['EPERM','EBUSY','EACCES'].includes(e.code)||i>=pauses.length)throw e;
    await sleep(pauses[i]);
   }
  }
 }catch(e){await io.unlink(tmp).catch(()=>{});throw e;}
}
module.exports={atomic};
