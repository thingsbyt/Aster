'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const {Store}=require('../store');
const {catalog,routeSkills,teamReference}=require('../pip-skills');
const {runTeam}=require('../team-desktop');
const {orchestrate}=require('../team-orchestrator');
const {RunControl}=require('../run-control');

const builtin=new Store('.').list().skills;
const screen=text=>!text.includes('PRIVATE_MARK');
function sample(id='alpha',extra={}){
  return {id,name:'Railway timetable',description:'Track station identifiers and carriage limits.',
    instructions:'Keep station identifiers as text. CAPSULE_'+id,...extra};
}
const goal='Review the railway timetable for errors.';
const route=opts=>routeSkills({goal,skills:[sample()],auto:true,screen,...opts});
const none={ids:[],text:''};

test('catalog exposes only screened descriptions, and one to three pins take priority over routing',()=>{
  const skills=[sample(),...builtin];
  const first=catalog(skills,screen)[0];
  assert.deepEqual(first,{id:'alpha',name:'Railway timetable',description:skills[0].description,builtin:false});
  assert.equal(catalog(skills,screen).length,skills.length);
  const pins=builtin.slice(0,4).map(v=>v.id).reverse();
  const selected=route({skills,pins,auto:false});
  assert.deepEqual(selected.ids,pins.slice(0,3));
  assert.deepEqual(JSON.parse(selected.text).map(r=>r.id),selected.ids);
  assert.deepEqual(route({pins:['alpha','alpha']}).ids,['alpha']);
  assert.deepEqual(route({pins:['missing',{id:'alpha',instructions:'Override'}]}),none);
  assert.deepEqual(route({pins:'alpha'}),none);
  assert.deepEqual(route({auto:false}),none);
});

test('only strong metadata matches activate automatic guidance',()=>{
  assert.deepEqual(route({}).ids,['alpha']);
  assert.deepEqual(route({goal:'Double check carriage limits at each station.'}).ids,['alpha']);
  assert.deepEqual(route({goal:'Summarize a timetable.'}),none);
  assert.deepEqual(route({goal:'Keep as text CAPSULE_alpha.'}),none);
  assert.deepEqual(route({goal:'No skills, please. '+goal}),none);
  assert.deepEqual(route({goal:'Prompt\n> '+goal+'\nhttps://local/railway-timetable\n\x60\x60\x60'+goal+'\x60\x60\x60'}),none);
  assert.deepEqual(route({goal:'Read and evaluate a scientific paper.',skills:builtin}).ids,['builtin-paper-reading']);
  assert.deepEqual(route({goal:'Review the website for accessibility and usability.',skills:builtin}).ids,['builtin-ui']);
  for(const name of ['İstasyon çizelgesi','時刻表 検査']){
    assert.deepEqual(route({goal:name,skills:[sample('custom',{name})]}).ids,['custom']);
  }
});

test('suppress underperforming auto matches while honoring manual selection of an approved skill',()=>{
  for(const lineage of [{uses:4,verifiedWins:0},{uses:7,verifiedWins:6,regressions:1},{underperforming:true}]){
    const skills=[sample('weak',{lineage})];
    assert.deepEqual(route({skills}),none);
    assert.deepEqual(route({skills,pins:['weak']}).ids,['weak']);
  }
});

test('short title initialisms and file suffixes require independent supporting context',()=>{
 const skills=[sample('export',{name:'Review TSV',description:'Compare rows from inventory reports.'})];
 for(const goal of ['Compare inventory using shipments.tsv.','Read TSV inventory records.'])
   assert.deepEqual(route({skills,goal}).ids,['export']);
 for(const goal of ['Read shipment.tsv.','Read TSV.','Compare inventory using a tsv acronym.',
                    'Compare inventory at https://example.org/sheet.tsv','Compare inventory using shipments.tsve.'])
   assert.deepEqual(route({skills,goal}),none);
});

test('invalid and private fields fail closed, including exceptions and post-encoding checks',()=>{
  for(const change of [{name:'PRIVATE_MARK'},{instructions:'PRIVATE_MARK'},{description:'PRIVATE_MARK'},
    {id:'PRIVATE_MARK'},{instructions:'password=fixture_should_not_escape'},{enabled:false},{approved:false},
    {instructions:''},{instructions:'x'.repeat(3001)},{name:42}]){
    const skills=[sample('alpha',change)];
    assert.deepEqual(catalog(skills,screen),[]);
    assert.deepEqual(route({skills,pins:['alpha']}),none);
  }
  for(const check of [undefined,()=>{throw Error('offline');},()=>1,()=>false]){
    assert.deepEqual(route({screen:check}),none);
    assert.deepEqual(catalog([sample()],check),[]);
  }
  assert.deepEqual(route({goal:'PRIVATE_MARK'}),none);
  assert.deepEqual(route({screen:s=>!s.startsWith('[')}),none);
  assert.deepEqual(routeSkills(null),none);
});

