'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),path=require('node:path');
const target=pathToFileURL(path.resolve(process.argv[2]||path.join(__dirname,'../pip-arcade.html'))).href;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME||process.env.CHROMIUM_BINARY,headless:true});
 try{
  const p=await browser.newPage({viewport:{width:1260,height:810}});
  const errors=[],requests=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())});
  const wait=fn=>p.waitForFunction(fn,null,{timeout:18000}),put=async (name,html)=>p.locator('#file').setInputFiles({name,mimeType:'text/html',buffer:Buffer.from(html)});
  await p.goto(target);await wait(()=>!document.getElementById('pilot').disabled);
  const game=p.frames().find(f=>f!==p.mainFrame());
  assert.equal(await game.evaluate(()=>globalThis.origin),'null');
  assert.ok(await game.evaluate(()=>{try{return !parent.document}catch{return true}}));
  await p.click('#pilot');
  await wait(()=>document.getElementById('phase').textContent.includes('playing'));
  await wait(()=>Number(document.getElementById('lessons').textContent)>0);
  await p.keyboard.press('ArrowRight');
  assert.equal(await p.locator('#pilot').innerText(),'Let Pip play');
  const n=await p.locator('#lessons').innerText();
  await p.reload();await wait(()=>!document.getElementById('pilot').disabled);
  assert.equal(await p.locator('#lessons').innerText(),n);
  await p.click('#guide');assert.match(await p.inputValue('#prompt'),/PipGame/);await p.click('#close');
  // A game without the API. Both the controls and score must be inferred.
  await put('independent.html','<!doctype html><div>Arrows move. Space to jump</div><span id="score">Score 0</span><script>let n=0;window.onkeydown=e=>{if(e.code==="Space")document.getElementById("score").textContent="Score "+(++n);};</script>');
  await wait(()=>document.getElementById('mapping').textContent==='Inferred'&&Number(document.getElementById('lessons').textContent)>0);
  await p.keyboard.press('Escape');assert.equal(await p.locator('#pilot').innerText(),'Let Pip play');
  await p.click('#memory');await p.click('#forget');await p.click('#forget');
  await wait(()=>document.getElementById('lessons').textContent==='0');
  // An unrelated, documented game with a different start and replay button.
  await put('rounds.html','<!doctype html><script>let state="menu",runs=0;window.PipGame={version:1,controls:{start:"Enter",restart:"KeyR",action:"KeyJ"},observe:()=>({phase:state,outcome:state==="over"?"win":null,score:0,objects:[]})};window.onkeydown=e=>{if((state==="menu"&&e.code==="Enter")||(state==="over"&&e.code==="KeyR")){state="playing";runs++}else if(state==="playing"&&e.code==="KeyJ")state="over"}</script>');
  await wait(()=>document.getElementById('rounds').textContent.includes('2 wins'));
  await p.click('#pilot');assert.equal(await p.locator('#pilot').innerText(),'Let Pip play');
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('Passed sample, isolation, no network, handoff, persistence, prompt, unmodified DOM game, clear memory, API v1 game and repeat.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
