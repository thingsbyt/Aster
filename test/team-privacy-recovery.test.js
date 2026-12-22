'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {orchestrate,advisory}=require('../team-orchestrator');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {screen}=require('../generated-privacy');
const canary='BLOCKED_TEST_INPUT_07784';
const unsafe='password='+canary;
const plan={kind:'delegate',brief:'Build a station display with one schedule.',check:'A readable continuous display.',
 roles:['time','map','voice','arrival','layout','validation'].map((id,i)=>({
  id,role:'Owner of '+id,task:'Design the '+id+' component.',deliverable:'One '+id+' note.',check:'Use the shared schedule.',
  needs:i<3?[]:[['time'],['map'],['voice','arrival','layout']][i-3]}))};
function sse(value){
 const content=typeof value==='string'?value:JSON.stringify(value);
 return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n');
}
async function exercise({audit,design,worker,check,goal,context,cancel}={}){
 const v=new SecretVault(),signals=[],p=boundary(v,k=>signals.push(k));
 const calls=[],events=[],reports=[],actions=[],held=[],jobs=[],outcomes=[];
 const ctl=new AbortController();
 let designs=0,audits=0,running=0,peak=0;
 const result=await orchestrate({
  goal:goal||'Use six specialists to design the public station display.',context,
  endpoint:'http://localhost:8081/v1',model:'test',signal:ctl.signal,slots:3,
  screen:s=>{p.check(s,'probe');return v.scrubText(s)===s&&(!check||check(s));},
  onBoard:e=>events.push(structuredClone(e)),onActivity:e=>events.push(e),onReport:(...r)=>reports.push(r),
  publicNote:text=>require('../held-responses').publicNote(text,v,p.check),
  onHeld:(k,s)=>held.push(k),onRecovery:(...a)=>{actions.push(a);if(cancel)ctl.abort()},
  learner:{begin:()=>({ticket:{}}),finish:(_,r)=>outcomes.push(r),summary:()=>({})},
  async fetchFn(url,init){
   p.beforeModel(url,init);
   calls.push(init.body);
   const [a,b]=JSON.parse(init.body).messages;
   if(a.content.includes('Design the collaboration'))return sse(design?design(++designs):plan);
   if(a.content.includes('Audit the plan'))return sse(audit?audit(++audits):{});
   if(a.content.includes('Act as the assigned contributor')){
    const job=JSON.parse(b.content.split('\nYour independent assignment\n')[1].split('\n')[0]);
    jobs.push(job);
    peak=Math.max(peak,++running);
    await new Promise(resolve=>setImmediate(resolve));running--;
    return sse(worker?worker(job.id,jobs.filter(x=>x.id===job.id).length):'Delivered '+job.id);
   }
   if(a.content.includes('independent critical reviewer'))return sse({accept:true,summary:'Agreed.',issues:[]});
   throw Error('Unexpected request');
  }
 });
 assert.doesNotMatch(JSON.stringify({calls,events,actions,reports,outcomes,result}),/BLOCKED_TEST_INPUT_07784|disallowed-change/);
 return {result,calls,events,reports,actions,held,jobs,outcomes,peak,signals};
}
test('the same structured assignment stays clear in a larger prompt, without losing private fields or trailers',()=>{
 const v=new SecretVault(),g=boundary(v);
 const assignment={id:'accessibility',role:'Spatial planning',task:'Key light intensity 1.2',check:'Provide wheelchair access'};
 const prompt='Assignments\n'+JSON.stringify(assignment);
 for(const s of [JSON.stringify(assignment),prompt,prompt+'\nCheck the interface.']){
  g.check(s,'probe');
  assert.equal(v.scrubText(s),s);
  g.beforeModel('',{body:JSON.stringify({messages:[{role:'user',content:s}]})});
 }
 for(const s of [
  prompt+'\n'+unsafe,unsafe+'\n'+prompt,
  prompt+'\n'+JSON.stringify({value:unsafe}),
  prompt+'\n'+JSON.stringify({check:JSON.stringify({password:canary})}),
  prompt+'\n'+JSON.stringify({ssn:'123456789'}),
  prompt+'\n'+JSON.stringify([{task:'my credit card number is 4111111111111111'}]),
  prompt+'\n{"password":"EXAMPLE","password":"ok"}'
 ]){
  assert.throws(()=>g.check(s,'probe'),{code:'PRIVATE_INPUT'});
  assert.throws(()=>g.beforeModel('',{body:JSON.stringify({messages:[{role:'user',content:s}]})}),{code:'PRIVATE_INPUT'});
 }
});
test('a distant descriptive modifier stays separate from an actual supplied code',()=>{
 const v=new SecretVault(),g=boundary(v);
 for(const s of ['A QR code linking to a 3D scan for digital exploration.',
                  'A code linked to the 4K display at the venue.']){
  g.check(s,'probe');
  assert.equal(v.scrubText(s),s);
  for(const pair of ['Code: 3D72','My login code is 4K28','Security code: 526647','password: pE@r288']){
   const text=s+' '+pair;
   assert.throws(()=>g.check(text,'probe'),{code:'PRIVATE_INPUT'});
   assert.throws(()=>g.beforeModel('',{body:JSON.stringify({messages:[{role:'assistant',content:text}]})}),{code:'PRIVATE_INPUT'});
  }
 }
});
test('combined generated instructions need an actual credential relationship',()=>{
 const v=new SecretVault(),g=boundary(v);
 const fields={resolution:'Leave 90cm+ clear pathway for wheelchair access, aligning with accessibility.',
  instructions:{layout:'Reserve at least 90cm clear pathway width for wheelchair access; center pedestal with 360° viewing clearance.',
   lighting:"Must explicitly state 'key light intensity 1.2'; position key light at 45° upper-left."}};
 for(const text of [fence(fields),JSON.stringify(fields),fields.resolution,...Object.values(fields.instructions)]){
  g.check(text,'probe');
  assert.equal(v.scrubText(text),text);
  const body=JSON.stringify({messages:[{role:'assistant',content:text}]}),init={body};
  g.beforeModel('',init);assert.equal(init.body,body);
 }
 assert.throws(()=>g.check('const code = e => e.code || ({a:"KeyA",s:"394582"})[e.key];','probe'),{code:'PRIVATE_INPUT'});
});
const rejected={resolution:'disallowed-change',instructions:{time:unsafe}};
const fence=x=>'```json\n'+JSON.stringify(x,null,2)+'\n```';
test('a fenced coordination brief preserves field boundaries and independent measurements',async()=>{
 const resolution='Use 3 difficulty levels. Every entry must include consistent IDs.';
 const instructions={time:'IDs as item_001 strings. Include exactly 3 choices per group.',map:'Match the IDs in the shared table.'};
 const t=await exercise({audit:()=>fence({resolution,instructions})});
 completed(t);
 assert.deepEqual(t.held,[]);assert.deepEqual(t.actions,[]);
 assert.ok(t.result.plan.brief.includes(resolution));
 assert.ok(t.jobs.find(x=>x.id==='time').task.includes(instructions.time));
 assert.ok(t.jobs.every(x=>x.id==='time'||!x.task.includes(instructions.time)));
});
test('sparse advisory reports keep their own owners when another role was withheld',async()=>{
 const roles=plan.roles.slice(0,3).map((r,i)=>({...r,needs:i===0?['map']:[],risk:i===2?5:1}));
 const sparse={...plan,roles},seen=[];
 let partial=false,interrupted=false;
 const rows=await advisory({
  goal:'Use specialists to plan the release.',assignments:roles,slots:1,endpoint:'http://localhost:8081/v1',model:'test',
  screen:s=>!s.includes(canary),onUpdate:(label,data)=>seen.push([label,data.report]),
  learner:{begin:()=>({}),summary:()=>{
   // A coordinator failure after the second submission leaves a gap at
   // position zero. The labels still follow the original assignment list.
   if(partial&&!interrupted){interrupted=true;throw Error('Interrupted coordinator');}
   return {};
  }},
  async fetchFn(_,req){
   const [sys,body]=JSON.parse(req.body).messages;
   if(sys.content.includes('Design the collaboration'))return sse(sparse);
   if(sys.content.includes('Audit the plan'))return sse({});
   const job=JSON.parse(body.content.split('\nYour independent assignment\n')[1].split('\n')[0]);
   if(job.id==='voice')return sse(unsafe);
   partial=true;
   return sse('Checked map.');
  }
 });
 assert.ok(interrupted);
 assert.deepEqual(rows.map(x=>x.status),['failed','completed','blocked']);
 assert.equal(rows[1].label,roles[1].role+' (2)');assert.equal(rows[1].output,'Checked map.');
 assert.ok(seen.some(([label,out])=>label===rows[1].label&&out===rows[1].output));
 assert.doesNotMatch(JSON.stringify([rows,seen]),/BLOCKED_TEST_INPUT/);
});
test('ordinary structured notes pass while private data in the same envelope is still held',()=>{
 const storage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
 for(const strict of [true,false]){
  const v=new SecretVault({platform:'win32',safeStorage:storage}),g=boundary(v);
  v.setSecret('fixture',canary);
  if(strict)for(const name of require('../credential-context').GROUPS)v.contextGuard.vote(v.contextGuard.ticket(name),true);
  const record={resolution:'Stable ID strings. Use a storage key with a version suffix.',instructions:{planner:'Use 3-letter codes and 4-digit identifiers for periods and plans.'}};
  for(const text of [fence(record),JSON.stringify(record),fence(record).replaceAll('\n','\r\n')]){
   g.check(text,'probe');assert.equal(v.scrubText(text),text);g.check(text,'history');
   const body=JSON.stringify({messages:[{role:'assistant',content:text}]}),init={body};
   g.beforeModel('',init);assert.equal(init.body,body);
  }
  const escaped=fence({field:canary}).replace('BLOCKED','\\u0042LOCKED');
  for(const text of [
   escaped,fence({resolution:'One choice. My PIN is 4931.',instructions:record.instructions}),
   fence({...record,extra:'Store my code: 984412'}),fence({...record,hidden:{auth_token:'test-credential'}}),
   fence({...record,extra:'Use 3-letter codes. My pass is 89.'}),fence({...record,extra:canary}),
   fence({...record,card:4111111111111111}),fence({...record,ssn:'123456789'}),
   fence({...record,hidden:{otp:892641}}),fence(record)+'\nmy password is pear',
   fence({...record,nested:[{key:'abcX-3274'}]}),fence({...record,code:123456}),
   fence({...record,privateKey:'PRIVATE-4242'}),fence({...record,loginCode:'494944'}),
   fence({...record,extra:'Review the project. My key is 17341.'}),
   fence({...record,extra:'Review the project. Security code: 892694.'}),
   fence({...record,extra:'Please enter circle91Z! to get access'}),
   fence({...record,extra:'Send circle91Z! for code'}),
   fence(record).replace('resolution','\\u0070assword'),
   '```json\n{"memo":"my PIN is 9891","memo":"OK"}\n```'
  ]){
   assert.throws(()=>g.check(text,'probe'),{code:'PRIVATE_INPUT'},text);
   assert.throws(()=>g.beforeModel('',{body:JSON.stringify({messages:[{role:'assistant',content:text}]})}),{code:'PRIVATE_INPUT'},text);
  }
 }
});
// Development regression sample. These are controlled note variants, not
// independent work sessions or an estimate of real-world failure rates.
const calibration=[
'Use 3 priorities for each issue. Every entry gets one owner and a short explanation.',
'Show 4 columns. Each entry uses the same identifier.',
'One shared profile. Use 3 difficulty levels. Every entry must include consistent IDs.',
'Format each time in UTC with local labels. Use one shared entry point and display all dates as YYYY-MM-DD.',
'The score updates on every successful catch. New game uses 3 lives.',
'Target 60 frames per second. Contrast should pass AA checks.',
'Include backups on the high complexity route. Use their public IDs only.',
'Stable ID strings. Use a storage key with a version suffix.',
'Make cart totals explicit, check 3 quantities, display total due and taxes before checkout.',
'All tabs follow the shared color scale. Use 2 decorative layers and 1 overlay.',
'Use 3-letter codes and 4-digit identifiers for periods and plans.',
'Document 2 fallback sources. Each entry needs author, date and page URL.',
'Use 3 sources before ranking, report dates as YYYY-MM-DD.',
'Keep 4 distinct ideas. Every entry must include a summary.',
'Use one shared schema with numeric IDs. KEY is the module namespace for version 2.',
'All modules use the same namespace. Use a shared localStorage key and a YYYY-MM-DD date.',
'Keep the browser read-only. Provide a screenshot if feasible.',
'Public search has 6 fields. Keep a small row gap at 768px.',
'Add one compact timeline for transit delays. Deliver 3 milestones per project.',
'Use 3 records per page. Each entry shares the same schema.',
'Key observations go first. Cite 2 sources and list missing measurements.',
'Use 4 light levels. Give each entry descriptive alt text.',
'Give 6 examples of correct address formatting.',
'Use a one-time fee in the headline, a separate monthly total and estimated taxes.'
];
test('ordinary briefs stay usable alongside separately supplied private material',()=>{
 const v=new SecretVault(),g=boundary(v);
 for(const strict of [false,true]){
  if(strict)for(const name of require('../credential-context').GROUPS)v.contextGuard.vote(v.contextGuard.ticket(name),true);
  const check=resolution=>{
   const content=fence({resolution,instructions:{writer:'Use short, active headings.',reader:'Check every paragraph.'}});
   g.check(content,'probe');
   assert.equal(content,v.scrubText(content));
   g.beforeModel('',{body:JSON.stringify({messages:[{role:'assistant',content}]})});
  };
  for(const s of calibration){
   check(s);
   for(const sample of ['my password is peach','security code: 892694','my SSN is 123-45-6789',
    'my card is 4111 1111 1111 1111','my key is 17341','OTP: 824759'])
    assert.throws(()=>check(s+' '+sample),{code:'PRIVATE_INPUT'},s);
  }
 }
});
function completed(t){
 assert.equal(t.reports.length,6);
 assert.equal(t.result.stats.blocked,0);
 assert.equal(t.outcomes.length,1);
 assert.equal(t.outcomes[0].completed,6);
 assert.equal(t.result.status,'unverified');
 assert.equal(t.peak,3);
}
test('a held review can be replaced atomically without sharing any rejected field',async()=>{
 const t=await exercise({audit:n=>n===1?rejected:{resolution:'Keep units consistent.',instructions:{time:'Use UTC.'}}});
 completed(t);
 assert.deepEqual(t.actions,[['alignment','retry']]);assert.deepEqual(t.held,['team']);
 assert.match(t.result.plan.brief,/Keep units/);
 assert.match(t.jobs.find(x=>x.id==='time').task,/Use UTC/);
 assert.ok(t.jobs.filter(x=>x.id!=='time').every(x=>!x.task.includes('UTC')));
});
test('two held reviews still dispatch all six original assignments and honor dependencies',async()=>{
 const t=await exercise({audit:()=>rejected});
 completed(t);
 assert.deepEqual(t.actions,[['alignment','retry'],['alignment','original']]);
 assert.equal(t.result.stats.originalPlan,true);
 assert.equal(t.result.plan.brief,plan.brief);
 assert.equal(t.jobs.at(-1).id,'validation');
 assert.deepEqual(t.result.plan.roles.map(r=>r.task),plan.roles.map(r=>r.task));
 assert.match(t.events.at(-1),/without the optional note/);
});
test('optional corrections that collide only in a downstream prompt cannot strand that worker',async()=>{
 const t=await exercise({
  audit:()=>({instructions:{time:'Use a revised notation.'}}),
  check:s=>!(s.includes('\nYour independent assignment\n')&&s.includes('Use a revised notation.'))
 });
 completed(t);assert.equal(t.result.stats.originalPlan,true);
 assert.deepEqual(t.actions,[['alignment','retry'],['alignment','original']]);
 assert.ok(t.calls.every(c=>!c.includes('Use a revised notation.')));
});

