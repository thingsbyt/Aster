const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {snapshot,responseFor,cleanName}=require('../preview');
test('snapshot limits access to approved web files and serves a fixed copy',async t=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-preview-test-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));
  await fs.writeFile(path.join(folder,'index.html'),'<h1>Original</h1>');await fs.writeFile(path.join(folder,'.env'),'SECRET');await fs.mkdir(path.join(folder,'node_modules'));await fs.writeFile(path.join(folder,'node_modules','hidden.js'),'SECRET');await fs.mkdir(path.join(folder,'assets'));await fs.writeFile(path.join(folder,'assets','game.js'),'ok');
  const snap=await snapshot(folder);assert.deepEqual([...snap.files.keys()].sort(),['assets/game.js','index.html']);await fs.writeFile(path.join(folder,'index.html'),'Changed');
  let res=responseFor(snap,{url:'fieldwork-preview://project/index.html',method:'GET'});assert.equal(await res.text(),'<h1>Original</h1>');assert.match(res.headers.get('content-security-policy'),/connect-src 'self'/);
  for(const url of ['fieldwork-preview://other/index.html','fieldwork-preview://project/.env','fieldwork-preview://project/%2e%2e%2fsecret'])assert.equal(responseFor(snap,{url,method:'GET'}).status,404);
  assert.equal(responseFor(snap,{url:'fieldwork-preview://project/index.html',method:'POST'}).status,404);assert.throws(()=>cleanName('../secret'));
});
test('oversized files and folders without HTML are rejected',async t=>{const folder=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-preview-test-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));await assert.rejects(snapshot(folder),/No HTML/);await fs.writeFile(path.join(folder,'index.html'),Buffer.alloc(4*1024*1024+1));await assert.rejects(snapshot(folder),/too large/);});
