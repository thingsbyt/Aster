'use strict';
// Run with Playwright and CHROME pointing at a local Chromium executable.
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

function bridge(worker){
 const chat={id:'sky',title:'Canvas test'},endpoint='http://127.0.0.1:8081/v1',handlers=[];
 const fx=window.fixture={running:false,emit:(type,value)=>handlers.forEach(cb=>cb({type,value}))};
 window.fieldwork=new Proxy({
  connect:async()=>({model:'test',endpoint}),
  onEvent:cb=>handlers.push(cb),
  listChats:async()=>({activeId:chat.id,chats:[chat]}),
  getChat:async()=>({...chat,entries:[],agentReports:[]}),
  savedItems:async()=>({settings:{harnessMode:'unit'}}),
  asterStatus:async()=>({route:{endpoint,slots:2,displayModel:'test',model:'test',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
  unitWorkbench:async()=>({chatId:chat.id,harnessMode:'unit',running:fx.running,blocks:[],stats:{}}),
  sandboxSessionStatus:async()=>false,
  pipStudio:async()=>({chatId:chat.id,tasks:[],skills:[],slots:2,running:fx.running,toolMode:true,
   learning:{enabled:true,persistent:true,active:true,runs:0,verified:0,completed:0,recovered:0,errors:0,byFamily:{},bySlots:{},byStrategy:{}}})
 },{get:(o,k)=>o[k]||(()=>Promise.resolve({}))});
 const proto=HTMLCanvasElement.prototype,transfer=proto.transferControlToOffscreen;
 if(!worker)proto.transferControlToOffscreen=undefined;
 else proto.transferControlToOffscreen=function(){
  const surface=transfer.call(this);
  if(this.id==='sky')fx.transferred=this;
  return surface;
 };
 // Sample the rendered bitmap, independent of particle count, palette,
 // frame rate and the painter implementation. No screenshot goldens.
 const probe=document.createElement('canvas');
 probe.width=96;probe.height=72;
 const ctx=probe.getContext('2d',{willReadFrequently:true});
 fx.frame=()=>{
  const sky=document.getElementById('desk-host')?.shadowRoot?.getElementById('sky');
  if(!sky?.width||!sky.height)return null;
  ctx.clearRect(0,0,96,72);
  ctx.drawImage(sky,0,0,96,72);
  const data=ctx.getImageData(0,0,96,72).data;
  let hash=0,visible=false;
  for(let i=0;i<data.length;i++){
   hash=Math.imul(hash,31)+data[i]|0;
   if((i&3)===3&&data[i])visible=true;
  }
  return visible?hash:null;
 };
}
async function testMode(browser,worker){
 const page=await browser.newPage({viewport:{width:1350,height:900},reducedMotion:'no-preference'});
 try{
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(10000);
  await page.route(/^https?:/,r=>{errors.push('Unexpected external request');return r.abort()});
  await page.addInitScript(bridge,worker);
  await page.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href,{timeout:60000});
  await page.waitForFunction(()=>window.asterWorkHost?.state().chatId==='sky');
  const desk=page.locator('#desk-host'),sky=desk.locator('#sky'),motion=desk.locator('#motion');
  async function moving(){
   await page.waitForFunction(()=>fixture.frame()!==null);
   const before=await page.evaluate(()=>fixture.frame());
   await page.waitForFunction(prev=>{const next=fixture.frame();return next!==null&&next!==prev;},before);
   assert.equal(await sky.evaluate(c=>fixture.transferred===c),worker,'unexpected renderer fallback');
  }
  async function checkScreen(home){
   await desk.locator(home?'#home':'#progress').waitFor({state:'visible'});
   const box=await sky.boundingBox();
   assert.ok(box&&box.width>0&&box.height>0&&box.x<1350&&box.y<900&&box.x+box.width>0&&box.y+box.height>0,'sky outside viewport');
   await moving();
   await motion.click();
   assert.equal(await page.evaluate(()=>localStorage.getItem('desk-motion')),'off');
   // Let a submitted worker frame and the final still pose finish.
   await page.waitForTimeout(300);
   const paused=await page.evaluate(()=>fixture.frame());
   assert.notEqual(paused,null);
   await page.waitForTimeout(280);
   assert.equal(await page.evaluate(()=>fixture.frame()),paused,'paused canvas kept moving');
   await motion.click();
   await moving();
   await desk.locator(home?'#desk-studio':'#desk-work').click();
   await page.locator('#pip-studio[open]').waitFor({state:'visible'});
   await page.click('#ps-close');
   await page.locator('#pip-studio').waitFor({state:'hidden'});
  }
  await checkScreen(true);
  await page.evaluate(()=>{fixture.running=true;fixture.emit('task-running',true);});
  await checkScreen(false);
  assert.deepEqual(errors,[]);
  console.log((worker?'Worker':'Main thread')+' passed Home and task motion, pause, resume and Studio launch.');
 }finally{await page.close()}
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{for(const worker of [true,false])await testMode(browser,worker);}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1;});
