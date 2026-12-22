'use strict';
// Optional Playwright check. Uses the real guided training renderer and an
// isolated local training center. No access to the user's model or profile.
const {chromium}=require('playwright');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {station}=require('../scripts/measure-center.cjs');
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-discovery-renderer-'));
 try{
  const p=await browser.newPage({viewport:{width:840,height:980},reducedMotion:'reduce'});
  p.setDefaultTimeout(8000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/https?:/,r=>{errors.push('Network access attempted');return r.abort();});
  const {c}=await station({folder,event:(type,value)=>p.evaluate(([type,value])=>window.center?.receive({type,value}),[type,value]).catch(()=>{})});
  let fixture;
  await p.exposeFunction('dispatch',async (cmd,v)=>{
   assert.match(cmd,/^center-(status|discovery|stop|field-enable|field-probe|field-undo)$/);
   const response=await c.command(cmd.slice(7),v);
   if(fixture&&cmd==='center-status')response.discovery.spatial=fixture;
   return response;
  });
  await p.setContent('<!doctype html><html lang="en" data-theme="dark"><body><main class="ar ar-simple"></main></body></html>');
  for(const file of ['style.css','aster.css','arena.css','training-center.css'])
   await p.addStyleTag({path:path.join(__dirname,'..',file)});
  for(const file of ['pip-field-ui.js','guided-training.js','training-ui.js'])
   await p.addScriptTag({path:path.join(__dirname,'..',file)});
  await p.evaluate(()=>{
   function add(type,parent,cls,text){
    const e=document.createElement(type);e.className='ar-'+cls;
    if(text!=null)e.textContent=text;parent.append(e);return e;
   }
   function btn(parent,cls,label,fn){const b=add('button',parent,cls,label);b.type='button';b.onclick=fn;return b;}
   window.center=AsterTraining.mount(document.querySelector('main'),{api:{genesis:window.dispatch},add,btn});
   center.show(false,true);
  });
  const click=name=>p.getByRole('button',{name,exact:true}).click();
  const wait=q=>p.locator(q).first().waitFor();
  const ensureFits=async name=>{
   const overflow=await p.locator('.ar-eg-fieldlab').evaluate(e=>[e,...e.querySelectorAll('section,table,div')].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className));
   assert.deepEqual(overflow,[]);
   if(process.env.ASTER_UI_SHOTS)await p.screenshot({path:path.join(process.env.ASTER_UI_SHOTS,name+'.png'),fullPage:true});
  };
  await click('Open discovery');
  await p.getByText('No rounds yet').waitFor();
  await click('Practice once');await wait('table.ar-eg-audit');
  assert.equal(await p.locator('.ar-eg-case').count(),c.snapshot().discovery.families.length);
  await ensureFits('audit');
  await click('Practice once');await p.waitForFunction(()=>document.querySelector('.ar-eg-selector select').options.length===2);
  await p.locator('.ar-eg-selector select').selectOption({index:1});
  await p.getByText('Why this decision?').click();
  assert.ok((await p.locator('details[open]').innerText()).includes(String(c.snapshot().discovery.history[1].seed)));
  await click('Current rules');await wait('.ar-eg-branch');
  await ensureFits('rules');
  await click('Visual puzzles');
  const spatial=c.snapshot().discovery.spatial;
  if(spatial?.example)await wait('.ar-eg-grid');
  await ensureFits('puzzles');
  // Exercise the renderer's bounds and abstention display independently of
  // which example the real study visited during these two rounds.
  const values=Array.from({length:30},(_,i)=>i%10);
  fixture={total:400,seen:1,warm:1,fresh:0,gains:1,losses:0,
   example:{id:'00000000',input:[values],fresh:null,prediction:values.map(n=>[n]),output:values.map(n=>[n])}};
  await p.evaluate(()=>center.receive({type:'center-changed',value:true}));
  await p.getByText('Puzzle 00000000 / First test grid').waitFor();
  assert.equal(await p.locator('.ar-eg-grid').count(),3);
  await click('Try your own');
  await click('Visual puzzles');
  await p.getByText('Show grid values').click();
  await p.setViewportSize({width:360,height:830});
  await ensureFits('mobile-puzzles');
  fixture=null;
  await p.evaluate(()=>center.receive({type:'center-changed',value:true}));
  await click('Try your own');await click('Compare matches');await p.getByText(/^Enter 2 to 32/).waitFor();
  await click('Drift');await click('Compare matches');await wait('.ar-eg-match');
  assert.equal(c.snapshot().discovery.round,2);
  await ensureFits('mobile-query');
  await click('Word lengths');assert.equal(await p.locator('.ar-eg-match').count(),0);
  await click('Compare matches');await wait('.ar-eg-match');
  await click('Pause discovery');await p.getByRole('button',{name:'Resume discovery'}).waitFor();
  assert.equal(c.snapshot().discovery.enabled,false);
  await click('Resume discovery');
  await click('Rounds');await ensureFits('mobile-audit');
  await click('Undo last change');await click('Cancel');
  await click('Undo last change');await click('Restore and pause');
  await p.getByRole('button',{name:'Resume discovery'}).waitFor();
  assert.ok(c.snapshot().discovery.round<2);
  assert.equal(c.snapshot().discovery.enabled,false);
  await click('Back to training');await click('Open discovery');await click('Try your own');
  assert.equal(await p.locator('.ar-eg-fieldpage input').inputValue(),'');
  assert.deepEqual(errors,[]);
  console.log('Discovery renderer checks passed at 840 px and 360 px.');
 }finally{
  await browser.close();
  await fs.rm(folder,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