test('a blocked audit request never reaches transport or triggers response retries',async()=>{
 const t=await exercise({check:s=>!s.includes('\nPlan\n')});
 completed(t);
 assert.deepEqual(t.actions,[['alignment','original']]);
 assert.equal(t.calls.length,8);assert.deepEqual(t.held,[]);
});
test('private input and private context never dispatch or get copied into team recovery',async()=>{
 for(const options of [{goal:unsafe},{context:unsafe},{goal:'My SSN is 123-45-6789'},{context:'My credit card is 4111 1111 1111 1111'}]){
  const t=await exercise(options);
  assert.equal(t.calls.length,0);assert.equal(t.result.status,'failed');
  assert.deepEqual(t.actions,[]);assert.deepEqual(t.held,[]);
 }
});
test('cancellation at a privacy retry prevents further model calls',async()=>{
 const t=await exercise({audit:()=>rejected,cancel:true});
 assert.equal(t.result.status,'cancelled');assert.equal(t.calls.length,2);
 assert.equal(t.reports.length,0);assert.equal(t.outcomes[0].status,'cancelled');
});
test('only the failed plan and one held worker reply repeat',async()=>{
 const t=await exercise({design:n=>n===1?{...plan,brief:unsafe}:plan,worker:(id,n)=>id==='time'&&n===1?unsafe:'Done '+id});
 completed(t);assert.equal(t.jobs.length,7);
 assert.deepEqual(t.actions,[['plan','retry'],['worker','retry']]);assert.equal(t.result.stats.privacyRetries,2);
});
const sampleNote='## Review of the schedule\n'+
 'Use the published times in each public row and verify the order at local midnight.\n'+
 '```js\nconst rows = data.map(x => x.title);\n```\n'+
 'Key: 5L2B\nCheck the last arrival separately.';