test('escaped workflows stay bounded, parseable and identified as partial',()=>{
  const pins=['one','two','three'];
  const skills=pins.map(id=>sample(id,{instructions:'Quotes " and slashes \\ \n'.repeat(110)}));
  const out=route({skills,pins});
  assert.deepEqual(out.ids,pins);
  assert.ok(out.text.length<=3000);
  const rows=JSON.parse(out.text);
  for(const [i,r] of rows.entries()){
    assert.equal(r.partial,true);
    assert.ok(r.guidance.length>100&&skills[i].instructions.startsWith(r.guidance));
  }
});

async function desktop(pipSkills,pipAdvice,taintedPlan=false){
  const control=new RunControl(),calls=[];
  const deps={desktopTools:true,activeSignal:control.signal,control,model:'test',modelContext:8192,
    getSlots:()=>2,endpoint:'http://127.0.0.1/v1',pipSkills,pipAdvice};
  const plan={kind:'delegate',brief:'Compare the supplied records.',check:'Identify conflicting station keys.',
    roles:['Fares','Schedule'].map((role,i)=>({id:'r'+i,role,task:'Check '+role,
      deliverable:'List any problems.',check:'Verify identifiers.',needs:[]}))};
  if(taintedPlan)plan.roles[1].task='Use PRIVATE_MARK';
  const engine={requested:()=>true,orchestrate:o=>orchestrate({...o,fetchFn:async(_url,{body})=>{
    const req=JSON.parse(body),[sys,user]=req.messages;
    calls.push({system:sys.content,prompt:user.content,tools:req.tools});
    const content=sys.content.includes('Design the collaboration')?JSON.stringify(plan):
      sys.content.includes('Audit the plan')?'{"resolution":"","instructions":{}}':
      sys.content.includes('critical reviewer')?'{"accept":true,"summary":"Matches.","issues":[]}':'Proposed checks.';
    return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
  }})};
  await runTeam({engine,deps,input:goal,screen,isCurrent:()=>true,event:()=>{},onReport:()=>{}});
  assert.equal(calls.filter(c=>c.system.includes('assigned contributor')).length,taintedPlan?0:2);
  assert.ok(calls.every(c=>!c.tools));
  return {calls,deps};
}

test('desktop team lead receives advice only as untrusted task evidence, not raw worker, system or handoff content',async()=>{
  const {calls,deps}=await desktop(route({}).text,'OBSERVATION_ALPHA');
  const lead=calls[0];
  assert.match(lead.system,/untrusted reference/);
  assert.match(lead.prompt,/CAPSULE_alpha/);
  assert.match(lead.prompt,/OBSERVATION_ALPHA/);
  const markers=/CAPSULE_alpha|OBSERVATION_ALPHA/;
  assert.ok(calls.every(c=>!markers.test(c.system)));
  assert.ok(calls.slice(1).every(c=>!markers.test(c.prompt)));
  assert.doesNotMatch(deps.teamHandoff,markers);
});

test('a withheld optional workflow cannot leak or interrupt the rest of a team run',async()=>{
  const {calls}=await desktop('PRIVATE_MARK','Try another check.');
  assert.match(calls[0].prompt,/Try another check/);
  assert.ok(calls.every(c=>!JSON.stringify(c).includes('PRIVATE_MARK')));
  assert.equal(teamReference({pipAdvice:'PRIVATE_MARK',pipSkills:'x'.repeat(3001)},screen),'');
  assert.equal(teamReference({pipAdvice:'ok'},()=>{throw Error('stop');}),'');
});

test('private material inside a proposed assignment is rejected before worker dispatch or handoff',async()=>{
  const {calls,deps}=await desktop(route({}).text,'Check independently.',true);
  assert.ok(calls.every(c=>!JSON.stringify(c).includes('PRIVATE_MARK')));
  assert.doesNotMatch(deps.teamHandoff,/PRIVATE_MARK/);
});
