'use strict';
// Exercise the shipped dialog and preload, with a local substitute for Electron IPC.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const root=path.join(__dirname,'..');
const preload=fs.readFileSync(path.join(root,'transfer-preload.js'),'utf8');
const url=pathToFileURL(path.join(root,'transfer.html')).href;
const sample='Café2026夜空!?';

async function run(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await browser.newPage({viewport:{width:480,height:520}});
  const errors=[];
  p.setDefaultTimeout(5000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>{errors.push('Unexpected network request');return r.abort();});
  await p.addInitScript({content:`(()=>{
   const expected=${JSON.stringify(sample)};
   window.events=[];
   const require=id=>{
    if(id!=='electron')throw Error('Unexpected dependency');
    return {ipcRenderer:{
     once(name,fn){
      if(name!=='transfer-mode')throw Error('Unexpected IPC listener');
      window.start=mode=>{delete window.start;fn({},mode);};
     },
     send(name,value,...extra){
      events.push([name,value===null?'cancel':value===expected?'match':'unexpected',extra.length]);
     }
    }};
   };
   (function(){${preload}\n})();
  })()`});
  const pass=p.locator('#password'),repeat=p.locator('#repeat'),save=p.locator('#save');
  const sent=()=>p.evaluate(()=>window.events);
  async function start(mode){
   await p.goto(url);
   assert.ok(await pass.isDisabled()&&await save.isDisabled());
   await p.evaluate(m=>window.start(m),mode);
   assert.equal(await pass.getAttribute('type'),'password');
   assert.equal(await repeat.getAttribute('type'),'password');
   assert.equal(await repeat.isVisible(),mode==='export');
   await pass.fill(sample);
   if(mode==='export')await repeat.fill(sample);
  }
  async function done(expected){
   assert.deepEqual(await sent(),[['transfer-submit',expected,0]]);
   await p.keyboard.press('Escape');
   assert.equal((await sent()).length,1,'Closing a completed dialog must not resubmit');
   assert.ok(await save.isDisabled()&&await pass.isDisabled());
   assert.equal(await pass.inputValue(),'');
   assert.equal(await repeat.inputValue(),'');
   assert.ok(!(await p.content()).includes(sample));
   assert.equal(await p.evaluate(()=>localStorage.length+sessionStorage.length),0);
  }
  await start('export');
  await save.evaluate(b=>b.click());
  await p.locator('#cancel').evaluate(b=>b.click());
  await pass.dispatchEvent('keydown',{key:'Enter'});
  assert.deepEqual(await sent(),[],'Untrusted input dispatched a transfer action');
  await pass.fill(sample.slice(1));await repeat.fill(sample.slice(1));
  await save.click();assert.deepEqual(await sent(),[]);
  assert.match(await p.locator('#note').textContent(),/12/);
  await pass.fill(sample);await repeat.fill(sample+'x');
  await save.click();assert.deepEqual(await sent(),[]);
  assert.match(await p.locator('#note').textContent(),/differ|match/i);
  await repeat.fill(sample.normalize('NFD'));await save.click();await done('match');
  await start('import');await pass.press('Enter');await done('match');
  await start('export');await p.locator('#cancel').click();await done('cancel');
  await start('import');await p.keyboard.press('Escape');await done('cancel');
  assert.deepEqual(errors,[]);
  console.log('Transfer dialog passed. Confirmed length, matching, import, cancel, Escape, untrusted click rejection and clearing.');
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
