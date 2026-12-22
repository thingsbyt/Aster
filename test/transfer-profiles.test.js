'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {state,snapshot,validate}=require('../transfer-profiles');
const {seal,open}=require('../transfer-archive');
const {Store}=require('../store'),{ChatStore}=require('../chat-store');
const {database}=require('../private-record');
const {PipHabitat}=require('../unit-pip-habitat');
const {Companion}=require('../defender-companion');

// Real application record encryption with two distinct test-only key wrappers.
// Neither wrapper touches the current user's keychain or a running app.
function device(prefix){
 return {isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'gnome_libsecret',
  encryptString:value=>Buffer.from(prefix+value),
  decryptString:bytes=>{
   const text=bytes.toString();
   if(!text.startsWith(prefix))throw Error('Wrong device');
   return text.slice(prefix.length);
  }};
}
const a=device('A:'),b=device('B:');
async function setup(t){
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'aster-migration-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'source'),home=path.join(root,'home');
 await fs.mkdir(source);await fs.mkdir(home);
 return {source,home,workspace:path.join(root,'Aster Workspace')};
}
async function populate(dir,storage,note){
 const store=await new Store(dir,database(storage,'memory')).load();
 await store.add('memories',{text:note,category:'interest',source:'Saved by me'});
 await store.addDomain('source-only.test',{mode:'interactive'});
 const chat=await new ChatStore(dir,database(storage,'chats')).load();
 const id=chat.data.activeId;
 await chat.append(id,'user',note);await chat.append(id,'assistant','Recorded.');
 await chat.saveHistory(id,[{role:'user',content:note},{role:'assistant',content:'Recorded.'}]);
 const pip=await new PipHabitat(dir).load();
 await pip.setMode('observe');
 const companion=await new Companion({directory:dir,policy:()=>({learn:true,act:true})}).load();
 companion.start(pip.passport.thing_id,false,id);companion.sense('vision',true);
 companion.settle('completed',true);await companion.pending;
 await fs.writeFile(path.join(dir,'secrets.json'),'private fixture');
 return {id,pip};
}
async function originalFiles(dir){
 const files={};
 for(const name of await fs.readdir(dir)){
  if(name!=='transfers'&&name!=='aster-profiles.json')files[name]=await fs.readFile(path.join(dir,name));
 }
 return files;
}
async function checkProfile(dir,storage,{id,pip},note){
 const store=await new Store(dir,database(storage,'memory')).load();
 assert.equal(store.list().memories[0].text,note);
 const chats=await new ChatStore(dir,database(storage,'chats')).load();
 assert.equal((await chats.get(id)).history[0].content,note);
 const loaded=await new PipHabitat(dir).load();
 assert.equal(loaded.passport.thing_id,pip.passport.thing_id);
 assert.equal(loaded.passport.chain_head,pip.passport.chain_head);
 const journal=await new Companion({directory:dir}).load();
 journal.select(loaded.passport.thing_id);
 assert.equal(journal.book.verified,1);
 assert.equal(journal.book.channels.vision.ok,1);
 return store;
}

test('encrypted round trip to a second OS key preserves identity, memory and chat while isolating permissions and the prior profile',async t=>{
 const {source,home,workspace}=await setup(t);
 const origin=await populate(source,a,'Citrus orchard');
 const prior=await populate(home,b,'Indoor garden');
 const sourceBefore=await originalFiles(source),priorBefore=await originalFiles(home);
 const exported=await snapshot(source,a,origin.pip);
 assert.doesNotMatch(JSON.stringify(exported),/source-only\.test|private fixture/);
 await assert.rejects(snapshot(source,b,origin.pip));
 const pass='synthetic profile round trip';
 const received=await open(await seal(exported,pass),pass);
 assert.deepEqual(received,exported);
 const existing=state(home);
 assert.equal(existing.id,'original');
 assert.equal(existing.workspace(workspace),workspace);
 let checked=0;
 await existing.stage(received,b,()=>{checked++;});
 assert.equal(checked,1);
 assert.equal(existing.switching,true);
 assert.equal(existing.dir,home);
 assert.deepEqual(await originalFiles(home),priorBefore);
 await assert.rejects(existing.stage(exported,b));

 const staged=state(home);
 assert.ok(staged.opening);assert.notEqual(staged.id,'original');
 assert.notEqual(staged.partition,existing.partition);
 assert.notEqual(staged.workspace(workspace),workspace);
 const restored=await checkProfile(staged.dir,b,origin,'Citrus orchard');
 assert.deepEqual(restored.list().domains,[]);
 await assert.rejects(fs.stat(path.join(staged.dir,'secrets.json')),{code:'ENOENT'});
 await assert.rejects(snapshot(staged.dir,a));
 const reexported=await snapshot(staged.dir,b);
 assert.deepEqual(reexported.learning,exported.learning);
 assert.deepEqual(reexported.content,exported.content);
 staged.confirm();
 const active=state(home);
 assert.equal(active.id,staged.id);
 assert.ok(active.canSwitchBack&&!active.opening);
 await restored.add('memories',{text:'A second tree',category:'interest',source:'Saved by me'});
 active.back();
 const back=state(home);
 assert.equal(back.id,'original');assert.ok(back.opening);
 assert.equal(back.partition,existing.partition);
 back.confirm();
 assert.deepEqual(await originalFiles(home),priorBefore);
 assert.deepEqual(await originalFiles(source),sourceBefore);
 await checkProfile(back.dir,b,prior,'Indoor garden');
 back.back();
 const reopened=state(home);reopened.confirm();
 assert.equal(reopened.id,staged.id);
 const again=await new Store(reopened.dir,database(b,'memory')).load();
 assert.ok(again.list().memories.some(m=>m.text==='A second tree'));
});

