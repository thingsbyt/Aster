'use strict';
// Exercise the actual scheduler, training worker, persistence and views with a
// temporary local profile. All external browser requests are rejected.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {station}=require('../scripts/measure-center.cjs');
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-training-ui-'));
 let c;
 try{
  const p=await browser.newPage({viewport:{width:1070,height:935},reducedMotion:'reduce'});
  p.setDefaultTimeout(20000);
  const errors=[],actions=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/https?:/,r=>{errors.push('Unexpected network request');return r.abort();});
  ({c}=await station({folder,event:(type,value)=>p.evaluate(value=>window.center?.receive(value),{type,value}).catch(()=>{})}));
  let fixture,designer;
  await p.exposeFunction('dispatch',async(cmd,v)=>{
   assert.match(cmd,/^center-(status|auto|field-cycle|field-designer|field-enable|discovery)$/);
   if(cmd!=='center-status')actions.push([cmd,v]);
   if(cmd==='center-field-designer'&&designer){
    Object.assign(designer,{enabled:v,state:v?'waiting':'off',reason:v?'Waiting for a local model.':''});
    return;
   }
   const result=await c.command(cmd.slice(7),v);
   if(fixture&&cmd==='center-status')Object.assign(result.discovery,fixture);
   if(designer&&cmd==='center-status')result.discovery.designer=designer;
   return result;
  });
  await p.setContent('<!doctype html><html lang="en" data-theme="dark"><body><main class="ar ar-simple"></main></body></html>');
  for(const file of ['style.css','aster.css','arena.css','training-center.css'])await p.addStyleTag({path:path.join(__dirname,'..',file)});
  for(const file of ['pip-field-ui.js','guided-training.js','training-ui.js'])await p.addScriptTag({path:path.join(__dirname,'..',file)});
  await p.evaluate(()=>{
   function add(tag,p,cls,text){
    const e=document.createElement(tag);e.className='ar-'+cls;
    if(text!=null)e.textContent=text;p.append(e);return e;
   }
   function btn(p,cls,t,f){const b=add('button',p,cls,t);b.type='button';b.onclick=f;return b;}
   window.center=AsterTraining.mount(document.querySelector('main'),{api:{genesis:dispatch},add,btn});
   center.show(true,true);
  });
  const click=name=>p.getByRole('button',{name,exact:true}).click();
  const screenshot=async(name,selector='.ar-eg-dashboard')=>{
   const over=await p.locator(selector).evaluate(e=>[e,...e.querySelectorAll('section,div,button')].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className));
   assert.deepEqual(over,[],name);
   if(process.env.ASTER_UI_SHOTS)await p.screenshot({path:path.join(process.env.ASTER_UI_SHOTS,'cycle-'+name+'.png'),fullPage:true});
  };
  const title=p.locator('.ar-eg-current');
  await title.waitFor();
  assert.ok((await p.locator('.ar-eg-dashboard .ar-eg-iris').getAttribute('aria-label')).includes('awaiting'));
  const inputSummary=p.locator('.ar-eg-dashboard .ar-eg-inputRates');
  assert.equal((await inputSummary.textContent()).match(/No attempts recorded/g).length,1);
  assert.equal(await p.locator('.ar-eg-dashboard .ar-eg-room').isVisible(),false);
  await screenshot('initial');
  // A local measurement is a count of arrivals, never a transcription.
  const originalReadings=c.curiosity;
  c.curiosity=()=>[{name:'vision',ok:5,n:8,p:.6,last:true,error:.4,query:'private label'},
    {name:'dictation',ok:0,n:2,p:.25,error:.3,last:false,query:'private transcript'}];
  c.send();
  await p.waitForFunction(()=>/5 of 8 received/.test(document.querySelector('.ar-eg-dashboard .ar-eg-inputRates')?.textContent));
  assert.doesNotMatch(await inputSummary.textContent(),/0 of 2 received|dictation/i);
  assert.doesNotMatch(await inputSummary.textContent(),/private/);
  // Deterministic edge case. The candidate improves yet fails retention.
  const candidate={question:'Can a rule survive a change of scale?',kept:false,reason:'A gap remained.',rule:'Compare the order',before:7,after:16,tests:16,losses:0,cost:2,probes:15,tried:4};
  fixture={exploration:{round:2,skills:1,kept:1,tried:14,interest:.75,last:candidate,recent:[candidate,{...candidate,kept:true,cost:0}]}};
  c.send();
  await p.waitForFunction(()=>/7 to 16 correct/.test(document.querySelector('.ar-eg-dashboard .ar-eg-verdict')?.textContent));
  await click('See experiments');
  await p.getByRole('heading',{name:candidate.question,exact:true}).waitFor();
  const detail=p.locator('.ar-eg-fieldlab .ar-eg-experiment');
  assert.match(await detail.textContent(),/Candidate rejected/);
  assert.match(await detail.textContent(),/2 on familiar skills/);
  assert.match(await detail.textContent(),/75\/100/);
  assert.equal(await detail.locator('progress').count(),3);
  await p.locator('.ar-eg-pastTest summary').click();
  await p.setViewportSize({width:360,height:830});
  await screenshot('history-narrow','.ar-eg-fieldlab');
  await click('Back to training');
  await p.setViewportSize({width:1070,height:935});
  fixture=null;
  c.curiosity=originalReadings;
  c.send();
  await p.waitForFunction(()=>!/7 to 16 correct/.test(document.querySelector('.ar-eg-dashboard .ar-eg-verdict')?.textContent));
  const original=c.snapshot().automatic;
  await click('Train continuously');
  await p.getByRole('button',{name:'Pause training',exact:true}).waitFor();
  await p.waitForFunction(()=>/1 in continuous mode/.test(document.querySelector('.ar-eg-current')?.textContent));
  await p.locator('.ar-eg-dashboard .ar-eg-sense').nth(2).click();
  await p.waitForFunction(()=>/2 in continuous mode/.test(document.querySelector('.ar-eg-current')?.textContent));
  await screenshot('trained');
  await click('Pause training');
  await p.getByRole('button',{name:'Train continuously',exact:true}).waitFor();
  assert.equal(c.snapshot().automatic,original);
  const f=c.snapshot().discovery;
  assert.ok(f.round>=2);
  assert.equal(f.cycle.enabled,false);
  assert.deepEqual(actions,[['center-field-cycle',true],['center-field-cycle',false]]);
  assert.equal(await p.locator('.ar-eg-dashboard .ar-eg-sense').count(),f.motivation.senses.length);
  assert.equal(await p.locator('.ar-eg-dashboard .ar-eg-sense').nth(2).getAttribute('aria-pressed'),'true');
  const selected=await p.locator('.ar-eg-dashboard .ar-eg-signalInfo').textContent();
  assert.ok(selected.includes(f.motivation.senses[2].name));
  assert.ok(selected.includes(String(f.motivation.senses[2].tests)));
  await click('Follow suggestion');
  await p.setViewportSize({width:360,height:830});
  await screenshot('narrow');
  assert.ok(f.exploration?.last);
  {
   await click('See experiments');
   await p.getByRole('heading',{name:f.exploration.last.question,exact:true}).waitFor();
   await screenshot('exploration-narrow','.ar-eg-fieldlab');
   await p.setViewportSize({width:320,height:760});
   await screenshot('exploration-small','.ar-eg-fieldlab');
   await p.setViewportSize({width:910,height:870});
   await screenshot('exploration','.ar-eg-fieldlab');
   await click('Back to training');
   await p.setViewportSize({width:360,height:830});
  }
  await click('See plan');
  await p.locator('.ar-eg-planGraph').waitFor();
  const trace=f.forecast.trace;
  const slider=p.getByRole('slider',{name:'Move in plan'});
  await slider.press('End');
  assert.equal(await slider.inputValue(),String(trace.length-1));
  assert.ok((await slider.getAttribute('aria-valuetext')).includes('Action '+trace.at(-1).action));
  await screenshot('plan-narrow','.ar-eg-fieldlab');
  await p.setViewportSize({width:870,height:960});
  await screenshot('plan','.ar-eg-fieldlab');
  await click('Senses');
  await screenshot('senses','.ar-eg-fieldlab');
  await click('Pause discovery');
  await click('Resume and train continuously');
  await click('Pause training');
  await p.getByRole('button',{name:'Train continuously',exact:true}).waitFor();
  assert.equal(c.snapshot().discovery.enabled,true);
  assert.equal(c.snapshot().discovery.cycle.enabled,false);
  await click('Back to training');
  // Check the real host gates and switches using only this temporary profile.
  const startDesign=p.getByRole('button',{name:'Train with local model',exact:true});
  const cycleReason=p.locator('.ar-eg-dashboard .ar-eg-cycleReason');
  c.s.lab.error='quarantined';c.send();
  await cycleReason.filter({hasText:/journal/i}).waitFor();
  assert.equal(await startDesign.isDisabled(),true);
  c.s.lab.error='';c.school.stopped=true;c.send();
  await cycleReason.filter({hasText:/Emergency stop/}).waitFor();
  assert.equal(await startDesign.isDisabled(),true);
  await click('Resume idle study');
  await click('Pause automatic lessons');
  await p.getByRole('button',{name:'Enable automatic lessons',exact:true}).waitFor();
  assert.equal(c.snapshot().automatic,false);
  await startDesign.click();
  await p.locator('.ar-eg-dashboard .ar-eg-designStatus').filter({hasText:/local tool model/}).waitFor();
  assert.equal(c.snapshot().discovery.designer.enabled,true);
  assert.equal(c.snapshot().automatic,true);
  assert.equal(c.snapshot().discovery.cycle.enabled,true);
  await screenshot('design-wait');
  await click('Pause model design');
  await startDesign.waitFor();
  assert.equal(c.snapshot().discovery.designer.enabled,false);
  assert.equal(c.snapshot().automatic,true);
  assert.equal(c.snapshot().discovery.cycle.enabled,true);
  await click('Pause training');
  await p.getByRole('button',{name:'Train continuously',exact:true}).waitFor();
  // Renderer fixtures keep this test offline. The host supplies the outcomes,
  // including rejected rules and invalid requests that never earned a grade.
  designer={enabled:false,state:'off',reason:'',nextAt:0,total:0,kept:0,variety:0,recent:[]};
  c.send();
  const journal=p.locator('.ar-eg-dashboard .ar-eg-designJournal');
  await journal.waitFor();
  assert.match(await p.locator('.ar-eg-dashboard .ar-eg-designNote').textContent(),/continuous training and idle study/);
  await click('Train with local model');
  await p.getByText('Waiting for a local model.',{exact:true}).waitFor();
  await journal.locator('.ar-eg-designSummary').click();
  assert.equal(await journal.locator('progress').count(),0);
  Object.assign(designer,{state:'retry',reason:'Invalid lesson plan.',nextAt:Date.now()+60000});
  c.send();
  await p.getByText(/Invalid lesson plan\. Earliest next attempt/).waitFor();
  assert.equal(await journal.locator('.ar-eg-designEntry').count(),0);
  const design={at:Date.now(),title:'Will order survive rescaling?',reflection:'A change in scale broke three comparisons.',
   hypothesis:'An ordering rule could survive <img src=x onerror=alert(1)>',question:'Recover a changed signal / rescale, compare ranks',
   predicted:14,before:7,after:16,tests:16,losses:0,cost:1,kept:false,reason:'A previously correct familiar example failed.'};
  const isolated={...design,at:design.at-1000,title:'Reverse order',kept:true,cost:0,after:8,reason:'Only an isolated test succeeded.',
   controls:[{question:'Reverse',before:2,after:16,tests:16,kept:true},{question:'Change scale',before:6,after:8,tests:16,kept:false}]};
  Object.assign(designer,{state:'cooling',reason:'Resting after the last design.',total:3,kept:2,variety:3,
   recent:[design,isolated,{...design,at:design.at-2000,title:'Scale',kept:true,cost:0,reason:'All checks passed.'}]});
  c.send();
  await journal.getByText(design.title,{exact:true}).waitFor();
  assert.equal(await journal.locator('img').count(),0);
  assert.equal(await journal.locator('details[open]').count(),1);
  assert.equal(await journal.locator('details[open] progress').count(),3);
  assert.ok((await journal.innerText()).includes(design.hypothesis));
  assert.match(await journal.innerText(),/Rejected \/ 7 to 16 of 16/);
  assert.match(await journal.innerText(),/14 \/ 16/);
  assert.match(await journal.innerText(),/Kept \/ 7 to 16 of 16/);
  await screenshot('design');
  await click('See experiments');
  const log=p.locator('.ar-eg-fieldlab .ar-eg-designJournal');
  await log.locator('.ar-eg-designSummary').click();
  await log.getByText('Reverse order',{exact:true}).click();
  assert.match(await log.innerText(),/Isolated rule kept \/ Proposal 7 to 8 of 16/);
  assert.match(await log.innerText(),/Isolated tests/);
  assert.match(await log.innerText(),/Kept \/ 2 to 16 of 16/);
  assert.match(await log.innerText(),/Rejected \/ 6 to 8 of 16/);
  await p.setViewportSize({width:320,height:830});
  await screenshot('design-mobile','.ar-eg-fieldlab');
  await click('Pause model design');
  await p.getByRole('button',{name:'Train with local model',exact:true}).waitFor();
  assert.deepEqual(actions.slice(-2),[['center-field-designer',true],['center-field-designer',false]]);
  assert.equal(await log.locator('details[open]').count(),2);
  await click('Back to training');
  assert.deepEqual(errors,[]);
  console.log('Pip dashboard passed with two real rounds, no model or internet, independent pause, responsive layouts and plan scrubbing.');
 }finally{
  if(c){await c.command('field-cycle',false);c.school.close();await c.cycle?.job;}
  await browser.close();
  await fs.rm(folder,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
