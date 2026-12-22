'use strict';
// Run with Playwright and CHROME pointing at a local Chromium executable.
// This fixture replaces only the Electron boundary. Use the shipped page,
// composer preflight, chat switching, feedback buttons and task lifecycle.
const path=require('node:path');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {continuation}=require('../genesis-project');

function installBridge(){
 const handlers=[],endpoint='http://127.0.0.1:8081/v1';
 const chats=[{id:'one',title:'First'},{id:'two',title:'Second'}];
 const fx=window.fixture={
  active:'one',selected:[],checks:[],requests:[],votes:[],talk:[],overlays:[],syncs:0,
  task:{id:'two',build:true,status:'stopped'},allowed:true,tools:[],
  row:{id:'first',label:'Rechecked the result',at:Date.now(),step:4,end:'pending'},
  emit:(type,value)=>handlers.forEach(cb=>cb({type,value}))
 };
 window.fieldwork=new Proxy({
  connect:async()=>({model:'offline-test',endpoint}),
  onEvent:cb=>handlers.push(cb),
  listChats:async()=>({activeId:fx.active,chats}),
  getChat:async id=>{
   fx.selected.push(id);
   fx.active=id;
   return {...chats.find(chat=>chat.id===id),entries:[],agentReports:[]};
  },
  savedItems:async()=>({settings:{harnessMode:'unit'}}),
  asterStatus:async()=>({route:{endpoint,slots:2,displayModel:'offline-test',model:'offline-test',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
  unitWorkbench:async()=>({chatId:fx.active,harnessMode:'unit',running:false,blocks:[],stats:{}}),
  sandboxSessionStatus:async()=>false,
  chooseAttachments:async()=>[{id:'attach',kind:'file',name:'draft.txt'}],
  openArtifacts:async()=>fx.tools.push('artifacts'),
  openPipArcade:async()=>fx.tools.push('arcade'),
  pipStudio:async()=>({chatId:fx.active,running:!!fx.live,tasks:[{...fx.task}],skills:[],decisions:[]}),
  setOverlayOpen:async active=>fx.overlays.push(active),
  companion:async (action,payload)=>{
   if(action==='pip-talk'){fx.talk.push(payload);return {name:'Pip',answer:'Decision history',rows:[fx.row]};}
   if(action==='pip-rate'){fx.votes.push(payload);return {item:{vote:payload.vote},effect:'Saved'};}
   return {};
  },
  chatPreflight:async (text,ids)=>{
   fx.checks.push({text,ids});
   if(fx.delay)return new Promise(resolve=>fx.continueCheck=resolve);
   return fx.allowed;
  },
  ask:async (text,ids,report,scope,options)=>{
   fx.requests.push({text,ids,scope,options});
   return new Promise(resolve=>fx.done=resolve);
  }
 },{get:(obj,k)=>obj[k]||(()=>Promise.resolve({}))});
}

async function check(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const page=await browser.newPage({viewport:{width:1210,height:850},reducedMotion:'reduce'}),errors=[];
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:/,r=>{errors.push('Unexpected external request');return r.abort();});
  // Use the real one-use click guard for restricted question cards.
  const preload=require('node:fs').readFileSync(path.resolve(__dirname,'..','preload.js'),'utf8');
  await page.addInitScript({content:'('+installBridge.toString()+')();\n'+
   '(function(require){\n'+preload+'\n})(()=>({'+
   'contextBridge:{exposeInMainWorld:(_,api)=>{fixture.answers=[];fieldwork.answerQuestion=api.answerQuestion;}},'+
   'ipcRenderer:{invoke:async(...args)=>fixture.answers.push(args)}}));'});
  await page.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href);
  await page.waitForFunction(()=>window.asterWorkHost?.state().connected&&window.asterWorkHost.state().chatId==='one');
  const state=()=>page.evaluate(()=>window.asterWorkHost.state());
  const call=(name,...args)=>page.evaluate(([key,values])=>window.asterWorkHost[key](...values),[name,args]);
  const requests=()=>page.evaluate(()=>fixture.requests);

  // Decisions should be scoped to the active chat and silent, without
  // transient transcript text, scrolling, approval cards or rating prompts.
  const decision=await page.evaluate(()=>{
   const host=window.asterWorkHost,box=document.getElementById('messages'),before=box.innerHTML;
   window.asterStudio={...window.asterStudio,sync:()=>fixture.syncs++};
   fixture.emit('pip-decision',{chatId:'two',row:fixture.row});
   const unrelated=host.state().decisions.length;
   for(let i=0;i<11;i++)fixture.emit('pip-decision',{chatId:'one',row:{...fixture.row,id:'row'+i,private:'discard'}});
   fixture.emit('pip-decision',{chatId:'one',row:{...fixture.row,id:'row10',step:10}});
   return {unrelated,unchanged:before===box.innerHTML,count:host.state().decisions.length,latest:host.state().decisions[0],syncs:fixture.syncs};
  });
  assert.equal(decision.unrelated,0);
  assert.equal(decision.unchanged,true);
  assert.equal(decision.count,8);
  assert.equal(decision.latest.step,10);
  assert.ok(!('private' in decision.latest)&&decision.syncs>0);
  assert.equal(await page.locator('.pip-choice-row').count(),0);
  await call('open','chat');
  await page.fill('#prompt','@pip history');
  await page.click('#send');
  await page.locator('.pip-choice-row button').filter({hasText:'Helpful'}).click();
  assert.deepEqual(await page.evaluate(()=>fixture.talk),[{chat:'one',text:'history'}]);
  assert.deepEqual(await page.evaluate(()=>fixture.votes),[{chat:'one',id:'first',vote:1}]);
  assert.deepEqual(await requests(),[]);

  // Preserved unsent text and denied submissions never reach the model.
  await page.fill('#prompt','unsent text');
  await assert.rejects(call('submit','unrelated'),/draft/);
  await assert.rejects(call('select','two'),/draft/);
  assert.equal(await page.inputValue('#prompt'),'unsent text');
  await page.fill('#prompt','');
  await assert.rejects(call('select','bad'),/no longer available/);
  await assert.rejects(call('submit','task',['a','b','c','d']),/three saved skills/);
  await page.click('#attach');
  await page.waitForFunction(()=>window.asterWorkHost.state().attached===1);
  await assert.rejects(call('submit','unrelated'),/attachments/);
  await assert.rejects(call('resume','two'),/attachments/);
  await page.click('#attachments button');
  await page.waitForFunction(()=>!window.asterWorkHost.state().attached);
  await page.evaluate(()=>{fixture.allowed={ok:false,kind:'private'};});
  await call('submit','test preflight',['s1']);
  assert.deepEqual(await requests(),[]);
  assert.equal((await state()).running,false);
  await page.evaluate(()=>{fixture.allowed=true;});

  // A normal submit passes explicit skill IDs once, cannot steer an active
  // task, and completes via the original reply handler.
  await call('submit','Plan a trip',['s1','s2','s1']);
  assert.equal((await state()).running,true);
  await assert.rejects(call('submit','unrelated'),/current work/);
  await assert.rejects(call('resume','two'),/current work/);
  await assert.rejects(call('open','team'),/unavailable/);
  await page.evaluate(()=>{
   const studio=document.getElementById('pip-studio');
   studio.showModal();
   fixture.emit('user-question',{id:'review',question:'Which city?',options:['Paris','Madrid']});
  });
  assert.equal(await page.locator('#pip-studio').evaluate(d=>d.open),false);
  assert.ok(await page.locator('.question-card').isVisible());
  assert.ok(await page.locator('.question-custom input').isVisible());
  await page.evaluate(()=>fixture.emit('user-question-resolved',{id:'review',status:'ended'}));
  await page.evaluate(()=>fixture.emit('user-question',{
   id:'switch',question:'Use the other wallet?',options:['Keep open','Change wallet'],optionsOnly:true
  }));
  const card=page.locator('.question-card').last();
  assert.equal(await card.locator('input,form').count(),0);
  const change=card.getByRole('button',{name:'Change wallet'});
  await change.evaluate(button=>button.click());
  const answer=()=>page.evaluate(()=>fieldwork.answerQuestion('switch','Change wallet',1));
  await assert.rejects(answer(),/button/);
  assert.deepEqual(await page.evaluate(()=>fixture.answers),[]);
  await change.click();
  await assert.rejects(answer(),/button/);
  assert.deepEqual(await page.evaluate(()=>fixture.answers),[['answer-question','switch','Change wallet',1]]);
  await page.evaluate(()=>fixture.emit('user-question-resolved',{id:'switch',status:'answered'}));
  assert.ok(await change.isDisabled());
  await page.evaluate(()=>{
   document.getElementById('pip-studio').showModal();
   fixture.emit('human-check',{host:'example.test'});
  });
  assert.equal(await page.locator('#pip-studio').evaluate(d=>d.open),false);
  assert.ok(await page.locator('#human-check').isVisible());
  await page.evaluate(()=>fixture.emit('human-check',null));
  assert.deepEqual(await requests(),[{text:'Plan a trip',ids:[],scope:undefined,options:{studioSkills:['s1','s2']}}]);
  assert.deepEqual(await page.evaluate(()=>fixture.checks.map(c=>c.text)),['@pip history','test preflight','Plan a trip']);
  await page.evaluate(()=>fixture.done('Trip plan delivered.'));
  await page.waitForFunction(()=>!window.asterWorkHost.state().busy);
  assert.match(await page.textContent('#messages'),/Trip plan delivered/);

  // A checkpoint is always a reviewable draft. Other tasks need a screened
  // goal. A stale finished task never populates a composer.
  await call('resume','two');
  const checkpoint=await state();
  assert.equal(checkpoint.chatId,'two');
  assert.equal(checkpoint.decisions.length,0);
  assert.ok(continuation(checkpoint.draft));
  assert.equal((await requests()).length,1);
  await page.fill('#prompt','');
  await page.evaluate(()=>{fixture.task={id:'two',status:'failed',build:false,canQuote:false,goal:'private'};});
  await assert.rejects(call('resume','two'),/review this task/i);
  assert.equal((await state()).draft,'');
  await page.evaluate(()=>Object.assign(fixture.task,{status:'completed',canQuote:true}));
  await assert.rejects(call('resume','two'),/no longer/);
  assert.equal((await state()).draft,'');
  await page.evaluate(()=>Object.assign(fixture.task,{status:'incomplete',goal:'Update my itinerary.'}));
  await page.evaluate(()=>{fixture.live=true;});
  await assert.rejects(call('resume','two'),/no longer/);
  await page.evaluate(()=>{fixture.live=false;});
  await call('resume','two');
  assert.match((await state()).draft,/Do not repeat[\s\S]+Update my itinerary\.$/);
  assert.equal((await requests()).length,1);
  await page.click('#send');
  await page.waitForFunction(()=>fixture.requests.length===2);
  assert.equal((await requests())[1].options,undefined);
  await page.evaluate(()=>fixture.done('Checked.'));
  await page.waitForFunction(()=>!window.asterWorkHost.state().busy);

  // Intervening edits invalidate a pending Studio preflight. There is no
  // automatic retry after a stop or a race with the normal composer.
  await page.evaluate(()=>{fixture.delay=true;});
  const pending=assert.rejects(call('submit','Start a task'),/draft changed/);
  await page.waitForFunction(()=>!!fixture.continueCheck);
  await page.fill('#prompt','My new draft');
  await page.evaluate(()=>fixture.continueCheck(true));
  await pending;
  assert.equal((await state()).draft,'My new draft');
  assert.equal((await requests()).length,2);
  await page.fill('#prompt','');
  await page.evaluate(()=>{fixture.continueCheck=null;});
  const stale=assert.rejects(call('submit','Check the calendar'),/draft changed/);
  await page.waitForFunction(()=>!!fixture.continueCheck);
  await page.evaluate(()=>{
   fixture.emit('task-running',true);
   fixture.emit('task-running',false);
   fixture.continueCheck(true);
  });
  await stale;
  assert.equal((await requests()).length,2);
  await page.fill('#prompt','');
  await call('open','skills');
  assert.match(await page.textContent('#saved-panel .sites-toolbar .sites-filter-pill.active'),/Skills/);
  await call('panel',false);
  assert.equal(await page.evaluate(()=>fixture.overlays.at(-1)),true);
  await page.click('#saved-panel .sites-close-btn');
  await call('panel',true);
  await call('panel',false);
  assert.deepEqual(await page.evaluate(()=>fixture.overlays.slice(-2)),[true,false]);
  for(const [name,id] of [['team','team-dialog'],['guide','guide-dialog'],['habitat','hab-dialog'],['training','hab-dialog']]){
   await call('open',name);
   await page.waitForSelector('#'+id+'[open]');
   if(id==='hab-dialog')assert.equal(await page.locator('#'+id).evaluate(d=>d.classList.contains('ar-open')),name==='training');
   await page.locator('#'+id).evaluate(d=>d.close());
  }
  await call('open','artifacts');
  await call('open','arcade');
  assert.deepEqual(await page.evaluate(()=>fixture.tools),['artifacts','arcade']);
  await assert.rejects(call('open','unknown'),/unavailable/);
  assert.deepEqual(errors,[]);
  console.log('Passed quiet decisions, @pip feedback, guarded launch, chat switching, reviewed recovery and tool navigation.');
 }finally{await browser.close();}
}
check().catch(e=>{console.error(e);process.exitCode=1;});
