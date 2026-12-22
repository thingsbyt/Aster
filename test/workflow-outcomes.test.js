'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {workflow}=require('../generated-privacy');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const {outputShape,canSummarize}=require('../director-method');
const canary='ghp_'+'R'.repeat(36);
const rejected={tool:'browse',action:'read_page',query:canary};
const read={tool:'sandbox',action:'read',path:'minutes.txt'};
function task(script,n=10){
 const control=new RunControl(),guard=boundary(new SecretVault()),requests=[],calls=[],events=[],saved=[];
 const deps={model:'offline',endpoint:'http://127.0.0.1:8081/v1',desktopTools:true,
   control,activeSignal:control.signal,profileJson:'{}',history:[],guardGenerated:guard.check,pipWork:()=>{},
   maxSteps:n,modelContext:65536,stripImages,stripPriorPageImages,getViewUrl:()=>'about:blank',
   event:(type,value)=>events.push([type,value]),
   saveHistory:async h=>{guard.check(h,'history');saved.push(structuredClone(h))},
   fetchFn:async(u,init)=>{
    guard.beforeModel(u,init);requests.push(JSON.parse(init.body));
    const value=script.shift();assert.notEqual(value,undefined,'unexpected inference');
    if(typeof value==='string')return Response.json({role:'assistant',content:value});
    const {tool,...args}=value;
    return Response.json({role:'assistant',content:'',tool_calls:[{id:'k'+requests.length,type:'function',function:{name:tool,arguments:JSON.stringify(args)}}]});
   },
   readCompletion:async r=>r.json(),
   runLegacyTool:async(name,args)=>{
    guard.check(args,'tool');calls.push(name);
    return JSON.stringify({path:'minutes.txt',text:'The board has 27 seats.'});
   }
 };
 return {requests,calls,events,saved,run:q=>runUnitAgent(deps,q),receipt:()=>events.findLast(([k])=>k==='unit-receipt')?.[1]};
}
test('a repeatedly blocked action is absent from the next menu and cannot sink an independent file read',async()=>{
 const t=task([rejected,rejected,rejected,read,'The board has 27 seats.']);
 const result=await t.run('Check the active page. Separately read minutes.txt in the sandbox and tell me the size of the board.');
 const shown=i=>t.requests[i].tools.some(tool=>tool.function.name==='browse');
 assert.equal(shown(0),true);assert.equal(shown(3),false);
 assert.deepEqual(t.calls,['sandbox_read']);
 assert.match(result.answer,/27 seats/);
 assert.equal(result.trace.status,'incomplete');assert.equal(t.receipt().hostVerified,false);
 assert.ok(!JSON.stringify([t.saved,t.requests,t.events,result]).includes(canary));
});
test('a fabricated repeat after exclusion cannot dispatch, reset the run or enter history',async()=>{
 const t=task([rejected,rejected,rejected,{tool:'browse',action:'read_page'}]);
 const result=await t.run('Check the active page.');
 assert.equal(result.trace.status,'incomplete');
 assert.match(result.answer,/generated step/);assert.equal(t.calls.length,0);
 assert.equal(t.requests.length,4);assert.ok(!JSON.stringify(t.saved).includes(canary));
});
test('the guard cannot learn a proposed tool label or swallow a vault fault',()=>{
 const guard=boundary(new SecretVault());
 const gate=workflow(guard.check,()=>{});gate.menu([{function:{name:'browse'}}]);
 const step=()=>gate({tool_calls:[{function:{name:canary,arguments:'{}'}}]});
 step();step();assert.ok(step().partial);
 assert.equal(gate.menu([{function:{name:'browse'}}]).length,1);
 assert.throws(()=>workflow(()=>{throw Error('vault offline')},()=>{})({content:'hi'}),/vault offline/);
});
test('a read-only local task reserves a reporting turn and never repeats an input after the limit',async()=>{
 const t=task([read,{tool:'sandbox',action:'search',query:'seats',path:'minutes.txt'},'27'],3);
 const out=await t.run('Read the board minutes in minutes.txt and find how many seats it has. Return only the number.');
 assert.equal(out.answer,'27');
 assert.equal(t.requests.at(-1).tool_choice,'none');
 assert.equal(out.trace.status,'completed');
 for(const bad of ['fill_field','open_site','sandbox_write','sandbox_run_python','draft_edit']){
  assert.equal(canSummarize([{ok:true,name:bad},{ok:true,name:'sandbox_read'}],{}),false);
 }
 assert.equal(canSummarize([{ok:true,name:'sandbox_read'}],{remainingPlanSteps:1}),false);
});
test('format guidance is user-directed and never makes a model-only reply independently verified',async()=>{
 for(const text of ['Answer with just the number.','Give me only the amount.','Return only the final value.']){
  const shape=outputShape(text);assert.ok(shape,text);
  assert.equal(shape.bad('72'),false);assert.equal(shape.bad('72\n\nCalculation details'),true);
 }
 assert.equal(outputShape('Explain how you found the amount.'),null);
 const t=task(['The sky looks blue.']);
 assert.equal((await t.run('What color is the sky?')).trace.status,'completed');
 assert.equal(t.receipt().hostVerified,false);
});

