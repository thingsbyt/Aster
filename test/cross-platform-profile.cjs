'use strict';
// Only synthetic data crosses runners. An isolated test wrapper plays the
// part of each OS keychain. No real keys, profiles or credentials are read.
const assert=require('node:assert/strict'),os=require('node:os'),path=require('node:path');
const fs=require('node:fs/promises'),{randomUUID}=require('node:crypto');
const {Store}=require('../store'),{ChatStore}=require('../chat-store');
const {database}=require('../private-record');
const {PipHabitat}=require('../unit-pip-habitat');
const {Companion}=require('../defender-companion');
const {state,snapshot}=require('../transfer-profiles');
const archive=require('../transfer-archive');
async function run(action,file){
 const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'aster-cross-'));
 const device=randomUUID();
 const storage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'gnome_libsecret',
  encryptString:v=>Buffer.from(device+v),decryptString:b=>{
   assert.ok(b.toString().startsWith(device));return b.toString().slice(device.length);
  }};
 const phrase='Synthetic portable profile only';
 const value='Recheck the balcony plants on Thursday. Çiçekler 🌿';
 try{
  if(action==='save'){
   const store=await new Store(dir,database(storage,'memory')).load();
   await store.add('memories',{text:value,category:'interest'});
   await store.addDomain('private.example',{mode:'interactive'});
   const chats=await new ChatStore(dir,database(storage,'chats')).load();
   await chats.append(chats.data.activeId,'user',value);
   const pip=await new PipHabitat(dir).load();await pip.save();
   const journal=await new Companion({directory:dir,policy:()=>({learn:true,act:true})}).load();
   journal.start(pip.passport.thing_id,false,chats.data.activeId);
   journal.sense('vision',true);journal.settle('completed',true);await journal.pending;
   await archive.saveNew(file,await archive.seal(await snapshot(dir,storage,pip),phrase));
  }else if(action==='load'){
   const data=await archive.open(await archive.readFile(file),phrase);
   await state(dir).stage(data,storage);
   const next=state(dir),copy=await snapshot(next.dir,storage);
   assert.deepEqual(copy.content,data.content);
   assert.deepEqual(copy.learning,data.learning);
   const store=await new Store(next.dir,database(storage,'memory')).load();
   assert.equal(store.list().memories[0].text,value);
   assert.ok(!store.list().domains.includes('private.example'));
   const chats=await new ChatStore(next.dir,database(storage,'chats')).load();
   assert.equal((await chats.get(chats.data.activeId)).entries[0].text,value);
   const pip=await new PipHabitat(next.dir).load();
   assert.equal(pip.passport.thing_id,data.learning['pip-state.json'].passport.thing_id);
   const journal=await new Companion({directory:next.dir}).load();
   journal.select(pip.passport.thing_id);assert.equal(journal.book.verified,1);
   next.confirm();next.back();assert.equal(state(dir).id,'original');
  }else throw Error('Expected save or load and an archive path.');
  console.log(process.platform,process.arch,action,'passed with a disposable device key');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
run(...process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
