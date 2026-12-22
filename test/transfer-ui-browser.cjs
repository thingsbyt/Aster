'use strict';
// Load the actual app page. Only the desktop bridge is simulated.
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

function install(){
 const endpoint='http://127.0.0.1:8081/v1',chat={id:'one',title:'One'};
 const fx=window.fixture={actions:[],status:{available:true,canSwitchBack:false}};
 window.fieldwork=new Proxy({
  connect:async()=>({model:'fixture',endpoint}),
  listChats:async()=>({activeId:chat.id,chats:[chat]}),
  getChat:async()=>({...chat,entries:[],agentReports:[]}),
  savedItems:async()=>({settings:{harnessMode:'unit'}}),
  asterStatus:async()=>({route:{endpoint,slots:2,displayModel:'fixture',model:'fixture',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
  unitWorkbench:async()=>({chatId:chat.id,harnessMode:'unit',running:false,blocks:[],stats:{}}),
  sandboxSessionStatus:async()=>false,
  transferStatus:async()=>{
   if(fx.failStatus)throw Error('Private detail');
   if(fx.delayStatus)return new Promise(resolve=>fx.confirmStatus=resolve);
   return fx.status;
  },
  transferProfile:async(...args)=>{
   fx.actions.push(args);
   if(fx.failAction)throw Error('Private detail');
   return new Promise(resolve=>fx.finish=resolve);
  }
 },{get:(o,k)=>o[k]||(()=>Promise.resolve({}))});
}

async function run(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await browser.newPage({viewport:{width:1220,height:840},reducedMotion:'reduce'});
  const errors=[];
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>{errors.push('Unexpected network request');return r.abort();});
  await p.addInitScript(install);
  await p.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href);
  await p.waitForFunction(()=>window.asterWorkHost?.state().chatId==='one');
  const panel=p.locator('#desk-host #panel'),region=panel.getByRole('region',{name:'Move your profile'});
  const control=name=>region.getByRole('button',{name,exact:true});
  const save=control('Export Aster'),load=control('Import Aster'),back=control('Switch back'),note=region.getByRole('status');
  const open=async()=>{await p.locator('#desk-host #options').click();await region.waitFor();};
  const close=async()=>{await p.keyboard.press('Escape');await panel.waitFor({state:'hidden'});};
  const actions=()=>p.evaluate(()=>fixture.actions);
  await p.evaluate(()=>{fixture.delayStatus=true;});
  await open();
  assert.ok(await save.isDisabled()&&await load.isDisabled());
  assert.equal(await back.count(),0);
  await p.evaluate(()=>{fixture.delayStatus=false;fixture.confirmStatus(fixture.status);});
  await save.evaluate(b=>b.click());
  assert.deepEqual(await actions(),[],'programmatic click blocked');
  await save.dblclick();
  assert.ok(await load.isDisabled()&&await save.isDisabled());
  assert.deepEqual(await actions(),[['export']]);
  await close();await open();
  assert.ok(await load.isDisabled()&&await save.isDisabled(),'pending survives reopening Preferences');
  await p.evaluate(()=>fixture.finish({ok:true,message:'Saved <b>example</b>'}));
  assert.equal(await note.textContent(),'Saved <b>example</b>');
  assert.equal(await note.locator('b').count(),0);
  await load.focus();await p.keyboard.press('Enter');
  await p.evaluate(()=>fixture.finish({ok:false,cancelled:true}));
  assert.match(await note.textContent(),/cancelled/i);
  await load.click();
  await p.evaluate(()=>{fixture.status.canSwitchBack=true;fixture.finish({ok:true});});
  await back.waitFor();
  await p.setViewportSize({width:320,height:640});
  assert.ok(await region.evaluate(s=>s.scrollWidth<=s.clientWidth));
  await back.click();
  assert.ok(await back.isDisabled());
  await p.evaluate(()=>{fixture.status.canSwitchBack=false;fixture.finish({ok:true});fixture.failAction=true;});
  assert.equal(await back.count(),0);
  await save.click();
  assert.match(await note.textContent(),/could not/i);
  assert.doesNotMatch(await note.textContent(),/Private detail/);
  assert.ok(await save.isEnabled()&&await load.isEnabled());
  assert.deepEqual(await actions(),[['export'],['import'],['import'],['back'],['export']]);
  await p.setViewportSize({width:1220,height:840});
  for(const fail of [false,true]){
   await close();
   await p.evaluate(value=>{fixture.status.available=false;fixture.failStatus=value;},fail);
   await open();
   assert.ok(await save.isDisabled()&&await load.isDisabled());
   assert.match(await note.textContent(),/unavailable/i);
  }
  await close();await p.evaluate(()=>{fixture.status.available=true;fixture.failStatus=false;window.desk.workspace();});
  await p.locator('#desk-tools').click();
  assert.ok(await save.isEnabled()&&await load.isEnabled());
  assert.deepEqual(errors,[]);
  console.log('Transfer UI passed. Checked both entry points, status, errors, cancellation, duplicate prevention, switching, keyboard, and narrow layout.');
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
