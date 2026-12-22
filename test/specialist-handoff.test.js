'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {specialistHandoff,runCollaborators}=require('../collaboration-team');
const {normalizeSpecialistCharters}=require('../unit-specialists');
const {mapKernelCall}=require('../unit-kernel-tools');
const draft={name:'world_spec.md',version:0,active:true,original:'',text:'One unit = 10 cm. Y is up.'};
const assignments=[{role:'Geometry',task:'Build shells.',success_check:'Dimensions match sandbox/world_spec.md.'},
  {role:'Lighting',task:'Assess the contrast against WORLD_SPEC.MD.'},{role:'Budget',task:'Estimate the draw calls.'}];
const charters=normalizeSpecialistCharters(assignments),guard=()=>true;
test('delegate accepts focused work with omitted or blank context, rejects non-string context and empty groups',()=>{
 for(const action of ['spawn_specialists','collaboration_team']){
  for(const value of [undefined,'','   ']){
    const call=mapKernelCall('delegate',{action,assignments,context:value});
    assert.equal(call.toolName,'spawn_specialists');assert.ok(call.toolArgs.context.trim());
    assert.deepEqual(call.toolArgs.specialists,assignments);
  }
  for(const bad of [{assignments:[]},{context:{},assignments}])assert.equal(mapKernelCall('delegate',{action,...bad}).kind,'error');
 }
});
test('a handoff sends a bounded snapshot to named recipients, preserving preferences and the guard on full source',()=>{
 const long={...draft,text:'START'+'x'.repeat(24000)+'END'};
 const context='Inspect world_spec.md.\n'+'a'.repeat(12345);
 const seen=[];
 const h=specialistHandoff({charters,context,preferences:'Use SI units.',draft:long,guard:s=>{seen.push(s);return true}});
 assert.ok(seen[0].includes(long.text));
 assert.equal(h.sharedDraft.truncated,true);assert.equal(h.sharedDraft.roles.length,3);
 for(const c of h.contexts){
  assert.ok(c.length<=10000);assert.match(c,/excerpt/);assert.match(c,/Use SI units/);assert.match(c,/START.*\n\[Middle omitted\]\n.*END/);
 }
});
test('no exposure from partial names, different folders, attachments, private drafts, secret patterns or guard failures',()=>{
 const check=args=>{
  const h=specialistHandoff({charters,draft,guard,...args});
  assert.equal(h.sharedDraft,null);assert.ok(h.contexts.every(c=>!c.includes('draft snapshot')));
 };
 for(const filename of ['myworld_spec.md','world_spec.md.bak','../../world_spec.md','https://example.com/world_spec.md','folder/world_spec.md'])
  check({charters:[{role:'Test',task:'Refer to '+filename}]});
 for(const patch of [{active:false},{original:'Attachment content'},{private:true},{sensitive:true},{text:'api_key=hiddenexample12345'},{text:'a'.repeat(132000)}])
  check({draft:{...draft,...patch}});
 for(const name of ['.env','credentials.json','private.md','cert.pem','../test.md'])
  check({context:'Check '+name,draft:{...draft,name}});
 for(const filter of [null,()=>false,()=>{throw Error('locked')},s=>!s.includes('draft snapshot')])check({guard:filter});
});
test('actual spawn path carries v0 into two parallel requests without tools, leaves unrelated jobs alone and reports metadata only',async()=>{
 const src=fs.readFileSync(require.resolve('../main'),'utf8');
 const start=src.indexOf("if(name==='spawn_specialists')"),end=src.indexOf("if(name==='research_team')",start);
 assert.ok(start>=0&&end>start);
 const call=mapKernelCall('delegate',{action:'spawn_specialists',assignments});
 const requests=[],events=[],saved=[];
 let active=0,peak=0,closed=false;
 const brief=src.slice(src.indexOf('function delegationBrief('),src.indexOf('async function runTool('));
 const run=vm.runInNewContext('(async function spawn(name,args){'+brief+src.slice(start,end)+'})',{
   currentUserEvidence:[],teamLearner:null,captureHold:id=>{assert.equal(id,'isolated-chat');return ()=>assert.fail('unexpected hold')},
   control:{beginRequest:()=>new AbortController().signal,endRequest:()=>{closed=true}},activeChatId:'isolated-chat',
   store:{list:()=>({settings:{preferences:'Be precise'}})},model:'test',endpoint:'http://127.0.0.1/v1',liveSlotsCount:2,
   normalizeSpecialistCharters,specialistHandoff,chats:{getDraft:async id=>{assert.equal(id,'isolated-chat');return draft}},
   secretVault:{scrubText:s=>s},guardInput:(s,channel)=>{
    if(channel==='probe'){if(s.includes('WITHHELD_EXAMPLE'))throw Error('Blocked');return}
    assert.equal(channel,'tool');assert.ok(s.includes(draft.text));
   },
   event:(_,e)=>events.push(e),publishAgent:(_,patch)=>events.push(JSON.stringify(patch)),
   persistAgentReport:async label=>{saved.push(label);return {id:'report'}},agentVisuals:new Map(),
   runCollaborators:opts=>runCollaborators({...opts,fetchFn:async(_url,{body})=>{
    requests.push(JSON.parse(body));peak=Math.max(peak,++active);await new Promise(resolve=>setTimeout(resolve,5));active--;
    const blocked=body.includes('Build shells');
    const delta={content:blocked?'WITHHELD_EXAMPLE':'Proposal'};
    return new Response('data: '+JSON.stringify({choices:[{delta,finish_reason:blocked?'length':'stop'}]})+'\n\ndata: [DONE]\n\n',{status:200});
   }})
 });
 const raw=await run(call.toolName,call.toolArgs),result=JSON.parse(raw);
 assert.equal(closed,true);assert.equal(peak,2);assert.equal(requests.length,3);
 assert.ok(requests.every(r=>!r.tools&&r.messages[0].content.includes('no tools')));
 assert.deepEqual(requests.map(r=>r.messages[1].content.includes(draft.text)),[true,true,false]);
 assert.deepEqual(result.sharedDraft,{name:draft.name,version:0,truncated:false,roles:['Geometry','Lighting']});
 assert.deepEqual(result.agents.map(x=>x.status),['blocked','completed','completed']);
 assert.deepEqual(result.agents.map(x=>x.output),['','Proposal','Proposal']);
 assert.equal(result.agents[0].reportId,null);
 assert.deepEqual(saved,['Lighting (2)','Budget (3)']);
 assert.ok(!raw.includes('WITHHELD_EXAMPLE')&&events.every(e=>!e.includes('WITHHELD_EXAMPLE')));
 assert.ok(!raw.includes(draft.text)&&events.every(e=>!e.includes(draft.text)));
});
