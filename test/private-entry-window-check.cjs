'use strict';
// Optional Playwright UI check. The page and preload are real. IPC and
// saved entries are synthetic. No personal profile or installed app required.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const page=await browser.newPage({viewport:{width:550,height:683}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:/,route=>route.abort());
  await page.clock.install();
  await page.addInitScript(()=>{
   const handlers=new Map();
   window.events=[];
   window.deliver=(event,...args)=>handlers.get(event)?.({},...args);
   const on=(event,fn)=>handlers.set(event,fn);
   const send=(...args)=>window.events.push(args);
   window.require=name=>{
    if(name!=='electron')throw Error('Unexpected module');
    return {ipcRenderer:{on,once:on,send}};
   };
  });
  const root=path.resolve(__dirname,'..');
  await page.addInitScript({content:fs.readFileSync(path.join(root,'private-entry-preload.js'),'utf8')});
  await page.goto(pathToFileURL(path.join(root,'private-entry.html')).href);
  await page.evaluate(()=>window.deliver('private-entry-list',[{id:'example',kind:'password',label:'<sample>'}]));
  assert.equal(await page.locator('#value').getAttribute('type'),'password');
  assert.equal(await page.locator('sample').count(),0);
  const show=page.getByRole('button',{name:'Show'}),output=page.locator('output');
  await show.evaluate(button=>button.click());
  assert.deepEqual(await page.evaluate(()=>window.events),[]);
  async function reveal(){
   await show.click();
   const [channel,op,{id,seq}]=await page.evaluate(()=>window.events.at(-1));
   assert.equal(channel,'private-entry-action');assert.equal(op,'reveal');assert.equal(id,'example');
   await page.evaluate(seq=>window.deliver('private-entry-show',seq,'synthetic-test-entry'),seq);
   assert.equal(await output.textContent(),'synthetic-test-entry');
  }
  await reveal();
  await page.clock.fastForward(10100);
  assert.equal(await output.textContent(),'');
  await reveal();
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  assert.equal(await output.textContent(),'');
  await page.getByRole('button',{name:'Forget'}).click();
  assert.equal(await page.evaluate(()=>window.events.at(-1)[1]),'reveal');
  await page.getByRole('button',{name:'Confirm forget'}).click();
  assert.deepEqual(await page.evaluate(()=>window.events.at(-1)),['private-entry-action','forget',{id:'example'}]);
  await page.locator('#kind').selectOption('ssn');
  await page.locator('#label').fill('Sample number');
  await page.locator('#value').fill('000');
  await page.locator('#save').click();
  assert.equal(await page.evaluate(()=>window.events.at(-1)[1]),'forget');
  await page.locator('#value').fill('000-00-1234');
  await page.locator('#save').click();
  assert.deepEqual(await page.evaluate(()=>window.events.at(-1)),['private-entry-action','save',
   {kind:'ssn',label:'Sample number',value:'000-00-1234'}]);
  assert.equal(await page.locator('#value').inputValue(),'');
  assert.deepEqual(errors,[]);
  console.log('Private entry UI passed trusted actions, timed reveal, blur, confirmation, validation and save.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
