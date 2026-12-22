'use strict';
const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {seal,open,saveNew,readFile,passwordOK,maxBytes}=require('../transfer-archive');

const pass='café + yıldız / 夜空';
const profile={name:'Örnek',history:[{text:'ありがとう 🌙\nSecond line',ok:true},null],pip:{weights:[0,-1,0.125]}};
const invalid=/backup could not be verified/i;
let bytes;
before(async()=>{bytes=await seal(profile,pass);});

test('profile round trip preserves Unicode and uses fresh randomness',async()=>{
 assert.notDeepEqual(await seal(profile,pass),bytes);
 assert.deepEqual(await open(bytes,pass.normalize('NFD')),profile);
});

test('passphrases count code points and reject empty, invalid and incorrect input',async()=>{
 assert.equal(passwordOK('🌍'.repeat(12)),true);
 for(const bad of ['',null,' '.repeat(14),'🌍'.repeat(11),pass+'\ud800','x'.repeat(513)]){
  assert.equal(passwordOK(bad),false);
 }
 await assert.rejects(seal(profile,''),invalid);
 await assert.rejects(open(bytes,''),invalid);
 await assert.rejects(open(bytes,pass+'x'),invalid);
});

test('damaged header, salt, ciphertext, tag and incomplete archives are rejected',async()=>{
 for(const pos of [0,8,Math.floor(bytes.length/2),bytes.length-1]){
  const changed=Buffer.from(bytes);
  changed[pos]^=1;
  await assert.rejects(open(changed,pass),invalid);
 }
 for(const end of [0,20,bytes.length-1])await assert.rejects(open(bytes.subarray(0,end),pass),invalid);
});

test('rejects unsafe keys nested in arrays and excessively deep data',async()=>{
 for(const key of ['__proto__','prototype','constructor']){
  await assert.rejects(seal({items:[{[key]:{value:1}}]},pass),invalid);
 }
 let deep='leaf';
 for(let i=0;i<100;i++)deep=[deep];
 await assert.rejects(seal(deep,pass),invalid);
});

test('exclusive file creation, path validation and size limits',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'aster-transfer-test-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'Mavi gök.aster');
 await saveNew(file,bytes);
 await assert.rejects(saveNew(file,Buffer.alloc(bytes.length)),{code:'EEXIST'});
 assert.deepEqual(await readFile(file),bytes);
 await assert.rejects(readFile(root),invalid);
 await assert.rejects(readFile(path.join(root,'missing.aster')),{code:'ENOENT'});
 const large=path.join(root,'size.aster');
 await fs.writeFile(large,'tiny');
 await assert.rejects(readFile(large),invalid);
 await fs.truncate(large,maxBytes+1);
 await assert.rejects(readFile(large),invalid);
 const link=path.join(root,'link.aster');
 try{await fs.symlink(file,link,'file');}
 catch(e){
  if(process.platform!=='win32'||e.code!=='EPERM')throw e;
  t.diagnostic('Windows denied file symlink creation. Symlink check unavailable.');
  return;
 }
 await assert.rejects(readFile(link),invalid);
});
