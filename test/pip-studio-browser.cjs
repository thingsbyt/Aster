'use strict';
// Exercise the actual desk, composer and modal with only Electron IPC mocked.
const path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
function bridge(){
 const handlers=[],endpoint='http://127.0.0.1:8081/v1';
 const chats=[{id:'one',title:'Research report'},{id:'two',title:'Offline prototype'}];
 const base={family:'research',recent:[],actions:7,checks:2,passed:2,errors:1,recoveries:1,plan:[],updated:'2026-12-17T14:06:00.000Z'};
 const fx=window.fixture={active:'one',requests:[],checks:[],tasks:[
  {...base,...chats[0],goal:'Compare two reports and verify the totals against the original tables.',status:'completed',verified:true,
    recent:[{name:'read_article',ok:false},{name:'read_page',ok:true},{name:'calculate',ok:true}],skills:1,sources:2},
  {...base,...chats[1],goal:'Build an offline prototype. <img src=x onerror=alert(1)>',status:'incomplete',build:true,reason:'missing',plan:[{title:'Verify keyboard controls',status:'pending',check:'Observe a state change after input.'}]}
 ],emit:(type,value)=>handlers.forEach(cb=>cb({type,value}))};
 const stats={runs:6,verified:4,completed:5,recovered:1,errors:2};
 window.fieldwork=new Proxy({
  connect:async()=>({model:'offline-test',endpoint}),
  onEvent:cb=>handlers.push(cb),
  listChats:async()=>({activeId:fx.active,chats}),
  getChat:async id=>{fx.active=id;return {...chats.find(c=>c.id===id),entries:[],agentReports:[]}},
  savedItems:async()=>({settings:{harnessMode:'unit'}}),
  asterStatus:async()=>({route:{endpoint,slots:3,displayModel:'offline-test',model:'offline-test',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
  unitWorkbench:async()=>({chatId:fx.active,harnessMode:'unit',running:false,blocks:[],stats:{}}),
  sandboxSessionStatus:async()=>false,
  pipStudio:async()=>({chatId:fx.active,tasks:fx.tasks,slots:3,toolMode:true,skills:['Evidence review','Draft checks','Source audit','File toolkit'].map((name,i)=>({id:'s'+i,name})),
   learning:{enabled:true,persistent:true,active:true,...stats,byFamily:{research:stats},bySlots:{3:stats},byStrategy:{inspect:{verified:1,runs:1}}}}),
  setOverlayOpen:async open=>{fx.overlay=open},
  chatPreflight:async text=>{fx.checks.push(text);return true},
  ask:async(text,ids,report,scope,options)=>{fx.requests.push({text,options});return 'Done'}
 },{get:(o,k)=>o[k]||(()=>Promise.resolve({}))});
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await browser.newPage({viewport:{width:1250,height:850},reducedMotion:'reduce'}),errors=[];
  p.setDefaultTimeout(15000);p.setDefaultNavigationTimeout(60000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>{errors.push('external request');return r.abort()});
  await p.addInitScript(bridge);
  await p.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href);
  await p.waitForFunction(()=>window.asterWorkHost?.state().connected&&window.asterWorkHost.state().chatId==='one');
  const shot=async n=>{if(process.env.ASTER_STUDIO_SHOTS)await p.screenshot({path:path.join(process.env.ASTER_STUDIO_SHOTS,n+'.png')})};
  const click=sel=>p.locator(sel).first().click();
  await shot('home');
  await click('#desk-studio');
  await p.waitForSelector('#ps-detail .ps-goal');await shot('studio');
  assert.equal(await p.evaluate(()=>fixture.overlay),true);
  await click('#ps-filter');
  assert.equal(await p.locator('.ps-task').count(),1);
  assert.equal(await p.locator('#ps-detail img').count(),0);
  assert.match(await p.innerText('#ps-detail'),/Verify keyboard controls/);
  await click('[data-view="learn"]');assert.match(await p.innerText('#ps-learn'),/4 \/ 6/);
  await shot('learning');
  await click('[data-view="tools"]');assert.equal(await p.locator('.ps-card').count(),9);
  await click('[data-view="work"]');
  for(const width of [840,520,375]){
   await p.setViewportSize({width,height:700});
   assert.equal(await p.evaluate(()=>{const e=document.getElementById('ps-scroll');return e.scrollWidth<=e.clientWidth+1}),true);
  }
  await p.setViewportSize({width:1250,height:850});
  await click('#ps-detail .ps-primary');
  await p.waitForFunction(()=>document.querySelector('#prompt').value.includes('checkpoint'));
  assert.equal(await p.evaluate(()=>fixture.requests.length),0);
  await p.fill('#prompt','');
  await p.evaluate(()=>window.asterStudio.open());
  await click('#ps-pin');
  for(const i of [0,1,2])await click('[data-key="s'+i+'"]');
  assert.equal(await p.isDisabled('[data-key="s3"]'),true);
  await p.fill('#ps-prompt','Check my saved project.');
  await click('#ps-go');
  await p.waitForFunction(()=>fixture.requests.length===1);
  assert.deepEqual(await p.evaluate(()=>fixture.requests[0]),{text:'Check my saved project.',options:{studioSkills:['s0','s1','s2']}});
  assert.deepEqual(await p.evaluate(()=>fixture.checks),['Check my saved project.']);
  assert.deepEqual(errors,[]);
  console.log('PASS Studio: desktop entry, task state, text safety, filter, metrics, 3 breakpoints, resume review, pinned skills, preflight, send.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