test('cancel, missing completion marker and crash before first confirmation return to a working original',async t=>{
 const {source,home}=await setup(t);
 const original=await populate(home,b,'Lettuce');
 await populate(source,a,'Radishes');
 const data=await snapshot(source,a);
 const before=await originalFiles(home);
 const current=state(home);
 await current.stage(data,b);
 current.cancel();
 assert.equal(state(home).id,'original');
 await current.stage(data,b);
 const next=JSON.parse(await fs.readFile(path.join(home,'aster-profiles.json'),'utf8')).next;
 await fs.unlink(path.join(home,'transfers',next,'transfer-ready'));
 const fallback=state(home);
 assert.ok(fallback.recovered);assert.equal(fallback.id,'original');
 await fallback.stage(data,b);
 const interrupted=state(home);
 assert.ok(interrupted.opening);
 // Simulate a crash by letting a new launch read the unconfirmed marker.
 const recovered=state(home);
 assert.equal(recovered.id,'original');
 assert.ok(recovered.recovered&&!recovered.switching&&!recovered.opening);
 assert.throws(()=>interrupted.confirm());
 assert.deepEqual(await originalFiles(home),before);
 await checkProfile(recovered.dir,b,original,'Lettuce');
});

test('crash during a second import falls back to the last confirmed imported profile',async t=>{
 const {source,home}=await setup(t);
 const first=await populate(source,a,'Lavender');
 const data=await snapshot(source,a);
 await state(home).stage(data,b);
 const working=state(home);working.confirm();
 const before=await originalFiles(working.dir);
 await working.stage(data,b);
 const pending=state(home);
 assert.notEqual(pending.id,working.id);
 const recovered=state(home);
 assert.ok(recovered.recovered);assert.equal(recovered.id,working.id);
 assert.deepEqual(await originalFiles(recovered.dir),before);
 await checkProfile(recovered.dir,b,first,'Lavender');
 recovered.back();
 const previous=state(home);previous.confirm();
 assert.equal(previous.id,'original');
});

test('new in-memory identity transfers without touching an empty profile and cannot mask a damaged save',async t=>{
 const {source,home}=await setup(t);
 const pip=await new PipHabitat(source).load();
 const data=await snapshot(source,a,pip);
 assert.equal(data.learning['pip-state.json'].passport.thing_id,pip.passport.thing_id);
 assert.deepEqual(await fs.readdir(source),[]);
 await state(home).stage(data,b);
 const staged=state(home);
 assert.equal((await new PipHabitat(staged.dir).load()).passport.thing_id,pip.passport.thing_id);
 staged.confirm();
 await fs.writeFile(path.join(source,'pip-state.json'),'{}');
 await assert.rejects(snapshot(source,a,pip));
 assert.equal(await fs.readFile(path.join(source,'pip-state.json'),'utf8'),'{}');
});

test('invalid payloads, lost encryption, a cancelled late check and stale routes cannot replace existing profiles',async t=>{
 const {source,home}=await setup(t);
 await populate(source,a,'Sage');
 await populate(home,b,'Mint');
 const before=await originalFiles(home),data=await snapshot(source,a);
 const existing=state(home);
 for(const change of [
  d=>{d.v=9;}, d=>{d.created=-1;},d=>{d.build='invalid';},
  d=>{delete d.learning['pip-state.json'];},d=>{d.learning['../unexpected']={};},
  d=>{d.content.memory.sitePermissions={'fake.test':true};},d=>{d.workspace={};}
 ]){
  const bad=structuredClone(data);change(bad);
  assert.throws(()=>validate(bad));
  await assert.rejects(existing.stage(bad,b));
 }
 await assert.rejects(existing.stage(data,{...b,isEncryptionAvailable:()=>false}));
 await assert.rejects(existing.stage(data,{...b,decryptString:a.decryptString}));
 await assert.rejects(existing.stage(data,b,()=>{throw Error('cancelled');}),/cancelled/);
 assert.deepEqual(await fs.readdir(path.join(home,'transfers')),[]);
 assert.equal(state(home).id,'original');
 assert.deepEqual(await originalFiles(home),before);
 const stale=state(home);
 await existing.stage(data,b);
 await assert.rejects(stale.stage(data,b));
 assert.equal((await fs.readdir(path.join(home,'transfers'))).length,1);
 const staged=state(home);staged.confirm();
 assert.deepEqual(await originalFiles(home),before);
});

test('malformed routing data never resolves arbitrary paths',async t=>{
 const {home}=await setup(t);
 const file=path.join(home,'aster-profiles.json');
 for(const order of [['original','original'],['..','original'],['outside'],['original','../other']]){
  await fs.writeFile(file,JSON.stringify({v:1,status:'stable',order}));
  assert.throws(()=>state(home));
 }
});
