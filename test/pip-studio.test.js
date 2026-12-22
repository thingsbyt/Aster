'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {PipStudio}=require('../pip-studio');
const {ChatStore}=require('../chat-store');
const {Store}=require('../store');
const {worksheet}=require('../quantity-worksheet');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const screen=t=>!t.includes('fixture-private');
test('real store to studio to receipt preserves safe progress and restart, without copying tool bodies',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'studio-test-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const chat=await new ChatStore(folder).load(),id=chat.data.activeId;
 const studio=await new PipStudio({folder,screen}).load();
 const skills=(await new Store(folder).load()).list().skills;
 const goal='Inspect the last report and review its sources.';
 await chat.startTask(id,goal);
 await chat.setTaskPlan(id,[{title:'Check report',check:'Total agrees',status:'in_progress'}]);
 const run=studio.begin({id,goal,skills,pins:['builtin-research'],slots:3});
 assert.ok(run.skills.includes('builtin-research'));
 await chat.taskAction(id,'read_article',false,'fixture-private');
 studio.action('wrong',false);
 studio.action(id,false,undefined,'Timed out');
 run.reflect({kind:'review',code:'page_read'});
 run.reflect({kind:'recovery',strategy:'change',code:'page_read'});
 const view=await chat.studioSnapshot(studio,{activeId:id,running:true,skills});
 assert.equal(view.tasks[0].status,'running');assert.equal(view.tasks[0].actions,1);
 assert.equal(view.tasks[0].plan[0].check,'Total agrees');
 assert.ok(view.skills.length>=5);
 assert.doesNotMatch(JSON.stringify(view),/fixture-private|instructions|fieldwork-chats/);
 studio.action(id,true,true);run.trace({status:'completed',pipVerified:true,verifications:{passed:1}});
 const receipt=await run.finish('completed');
 await chat.finishTask(id,'completed',receipt);
 await run.finish('failed');
 assert.equal(studio.learner.summary().runs,1);
 const loaded=await new PipStudio({folder,screen}).load();
 const saved=await (await new ChatStore(folder).load()).studioSnapshot(loaded,{activeId:id});
 assert.equal(saved.tasks[0].verified,true);assert.equal(saved.learning.recovered,1);
 assert.equal(saved.learning.bySlots['3'].verified,1);
 assert.doesNotMatch(await fs.readFile(path.join(folder,'pip-outcomes-v1.json'),'utf8'),/fixture-private|Inspect|read_article|source/);
 await loaded.forget();assert.equal(loaded.learner.summary().runs,0);
});
test('achievement requires trusted run proof, not just successful tools or text',async()=>{
 const s=new PipStudio({screen});
 let r=s.begin({id:'one'});r.action(true,true);
 r.trace({status:'completed',answer:'verified',verifications:{passed:1}});
 assert.equal((await r.finish('completed')).verified,false);
 r=s.begin({id:'two'});r.action(true);
 r.trace({status:'completed',pipVerified:true,verifications:{passed:0}});
 const proof=await r.finish('completed');
 assert.equal(proof.passed,1);assert.equal(proof.checks,1);assert.equal(proof.verified,true);
 r=s.begin({id:'three',team:true});r.action(true,true);r.trace({status:'completed'},true);
 assert.equal((await r.finish('stopped',null,true)).verified,false);
 r=s.begin({id:'four'});r.action(true);r.trace({status:'incomplete',pipExcluded:true});
 await r.finish('incomplete');assert.equal(s.learner.summary().runs,3);
});
test('stalls and explicit stops stay distinct, advice reaches next run and respects policy',async()=>{
 let on=true;
 const s=new PipStudio({screen,act:()=>on});
 const meta={id:'one',goal:'Read this website',slots:3};
 for(let i=0;i<2;i++){
  const run=s.begin(meta);run.action(false);
  run.reflect({kind:'blocked',reason:'stalled',code:'loop'});
  const result=await run.finish('stopped');
  assert.equal(result.reason,'stalled');
 }
 const r=s.begin(meta);assert.match(r.advice,/stalled/);
 r.reflect({kind:'blocked',reason:'stalled',code:'loop'});
 assert.equal((await r.finish('stopped',null,true)).reason,'stopped');
 assert.equal(s.learner.summary().stopped,1);
 on=false;assert.equal(s.begin(meta).advice,'');
});
test('no silent resumption or re-quoting read-only, directed, truncated or private goals',()=>{
 const s=new PipStudio({screen});
 for(const extra of [{goal:'fixture-private'},{goal:'a'.repeat(1201)},{directions:['edit']},{studioReadOnly:true}]){
  const {tasks}=s.snapshot({chats:[{id:'a',task:{status:'running',goal:'Find the result',...extra}}],activeId:'a',running:false});
  assert.equal(tasks[0].status,'interrupted');assert.equal(tasks[0].canQuote,false);
  assert.doesNotMatch(JSON.stringify(tasks),/fixture-private/);
 }
});
test('worksheet accepts only scalar identity aliases and retains dimension checks',()=>{
 const calc=(expression,unit)=>worksheet({steps:[{name:'amount',expression,unit}]})[0];
 for(const u of [1,'dimensionless','1']){
  assert.deepEqual(calc('5 * 7 + 3',u),{name:'amount',expression:'5 * 7 + 3',unit:'1',value:38});
  assert.throws(()=>calc('2 m',u),/dimensions/);
 }
 for(const bad of [2,0,true,null,[],{}])assert.throws(()=>calc('6',bad));
});
test('live Defender screen accepts bundled catalog and selected skill through local routing',()=>{
 const vault=new SecretVault(),guard=boundary(vault);
 const s=new PipStudio({screen:text=>{guard.check(text,'probe');return vault.scrubText(text)===text}});
 const skills=new Store('.').list().skills;
 const list=s.snapshot({chats:[],skills}).skills;
 assert.ok(list.length>0);
 const run=s.begin({id:'test',goal:'Review the results',skills,pins:[list[0].id]});
 assert.ok(run.skills);
});

