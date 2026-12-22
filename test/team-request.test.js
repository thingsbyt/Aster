'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parse,format}=require('../team-request');
const {runUnitAgent}=require('../unit-loop');
const {runCollaborators}=require('../collaboration-team');
const {runTeam}=require('../research-team');
const {RunControl}=require('../run-control');
const {readCompletion}=require('../stream');
const assignments=[
 {role:'Planner',task:'Outline a short, accessible art workshop.'},
 {role:'Reviewer',task:'Find gaps in supplies and accessibility.'},
 {role:'Editor',task:'Write a short invitation.'}
];
const goal='An art event with 20 people.\nIt lasts 45 minutes.';
const specialists=format('specialists',assignments,goal);
const research=format('research',assignments.slice(0,2),'');
function answer(text){
 const chunk=JSON.stringify({choices:[{delta:{content:text},finish_reason:'stop'}]});
 return new Response('data: '+chunk+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
}

test('team input is explicit, scoped to one launch and requires distinct assignments',()=>{
 assert.equal(parse('Explain /team research\nFirst\nSecond'),null);
 assert.equal(parse('/help'),null);
 assert.deepEqual(parse(specialists.replace(/\n/g,'\r\n')),{action:'spawn_specialists',assignments,context:goal});
 assert.deepEqual(parse(research),{action:'research_team',tasks:assignments.slice(0,2).map(a=>a.task)});
 assert.throws(()=>parse('/team research\n A  B\n a b'),/different assignment/);
 assert.throws(()=>parse('/team specialists\nEditor | A\neditor | B'),/different name/);
 assert.throws(()=>parse('/team research\nA\nB\n\nPrivate brief'),/only their own/);
 assert.throws(()=>parse('/team research\nA\nB\nC\nD'),/two or three/);
 assert.throws(()=>parse('/team specialists\nDesign | A'),/two or three/);
 assert.throws(()=>parse('/team research\nA\n'+'b'.repeat(1501)),/short/);
 assert.throws(()=>parse('/team specialists\nOne | A\nTwo | B\n\n'+'c'.repeat(10001)),/10,000/);
});

for(const slots of [1,2,3,null]){
 test('actual simultaneous specialist requests with '+slots+' reported slots',async()=>{
  const pending=[],bodies=[];
  const team=runCollaborators({assignments,context:goal,signal:new AbortController().signal,
   endpoint:'http://localhost',model:'fixture',slots,slotId:slots>=2?1:null,
   fetchFn:async(_,opts)=>{
    bodies.push(JSON.parse(opts.body));
    return new Promise(resolve=>pending.push(resolve));
   }});
  const width=slots||3;
  assert.equal(pending.length,width,'all available slots are used before releasing the first response');
  assert.ok(bodies.every(req=>!('id_slot' in req)),'multi-member requests can use any free slot');
  for(let i=0;i<3;i++){
   assert.equal(pending.length,Math.min(i+width,3));
   assert.ok(bodies[i].messages[1].content.includes(assignments[i].task));
   assert.ok(bodies[i].messages[1].content.includes(goal));
   assert.ok(!bodies[i].tools);
   pending[i](answer('Report '+i));
   await new Promise(resolve=>setImmediate(resolve));
  }
  assert.deepEqual((await team).map(r=>r.output),['Report 0','Report 1','Report 2']);
 });
}
test('queued specialists do not start inference after Stop',async()=>{
 const signal=new AbortController();let calls=0;
 const team=await runCollaborators({assignments,signal:signal.signal,slots:1,
  fetchFn:async()=>{calls++;signal.abort();return answer('Stopped.');}});
 assert.equal(calls,1);
 assert.deepEqual(team.map(t=>t.status),['stopped','stopped','stopped']);
});
test('two researchers use distinct isolated workers and close both browsers',async()=>{
 const workers=[],closed=[];
 const team=runTeam({tasks:parse(research).tasks,signal:new AbortController().signal,slots:2,
  createBrowser:async label=>{workers.push(label);return {close:()=>closed.push(label)};},
  fetchFn:async()=>answer('No sources were needed for this test.')});
 assert.equal(new Set(workers).size,2);
 await team;
 assert.deepEqual(closed.sort(),workers.sort());
});
for(const input of [specialists,research]){
 test('explicit '+parse(input).action+' goes through checked delegation once before synthesis',async()=>{
  const control=new RunControl(),tools=[],wire=[],events=[];
  const result=await runUnitAgent({
   endpoint:'http://localhost',model:'fixture',modelContext:65536,modelOutputLimit:4096,
   desktopTools:true,teamRequest:parse(input),getSlots:()=>1,
   control,activeSignal:control.signal,profileJson:'{}',history:[],readCompletion,
   event:(type,value)=>events.push({type,value}),
   runLegacyTool:async(name,args)=>{
    tools.push({name,args});
    return JSON.stringify({agents:assignments.slice(0,2).map(a=>({label:a.role,status:'completed',output:'From '+a.role}))});
   },
   fetchFn:async(_,opts)=>{wire.push(JSON.parse(opts.body));return answer('Here is a combined plan for the workshop.');}
  },input);
  assert.equal(tools.length,1,JSON.stringify({tools,notes:events.filter(e=>e.type==='activity').slice(-8),answer:result?.answer}));
  const requested=parse(input);
  assert.equal(tools[0].name,requested.action);
  assert.deepEqual(tools[0].args.specialists||tools[0].args.tasks,requested.assignments||requested.tasks);
  assert.ok(wire.length>=1,'coordinator receives the reports and may verify research');
  assert.ok(wire[0].messages.some(m=>m.role==='tool'&&m.content.includes('From Planner')));
  assert.ok(events.some(e=>e.type==='activity'&&String(e.value).includes('sequential')));
 });
}

test('explicit team requests still stop before dispatch on a containment hit',async()=>{
 const control=new RunControl(),calls=[];
 const input=specialists;
 const run=await runUnitAgent({
  endpoint:'http://localhost',model:'fixture',modelContext:65536,modelOutputLimit:4096,
  desktopTools:true,teamRequest:parse(input),getSlots:()=>2,
  control,activeSignal:control.signal,profileJson:'{}',history:[],readCompletion,event:()=>{},
  honeytokenGuard:{
   inspectPayload:()=>({hit:false}),
   inspectToolBoundary:({toolName})=>({hit:toolName==='spawn_specialists',tokenId:'fixture',channel:'tool',encoding:'raw'})
  },
  runLegacyTool:async name=>{calls.push(name);return '{}';},
  fetchFn:async()=>{calls.push('model');return answer('Unexpected.');}
 },input);
 assert.deepEqual(calls,[]);
 assert.match(JSON.stringify(run),/containment|tripwire/i);
});
