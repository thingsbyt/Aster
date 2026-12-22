'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const os=require('node:os');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
test('the text composer retains its controls and has no audio acquisition or installation surface',()=>{
 const html=read('index.html'),book=require('../aster-handbook');
 for(const id of ['prompt','attach','session-settings-btn','team-open','send','stop']){
  assert.equal(html.split('id="'+id+'"').length,2,id);
 }
 for(const file of ['index.html','preload.js','renderer.js','desk.js','main.js','package.json']){
  assert.doesNotMatch(read(file),/getUserMedia|MediaRecorder|dictat(?:e|ion)|voiceSettings|desktop-speech|whisper-cli|voice-stream/i,file);
 }
 assert.ok(!book.controlIndex.some(c=>c.id==='voice'));
 assert.deepEqual(book.sections.map(s=>s.id),require('./arena-growth-recording.json').topics.map(x=>x.id));
});
test('the main window always denies permissions, including audio requests paired with other media',()=>{
 const src=read('main.js'),start=src.indexOf('  win.webContents.session.setPermissionCheckHandler(');
 assert.ok(start>0);
 const session={setPermissionCheckHandler(fn){this.check=fn;},setPermissionRequestHandler(fn){this.request=fn;}};
 const win={webContents:{session}};
 vm.runInNewContext(src.slice(start,src.indexOf('  if(smoke&&!previewOcclusionCheck)',start)),{win});
 for(const mediaTypes of [['audio'],['video'],['audio','video'],[]]){
  assert.equal(session.check(win.webContents,'media','',{mediaType:mediaTypes[0]}),false);
  const replies=[];
  session.request(win.webContents,'media',answer=>replies.push(answer),{mediaTypes,isMainFrame:true});
  assert.deepEqual(replies,[false]);
 }
});
test('old microphone measurements survive export without affecting active sensing',()=>{
 const {Companion}=require('../defender-companion'),capsule=require('../pip-capsule');
 const c=new Companion({policy:()=>({learn:true,act:true})});
 c.sense('dictation',false);c.sense('vision',true);
 const before=JSON.stringify(c.book.channels);
 assert.deepEqual(capsule.curiosity(c).map(x=>x.name),['vision']);
 assert.deepEqual(capsule.capture(c).channels.dictation,c.book.channels.dictation);
 assert.equal(JSON.stringify(c.book.channels),before);
});
test('opening a prior handbook snapshot preserves its learned decisions and original disk bytes',async t=>{
 const {Growth}=require('../arena-study'),C=require('../arena-coordination');
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'aster-text-profile-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const open=()=>new Growth({folder,encoderFactory:()=>null}).load();
 const g=await open();await g.train();
 const expected=structuredClone(g.state);
 expected.misses=1;
 expected.lessons=[{id:'voice',before:1,after:3,kept:true,source:'Exploration'}];
 const data={...expected,version:'d86c61d4a6dc5830701960c5ab54034eb8c9e3ed5bcb9e0088ccab74ce068e3a'};
 const prior=JSON.stringify({data,digest:C.hash(data)});
 fs.writeFileSync(g.file,prior);
 const after=await open();
 assert.deepEqual(after.state,expected);
 assert.equal(fs.readFileSync(g.file,'utf8'),prior);
 await after.save(after.state,after.epoch);
 const saved=JSON.parse(fs.readFileSync(g.file,'utf8'));
 assert.equal(saved.data.version,data.version);
 assert.equal(saved.digest,C.hash(saved.data));
 assert.deepEqual((await open()).state,expected);
 fs.writeFileSync(g.file,prior.replace('"misses":1','"misses":2'));
 assert.equal((await open()).state,null);
});
