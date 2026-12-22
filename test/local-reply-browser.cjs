'use strict';
// Exercise the real main-process display callback and shipped renderer.
// Only the bridge, local chat storage and clipboard are simulated.
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {localReply}=require('../local-reply');
const {screen}=require('../generated-privacy');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');

function install(){
 const endpoint='http://127.0.0.1:8081/v1',chats=[{id:'one',title:'One'},{id:'two',title:'Two'}];
 const fx=window.fixture={active:'one',entries:{one:[],two:[]},copies:[],exports:[],events:[],requests:[]};
 const list=()=>({activeId:fx.active,chats});
 fx.emit=packet=>fx.events.forEach(handler=>handler(structuredClone(packet)));
 window.fieldwork=new Proxy({
  onEvent:f=>{fx.events.push(f)},
  connect:async()=>({model:'fixture',endpoint}),listChats:async()=>list(),
  getChat:async id=>{fx.active=id;return {...chats.find(c=>c.id===id),entries:structuredClone(fx.entries[id]),agentReports:[]}},
  savedItems:async()=>({settings:{harnessMode:'unit'}}),
  asterStatus:async()=>({route:{endpoint,slots:2,displayModel:'fixture',model:'fixture',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
  unitWorkbench:async()=>({chatId:fx.active,harnessMode:'unit',running:false,blocks:[],stats:{}}),
  sandboxSessionStatus:async()=>false,
  chatPreflight:async()=>({ok:true}),
  ask:(...args)=>{fx.requests.push(args);return new Promise(resolve=>{fx.resolve=resolve})},
  copy:async s=>{fx.copies.push(s)},
  copyRun:async(...args)=>{fx.exports.push(args);return {redactions:0}},
  recordChat:async(id,kind,text)=>{
   const entryId='e'+fx.entries[id].length;
   fx.entries[id].push({id:entryId,kind,text});return {...list(),entryId};
  }
 },{get:(obj,key)=>obj[key]||(()=>Promise.resolve({}))});
}

async function run(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||process.env.CHROMIUM_BINARY});
 try{
  const p=await browser.newPage({viewport:{width:1260,height:870},reducedMotion:'reduce',offline:true});
  const errors=[],network=[];
  p.setDefaultTimeout(18000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())});
  await p.addInitScript(install);
  await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
  await p.waitForFunction(()=>window.asterWorkHost?.state().connected&&window.asterWorkHost.state().chatId==='one');
  const raw='FixtureSecret937, my password is ExampleText172.\n<img src="https://example.invalid/canary" onerror="window.x=1">\n**markdown stays literal** [link](https://example.invalid)';
  const packets=[];
  let active='one';
  const send=localReply('one',()=>active,(type,value)=>packets.push({type,value}));
  const message={role:'assistant',content:raw},holds=[];
  const result=screen(message,'stop',boundary(new SecretVault()).check,kind=>holds.push(kind),send);
  assert.deepEqual(holds,[]);assert.deepEqual(result,{});
  const receipt=message.content;
  assert.equal(packets.length,1);assert.ok(receipt&&!receipt.includes('FixtureSecret'));
  const deliver=()=>p.evaluate(packet=>fixture.emit(packet),packets[0]);
  const local=p.locator('#messages .local-model-reply');
  const verify=async()=>{
   assert.equal(await local.count(),1);
   assert.equal(await local.locator('.local-reply-text').textContent(),raw);
   assert.equal(await local.locator('img,script,em,strong,a,button').count(),0);
   assert.equal(await p.evaluate(()=>document.body.textContent.split('FixtureSecret937').length-1),1);
   assert.equal(await p.locator('[title*="FixtureSecret937"]').count(),0);
   assert.doesNotMatch(await p.locator('#messages').textContent(),/Reply shown only on this device/);
   assert.equal(await p.evaluate(()=>window.x),undefined);
  };
  let index=0;
  const checkCopy=async()=>{
   index++;
   await p.click('#copy-chat');await p.click('#copy-full-run');
   await p.waitForFunction(n=>fixture.exports.length>=n&&fixture.copies.length>=n,index);
   const records=await p.evaluate(()=>[fixture.entries,fixture.copies,fixture.exports,fixture.requests,JSON.stringify(localStorage),JSON.stringify(sessionStorage)]);
   for(const s of [records[1][index-1],records[2][index-1]])assert.match(JSON.stringify(s),/Ordinary public question/);
   assert.doesNotMatch(JSON.stringify(records),/FixtureSecret937|ExampleText172|example\.invalid/);
  };
  const startStream=text=>p.evaluate(value=>{
   fixture.emit({type:'response-stream-start',value:''});
   fixture.emit({type:'response-stream',value});
  },text);
  const endStream=status=>p.evaluate(value=>fixture.emit({type:'response-stream-end',value}),status);
  const stream=p.locator('#messages .response-stream .message-content');
  await p.fill('#prompt','Ordinary public question');await p.click('#send');
  await p.waitForFunction(()=>!!fixture.resolve);
  await startStream(raw);
  assert.equal(await stream.textContent(),raw);
  await checkCopy();
  await endStream('complete');
  assert.equal(await stream.count(),0);
  await deliver();await local.waitFor();await verify();
  await deliver();await verify();
  await p.evaluate(answer=>fixture.resolve(answer),receipt);
  await p.waitForFunction(()=>fixture.entries.one.some(e=>e.kind==='assistant'));
  const stored=await p.evaluate(()=>fixture.entries.one.filter(e=>e.kind==='assistant').map(e=>e.text));
  assert.deepEqual(stored,[receipt]);await verify();await checkCopy();
  await p.evaluate(()=>asterWorkHost.select('two'));active='two';
  assert.equal(send(raw),null);
  await deliver();
  assert.equal(await local.count(),0);
  assert.doesNotMatch(await p.locator('body').textContent(),/FixtureSecret937|ExampleText172/);
  await p.evaluate(()=>asterWorkHost.select('one'));active='one';
  await verify();await checkCopy();
  const interrupted='ExampleText172 is an interrupted response.';
  await startStream(interrupted);await endStream('interrupted');
  assert.equal(await stream.textContent(),interrupted);
  await checkCopy();
  assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
  console.log('Passed local display, inert full reply, deduplication, storage, both clipboard paths, chat ownership, replay, live and interrupted streams.');
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
