'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const {StrategyLab,score,evaluate,matchesNumber,classify}=require('../strategy-lab');
const {ModelPort,options,discover,inspect,adapt}=require('../model-port');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {readCompletion}=require('../stream');
const {worksheet}=require('../quantity-worksheet');
const {extractVerifiedFact}=require('../project-knowledge');
const {benchmark}=require('../agent-benchmark');
const {serve}=require('./aster-ui.cjs');
async function dir(t){
  const p=await fs.mkdtemp(path.join(os.tmpdir(),'aster-test-'));
  t.after(()=>fs.rm(p,{recursive:true,force:true}));return p;
}
const spec={text:'Research an article on a topic with private-text',kind:'web_research',signature:'A | model | secret'};
const success={status:'completed',ms:100,tokens:100,actions:[{name:'read_page',ok:true},{name:'record_evidence',ok:true}]};
async function play(lab,pass,extra={}){
  const t=lab.start(spec);
  await lab.finish(t,{...success,...extra,status:pass?'completed':'incomplete'});return t;
}
async function winner(lab){
  for(let i=0;i<8;i++){
    await play(lab,true);await play(lab,false);
  }
}
test('randomized pairs keep arms balanced and use only fixed instructions',async()=>{
  const lab=new StrategyLab(null,()=>1);
  assert.equal(lab.start({...spec,kind:'general'}),null);
  const a=await play(lab,true);const b=await play(lab,true);
  assert.equal(a.arm,true);assert.equal(b.arm,false);
  assert.equal(b.cue,'');assert.match(a.cue,/primary source/);assert.ok(!a.cue.includes('private-text'));
  assert.notEqual(a.key,lab.start({...spec,signature:'other-model'}).key);
  assert.notEqual(a.key,lab.start({...spec,kind:'coding',text:'run Python'}).key);
});
test('promotion, frozen exploitation, holdout, negative feedback and rollback',async()=>{
  const lab=new StrategyLab(null,()=>1);await winner(lab);
  let g=lab.snapshot().groups[0];assert.equal(g.state,'promoted');
  assert.equal(g.alt.passes,8);assert.equal(g.base.passes,0);
  assert.ok(g.p<.001);assert.equal(g.lift,1);
  lab.random=()=>0;
  const holdout=await play(lab,true);assert.equal(holdout.arm,false);
  await lab.setMode('freeze');
  assert.equal((await play(lab,false)).arm,true);
  assert.equal(lab.snapshot().groups[0].served.n,0);
  await lab.setMode('adaptive');lab.random=()=>1;
  for(let i=0;i<6;i++)await play(lab,false);
  assert.equal(lab.snapshot().groups[0].state,'retired');assert.equal(lab.start(spec),null);
  await lab.reset(g.key);assert.equal(lab.snapshot().groups.length,0);
});
test('small, tied and excessively costly improvements stay experimental',async()=>{
  for(const [n,cost] of [[7,100],[8,151]]){
    const lab=new StrategyLab(null,()=>1);
    for(let i=0;i<n;i++){await play(lab,true,{ms:cost});await play(lab,false);}
    assert.equal(lab.snapshot().groups[0].state,'trial');
  }
  const lab=new StrategyLab(null,()=>1);
  for(let i=0;i<48;i++)await play(lab,true);
  assert.equal(lab.snapshot().groups[0].state,'retired');
});
test('cancelled, steered, declined and transport failures do not teach; incomplete work does',async()=>{
 const lab=new StrategyLab(null,()=>1);
 for(const skip of [{status:'failed'},{status:'cancelled'},{steers:1},{declined:true},{status:'paused_for_review'}])await lab.finish(lab.start(spec),{...success,...skip});
 assert.equal(lab.snapshot().groups.length,0);
 for(const failure of [{integrity:1},{drift:1},{unsaved:true},{gate:{regressed:true}},{gate:{remainingPlanSteps:1}},{empty:true},{flagged:true},{cut:true},{status:'incomplete'}])
   assert.equal(score('web_research',{...success,...failure}),false);
 assert.equal(score('web_research',{...success,actions:[]}),false);
});
test('ledger persists only compact records; dislike can veto but like cannot fabricate proof',async t=>{
 const p=await dir(t);const lab=await new StrategyLab(p,()=>1).load();
 const a=await play(lab,true);const b=await play(lab,false);
 await lab.feedback(a.id,'dislike');await lab.feedback(b.id,'like');
 const second=await new StrategyLab(p).load();
 assert.equal(second.snapshot().groups[0].alt.passes,0);
 assert.equal(second.snapshot().groups[0].base.passes,0);
 const raw=await fs.readFile(lab.file,'utf8');assert.doesNotMatch(raw,/private-text|secret|record_evidence/);
 await second.setMode('off');assert.equal(second.start(spec),null);
 await fs.writeFile(lab.file,'broken');const corrupted=await new StrategyLab(p).load();
 assert.equal(corrupted.start(spec),null);assert.equal(await fs.readFile(lab.file,'utf8'),'broken');
});
test('changed interaction, successful code, browser readback and numeric proof have distinct gates',()=>{
 const actions=[{name:'draft_edit',ok:true,draftChanged:true},{name:'preview_test_key',ok:true,verified:true},{name:'preview_errors',ok:true,verified:true}];
 assert.equal(score('creative_build',{...success,actions}),true);
 assert.equal(score('creative_build',{...success,actions:[...actions,actions[0]]}),false);
 assert.equal(score('coding',{...success,actions:[{name:'sandbox_run_python',ok:true}],facts:[{category:'python_result'}]}),true);
 assert.equal(score('interactive_web',{...success,readback:true}),true);
 assert.equal(classify('just explain this article','web_research'),null);
 const fact=extractVerifiedFact('calculate_quantities',{steps:[]},JSON.stringify({rows:[{name:'total',value:12345,unit:'1'}]}),true);
 assert.equal(matchesNumber('Result 12,345',[fact]),true);assert.equal(matchesNumber('Result 12,344',[fact]),false);
});
test('model picker rejects nonlocal URLs before a fetch and refuses silent model substitution',async()=>{
 for(const endpoint of ['https://outside.example/v1','http://192.168.1.2:80/v1','http://me:foo@localhost:80','65536','0','http://127.0.0.1.evil.com']){
  await assert.rejects(discover(endpoint,()=>{throw Error('should not request');}),/local|valid|port|Strata/i);
 }
 assert.equal(options({endpoint:'1234'}).endpoint,'http://127.0.0.1:1234/v1');
 await assert.rejects(inspect({endpoint:'8081',id:'missing'},async()=>Response.json({data:[{id:'other'}]})),/unavailable/);
});
test('portable requests remove vendor parameters; slot limit and ceiling win over advertised totals',async()=>{
 const r=await inspect({endpoint:'8081',id:'Atlas',context:65536},async u=>u.endsWith('/slots')?Response.json([{n_ctx:8192},{n_ctx:8192}]):u.endsWith('/models')?Response.json({data:[{id:'Atlas',context_length:131072}]}):new Response('',{status:404}));
 assert.equal(r.context,8192);assert.equal(r.slots,2);
 const payload={model:r.model,stream:true,tools:[{}],id_slot:0,temperature:.7,reasoning_effort:'xhigh',reasoning_budget_tokens:99,repeat_penalty:1,top_k:2,stream_options:{include_usage:true},messages:[{role:'assistant',content:'text',reasoning_content:'hidden'}]};
 const out=adapt(payload,r);
 assert.deepEqual(Object.keys(out).sort(),['messages','model','stream','temperature','tools']);assert.equal(out.messages[0].reasoning_content,undefined);
 assert.equal(adapt(payload,{...r,dialect:'qwen4'}).id_slot,0);
 assert.equal(adapt(payload,{...r,pref:{chatOnly:true}}).tools,undefined);
});
test('loopback selection persists; switch streamed Qwen to nonstreaming second model, exercise 16 real Unit turns',async t=>{
 const p=await dir(t),f=await serve();t.after(f.close);
 const port=new ModelPort();await port.load(p);
 const q=await port.connect(f.endpoint);assert.equal(q.dialect,'qwen4');assert.equal(q.models.length,2);
 const first=await benchmark({port,pairs:1,seed:731});assert.ok(first.rows.every(r=>r.pass));
 const normal=await port.connect({endpoint:f.endpoint,id:'Atlas-test-model',stream:false});
 assert.equal(normal.dialect,'portable');
 const next=new ModelPort();await next.load(p);assert.equal((await next.connect(f.endpoint)).model,'Atlas-test-model');
 assert.equal(next.route.pref.stream,false);
 const second=await benchmark({port:next,pairs:3,seed:153});
 assert.equal(second.alternative.passes,3);assert.equal(second.baseline.passes,3);
 assert.equal(f.calls.length,16);
 assert.ok(f.calls.slice(4).every(c=>c.stream===false&&!c.reasoning_effort&&c.tools));
 assert.ok(f.calls[0].stream_options);
 const system=f.calls.filter(c=>c.messages.length===2).map(c=>c.messages[0].content);
 assert.equal(system.filter(s=>s.includes('Optional strategy')).length,4);
});
test('production Unit integration counts calculator rows, links feedback to this run and excludes trial prompts from saved history',async t=>{
 const f=await serve();t.after(f.close);const port=new ModelPort();await port.connect(f.endpoint);
 const control=new RunControl(),lab=new StrategyLab(null,()=>1);
 let receipt='';
 const reply=await runUnitAgent({control,activeSignal:control.signal,endpoint:f.endpoint,model:port.route.model,readCompletion,profileJson:'{}',
   fetchFn:port.fetch.bind(port),strategySignature:'test',strategyLab:lab,onStrategyTrial:id=>receipt=id,
   runLegacyTool:async(name,args)=>{assert.equal(name,'calculate_quantities');return JSON.stringify({rows:worksheet(args)});}
 },'Calculate 17 * 19 + 3.');
 assert.ok(receipt);assert.match(reply.answer,/326/);assert.doesNotMatch(JSON.stringify(reply.history),/Optional strategy/);
 assert.equal(lab.snapshot().groups[0].alt.passes,1);
 await lab.feedback(receipt,'dislike');assert.equal(lab.snapshot().groups[0].alt.passes,0);
});

