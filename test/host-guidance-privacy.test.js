'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {PipHabitat}=require('../unit-pip-habitat');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
const {boundary}=require('../defender-boundary'),{SecretVault}=require('../secret-vault');
const {ModelPort}=require('../model-port');
const {detectEmpiricalOpportunity}=require('../reasoning-loop');
const {classify,GROUPS}=require('../credential-context');

const thought=('Maybe there is an edge case in the sorting algorithm. The schema could fail when parsing JSON or CSV. '+
 'Wait, perhaps the transform function should filter empty fields first. Hmm, what if that changes every test case? ').repeat(18);
const previous='Defender empirical cue (code experiment): Replace prolonged speculative reasoning with a small executable experiment: run a short isolated sandbox(action="run_python", code=..., purpose=...) test to obtain measurable results directly (never use Python to quote HTML/JS/CSS).';
test('the original host example trips the credential boundary with no web or user input',()=>{
 const guard=boundary(new SecretVault());
 const payload=content=>({body:JSON.stringify({messages:[{role:'user',content}]})});
 assert.throws(()=>guard.beforeModel('',payload(previous)),{code:'PRIVATE_INPUT'});
 const opportunity=detectEmpiricalOpportunity(thought,{browserDiscoveryTurn:true});
 assert.equal(opportunity.kind,'code_experiment');
 const cue='Defender empirical cue (code experiment): '+opportunity.recommendation;
 assert.equal(classify(cue,GROUPS.map(()=>3)).blocked,false);
 guard.beforeModel('',payload(cue));
 assert.throws(()=>guard.beforeModel('',payload(cue+' My pass is 3654.')),{code:'PRIVATE_INPUT'});
});

for(const collision of [false,true])test('parallel search can continue with '+(collision?'a private host suggestion withheld':'a clean code experiment cue'),async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-guidance-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const pip=new PipHabitat(dir,{mode:'protector'}),control=new RunControl();
 const wires=[],signals=[],events=[],saved=[];
 const guard=boundary(new SecretVault(),code=>signals.push(code));
 const step=pip.stepTurn.bind(pip);
 let suggested=0,searches=0;
 pip.stepTurn=(...args)=>{
  const decision=step(...args);
  if(decision.directive?.empiricalNudge){
   suggested++;
   if(collision)decision.directive.empiricalNudge=previous;
  }
  return decision;
 };
 const port=new ModelPort(async (_url,opts)=>{
  wires.push(JSON.parse(opts.body));
  return new Response('{}');
 });
 port.beforeModel=guard.beforeModel;
 const queries=['catalog of trees','tree growth','tree height'];
 const out=await runUnitAgent({
  endpoint:'http://127.0.0.1:8081/v1',model:'Qwen4-35B-A3B-Q6_K',
  profileJson:'{}',modelContext:131072,modelOutputLimit:8192,maxSteps:4,
  history:[],control,activeSignal:control.signal,pipHabitat:pip,guardGenerated:guard.check,
  getSettings:()=>({thinking:'low'}),getSlots:()=>1,getLiveMetrics:async()=>({slots:1}),
  fetchFn:port.fetch.bind(port),event:(kind,val)=>events.push([kind,val]),
  saveHistory:async h=>{guard.check(h,'history');saved.push(structuredClone(h));},
  readCompletion:async()=>wires.length===1?{
   role:'assistant',content:'',reasoning_content:thought,finish_reason:'tool_calls',
   tool_calls:queries.map((query,i)=>({id:'call_search'+i,type:'function',
    function:{name:'browse',arguments:JSON.stringify({action:'search_web',query})}}))
  }:{role:'assistant',content:'Search returned some candidate pages.',finish_reason:'stop'},
  runParallelSearches:async list=>{
   searches++;
   return guard.observation('search_web_parallel',JSON.stringify({searches:list.map((query,i)=>({
    query,title:query,url:'https://search.example/'+i,text:'Tree data',
    links:Array.from({length:15},(_,n)=>({href:'https://catalog.example/'+i+'/'+n,text:'Public tree record'}))
   }))}));
  },
  runLegacyTool:async()=>assert.fail('unexpected tool')
 },'Search for trees in three catalogs.');
 assert.equal(searches,1);
 assert.equal(suggested,1);
 assert.equal(wires.length,2);
 assert.deepEqual(signals,['modelChecked','modelChecked']);
 assert.match(out.answer,/candidate pages/);
 const request=wires[1].messages;
 assert.ok(request.some(m=>m.role==='tool'&&m.content.includes('catalog.example')));
 assert.equal(request.some(m=>m.content?.includes('Defender empirical cue (code experiment)')), !collision);
 assert.equal(events.some(([k,v])=>k==='activity'&&/omitted an optional suggestion/.test(v)),collision);
 assert.ok(saved.length>0);
 assert.doesNotMatch(JSON.stringify(saved),/Defender empirical cue/);
});
