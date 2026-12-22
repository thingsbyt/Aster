'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),path=require('node:path'),fs=require('node:fs/promises');
const {experiment}=require('../pip-prediction');
const {buildObservatory}=require('../scripts/build-pip-observatory.cjs');
async function main(){
 const file=path.resolve(__dirname,'../../Pip_Observatory_0.24.1.html');
 assert.ok(buildObservatory()===(await fs.readFile(file,'utf8')).replace(/\r\n?/g,'\n'),'Rebuild the standalone lab before testing');
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await p.route(/^https?:/,r=>{errors.push('Network request');return r.abort();});
  p.setDefaultTimeout(6000);
  await p.goto(pathToFileURL(file).href);
  assert.deepEqual(errors,[]);
  const read=id=>p.textContent('#'+id),click=id=>p.click('#'+id);
  async function shot(n){if(process.env.PIP_SHOTS)await p.screenshot({path:path.join(process.env.PIP_SHOTS,'pip-life-'+n+'.png'),fullPage:true});}
  const result=experiment(100);
  assert.equal(await read('wins'),result.solved+'/'+result.episodes);
  assert.equal(await read('winsBase'),result.baseline+'/'+result.episodes);
  assert.equal(await read('playLabel'),'Replay');
  assert.equal(await read('observed'),result.trials[0].planned.at(-1).distance.toFixed(3));
  for(const [width,height] of [[1366,768],[1560,1050],[1000,850],[800,980],[390,844],[320,650]]){
   await p.setViewportSize({width,height});
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const dims=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
   assert.ok(dims[0]<=dims[1],String(dims));
   for(const id of ['scene','graph','matrixMap']){
    assert.ok(await p.locator('#'+id).evaluate(canvas=>canvas.toDataURL().length>1800));
   }
   await shot(width);
  }
  await click('prev');assert.equal(await read('trial'),'Trial 16');
  await click('next');assert.equal(await read('trial'),'Trial 01');
  await p.locator('.trialpick').nth(7).click();assert.equal(await read('trial'),'Trial 08');
  await click('method');assert.ok(await p.isVisible('#info'));await click('close');
  await click('new');assert.notEqual(await p.inputValue('#seed'),'100');
  await p.fill('#seed','0');await click('load');assert.equal(await p.locator('#seed').evaluate(i=>i.validity.valid),false);
  await p.fill('#seed','100');await click('load');assert.equal(await read('trial'),'Trial 01');
  const [download]=await Promise.all([p.waitForEvent('download'),click('save')]);
  const data=JSON.parse(await fs.readFile(await download.path(),'utf8'));
  const expected=await p.evaluate(()=>({seed:100,...PipPrediction.experiment(100)}));
  assert.deepEqual(data,expected); // Same JS runtime. Node and Chrome may differ in the last bit.
  const outcomes=x=>x.trials.map(t=>[t.success,t.greedySuccess,t.planned.map(p=>p.action),t.greedy.map(p=>p.action)]);
  assert.deepEqual(outcomes(data),outcomes(result));
  await p.setViewportSize({width:1430,height:900});
  await p.emulateMedia({reducedMotion:'no-preference'});
  await click('reset');assert.equal(await read('playLabel'),'Pause');
  await p.waitForFunction(()=>document.getElementById('scrub').value==='1');
  await click('toggle');assert.equal(await read('playLabel'),'Play');
  await p.locator('#scrub').evaluate(e=>{e.value=3;e.dispatchEvent(new Event('input'));});
  assert.equal(await read('predicted'),result.trials[0].planned[2].prediction.toFixed(3));
  await shot('moving');
  await p.selectOption('#rate','4');await click('toggle');
  await p.waitForFunction(()=>document.getElementById('playLabel').textContent==='Replay');
  assert.deepEqual(errors,[]);
  console.log('Pip Observatory passed. Offline desktop and mobile, trajectories, scores, reduced motion, controls and exact JSON replay verified.');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
