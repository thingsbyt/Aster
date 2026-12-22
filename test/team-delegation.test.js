'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {runCollaborators,specialistHandoff}=require('../collaboration-team');
const {normalizeSpecialistCharters}=require('../unit-specialists');
const {RunControl}=require('../run-control');

const source=fs.readFileSync(require.resolve('../main'),'utf8');
const helper=source.slice(source.indexOf('function delegationBrief('),source.indexOf('async function runTool('));
const body=source.slice(source.indexOf("if(name==='collaboration_team')"),source.indexOf("if(name==='research_team')"));
const assignments=[
 {role:'Editor',task:'Check local_notes.txt.',success_check:'Include two edge cases.'},
 {role:'Coordinator',task:'Identify handoff risks.',success_check:'Use priorities.'}
];
function response(value){
 const content=typeof value==='string'?value:JSON.stringify(value);
 return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:4}})+'\n\ndata: [DONE]\n\n');
}
function desktop({mode='normal',evidence=['Review my project.','Keep the list short.']}={}){
 const calls=[],events=[],saved=[],outcomes=[],tickets=[];
 const control=new RunControl();
 const draft={name:'local_notes.txt',active:true,original:'',version:0,text:'PRIVATE_TO_EDITOR_292'};
 const plan={kind:'delegate',brief:'Use one shared release checklist.',check:'Cover all assigned checks.',
   roles:assignments.map((a,i)=>({id:'owner'+i,role:'Attempted rename '+i,task:'Investigate aspect '+i,
    deliverable:'Section '+i,check:'Validate section '+i,needs:[]}))};
 const dispatch=vm.runInNewContext('(async function dispatch(name,args){'+helper+body+'})',{
  currentUserEvidence:evidence,activeChatId:'specific-chat',control,liveSlotsCount:2,
  captureHold:()=>()=>{},teamLearner:{summary:()=>({}),begin:input=>{tickets.push(input);return {ticket:{}};},finish:async(_,outcome)=>outcomes.push(outcome)},
  model:'fixture',endpoint:'http://127.0.0.1/v1',chats:{getDraft:async()=>draft},
  store:{list:()=>({settings:{preferences:'Use short labels.'}})},normalizeSpecialistCharters,specialistHandoff,
  guardInput:s=>{if(s.includes('FORBIDDEN_INPUT'))throw Error('Blocked');},secretVault:{scrubText:s=>s},
  event:(kind,v)=>events.push([kind,v]),publishAgent:(label,patch)=>events.push([label,patch]),
  persistAgentReport:async label=>{saved.push(label);return {id:label};},
  runCollaborators:opts=>runCollaborators({...opts,fetchFn:async(_url,{body})=>{
   const req=JSON.parse(body),system=req.messages[0].content,prompt=req.messages[1].content;
   calls.push({system,prompt,tools:req.tools});
   if(mode==='cancel'){control.steer('New instruction');return response(plan);}
   if(mode==='blocked')return response('FORBIDDEN_INPUT');
   if(system.includes('Design the collaboration'))return response(mode==='malformed'?'No JSON':plan);
   if(system.includes('Audit the plan'))return response({resolution:'Check assumptions first.',instructions:{owner1:'Keep risks distinct.'}});
   if(system.includes('independent critical reviewer'))return response({accept:true,summary:'Ready for independent review.',issues:[]});
   return response('A limited proposal.');
  }})
 });
 return {control,calls,events,saved,tickets,outcomes,run:async name=>JSON.parse(await dispatch(name,{
   assignments,specialists:assignments,context:'Shared project description.'}))};
}

for(const name of ['spawn_specialists','collaboration_team'])test(name+' creates individual briefs, preserves the user checks, and respects recipient scope',async()=>{
 const f=desktop(),r=await f.run(name);
 assert.deepEqual(r.agents.map(x=>x.label),['Editor (1)','Coordinator (2)']);
 assert.deepEqual(r.agents.map(x=>x.status),['completed','completed']);
 assert.deepEqual(f.saved,['Editor (1)','Coordinator (2)']);
 const workers=f.calls.filter(x=>x.system.includes('assigned contributor'));
 assert.equal(workers.length,2);
 for(let i=0;i<2;i++){
  const p=workers.find(x=>x.prompt.includes('Investigate aspect '+i)).prompt;
  assert.ok(p.includes(assignments[i].task));
  assert.ok(p.includes(assignments[i].success_check));
  assert.ok(p.includes('Check assumptions first.'));
  assert.ok(p.includes('Use short labels.'));
  assert.ok(p.includes('Keep the list short.'));
  assert.ok(p.includes('Review my project.'));
  assert.equal(p.includes('PRIVATE_TO_EDITOR_292'),name==='spawn_specialists'&&i===0);
 }
 assert.ok(f.calls.every(x=>!x.tools));
 assert.ok(f.calls[0].prompt.includes('Shared project description.'));
 assert.ok(f.calls.filter(x=>!workers.includes(x)).every(x=>!x.prompt.includes('PRIVATE_TO_EDITOR_292')));
 assert.ok(f.events.some(([kind,board])=>kind==='team-board'&&board.chatId==='specific-chat'&&board.roles?.length===2));
 assert.equal(f.tickets[0].hasDraft,true);
 assert.equal(f.outcomes.length,1);
 assert.equal(f.outcomes[0].status,'unverified');
 assert.equal(f.control.requestController,null);
});
test('planner format failure can fall back only to the same original bounded assignments',async()=>{
 const f=desktop({mode:'malformed'}),r=await f.run('spawn_specialists');
 const direct=f.calls.filter(c=>c.system.includes('specialist collaborating'));
 assert.equal(direct.length,2);
 assert.ok(direct[0].prompt.includes('Include two edge cases.'));
 assert.ok(!direct[1].prompt.includes('PRIVATE_TO_EDITOR_292'));
 assert.deepEqual(r.agents.map(x=>x.status),['completed','completed']);
});
test('rejected inputs, withheld planning and changed directions do not fall back or publish stale work',async()=>{
 const blocked=desktop({evidence:['FORBIDDEN_INPUT']});
 await assert.rejects(blocked.run('spawn_specialists'),/withheld/);
 assert.equal(blocked.calls.length,0);
 const held=desktop({mode:'blocked'}),out=await held.run('collaboration_team');
 assert.deepEqual(out.agents.map(a=>a.status),['blocked','blocked']);
 assert.equal(held.saved.length,0);
 assert.ok(!held.calls.some(c=>c.system.includes('specialist collaborating')));
 assert.doesNotMatch(JSON.stringify(held.events),/FORBIDDEN_INPUT/);
 const changed=desktop({mode:'cancel'});
 await assert.rejects(changed.run('spawn_specialists'),/Stopped/);
 assert.equal(changed.calls.length,1);
 assert.equal(changed.saved.length,0);
 assert.equal(changed.control.requestController,null);
 assert.deepEqual(changed.control.takeDirections(),['New instruction']);
});
test('ordinary independent reviews remain one-shot and do not activate team planning',async()=>{
 const calls=[];
 await runCollaborators({assignments:[{role:'Correctness reviewer',task:'Review the assumptions.'}],
  minAssignments:1,screenReport:()=>true,context:'A short note.',signal:new AbortController().signal,
  model:'fixture',endpoint:'http://127.0.0.1/v1',fetchFn:async(_,req)=>{calls.push(JSON.parse(req.body));return response('Proposal.');}});
 assert.equal(calls.length,1);
 assert.match(calls[0].messages[0].content,/specialist collaborating/);
});