test('automatic skill cooling skips one suggestion after comparable tool stalls, while preserving pins and replacements',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'studio-fitness-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const skill={id:'survey',name:'Transit distances',instructions:'Confirm that each stop is unique.'};
 const ctx={id:'case',goal:'Compare transit distances.',slots:2,skills:[skill]};
 let studio=await new PipStudio({screen,folder}).load();
 async function attempt({reason='stalled',ok=true,status='incomplete',sent=true,patch={}}={}){
  const r=studio.begin({...ctx,...patch});
  if(sent&&r.skills)r.reflect({kind:'advised',code:'workflow'});
  r.action(ok,undefined,'Timed out');r.action(true);
  if(status==='completed')r.trace({status,pipVerified:true});
  else r.reflect({kind:'blocked',reason,code:'loop'});
  await r.finish(status,null,status==='stopped');
  return r.skills;
 }
 for(const invalid of [{reason:'permission'},{reason:'unavailable'},{status:'stopped'},{ok:false},
    {patch:{pins:['survey']}},{patch:{team:true}},{sent:false}]){
  assert.ok(await attempt(invalid));assert.ok(await attempt(invalid));
 }
 assert.ok(await attempt());assert.ok(await attempt());
 const disk=await fs.readFile(studio.learner.file,'utf8');
 assert.doesNotMatch(disk,/survey|Transit|unique|distances/);
 studio=await new PipStudio({screen,folder}).load();
 assert.ok(await attempt({patch:{pins:['survey']}}));
 assert.ok(await attempt({patch:{slots:3}}));
 assert.ok(await attempt({patch:{skills:[{...skill,instructions:'Revised workflow.'}]}}));
 assert.equal(await attempt(),'');
 assert.ok(await attempt());
 assert.ok(await attempt({status:'completed'}));
 assert.ok(await attempt());assert.ok(await attempt());
 assert.equal(await attempt(),'');
 assert.ok(await attempt());
});
