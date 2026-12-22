'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events');

// Load the real adapters with a virtual OS. Never create an actual user profile,
// run a host program or connect to a desktop session.
function fixture(platform){
 const windows=platform==='win32',paths=windows?path.win32:path.posix;
 const home=windows?'D:\\Synthetic User':'/Users/Synthetic User';
 const appData=paths.join(home,windows?'AppData\\Roaming':'Library/Application Support');
 const documents=paths.join(home,'Documents'),created=[],commands=[];
 const app=Object.assign(new EventEmitter(),{
  paths:{appData,documents},getPath(k){return this.paths[k];},setPath(k,v){this.paths[k]=v;},
  setName(v){this.name=v;},setAppUserModelId(v){this.id=v;},commandLine:{appendSwitch(name){commands.push(name);}}
 });
 let desktop;
 function load(name){
  const module={exports:{}};
  const imports=key=>{
   if(key==='node:path')return paths;
   if(key==='node:fs')return {mkdirSync:d=>created.push(d),existsSync:()=>false};
   if(key==='node:child_process')return {execFile(){commands.push('execFile');throw Error('No host commands permitted');},spawn(){commands.push('spawn');throw Error('No host commands permitted');}};
   if(key==='./desktop-platform')return desktop;
   return require(key);
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../'+name),'utf8'),{module,Buffer,require:imports,__dirname:home,process:{platform,env:{SystemRoot:'D:\\Windows'}}});
  return module.exports;
 }
 desktop=load('desktop-platform');
 return {app,appData,documents,paths,home,created,commands,desktop,load};
}
for(const platform of ['win32','darwin']){
 test(platform+' keeps production, practice, player and test profiles separate',()=>{
  const {app,appData,documents,paths,created,commands,desktop}=fixture(platform);
  let activated=false;
  desktop.configureDesktop(app,()=>activated=true);
  app.emit('activate');
  assert.equal(activated,platform==='darwin');
  assert.deepEqual(commands,platform==='darwin'?[]:['disable-backgrounding-occluded-windows']);
  for(const [kind,folder] of [['desktop','aster-desktop-v1'],['practice','aster-desktop-practice-v1'],['arcade','aster-desktop-arcade-v1']]){
   const info=desktop.configureProfile(app,kind);
   assert.equal(info.userData,paths.join(appData,folder));
   assert.equal(app.paths.userData,info.userData);
   assert.equal(app.paths.sessionData,info.userData);
   assert.equal(created.at(-1),info.userData);
   if(kind==='desktop')assert.equal(app.id,platform==='win32'?'local.aster.desktop':undefined);
  }
  desktop.setProfilePaths(app,paths.join(appData,'smoke'));
  assert.equal(new Set(created).size,4);
  assert.equal(app.paths.sessionData,created[3]);
  assert.throws(()=>desktop.configureProfile(app,'../other'));
  assert.equal(desktop.workspace(app),paths.join(documents,'Aster Desktop','Aster Workspace'));
  assert.equal(desktop.workspace(app,true),paths.join(documents,'Aster Desktop Practice','Aster Workspace'));
 });
}
test('Mac reports the missing isolated runner without invoking the host Python interpreter',async()=>{
 const {commands,desktop,load}=fixture('darwin');
 assert.equal(desktop.wslExecutable(),null);
 const sandbox=load('coding-sandbox');
 const caps=await sandbox.probePythonCapabilities();
 assert.ok(caps.unavailable&&!caps.probed);
 assert.match(sandbox.formatPythonCapabilities(caps),/worksheet/);
 assert.throws(()=>sandbox.runPython('print(10)'),/no isolated WSL/);
 assert.equal(load('article-extractor').available(),false);
 await assert.rejects(load('emergency-stop').stopStrataLaunch(),/terminal/);
 assert.deepEqual(commands,[]);
});
test('optional encoder searches known installations and resolves packaged Python outside ASAR',()=>{
 const win=fixture('win32'),mac=fixture('darwin');
 assert.equal(win.desktop.wslExecutable(),'D:\\Windows\\System32\\wsl.exe');
 const io={readdirSync:()=>['Python39','Python311','Python313'],existsSync:p=>!p.includes('Python313')};
 assert.match(win.desktop.encoderPython(win.home,'win32',io),/Python311\\python\.exe$/);
 assert.equal(mac.desktop.encoderPython(mac.home,'darwin',io),'/opt/homebrew/bin/python3');
 assert.equal(mac.desktop.encoderPython(mac.home,'darwin',{existsSync:p=>p==='/usr/bin/python3'}),null);
 assert.equal(mac.desktop.nativeFile('/Applications/Aster.app/Contents/Resources/app.asar','scripts','local-encoder.py'),
   '/Applications/Aster.app/Contents/Resources/app.asar.unpacked/scripts/local-encoder.py');
 assert.equal(win.desktop.nativeFile('D:\\Apps\\Aster','scripts','local-encoder.py'),'D:\\Apps\\Aster\\scripts\\local-encoder.py');
});

for(const platform of ['win32','darwin'])test(platform+' first launch is empty beside a populated older edition and the second launch keeps only new work',async t=>{
 const {Store}=require('../store'),{ChatStore}=require('../chat-store');
 const {PipHabitat}=require('../unit-pip-habitat');
 const {state}=require('../transfer-profiles');
 const {configureProfile,workspace}=require('../desktop-platform');
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'aster-clean-start-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const appData=path.join(root,'support'),documents=path.join(root,'documents');
 const makeApp=()=>({paths:{appData,documents},getPath(k){return this.paths[k];},
  setPath(k,v){this.paths[k]=v;},setName(){},setAppUserModelId(){}});
 const old=path.join(appData,'aster-private-0141');
 const previous=await new Store(old).load();
 await previous.add('memories',{text:'Only in the old profile',category:'interest'});
 await previous.addDomain('private.example',{mode:'interactive'});
 const chats=await new ChatStore(old).load();
 await chats.append(chats.data.activeId,'user','Previous conversation');
 const pip=await new PipHabitat(old).load();
 await pip.save();
 // A broken import pointer in the former profile must not affect startup.
 fs.writeFileSync(path.join(old,'aster-profiles.json'),'incomplete');
 for(const folder of ['aster-practice-0141','aster-pip-arcade-v1']){
  fs.mkdirSync(path.join(appData,folder));
  fs.writeFileSync(path.join(appData,folder,'Cookies'),'old session');
 }
 for(const folder of ['Aster 0141','Aster Practice 0141 Workspace']){
  const dir=path.join(documents,folder,'Aster Workspace');
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'notes.txt'),'private');
 }
 const before=fs.readdirSync(old).map(name=>[name,fs.readFileSync(path.join(old,name))]);
 const ids=new Set([pip.passport.thing_id]);
  for(const kind of ['desktop','practice','arcade']){
   const app=makeApp(),first=configureProfile(app,kind,platform);
   assert.equal(app.paths.sessionData,first.userData);
   assert.notEqual(app.paths.sessionData,old);
   assert.deepEqual(fs.readdirSync(first.userData),[]);
   if(kind==='arcade')continue;
   const route=state(first.userData);
   assert.equal(route.id,'original');
   assert.equal(route.dir,first.userData);
   assert.equal(fs.existsSync(route.workspace(workspace(app,kind==='practice'))),false);
   const store=await new Store(route.dir).load(),s=store.list();
   for(const k of ['domains','autoActionDomains','memories'])assert.deepEqual(s[k],[]);
   assert.ok(s.skills.every(skill=>skill.id.startsWith('builtin-')));
   assert.deepEqual(s.sitePermissions,{});
   const empty=await new ChatStore(route.dir).load();
   assert.deepEqual((await empty.get(empty.data.activeId)).entries,[]);
   const learner=await new PipHabitat(route.dir).load();
   const {thing_id,generation,learning_updates,lifetime_interactions,episodes_completed}=learner.passport;
   assert.ok(!ids.has(thing_id));ids.add(thing_id);
   assert.deepEqual([generation,learning_updates,lifetime_interactions,episodes_completed],[0,0,0,0]);
   await learner.save();
   await store.add('memories',{text:'New edition only',category:'interest'});
   const again=configureProfile(makeApp(),kind,platform);
   assert.equal((await new PipHabitat(again.userData).load()).passport.thing_id,thing_id);
   assert.deepEqual((await new Store(again.userData).load()).list().memories.map(m=>m.text),['New edition only']);
  }
 for(const [name,bytes] of before)assert.deepEqual(fs.readFileSync(path.join(old,name)),bytes);
 assert.equal((await new Store(old).load()).list().memories[0].text,'Only in the old profile');
});