test('an eligible retained example can reach the model without contaminating a randomized trial or history',async t=>{
 const f=await serve();t.after(f.close);const port=new ModelPort();await port.connect(f.endpoint);
 const control=new RunControl(),lab=new StrategyLab(null,()=>1);
 const {Genesis}=require('../genesis-lab'),{Station}=require('../genesis-control');
 const policy=()=>({learn:true,act:true}),study=new Genesis({policy});
 const station=new Station({lab:study,port,key:()=>'fixture',policy,focus:()=>'math',busy:()=>false,event:()=>{}});
 const genesis=station.task({key:'fixture'});
 genesis.example=x=>x.topic==='math'?'EXAMPLE_TEST_ONLY':undefined;
 const reply=await runUnitAgent({control,activeSignal:control.signal,endpoint:f.endpoint,model:port.route.model,readCompletion,profileJson:'{}',
   fetchFn:port.fetch.bind(port),strategySignature:'test',strategyLab:lab,genesis,
   runLegacyTool:async(name,args)=>JSON.stringify({rows:worksheet(args)})
 },'Calculate 17 * 19 + 3.');
 assert.match(JSON.stringify(f.calls[0].messages),/EXAMPLE_TEST_ONLY/);
 assert.doesNotMatch(JSON.stringify(reply.history),/EXAMPLE_TEST_ONLY/);
 assert.equal(lab.snapshot().groups.length,0);
});

