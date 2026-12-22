'use strict';
// Offline integration. Trusted keys travel through the browser, never a mock trainer.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const path=require('node:path'),{pathToFileURL}=require('node:url');
const target=pathToFileURL(path.resolve(process.argv[2]||path.join(__dirname,'../pip-arcade.html'))).href;
const source='<!doctype html><input type=password><p>Move your token</p><script>'+
 'window.PipGame={version:1,controls:{left:"ArrowLeft",right:"ArrowRight",action:"KeyJ"},observe:()=>({phase:"playing",player:{x:.5,y:.5},score:0,objects:[]})};'+
 'window.played=[];window.addEventListener("keydown",e=>{if(!e.isTrusted)played.push(e.code)});</script>';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME||process.env.CHROMIUM_BINARY,headless:true});
 try{
  const p=await browser.newPage({viewport:{width:1260,height:830},offline:true});
  const errors=[],requests=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())});
  p.setDefaultTimeout(10000);
  const wait=fn=>p.waitForFunction(fn);
  const load=async(name,html=source)=>{
   await p.locator('#file').setInputFiles({name:name+'.html',mimeType:'text/html',buffer:Buffer.from(html)});
   await p.waitForFunction(n=>document.querySelector('#title').textContent===n&&document.querySelector('#phase').textContent.includes('playing'),name);
   return p.frames().find(f=>f!==p.mainFrame());
  };
  const count=async(id='examples')=>Number(await p.locator('#'+id).textContent());
  const watching=()=>wait(()=>document.querySelector('#watchState').textContent==='Watching');
  await p.goto(target);await wait(()=>!document.querySelector('#pilot').disabled);
  await p.click('#watch');await watching();
  const child=await load('Lesson');await watching();
  assert.equal(await p.locator('#pilot').textContent(),'Let Pip play');
  assert.equal(await count(),0);
  await child.locator('input').focus();await p.keyboard.type('jjj',{delay:180});await p.waitForTimeout(290);
  assert.equal(await count(),0);
  await child.locator('p').click();
  await p.keyboard.down('ArrowLeft');
  await wait(()=>Number(document.querySelector('#examples').textContent)>=4);
  await p.keyboard.up('ArrowLeft');
  await p.waitForTimeout(250);
  const n=await count();
  assert.equal(await count('contexts'),1);
  assert.equal(await count('lessons'),0);
  await p.click('#pilot');
  await wait(()=>Number(document.querySelector('#imitations').textContent)>0);
  await child.waitForFunction(()=>window.played.length);
  assert.equal((await child.evaluate(()=>window.played))[0],'ArrowLeft');
  assert.equal(await count(),n);
  // A control from the Arcade window transfers control without teaching synthetic keys.
  await p.keyboard.down('ArrowLeft');await watching();
  await p.waitForFunction(n=>Number(document.querySelector('#examples').textContent)>n,n);
  await p.keyboard.up('ArrowLeft');
  await p.click('#pilot');await p.click('#handoff');await watching();
  await p.keyboard.press('Escape');
  await wait(()=>document.querySelector('#watch').getAttribute('aria-pressed')==='false');
  const saved=await count();
  await p.keyboard.down('ArrowLeft');await p.waitForTimeout(500);await p.keyboard.up('ArrowLeft');assert.equal(await count(),saved);
  const data=await p.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('pip.demo.')).map(k=>localStorage.getItem(k)));
  assert.equal(data.length,1);assert.doesNotMatch(data[0],/Arrow|KeyJ|jjj|data:image|Lesson|Move your token/);
  await p.click('#watch');await watching();
  await load('Another',source+' ');await watching();assert.equal(await count(),0);
  await load('Same');await watching();assert.equal(await count(),saved);
  await p.click('#memory');await p.click('#forget');await p.click('#forget');
  await wait(()=>document.querySelector('#examples').textContent==='0');
  await load('Reopened');assert.equal(await count(),0);
  // No PipGame integration: infer movement keys and visible sprite position.
  if(await p.locator('#watch').getAttribute('aria-pressed')!=='true')await p.click('#watch');
  const inferred=await load('Ordinary','<!doctype html><p>Controls: Left and Right arrows to move</p><span id="score">Score 0</span>'+
   '<style>#player{position:absolute;left:40%;top:50%;background:green;width:22px;height:22px}</style><div id="player"></div>'+
   '<script>let x=40;window.onkeydown=e=>{if(e.code==="ArrowRight")x++;if(e.code==="ArrowLeft")x--;document.querySelector("#player").style.left=x+"%"};</script>');
  await watching();
  assert.equal(await p.locator('#mapping').textContent(),'Inferred');
  await inferred.locator('p').click();
  await p.keyboard.down('ArrowRight');
  await wait(()=>Number(document.querySelector('#examples').textContent)>=3);
  await p.keyboard.up('ArrowRight');
  await p.click('#pilot');
  await wait(()=>Number(document.querySelector('#imitations').textContent)>0);
  await p.keyboard.press('Escape');
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('Watch me passed. Manual gameplay, password exclusion, real imitation, keyboard and button takeover, pause, persistence, game isolation, clear and no network.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
