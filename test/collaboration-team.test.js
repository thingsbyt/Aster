const test=require('node:test');const assert=require('node:assert/strict');const {runCollaborators,resolveSpecialistReasoning,SPECIALIST_REASONING_BUDGET_CAP,SPECIALIST_CONCISE_MAX_TOKENS}=require('../collaboration-team');
function stream(delta,finish){return new Response(`data: ${JSON.stringify({choices:[{delta,finish_reason:finish}]})}\n\ndata: [DONE]\n\n`,{status:200});}
test('specialists run concurrently with only supplied context',async()=>{let active=0,peak=0;const requests=[];const fetchFn=async(_url,options)=>{requests.push(JSON.parse(options.body));active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,30));active--;return stream({content:'Proposal'});};const results=await runCollaborators({assignments:[{role:'Gameplay',task:'Movement'},{role:'Art',task:'Visuals'}],context:'Canvas game',model:'test',endpoint:'http://127.0.0.1/v1',signal:new AbortController().signal,fetchFn});assert.equal(peak,2);assert.deepEqual(results.map(x=>x.status),['completed','completed']);assert.ok(requests.every(r=>!r.tools&&r.messages[1].content.includes('Canvas game')));assert.ok(results.every(r=>r.notice.includes('did not execute')));});
test('truncated output is explicitly marked incomplete',async()=>{const results=await runCollaborators({assignments:[{role:'One',task:'A'},{role:'Two',task:'B'}],model:'test',endpoint:'http://127.0.0.1/v1',signal:new AbortController().signal,fetchFn:async()=>stream({content:'partial'},'length')});assert.ok(results.every(x=>x.status==='incomplete'));});
test('stopping cancels all specialists',async()=>{const controller=new AbortController();const promise=runCollaborators({assignments:[{role:'One',task:'A'},{role:'Two',task:'B'}],model:'test',endpoint:'http://127.0.0.1/v1',signal:controller.signal,fetchFn:async(_,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('stop')),{once:true}))});await new Promise(r=>setTimeout(r,10));controller.abort();assert.ok((await promise).every(x=>x.status==='stopped'));});

test('specialists honor the selected thinking level',async()=>{let bodies=[];const fetchFn=async(_url,options)=>{bodies.push(JSON.parse(options.body));return stream({content:'A suggestion.'});};await runCollaborators({assignments:[{role:'A',task:'First'},{role:'B',task:'Second'}],context:'',endpoint:'x',model:'x',signal:new AbortController().signal,thinking:'none',fetchFn});assert.ok(bodies.every(x=>x.reasoning_effort==='none'));});
test('completed reports longer than 4,000 characters remain complete and intact',async()=>{const output='x'.repeat(6000);const result=await runCollaborators({assignments:[{role:'A',task:'First'},{role:'B',task:'Second'}],endpoint:'x',model:'x',signal:new AbortController().signal,fetchFn:async()=>stream({content:output},'stop')});assert.ok(result.every(x=>x.status==='completed'&&x.output.length===6000));});
test('cut-off reports are continued once and only marked complete when continuation finishes',async()=>{const calls=new Map();const fetchFn=async(_url,opts)=>{const data=JSON.parse(opts.body),key=data.messages[1].content,count=(calls.get(key)||0)+1;calls.set(key,count);return count===1?stream({content:'First part. '},'length'):stream({content:'Last part.'},'stop');};const result=await runCollaborators({assignments:[{role:'A',task:'First'},{role:'B',task:'Second'}],endpoint:'x',model:'x',signal:new AbortController().signal,fetchFn});assert.ok(result.every(x=>x.status==='completed'&&x.output==='First part. Last part.'));});

test('resolveSpecialistReasoning caps Qwen 4 thinking to low + 1024 budget while honoring thinking off',()=>{
 const autoQwen=resolveSpecialistReasoning({thinking:'auto',reasoningBudget:0,model:'Qwen4-35B-A3B-Q6_K',concise:true});
 assert.equal(autoQwen.reasoning_effort,'low');
 assert.equal(autoQwen.reasoning_budget_tokens,SPECIALIST_REASONING_BUDGET_CAP);
 const xhighQwen=resolveSpecialistReasoning({thinking:'xhigh',reasoningBudget:4096,model:'Qwen4-35B-A3B-Q6_K',concise:true});
 assert.equal(xhighQwen.reasoning_effort,'low');
 assert.equal(xhighQwen.reasoning_budget_tokens,SPECIALIST_REASONING_BUDGET_CAP);
 const lowerBudget=resolveSpecialistReasoning({thinking:'high',reasoningBudget:512,model:'Qwen4-35B-A3B-Q6_K',concise:true});
 assert.equal(lowerBudget.reasoning_effort,'low');
 assert.equal(lowerBudget.reasoning_budget_tokens,512);
 const offQwen=resolveSpecialistReasoning({thinking:'none',reasoningBudget:2048,model:'Qwen4-35B-A3B-Q6_K',concise:true});
 assert.equal(offQwen.reasoning_effort,'none');
 assert.equal(offQwen.reasoning_budget_tokens,undefined);
});

test('concise Slot-1 specialists cap thinking, keep id_slot=1, enforce concise brief prompt, and skip thinking on continuation',async()=>{
 const bodies=[];
 const fetchFn=async(_url,opts)=>{
  const data=JSON.parse(opts.body);
  bodies.push(data);
  const isContinuation=data.messages.some(m=>m.role==='assistant');
  return isContinuation?stream({content:'Done.'},'stop'):stream({content:'- Key invariant: exact parity\n'},'length');
 };
 const results=await runCollaborators({
  assignments:[{role:'Algorithmic Verifier',task:'Audit exact solvers'}],
  minAssignments:1,
  context:'AXIOM-1B benchmark',
  endpoint:'http://127.0.0.1:8081/v1',
  model:'Qwen4-35B-A3B-Q6_K',
  signal:new AbortController().signal,
  thinking:'auto',
  reasoningBudget:0,
  slotId:1,
  concise:true,
  fetchFn
 });
 assert.equal(results.length,1);
 assert.equal(results[0].status,'completed');
 assert.equal(bodies.length,2);
 assert.equal(bodies[0].id_slot,1);
 assert.equal(bodies[0].max_tokens,SPECIALIST_CONCISE_MAX_TOKENS);
 assert.equal(bodies[0].reasoning_effort,'low');
 assert.equal(bodies[0].reasoning_budget_tokens,SPECIALIST_REASONING_BUDGET_CAP);
 assert.match(bodies[0].messages[0].content,/under 3,500 characters/i);
 assert.equal(bodies[1].id_slot,1);
 assert.equal(bodies[1].reasoning_effort,'none');
 assert.equal(bodies[1].reasoning_budget_tokens,undefined);
});
