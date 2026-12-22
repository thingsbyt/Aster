'use strict';
// Run with Playwright and CHROME pointing at a local Chromium executable.
const path=require('node:path');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {parse}=require('../team-request');

function installBridge(){
 const handlers=[],endpoint='http://127.0.0.1:8081/v1',chat={id:'1',title:'Team test'};
 const fixture=window.fixture={checks:[],requests:[],slots:2,emit:(type,value)=>handlers.forEach(cb=>cb({type,value}))};
 window.fieldwork=new Proxy({
  connect:async()=>({model:'offline-test',endpoint}),
  onEvent:cb=>handlers.push(cb),
  listChats:async()=>({activeId:'1',chats:[chat]}),
  getChat:async()=>({...chat,entries:[],agentReports:[]}),
  savedItems:async()=>({settings:{harnessMode:'unit'}}),
  asterStatus:async()=>({route:{endpoint,slots:fixture.slots,displayModel:'offline-test',model:'offline-test',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
  unitWorkbench:async()=>({chatId:'1',harnessMode:'unit',running:false,blocks:[],stats:{}}),
  sandboxSessionStatus:async()=>false,
  chatPreflight:async text=>{fixture.checks.push(text);return true;},
  ask:async text=>{fixture.requests.push(text);return new Promise(resolve=>fixture.done=resolve);}
 },{get:(obj,k)=>obj[k]||(()=>Promise.resolve({}))});
}
async function check(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await browser.newPage({viewport:{width:1210,height:850},reducedMotion:'reduce'}),errors=[];
  p.setDefaultTimeout(4500);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>{errors.push('Unexpected external request');return r.abort();});
  await p.addInitScript(installBridge);
  await p.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href);
  const hit=async id=>{
   const el=p.locator('#'+id);
   await el.scrollIntoViewIfNeeded();
   assert.ok(await el.evaluate(e=>{
    const r=e.getBoundingClientRect();
    return r.width>0&&r.height>0&&r.right<=innerWidth&&r.bottom<=innerHeight&&e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
   }),id+' should be reachable');
  };
  const shot=name=>process.env.ASTER_TEAM_SHOTS?p.screenshot({path:path.join(process.env.ASTER_TEAM_SHOTS,name+'.png')}):null;
  await p.waitForFunction(()=>document.querySelector('#dot.connected'));
  await shot('team-start');
  await hit('team-open');
  await p.fill('#prompt','Organize a short community event.');
  await p.click('#team-open');
  assert.equal(await p.inputValue('#team-brief'),'Organize a short community event.');
  assert.match(await p.textContent('#team-capacity'),/2 model slots/);
  await shot('team-dialog');
  await p.click('#team-cancel');
  assert.equal(await p.inputValue('#prompt'),'Organize a short community event.');
  await p.click('#team-open');
  await p.fill('[aria-label="Role 1"]','Planner');
  await p.fill('[aria-label="Role 2"]','Reviewer');
  await p.fill('#team-task-1','Outline a schedule');
  await p.fill('#team-task-2','Outline a schedule');
  await p.click('#team-start');
  assert.match(await p.textContent('#team-error'),/different assignment/);
  await p.fill('#team-task-2','Spot accessibility gaps');
  await p.click('#team-start');
  await p.waitForFunction(()=>window.fixture.requests.length===1);
  const calls=await p.evaluate(()=>({requested:window.fixture.requests,checked:window.fixture.checks}));
  assert.deepEqual(calls.requested,calls.checked);
  const team=parse(calls.requested[0]);
  assert.equal(team.assignments.length,2);
  assert.equal(team.assignments[1].role,'Reviewer');
  assert.equal(team.context,'Organize a short community event.');
  assert.ok(await p.isDisabled('#team-open'));
  await p.evaluate(jobs=>{
   for(const a of jobs)window.fixture.emit('agent-visual',{label:a.role,assignment:a.task,activity:'Working',startedAt:Date.now()});
  },team.assignments);
  await p.click('#agent-tray summary');
  assert.equal(await p.locator('#agent-cards .agent-card').count(),2);
  assert.match(await p.textContent('#agent-cards'),/Spot accessibility gaps/);
  await p.evaluate(()=>{window.fixture.done('Combined result');window.fixture.slots=1;});
  await p.waitForFunction(()=>!document.querySelector('#team-open').disabled);
  await p.setViewportSize({width:1050,height:600});
  await p.evaluate(()=>window.fixture.emit('layout',{chatWidth:210,assistantWidth:300,left:510}));
  await hit('team-open');
  await hit('send');
  await shot('team-small');
  await p.locator('#agent-tray summary').scrollIntoViewIfNeeded();
  await shot('team-cards');
  await p.locator('#agent-cards .agent-card').nth(1).click();
  await p.click('#agent-tray summary');
  await p.click('#team-open');
  assert.match(await p.textContent('#team-capacity'),/one at a time/);
  await p.selectOption('#team-mode','research');
  for(let i=1;i<=3;i++)await p.fill('#team-task-'+i,'Check source '+i);
  await p.click('#team-start');
  await p.waitForFunction(()=>window.fixture.requests.length===2);
  const second=parse(await p.evaluate(()=>window.fixture.requests[1]));
  assert.deepEqual(second.tasks,['Check source 1','Check source 2','Check source 3']);
  assert.deepEqual(errors,[]);
  console.log('Team launcher, preflight, agent cards, two specialists, three researchers and 300px sidebar passed.');
 }finally{await browser.close();}
}
check().catch(e=>{console.error(e);process.exitCode=1;});
