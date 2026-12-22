'use strict';
// Real 3D match and genuine browser input. No game-state injection, accelerated
// clocks or synthetic user events. Supply a packaged Arcade file as argv[2]
// and optionally an earlier standalone game as argv[3] to test a file drop.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const target=pathToFileURL(path.resolve(process.argv[2]||path.join(__dirname,'../pip-arcade.html'))).href;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME||process.env.CHROMIUM_BINARY,headless:true});
 try{
  // Small render buffer for software GL. CSS coordinates and gameplay stay intact.
  const page=await browser.newPage({viewport:{width:1152,height:778},deviceScaleFactor:.35,offline:true});
  page.setDefaultTimeout(45000);
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())});
  await page.goto(target);
  if(process.argv[3]){
   await page.locator('#file').setInputFiles({name:'Foilwick.html',mimeType:'text/html',buffer:require('node:fs').readFileSync(process.argv[3])});
  }else await page.selectOption('#sample','foil');
  await page.waitForFunction(()=>document.querySelector('#title').textContent==='Foilwick');
  const game=await page.locator('#slot iframe').elementHandle().then(h=>h.contentFrame());
  await game.waitForFunction(()=>{
   const el=document.querySelector('#timerCup');
   return el&&/^0:\d\d$/.test(el.textContent)&&document.querySelector('#cupMenu').hidden;
  });
  await game.evaluate(()=>{
   window.transitions={pauses:[],results:[],agent:[],human:[],blurs:0};
   const menu=document.querySelector('#cupMenu');
   new MutationObserver(()=>{
    if(menu.hidden)return;
    // A match can finish during these checks. Only the actual results
    // screen has both per-match stats and an outcome or replay option.
    // A Time out overlay (even one instantly closed by keys) still fails.
    const result=menu.querySelector('#cupText .stats')&&
     (window.PipGame?window.PipGame.observe().phase==='over':
      /^(?:Next match|Retry match|Play again|Play Turbo Cup)$/.test(menu.querySelector('#optsCup button')?.textContent));
    (result?transitions.results:transitions.pauses).push(document.querySelector('#cupTitle').textContent);
   }).observe(menu,{attributes:true,attributeFilter:['hidden']});
   addEventListener('blur',()=>transitions.blurs++);
   addEventListener('keydown',e=>{
    if(!e.repeat)(e.isTrusted?transitions.human:transitions.agent).push(e.code);
   },true);
  });
  const pilot=()=>page.waitForFunction(()=>document.querySelector('#pilot').textContent==='Stop Pip');
  const human=()=>page.waitForFunction(()=>document.querySelector('#pilot').textContent==='Let Pip play'&&
   document.querySelector('#watchState').textContent==='Watching');
  async function resume(){
   const before=await game.evaluate(()=>({count:transitions.agent.length,rounds:transitions.results.length,timer:document.querySelector('#timerCup').textContent}));
   await page.click('#pilot');
   // Wait for a live clock and a new Pip move. Capture one atomic
   // reading, since the next frame can already be a round transition.
   const snapshot=await game.waitForFunction(({count,timer,rounds})=>{
    const t=document.querySelector('#timerCup').textContent;
    const menu=!document.querySelector('#cupMenu').hidden;
    const playing=window.PipGame?window.PipGame.observe().phase==='playing':/^0:\d\d$/.test(t);
    if(!transitions.pauses.length&&(menu||!playing||transitions.agent.length<=count||
       (t===timer&&rounds===transitions.results.length)))return false;
    return {pauses:transitions.pauses,blurs:transitions.blurs,results:transitions.results,timer:t,menu};
   },before);
   const after=await snapshot.jsonValue();
   console.log('Handoff',before.timer,'to',after.timer,'blurs',after.blurs,'menus',after.pauses,'results',after.results);
   assert.deepEqual(after.pauses,[],'Releasing the game to Pip opened a game menu');
   assert.equal(after.menu,false);
   assert.ok(after.results.length>before.rounds||after.timer<before.timer,'Only a confirmed round result may reset the clock');
   await pilot();
  }
  await pilot();
  await page.click('#watch');await human();
  await game.waitForFunction(()=>document.hasFocus());
  await page.keyboard.down('ArrowRight');
  try{await page.waitForFunction(()=>Number(document.querySelector('#examples').textContent)>0)}
  finally{await page.keyboard.up('ArrowRight')}
  await page.keyboard.press('Space');
  assert.ok(await game.evaluate(()=>['ArrowRight','Space'].every(k=>transitions.human.includes(k))));
  await resume();
  if(!process.argv[3]){
   await game.waitForFunction(()=>window.PipGame?.observe().phase==='playing');
   const snapshot=await game.evaluate(()=>window.PipGame.observe());
   assert.ok(snapshot.player&&Number.isFinite(snapshot.player.x)&&Number.isFinite(snapshot.player.y));
   assert.ok(snapshot.objects.some(o=>o.kind==='enemy'));
   assert.ok(Number.isFinite(snapshot.health)&&Number.isFinite(snapshot.opponent));
   assert.equal(await page.locator('#mapping').textContent(),'Declared');
  }
  await page.keyboard.press('ArrowLeft');await human();
  await resume();
  await page.click('#handoff');await human();
  await game.waitForFunction(()=>document.hasFocus());
  await page.keyboard.down('ArrowDown');
  try{await resume()}finally{await page.keyboard.up('ArrowDown')}
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>document.querySelector('#watch').getAttribute('aria-pressed')==='false'&&
   document.querySelector('#pilot').textContent==='Let Pip play');
  assert.deepEqual(await game.evaluate(()=>transitions.pauses),[],'Arcade stop must not also pause the game');
  // Ordinary manual play also hands back to Pip without enabling teaching.
  const n=await page.locator('#examples').textContent();
  await page.keyboard.press('ArrowLeft');
  await resume();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(()=>document.querySelector('#pilot').textContent==='Let Pip play');
  assert.equal(await page.locator('#examples').textContent(),n);
  // A real manual pause still opens the game's own menu.
  await game.locator('#cPause').click();
  assert.equal(await game.locator('#cupTitle').textContent(),'Time out');
  assert.equal(await game.locator('#cupMenu').isVisible(),true);
  if(!process.argv[3])assert.equal(await game.evaluate(()=>window.PipGame.observe().phase),'paused');
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
  console.log('Foilwick passed. Manual input, demonstrations, button and key takeovers, four uninterrupted handoffs.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