test('paired source fixture requires the current record and the actual quoted line',async t=>{
  const f=await serve();t.after(f.close);const port=new ModelPort();await port.connect(f.endpoint);
  const report=await benchmark({port,pairs:1,suite:'source',seed:456});
  assert.equal(report.rows.every(r=>r.checked&&r.pass),true,JSON.stringify(report));
  assert.equal(report.variant,'Source first');assert.equal(f.calls.length,6);
});
test('alternative review will not retry rejected actions, repeat clicks or override a steer',()=>{
  const {reviewGap}=require('../strategy-lab');
  const t={arm:true,family:'calculation'};
  assert.match(reviewGap(t,{answer:'30'}),/worksheet/);
  for(const change of [{declined:true},{steers:1},{actions:[{ok:false}]},{answer:'Blocked by site'}])assert.equal(reviewGap(t,{answer:'30',...change}),'');
  assert.equal(reviewGap({...t,arm:false},{answer:'30'}),'');
});

test('manual-only server accepts exact ID and portable mode sends no tool or thinking fields for plain chat',async()=>{
 const req=async url=>{assert.ok(!url.endsWith('/models'));return new Response('',{status:404});};
 const r=await inspect({endpoint:'11434',id:'Atlas-7B',manual:true,chatOnly:true},req);
 const out=adapt({model:r.model,tools:[{}],tool_choice:'auto',stream:true,reasoning_budget_tokens:512,messages:[
   {role:'system',content:'full agent'},{role:'assistant',tool_calls:[{id:'1',function:{name:'draft',arguments:'{}'}}]},{role:'tool',content:'old tools'},{role:'user',content:'Hi'}
 ]},r);
 assert.equal(out.messages.length,2);assert.match(out.messages[0].content,/conversation-only/);assert.equal(out.tools,undefined);
 assert.equal(out.tool_choice,undefined);assert.equal(out.reasoning_budget_tokens,undefined);
});
test('manual tuned Qwen aliases can use tuned settings even when the model ID is generic',()=>{
 const out=adapt({model:'local-model',messages:[],stream:true,reasoning_effort:'medium'},
 {model:'local-model',dialect:'qwen4',pref:{stream:true}});
 assert.equal(out.reasoning_effort,'high');assert.equal(out.stream_options.include_usage,true);
});
test('steering and abort paths cannot promote unfinished work',async t=>{
 const f=await serve();t.after(f.close);const port=new ModelPort();await port.connect(f.endpoint);
 const ac=new AbortController();ac.abort();
 await assert.rejects(benchmark({port,pairs:3,signal:ac.signal}),/abort/i);
 assert.equal(f.calls.length,0);
 await assert.rejects(benchmark({port,pairs:99}),/pair/);
 const lab=new StrategyLab(null);
 const tr=lab.start(spec);await lab.setMode('off');await lab.setMode('adaptive');await lab.finish(tr,success);
 assert.equal(lab.snapshot().groups.length,0);
});
test('Aster profile identity, native browser partition and workspace are independent',async()=>{
 const src=await fs.readFile(path.join(__dirname,'..','main.js'),'utf8');
 assert.match(src,/persist:aster-web/);assert.match(src,/desktopPlatform\.workspace\(app,practiceMode\)/);
 assert.equal(require('../desktop-platform').workspace({getPath:key=>key}),path.join('documents','Aster Desktop','Aster Workspace'));
 assert.doesNotMatch(src,/persist:fieldwork-web|fieldwork-local-browser/);
 const launch=await fs.readFile(path.join(__dirname,'..','Start_Aster.bat'),'utf8');
 assert.doesNotMatch(launch,/no-sandbox|start_lumen|strata launch|wsl\.exe/i);
 assert.match(launch,/node_modules\\electron\\dist\\electron\.exe/);
});
