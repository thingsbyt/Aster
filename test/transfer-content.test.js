'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {database}=require('../private-record');
const {readContent,validateContent,writeContent}=require('../transfer-content');
const {Store}=require('../store');
const {ChatStore}=require('../chat-store');
const {UnitLibrary}=require('../unit-library');
const {LocalWiki}=require('../local-wiki');
const {ReadingRoom,catalog}=require('../reading-room');
const {toUserContent}=require('../attachments');

// Different machine identities, not a substitute for testing a real keychain.
function device(prefix) {
  return {isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'gnome_libsecret',
    encryptString:value=>Buffer.from(prefix+value),
    decryptString:value=>{
      const text=value.toString();
      if(!text.startsWith(prefix)) throw Error('Wrong device');
      return text.slice(prefix.length);
    }};
}
const source=device('first:'),target=device('second:');
async function fixture(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'aster-content-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dir=path.join(root,'source'),dest=path.join(root,'destination');
  await fs.mkdir(dir);
  return {dir,dest};
}
async function populate(dir) {
  const store=await new Store(dir,database(source,'memory')).load();
  await store.add('memories',{text:'I grow mint on the balcony.',category:'interest',source:'Saved by me'});
  const {skill}=await store.upsertSkill({name:'Inventory',description:'Check inventory',instructions:'Count each occupied shelf separately.'});
  await store.recordSkillOutcome(skill.id,{verifiedWin:true});
  await store.setPreferences('Use metric units.');
  await store.setWorkingStyle({brevity:'concise',guardrails:{listCaveats:true}});
  await store.setTheme('light');
  await store.addDomain('never-export.test',{mode:'interactive'});
  await store.setEndpoint('http://127.0.0.1:17777/v1');
  const chats=await new ChatStore(dir,database(source,'chats')).load();
  const first=chats.data.activeId;
  await chats.append(first,'user','What time is the bakery open?');
  await chats.append(first,'assistant','It opens at 8.');
  await chats.rateMessage(first,chats.data.chats[0].entries[1].id,'like','Helpful!');
  await chats.saveHistory(first,[
    {role:'system',content:'never-export'},
    {role:'user',content:[{type:'text',text:'Hours?'},{type:'image_url',image_url:{url:'never-export'}}]},
    {role:'assistant',tool_calls:[{name:'never-export'}],content:null},
    {role:'tool',content:'never-export'},
    {role:'assistant',content:'It opens at 8.',reasoning_content:'never-export'}
  ]);
  await chats.archiveMessages(first,[{role:'user',content:'My earlier question.'},{role:'tool',content:'never-export'}]);
  await chats.editChat(first,()=>Object.assign(chats.data.chats[0],{
    sandboxFiles:[{path:'never-export'}],task:{instructions:'never-export'},attachments:['never-export']
  }));
  const next=await chats.create();
  await chats.append(next.id,'user','And the train station?');
  const library=await new UnitLibrary(dir).load();
  const entry=await library.shelve({shelf:'reference',title:'Civic history',stability:'stable',
    content:'The library opened in 1908.',provenance:{url:'https://journal.example/article',title:'Archive'}});
  const wiki=new LocalWiki({file:path.join(dir,'wiki-pages.dat'),codec:database(source,'wiki-pages'),library});
  const page=await wiki.write({title:'The library',summary:'Origins',content:entry.content,
    sources:[{id:entry.id,quote:entry.content}],views:['Library opening date']},{review:async()=>true});
  const room=new ReadingRoom(path.join(dir,'reading-list.dat'),database(source,'reading-list'));
  room.follow(catalog[0].id,true);
  for(const name of ['secrets.json','model-ports.json','private-profile.dat','mcp-servers.json'])
    await fs.writeFile(path.join(dir,name),'never-export');
  return {first,second:next.id,entry,page};
}
test('transfer projects native stores, rewraps OS records, and preserves conversation and source IDs',async t=>{
  const {dir,dest}=await fixture(t);
  const {first,second,entry,page}=await populate(dir);
  const data=await readContent(dir,source);
  const serialized=JSON.stringify(data);
  assert.doesNotMatch(serialized,/never-export|17777|builtin-research|tool_calls|sitePermissions|autoActionDomains/);
  assert.equal(data.chats.activeId,second);
  assert.equal(data.memory.skills.length,1);
  assert.deepEqual(data.readingList,[catalog[0].id]);
  assert.equal(data.memory.skills[0].lineage.verifiedWins,1);
  await writeContent(dest,target,JSON.parse(serialized));
  assert.deepEqual(await readContent(dest,target),data);
  await assert.rejects(readContent(dest,source),/encryption/);
  const files=await fs.readdir(dest);
  assert.deepEqual(files.sort(),['fieldwork-chats.json','fieldwork-memory.json','reading-list.dat','unit-library.json','wiki-pages.dat']);
  for(const file of files.filter(x=>x!=='unit-library.json')) {
    const raw=await fs.readFile(path.join(dest,file),'utf8');
    assert.doesNotMatch(raw,/train station|1908|balcony|metric units/);
    assert.notEqual(raw,await fs.readFile(path.join(dir,file),'utf8'));
  }
  const store=await new Store(dest,database(target,'memory')).load();
  assert.equal(store.list().memories[0].text,'I grow mint on the balcony.');
  assert.equal(store.list().settings.preferences,'Use metric units.');
  assert.equal(store.list().settings.theme,'light');
  assert.equal(store.list().settings.workingStyle.brevity,'concise');
  assert.equal(store.list().settings.workingStyle.guardrails.listCaveats,true);
  assert.deepEqual(store.list().domains,[]);
  assert.equal(store.list().skills.filter(s=>!s.builtin)[0].instructions,'Count each occupied shelf separately.');
  const chats=await new ChatStore(dest,database(target,'chats')).load();
  assert.equal((await chats.list()).activeId,second);
  const original=await chats.get(first);
  assert.equal(original.entries[1].feedback.note,'Helpful!');
  assert.deepEqual(original.history,[{role:'user',content:'Hours?'},{role:'assistant',content:'It opens at 8.'}]);
  assert.equal(original.archive[0].text,'My earlier question.');
  const library=await new UnitLibrary(dest).load();
  assert.equal(library.get(entry.id).freshness,'needs_recheck');
  const wiki=new LocalWiki({file:path.join(dest,'wiki-pages.dat'),codec:database(target,'wiki-pages'),library});
  assert.equal(wiki.read(page.id).sources[0].id,entry.id);
  assert.deepEqual(wiki.read(page.id).problems,['recheck source']);
  const room=new ReadingRoom(path.join(dest,'reading-list.dat'),database(target,'reading-list'));
  assert.equal(room.state().following[0].id,catalog[0].id);
  await assert.rejects(writeContent(dest,target,data),/empty/);
  assert.deepEqual(await readContent(dest,target),data);
});
test('transfer rejects hidden grants, credentials, file references, tool calls and malformed input before writing',async t=>{
  const {dir,dest}=await fixture(t);
  await populate(dir);
  const data=await readContent(dir,source);
  for(const mutate of [
    d=>d.memory.settings.endpoint='https://remote.invalid',
    d=>d.memory.settings.workingStyle.guardrails.autoGrant=true,
    d=>d.chats.chats[0].history.push({role:'tool',content:'done'}),
    d=>d.chats.chats[0].history[0].tool_calls=[],
    d=>d.chats.chats[0].entries[1].feedback.note='Bearer fakecredential',
    d=>d.chats.chats[0].entries[0].text='C:\\Users\\Example\\file.txt',
    d=>d.memory.memories[0].source='file:///Users/example/private',
    d=>d.memory.skills[0].instructions='mcp_token=placeholder',
    d=>d.library.entries[0].provenance.url='javascript:alert(1)',
    d=>d.library.entries[0].routine={steps:[]},
    d=>d.wiki.pages[0].sources[0].account={name:'example'},
    d=>d.readingList.push('https://feed.invalid'),
    d=>d.chats.chats.push(d.chats.chats[0]),
    d=>d.chats.chats[0].history[0].role='system',
    d=>Object.setPrototypeOf(d.memory.skills[0],{builtin:true}),
    d=>Object.defineProperty(d,'__proto__',{value:{},enumerable:true}),
    d=>Object.defineProperty(d.memory,'surprise',{get(){throw Error('unsafe access');}}),
    d=>d.wiki.log[0].revision=Infinity,
    d=>d.chats.activeId='missing',
    d=>d.chats.chats[0].id='../escape'
  ]) {
    const bad=structuredClone(data);mutate(bad);
    assert.throws(()=>validateContent(bad),/transfer|Review|Library/);
    await assert.rejects(writeContent(dest,target,bad));
  }
  await assert.rejects(fs.stat(dest),{code:'ENOENT'});
});
test('empty profile has no read-time side effects or random chat creation, OS encryption is required to write',async t=>{
  const {dir,dest}=await fixture(t);
  const data=await readContent(dir,source);
  assert.deepEqual(await fs.readdir(dir),[]);
  assert.deepEqual(data.chats,{activeId:null,chats:[]});
  await assert.rejects(writeContent(dest,{...target,isEncryptionAvailable:()=>false},data),/OS storage/);
  await fs.mkdir(dest);
  await writeContent(dest,target,data);
  assert.deepEqual(await readContent(dest,target),data);
});
test('a corrupt or incorrectly labelled native record stops the transfer',async t=>{
  const {dir}=await fixture(t);
  await populate(dir);
  const destination=path.join(dir,'fieldwork-chats.json');
  await fs.copyFile(path.join(dir,'fieldwork-memory.json'),destination);
  await assert.rejects(readContent(dir,source),/chats.*integrity/);
  await fs.writeFile(destination,'malformed');
  await assert.rejects(readContent(dir,source),/chats.*integrity/);
});
test('legacy transcript export is repeatable and never carries attachment bodies or executable routines',async t=>{
  const {dir,dest}=await fixture(t);
  const {first}=await populate(dir);
  const chats=await new ChatStore(dir,database(source,'chats')).load();
  const message={role:'user',content:toUserContent('Find duplicates.',[
    {kind:'text',name:'private.txt',text:'never-export'},
    {kind:'image',name:'photo.jpg',data:'data:image/jpeg;base64,never-export'}
  ])};
  await chats.saveHistory(first,[message]);
  await chats.archiveMessages(first,[message]);
  await chats.editChat(first,()=>{delete chats.data.chats[0].entries[0].id;});
  const library=await new UnitLibrary(dir).load();
  library.data.entries.push({shelf:'routine',routine:{steps:['never-export']}});
  await library.save();
  const data=await readContent(dir,source);
  assert.deepEqual(await readContent(dir,source),data);
  assert.doesNotMatch(JSON.stringify(data),/never-export|private\.txt|photo\.jpg/);
  assert.match(data.chats.chats[0].archive.at(-1).text,/Find duplicates/);
  await writeContent(dest,target,data);
  assert.deepEqual(await readContent(dest,target),data);
});
test('suspect native text stops export without echoing its contents',async t=>{
  const {dir}=await fixture(t);
  const store=await new Store(dir,database(source,'memory')).load();
  await store.add('memories',{text:'The folder is /Users/test/never-export',source:'me'});
  await assert.rejects(readContent(dir,source),e=>e.message.includes('memory 1')&&!e.message.includes('never-export'));
});
test('explicit export fallback counts whole conversations, selects a surviving chat, and leaves originals alone',async t=>{
  const {dir,dest}=await fixture(t);
  const {first,second}=await populate(dir);
  const chats=await new ChatStore(dir,database(source,'chats')).load();
  const counts=[],options={omitSensitiveChats:true,onOmit:n=>counts.push(n)};
  await chats.editChat(first,()=>chats.data.chats[0].entries.unshift({kind:'activity',text:'Transient trace'}));
  const before=await readContent(dir,source,options);
  assert.deepEqual(before.chats.chats[0].entries.map(e=>e.kind),['user','assistant']);
  assert.equal(before.chats.activeId,second);
  await chats.append(second,'user','Old path /Users/sample/notes');
  const third=await chats.create();
  await chats.append(third.id,'assistant','Do not preserve part of this conversation.');
  await chats.saveHistory(third.id,[{role:'user',content:'api_key=fake-test-value'}]);
  const original=await fs.readFile(chats.file);
  await assert.rejects(readContent(dir,source),/Review conversation/);
  await assert.rejects(readContent(dir,source,{omitSensitiveChats:true}),/omission reporting/);
  const partial=await readContent(dir,source,options);
  assert.deepEqual(counts,[0,2]);
  assert.deepEqual(partial.chats,{activeId:first,chats:[before.chats.chats[0]]});
  assert.deepEqual(await fs.readFile(chats.file),original);
  await writeContent(dest,target,partial);
  assert.deepEqual(await readContent(dest,target),partial);
  await chats.append(first,'user','C:\\Users\\sample\\notes');
  assert.deepEqual((await readContent(dir,source,options)).chats,{activeId:null,chats:[]});
  assert.deepEqual(counts,[0,2,3]);
  // Untrusted files cannot opt in to this fallback or supply activity entries.
  assert.throws(()=>validateContent({...before,omitSensitiveChats:true}));
  before.chats.chats[0].entries.push({kind:'activity',text:'Unexpected log'});
  assert.throws(()=>validateContent(before));
});
test('chat fallback never omits malformed chats or other sensitive stores',async t=>{
  const {dir}=await fixture(t),{first}=await populate(dir);
  const options={omitSensitiveChats:true,onOmit:()=>assert.fail('No result should be reported')};
  const chats=await new ChatStore(dir,database(source,'chats')).load();
  await chats.editChat(first,()=>chats.data.chats[0].entries[0].kind='admin');
  await assert.rejects(readContent(dir,source,options),/Invalid.*conversation/);
  const store=await new Store(dir,database(source,'memory')).load();
  await store.add('memories',{text:'api_key=fake-test-value'});
  await assert.rejects(readContent(dir,source,options),/Review memory/);
});