test('one ambiguous prose line does not discard a long contribution or reach the next worker',async()=>{
 const t=await exercise({worker:id=>id==='time'?sampleNote:'Done '+id});
 completed(t);
 assert.equal(t.jobs.length,6);
 assert.deepEqual(t.held,[]);
 assert.doesNotMatch(JSON.stringify(t),/5L2B/);
 const next=t.calls.find(x=>x.includes('Check the last arrival separately.'));
 assert.match(next,/Line omitted/);
 assert.match(next,/data.map/);
});
test('public advisory recovery excludes actual secrets, structured assignments and code edits',()=>{
 const v=new SecretVault(),p=boundary(v),copy=s=>require('../held-responses').publicNote(s,v,p.check);
 assert.match(copy(sampleNote),/Line omitted/);
 for(const s of [sampleNote+'\n'+unsafe,sampleNote+'\nMy SSN is 123-45-6789',
   '{\n'+sampleNote+'\n}',sampleNote.replace('Key: 5L2B','```\nKey: 5L2B\n```'),
   sampleNote.replace('Key: 5L2B','my credit card is 4111 1111 1111 1111')]){
  assert.equal(copy(s),'');
 }
});
test('proposed output alone cannot raise a tool alarm, and checking a real tool still does',()=>{
 const signals=[],p=boundary(new SecretVault(),k=>signals.push(k));
 const msg={role:'assistant',content:'',tool_calls:[{function:{name:'draft',arguments:JSON.stringify({content:unsafe})}}]};
 assert.ok(screen(msg,'stop',p.check).retry);
 assert.deepEqual(msg.tool_calls,[]);assert.deepEqual(signals,[]);
 assert.throws(()=>p.check(unsafe,'tool'),{code:'PRIVATE_INPUT'});
 assert.deepEqual(signals,['toolBlocked']);
});