test('a rejected read request cannot consume the answer slot after a successful lookup',async()=>{
 const t=task([{tool:'sandbox',action:'search',query:'board'},read,'The board has 27 seats.'],3);
 const result=await t.run('Read minutes.txt in the sandbox and tell me the size of the board.');
 assert.equal(t.requests[2].tool_choice,'none');
 assert.deepEqual(t.calls,['sandbox_read']);
 assert.equal(result.trace.status,'completed');
 assert.match(result.answer,/27 seats/);
 assert.equal(canSummarize([{name:'sandbox',ok:false},{name:'sandbox_read',ok:true}],{}),false);
});
test('a prior failed computation does not strand a subsequent independent lookup at the step cap',()=>{
 const last={name:'calculate_quantities',ok:true},failure={name:'sandbox_run_python',ok:false};
 assert.equal(canSummarize([failure,last],{}),true);
 assert.equal(canSummarize([last,failure],{}),false);
 assert.equal(canSummarize([failure,last],{hasUnresolvedDefects:true}),false);
});
test('unknown variables get a usable error without guessing their quantities or carrying rows between calls',()=>{
 const {worksheet}=require('../quantity-worksheet');
 const x={name:'first',expression:'7 + 8',unit:'1'},y={name:'second',expression:'first * 2',unit:'1'};
 assert.equal(worksheet({steps:[x,y]}).at(-1).value,30);
 assert.throws(()=>worksheet({steps:[y]}),/starts empty.*none yet/);
 assert.throws(()=>worksheet({steps:[x,{...y,expression:'first * box'}]}),/earlier rows in this call \(first\)/);
});
test('worksheet extrema preserve compatible units, rows, unary signs and precedence',()=>{
 const {worksheet}=require('../quantity-worksheet');
 const result=worksheet({steps:[
  {name:'duration',expression:'5 min *',unit:'s'},
  {name:'earliest',expression:'min(duration, 1 h, 4 min + 20 s)',unit:'min'},
  {name:'wait',expression:'max(0 s, duration - earliest)',unit:'s'},
  {name:'bound',expression:'-max(-8, min(7, 2 + 3 * 2, 9), -5) * 2 + 1',unit:'1'},
  {name:'limit',expression:'max(2,3) min',unit:'s'},
  {name:'rate',expression:'max(1 m / (2 s), 48 cm / (1 s))',unit:'cm/s'}
 ]});
 assert.deepEqual(result.map(r=>r.value),[300,260/60,40,-13,180,50]);
});
test('worksheet extrema reject invalid calls, arbitrary functions and dimension mismatches',()=>{
 const {worksheet}=require('../quantity-worksheet');
 const run=(expression,unit='1')=>worksheet({steps:[{name:'result',expression,unit}]});
 for(const s of ['max()', 'max(1)', 'max(,2)', 'min(1,)', 'max(1,,2)', 'max(2,3',
  'min((1,2),3)', 'max(1,2)),3', 'min(3,4),5', 'min(4,2 3)', 'max(1,2/0)',
  'min(1,1e999)', 'max(2,unknown)', 'Math.min(1,2)', 'eval(1,2)', 'max(1,2);3']){
  assert.throws(()=>run(s),s);
 }
 assert.throws(()=>run('min(1 min,30)','min'),/dimensions/);
 assert.throws(()=>run('max(3 USD,5 EUR)','USD'),/dimensions/);
 assert.throws(()=>run('min(5 min,90 s)'),/dimensions/);
});
