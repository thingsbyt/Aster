'use strict';
// Exercise the shipped composer and native dialog. Only Electron IPC is simulated.
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

function install(){
 const endpoint='http://127.0.0.1:8081/v1',chats=[{id:'one',title:'One'},{id:'two',title:'Two'}];
 const fx=window.fixture={active:'one',asked:0,stores:[],privateCalls:[],revoked:[],votes:[],check:0,settings:{},delay:false};
 window.fieldwork=new Proxy({
  connect:async()=>({model:'fixture',endpoint}),
  listChats:async()=>({activeId:fx.active,chats}),
  getChat:async id=>{fx.active=id;return {...chats.find(c=>c.id===id),entries:[],agentReports:[]};},
  savedItems:async()=>({settings:{harnessMode:'unit'}}),
  asterStatus:async()=>({route:{endpoint,slots:2,displayModel:'fixture',model:'fixture',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
  unitWorkbench:async()=>({chatId:fx.active,harnessMode:'unit',running:false,blocks:[],stats:{}}),
  sandboxSessionStatus:async()=>false,
  chooseAttachments:async()=>[{id:'file',kind:'file',name:'notes.txt'}],
  chatPreflight:async()=>({ok:false,kind:'context',category:'credential',ticket:'lesson',allowOnce:true,
   onceId:'grant'+(++fx.check),expiresAt:Date.now()+120000,...fx.settings}),
  privacyFeedback:async(...args)=>{fx.votes.push(args);return {ok:true,changed:false};},
  openPrivateEntry:async(...args)=>{fx.stores.push(args);return {status:'saved'};},
  cancelPrivateOnce:async id=>{fx.revoked.push(id);},
  sendPrivateOnce:async(...args)=>{
   fx.privateCalls.push(args);
   if(fx.delay)return new Promise(resolve=>fx.resolve=resolve);
   return {ok:true,answer:'Private fixture reply <em>plain</em>'};
  },
  ask:async()=>{fx.asked++;return 'Unexpected dispatch';}
 },{get:(obj,key)=>obj[key]||(()=>Promise.resolve({}))});
}

async function run(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await browser.newPage({viewport:{width:1220,height:880},reducedMotion:'reduce'});
  const errors=[];
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>{errors.push('Unexpected request');return r.abort();});
  await p.addInitScript(install);
  await p.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href);
  await p.waitForFunction(()=>window.asterWorkHost?.state().connected&&window.asterWorkHost.state().chatId==='one');
  const dialog=p.locator('#private-choice'),once=dialog.locator('button',{hasText:'Send once to local model'});
  const close=dialog.locator('.private-cancel');
  const send=async(text='synthetic draft',settings={})=>{
   await p.evaluate(v=>{fixture.settings=v;},settings);
   await p.fill('#prompt',text);await p.click('#send');
   await p.waitForFunction(()=>!document.getElementById('prompt').value);
  };
  const count=()=>p.evaluate(()=>fixture.privateCalls.length);
  await send();await dialog.waitFor();
  assert.doesNotMatch(await dialog.innerHTML(),/synthetic draft|grant1|lesson/);
  assert.equal(await p.evaluate(()=>document.activeElement.textContent),'Cancel');
  await once.evaluate(b=>b.click());
  assert.equal(await count(),0,'scripted click must be ignored');
  if(process.env.PRIVATE_UI_SHOT)await dialog.screenshot({path:process.env.PRIVATE_UI_SHOT});
  await dialog.getByText('Harmless',{exact:true}).click();
  assert.deepEqual(await p.evaluate(()=>fixture.votes),[['lesson',false]]);
  await dialog.locator('input[type=checkbox]').check();
  await p.keyboard.press('Escape');
  await send('second synthetic draft');
  assert.equal(await dialog.isVisible(),false);
  assert.equal(await count(),0);
  await p.getByRole('button',{name:'Review',exact:true}).click();
  assert.equal(await dialog.locator('input').isChecked(),true);
  await dialog.locator('input').uncheck();
  await once.focus();await p.keyboard.press('Enter');
  assert.equal(await dialog.locator('.private-answer').textContent(),'Private fixture reply <em>plain</em>');
  assert.equal(await dialog.locator('em').count(),0);
  assert.deepEqual(await p.evaluate(()=>fixture.privateCalls),[['second synthetic draft','grant2']]);
  assert.doesNotMatch(await p.locator('#messages').innerHTML(),/synthetic draft|Private fixture reply/);
  await close.click();assert.equal(await dialog.textContent(),'');

  await send('edit synthetic draft');
  const edit=dialog.getByText('Edit message',{exact:true});
  await edit.evaluate(b=>b.click());
  assert.equal(await p.inputValue('#prompt'),'');
  await edit.click();
  assert.equal(await dialog.isVisible(),false);
  assert.equal(await p.inputValue('#prompt'),'edit synthetic draft');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'prompt');
  assert.equal(await p.evaluate(()=>fixture.revoked.includes('grant3')),true);
  assert.equal(await count(),1);
  await p.evaluate(()=>window.desk.workspace());
  await p.click('.chat-row[data-chat-id="two"] .chat-item');
  await p.waitForFunction(()=>asterWorkHost.state().chatId==='two'&&!asterWorkHost.state().busy);
  assert.equal(await p.inputValue('#prompt'),'');
  await p.evaluate(()=>asterWorkHost.select('one'));
  await send('edit without local model',{allowOnce:false,unavailable:'local'});
  assert.match(await dialog.textContent(),/idle local model/);
  await edit.click();
  assert.equal(await p.inputValue('#prompt'),'edit without local model');
  assert.equal(await count(),1);
  assert.doesNotMatch(await p.locator('#messages').innerHTML(),/edit synthetic draft|edit without local model/);

  await send('fixture for storage',{kind:'personal',allowOnce:false});
  assert.equal(await once.count(),0);
  await dialog.getByText('Store privately',{exact:true}).click();
  assert.deepEqual(await p.evaluate(()=>fixture.stores),[[]]);await close.click();
  await p.locator('#defender').first().click();
  await p.getByText('Manage private entries',{exact:true}).click();
  assert.deepEqual(await p.evaluate(()=>fixture.stores),[[],[]]);
  await p.keyboard.press('Escape');

  await send('fixture deadline');
  await p.evaluate(()=>{const original=Date.now;window.restore=()=>Date.now=original;Date.now=()=>original()+121000;});
  await once.click();await p.evaluate(()=>restore());
  assert.equal(await count(),1);assert.equal(await dialog.isVisible(),false);
  await p.evaluate(()=>{fixture.delay=true;});
  await send('old chat input');await once.click();
  await p.evaluate(()=>asterWorkHost.select('two'));
  await p.evaluate(()=>fixture.resolve({ok:true,answer:'delayed reply'}));
  assert.equal(await dialog.isVisible(),false);
  assert.doesNotMatch(await p.locator('body').textContent(),/delayed reply|old chat input/);
  await send('locked fixture',{kind:'locked',allowOnce:true});
  assert.equal(await dialog.isVisible(),false);
  await send('default button fixture');
  await dialog.locator('input').check();
  await close.focus();await p.keyboard.press('Enter');
  assert.equal(await count(),2);
  await send('superseded draft');
  const review=p.locator('#desk-warning').getByText('Review',{exact:true});
  await review.waitFor();
  await p.fill('#prompt','a new draft');
  assert.equal(await review.count(),0);
  await send('pending before attachment');
  await review.waitFor();
  await p.click('#attach');await p.locator('#attachments > *').first().waitFor();
  assert.equal(await review.count(),0);
  await send('attached fixture');
  assert.equal(await dialog.isVisible(),false);
  assert.equal(await count(),2);
  assert.equal(await p.evaluate(()=>fixture.asked),0);
  assert.deepEqual(errors,[]);
  console.log('Passed private review, explicit one-use consent, session mute, storage, feedback, expiry, navigation, locks and attachments.');
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
