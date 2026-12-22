'use strict';
// The OS protects a unique random key for each write. Record type, version and
// identity are authenticated so ciphertext cannot be moved to a different slot.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
function available(storage,platform=process.platform){
 try{
  if(platform==='linux'&&!/^(?:kwallet|kwallet5|kwallet6|gnome_libsecret)$/.test(storage?.getSelectedStorageBackend?.()))return false;
  return storage?.isEncryptionAvailable?.()===true&&typeof storage.encryptString==='function'&&typeof storage.decryptString==='function';
 }catch{return false;}
}
function decode(s,n,large=false){
 if(typeof s!=='string'||(!large&&s.length>131072)||!s)throw Error('Invalid record');
 const b=Buffer.from(s,'base64');
 if(b.toString('base64')!==s||n&&b.length!==n)throw Error('Invalid record');
 return b;
}
function seal(storage,label,value,encoded=false){
 const key=crypto.randomBytes(32),iv=crypto.randomBytes(12);
 try{
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv,{authTagLength:16});
  cipher.setAAD(Buffer.from('Aster/1/'+label));
  const payload=Buffer.concat([cipher.update(encoded?value:JSON.stringify(value),'utf8'),cipher.final()]);
  const wrapped=storage.encryptString('key1.'+key.toString('base64'));
  if(!Buffer.isBuffer(wrapped)||!wrapped.length)throw Error('Key unavailable');
  return {v:1,k:wrapped.toString('base64'),i:iv.toString('base64'),c:payload.toString('base64'),t:cipher.getAuthTag().toString('base64')};
 }finally{key.fill(0);}
}
function unseal(storage,label,record,large=false){
 let key,buf,plain;
 try{
  if(record.v!==1)throw Error();
  const raw=storage.decryptString(decode(record.k));
  if(!raw.startsWith('key1.'))throw Error();
  key=decode(raw.slice(5),32);
  const cipher=crypto.createDecipheriv('aes-256-gcm',key,decode(record.i,12),{authTagLength:16});
  cipher.setAAD(Buffer.from('Aster/1/'+label));
  cipher.setAuthTag(decode(record.t,16));
  buf=cipher.update(decode(record.c,0,large));plain=Buffer.concat([buf,cipher.final()]);
  return JSON.parse(plain.toString('utf8'));
 }catch{throw Error('Private record unavailable or modified.');}
 finally{key?.fill(0);buf?.fill(0);plain?.fill(0);}
}
function atomic(file,value){
 fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
 const tmp=file+'.'+crypto.randomUUID()+'.tmp';
 try{
  fs.writeFileSync(tmp,JSON.stringify(value),{mode:0o600,flag:'wx',flush:true});
  fs.renameSync(tmp,file);
 }finally{try{fs.unlinkSync(tmp);}catch{}}
}
class LocalProfile{
 constructor(file,storage,guard,platform=process.platform){Object.assign(this,{file,storage,guard,platform});}
 check(){if(!available(this.storage,this.platform))throw Error('OS encryption unavailable.');}
 validate(p){
  if(!p||typeof p.name!=='string'||typeof p.bio!=='string'||p.name.length>40||p.bio.length>640||
   /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(p.name)||p.bio.includes('\0'))throw Error('Invalid profile.');
  return {name:p.name.trim(),bio:p.bio.trim()};
 }
 read(){
  this.check();
  if(!fs.existsSync(this.file))return {name:'',bio:''};
  if(fs.lstatSync(this.file).size>131072||!fs.lstatSync(this.file).isFile())throw Error('Invalid profile.');
  return this.validate(unseal(this.storage,'private-profile',JSON.parse(fs.readFileSync(this.file,'utf8'))));
 }
 summary(){
  try{const p=this.read();return {name:p.name,configured:!!(p.name||p.bio),available:true};}
  catch{return {name:'',configured:false,available:false};}
 }
 save(data){
  this.read(); // Never overwrite an unreadable record.
  const p=this.validate(data);
  this.guard([p.name,p.bio]);
  const rec=seal(this.storage,'private-profile',p);
  const proof=unseal(this.storage,'private-profile',rec);
  if(proof.name!==p.name||proof.bio!==p.bio)throw Error('Private storage verification failed.');
  atomic(this.file,rec);
  return this.summary();
 }
 remove(){this.read();if(fs.existsSync(this.file))fs.unlinkSync(this.file);return this.summary();}
}
// Stores already have serialized snapshots and atomic queues. Only encrypted
// snapshots may enter the temporary files for a normal desktop session.
function database(storage,label){
 function check(){if(!available(storage))throw Error('Secure OS storage is required.');}
 check();
 const tag='database/'+label;
 return Object.freeze({
  encode(json){check();return JSON.stringify(seal(storage,tag,json,true));},
  decode(text){check();return unseal(storage,tag,JSON.parse(text),true);}
 });
}
module.exports={available,seal,unseal,atomic,LocalProfile,database};