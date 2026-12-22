'use strict';
// File format v1. No input-controlled work factors or executable archive members.
const fs=require('node:fs/promises');
const {randomBytes,scrypt,createCipheriv,createDecipheriv}=require('node:crypto');
const {promisify}=require('node:util');
const {TextDecoder}=require('node:util');
const derive=promisify(scrypt);
const magic=Buffer.from('ASTER\x00\x01','binary');
const saltBytes=16,ivBytes=12,tagBytes=16,headerSize=magic.length+saltBytes+ivBytes;
const maxBytes=128*1024*1024;
const invalid=()=>new Error('Check the passphrase and file. The backup could not be verified.');
function passwordOK(value){
 return typeof value==='string'&&value.length<=512&&value.isWellFormed()&&[...value.normalize('NFC').trim()].length>=12;
}
async function key(pass,salt){
 if(!passwordOK(pass))throw invalid();
 const buf=Buffer.from(pass.normalize('NFC'),'utf8');
 try{return await derive(buf,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024});}
 finally{buf.fill(0);}
}
function checkJSON(data){
 let count=0;
 function visit(x,d){
  if(++count>3000000||d>96)throw invalid();
  if(!x||typeof x!=='object'){
   if(typeof x==='number'&&!Number.isFinite(x))throw invalid();
   return;
  }
  if(Array.isArray(x)){for(const child of x)visit(child,d+1);return;}
  if(Object.getPrototypeOf(x)!==Object.prototype)throw invalid();
  for(const k of Object.keys(x)){
   if(['__proto__','prototype','constructor'].includes(k))throw invalid();
   visit(x[k],d+1);
  }
 }
 visit(data,0);
 return data;
}
async function seal(data,pass){
 const salt=randomBytes(saltBytes),iv=randomBytes(ivBytes),header=Buffer.concat([magic,salt,iv]);
 const plaintext=Buffer.from(JSON.stringify(checkJSON(data)));
 let secret;
 try{
  if(plaintext.length+headerSize+tagBytes>maxBytes)throw Error('This profile exceeds the 128 MiB transfer limit.');
  secret=await key(pass,salt);
  const cipher=createCipheriv('aes-256-gcm',secret,iv,{authTagLength:tagBytes});
  cipher.setAAD(header);
  return Buffer.concat([header,cipher.update(plaintext),cipher.final(),cipher.getAuthTag()]);
 }finally{plaintext.fill(0);secret?.fill(0);}
}
async function open(bytes,pass){
 if(!Buffer.isBuffer(bytes)||bytes.length>maxBytes||bytes.length<=headerSize+tagBytes||
  !bytes.subarray(0,magic.length).equals(magic))throw invalid();
 let secret,first,last;
 try{
  const header=bytes.subarray(0,headerSize);
  secret=await key(pass,header.subarray(magic.length,magic.length+saltBytes));
  const decipher=createDecipheriv('aes-256-gcm',secret,header.subarray(-ivBytes),{authTagLength:tagBytes});
  decipher.setAAD(header);
  decipher.setAuthTag(bytes.subarray(-tagBytes));
  first=decipher.update(bytes.subarray(headerSize,-tagBytes));last=decipher.final();
  if(last.length)throw invalid();
  return checkJSON(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(first)));
 }catch{throw invalid();}
 finally{secret?.fill(0);first?.fill(0);last?.fill(0);}
}
async function readFile(file){
 const st=await fs.lstat(file);
 if(!st.isFile()||st.isSymbolicLink()||st.size>maxBytes||st.size<=headerSize+tagBytes)throw invalid();
 const fd=await fs.open(file,'r');
 try{
  const info=await fd.stat();
  if(!info.isFile()||info.size!==st.size||info.ino!==st.ino||info.dev!==st.dev)throw invalid();
  const bytes=Buffer.alloc(st.size);
  let n=0;
  while(n<bytes.length){
   const {bytesRead}=await fd.read(bytes,n,bytes.length-n,n);
   if(!bytesRead)throw invalid();
   n+=bytesRead;
  }
  if((await fd.stat()).size!==n)throw invalid();
  return bytes;
 }finally{await fd.close();}
}
async function saveNew(file,bytes){
 // Exclusive creation protects previous exports even if the file picker offered Replace.
 const fd=await fs.open(file,'wx',0o600);
 try{
  try{await fd.writeFile(bytes);await fd.sync();}finally{await fd.close();}
  if(!(await readFile(file)).equals(bytes))throw Error('Backup verification failed.');
 }catch(err){
  await fs.unlink(file).catch(()=>{});
  throw err;
 }
}
module.exports={seal,open,readFile,saveNew,passwordOK,maxBytes};
