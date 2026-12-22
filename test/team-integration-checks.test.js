'use strict';
// Exercise the actual model client, planner, scheduling and repair loop. The
// only substitutes are the remote stream and the window used to paint a page.
const test=require('node:test'),assert=require('node:assert/strict');
const {design,validate}=require('../team-plan');
const {align,dispatch,worker,issue}=require('../team-workers');
const {integrate,assemble}=require('../team-integrate');
const {complete}=require('../team-model');
function sse(answer,reason='stop',tools){
 const content=typeof answer==='string'?answer:JSON.stringify(answer);
 const d=Math.floor(content.length/2),frames=[
  {choices:[{delta:{reasoning_content:'private deliberation'}}]},
  {choices:[{delta:{content:content.slice(0,d)}}]},
  {choices:[{delta:{content:content.slice(d),tool_calls:tools},finish_reason:reason}]},
  {usage:{prompt_tokens:60,completion_tokens:18}}
 ];
 const bytes=Buffer.from(frames.map(f=>'data: '+JSON.stringify(f)+'\r\n\r\n').join('')+'data: [DONE]\n');
 return new Response(new ReadableStream({start(s){
  for(let at=0;at<bytes.length;at+=31)s.enqueue(bytes.subarray(at,at+31));
  s.close();
 }}),{headers:{'Content-Type':'text/event-stream'}});
}
const accepted={accept:true,summary:'The supplied interfaces agree.',issues:[]};
function rig(handle,extra={}){
 const calls=[],usage=[],reports=[],events=[],ctl=new AbortController();
 let inFlight=0,peak=0;
 const o={goal:'Build an interactive train departure board in one offline document.',model:'local-fixture',
  endpoint:'http://127.0.0.1:8081/v1/',slots:2,signal:ctl.signal,screen:()=>true,
  onUsage:r=>usage.push(r),onReport:(role,report,elapsedMs)=>reports.push({role,report,elapsedMs}),
  async fetchFn(url,req){
   const data=JSON.parse(req.body),[system,user]=data.messages,parts=Array.isArray(user.content)?user.content:[{text:user.content}];
   const call={url,body:data,signal:req.signal,system:system.content,prompt:parts[0].text,images:parts.slice(1).map(r=>r.image_url.url)};
   calls.push(call);peak=Math.max(peak,++inFlight);
   try{
    const v=await handle(call,calls.length-1);
    return v instanceof Response?v:sse(v);
   }finally{inFlight--}
  },...extra};
 return {o,calls,usage,reports,events,ctl,peak:()=>peak,notify:(kind,note)=>events.push({kind,note}),
  stats:{checks:0,repairs:0,conflicts:0,blocked:0},outputs:new Map()};
}
const roles=[
 {id:'readout',role:'Platform sign lettering',task:'Typeset the next departure in a legible row.',deliverable:'sign(data) returns display text',check:'Displays the supplied platform number',needs:['timetable'],risk:4},
 {id:'timetable',role:'Schedule conversion',task:'Transform station data to a compact immutable departure record.',deliverable:'list() returns a departure with platform',check:'Keep leading zeros in platform codes',needs:[],risk:2}
];
const plan={kind:'html',brief:'Use a single source of departure times, platform codes are strings.',name:'trains.html',check:'One readable departure with the correct time and platform',roles};
const shell='<!doctype html><html><body><div id="result"></div><!--TEAM_PARTS--><script>document.querySelector("#result").textContent=sign(list())</script></body></html>';
const source='function list(){return {platform:"07"}}',first='function sign(data){return data.platform}',fixed='function sign(data){return "Platform "+data.platform}';
const entry=(id,output)=>({id,output,status:'completed'});
const sample=()=>new Map([['timetable',entry('timetable',source)],['readout',entry('readout',first)]]);
const image='data:image/jpeg;base64,JFIFfixture';
const preview={ok:true,issues:[],summary:'Two frames painted.',images:[image]};
test('plans are goal-specific, existing assignments survive refinement and private input is screened before transport',async()=>{
 const assigned=[{role:'Shelf labels',task:'Label the spines.'},{role:'Box labels',task:'Tag the cartons.'}];
 const p={kind:'delegate',brief:'Preserve catalog order across the move.',check:'No duplicate labels.',roles:[
  {id:'shelf',role:'Alternate name',task:'Number each shelf by its catalog rank.',deliverable:'Sorted shelf index.',check:'No rank occurs twice.'},
  {id:'box',role:'Another name',task:'List carton identifiers by office.',deliverable:'Carton to destination table.',check:'Every carton has one owner.'}]};
 const a=rig(async({prompt},n)=>{
  if(n===0)return '{broken';
  if(n===1)return p;
  if(n===2)return {resolution:'Keep identifiers case-sensitive.',instructions:{shelf:'Use narrow print.'}};
  if(n<5){await new Promise(resolve=>setImmediate(resolve));return prompt.includes('narrow print')?'Consecutive shelf ID labels.':'One label per carton.'}
  return accepted;
 },{goal:'Organize a library move using two separately briefed contributors.',assignments:assigned,
   contexts:['Shelf dimensions only','Carton records only'],priorAdvice:'Earlier tests favor explicit interfaces.'});
 const out=await design(a.o);await align(a.o,out);
 assert.deepEqual(out.roles.map(r=>r.role),assigned.map(r=>r.role));
 assert.ok(a.calls[0].prompt.includes(a.o.priorAdvice));
 await dispatch(a.o,out,a.outputs,a.notify,a.stats);
 assert.equal(a.peak(),2);
 const submitted=a.calls.slice(3,5);
 for(let i=0;i<2;i++){
  const msg=submitted.find(c=>c.prompt.includes(assigned[i].task));
  assert.ok(msg.prompt.includes(a.o.goal)&&msg.prompt.includes('case-sensitive.')&&msg.prompt.includes(a.o.contexts[i]));
  assert.ok(!msg.prompt.includes(a.o.contexts[1-i]));
  assert.equal(msg.prompt.includes('narrow print'),!i);
 }
 const result=await integrate(a.o,out,a.outputs,a.notify,a.stats);
 assert.equal(result.status,'unverified');assert.equal(a.stats.checks,0);assert.equal(a.reports.length,2);
 assert.ok(a.calls.every(c=>c.body.stream===true&&c.url.endsWith('/v1/chat/completions')&&c.signal instanceof AbortSignal));
 assert.ok(a.usage.every(s=>s.completion_tokens===18));
 assert.doesNotMatch(JSON.stringify(a.calls),/private deliberation/);
 const blocked=rig(()=>p,{screen:()=>false});
 await assert.rejects(design(blocked.o),{code:'PRIVATE_INPUT'});assert.equal(blocked.calls.length,0);
});
test('rejects invalid plans and illegal dependencies before deployment',async()=>{
 for(const r of [
   {...roles[1],needs:['readout']},{...roles[1],needs:['missing']},{...roles[1],id:'Readout'},
   {...roles[1],role:roles[0].role},{...roles[1],task:roles[0].task},{...roles[1],check:''},
   {...roles[1],id:'constructor'},{...roles[1],needs:'none'}
 ])assert.throws(()=>validate({...plan,roles:[roles[0],r]}));
 assert.equal(validate({...plan,name:'../../private.html'}).name,'Project.html');
 const bad=rig(()=>({...plan,roles:[]}));
 await assert.rejects(design(bad.o));assert.equal(bad.calls.length,2);
 const other=rig(()=>({kind:'skip'}));assert.equal((await design(other.o)).kind,'skip');
});
test('real prerequisite answers, clarification and revision images reach only the relevant contributor',async()=>{
 const visualInputs=[],rendered=[],asks=[];
 const queue=[
  plan,{resolution:'Add a word before each code.',instructions:{}},
  'function list(){',source,
  {question:'What kind of platform code?',to:'timetable',expertise:'Schedule constraints'},
  'Use a two-digit string.',first,accepted,'<html>No marker</html>',shell,
  {accept:false,summary:'Missing platform label.',issues:[{id:'readout',fix:'Prefix the number with Platform.'}]},
  fixed,shell,accepted
 ];
 const a=rig(({images},n)=>{if(images.length)visualInputs.push(n);return queue[n]},
  {vision:true,dispute:(r,peer)=>asks.push([r.id,peer.id]),verifyHtml:async html=>{rendered.push(html);return structuredClone(preview)}});
 const out=await design(a.o);await align(a.o,out);await dispatch(a.o,out,a.outputs,a.notify,a.stats);
 assert.deepEqual(asks,[['readout','timetable']]);assert.equal(a.peak(),1);
 assert.ok(a.calls[5].prompt.includes(source));assert.ok(a.calls[6].prompt.includes('two-digit string'));
 assert.equal(a.outputs.get('readout').output,first);
 const result=await integrate(a.o,out,a.outputs,a.notify,a.stats);
 assert.equal(result.status,'verified');assert.equal(result.pass,1);
 assert.equal(rendered.length,2);assert.equal(rendered[1],result.html);
 assert.ok(result.html.indexOf(source)<result.html.indexOf(fixed));assert.ok(result.html.includes(source));
 assert.ok(!result.html.includes(first)&&!result.html.includes('<!--TEAM_PARTS-->'));
 assert.equal(out.roles[0].revision,1);assert.equal(out.roles[1].revision,0);
 assert.equal(a.stats.checks,2);assert.ok(a.stats.repairs>=1);
 assert.deepEqual(visualInputs,[10,11,13]);assert.ok(a.calls[11].prompt.includes('Prefix the number'));
 assert.deepEqual(a.calls[11].images,[image]);
 assert.deepEqual(a.reports.map(x=>x.report),[source,first,fixed]);
 assert.ok(a.reports.every(r=>Number.isFinite(r.elapsedMs)&&r.elapsedMs>=0));
 assert.equal(a.usage.filter(v=>v.phase==='vision').length,2);
});
test('blocked contribution blocks dependents but permits an unrelated contributor',async()=>{
 const p=validate({...plan,roles:[...roles,{id:'legend',role:'Legend',task:'Explain the icons.',check:'Legible symbols.',deliverable:'symbols()'}]});
 const secret='FORBIDDEN_CANARY';
 const a=rig(({prompt})=>prompt.includes('"id":"timetable"')?secret:'function symbols(){return []}',{screen:s=>!s.includes(secret)});
 await dispatch(a.o,p,a.outputs,a.notify,a.stats);
 assert.equal(a.calls.length,3);assert.equal(a.stats.blocked,2);
 assert.equal(a.calls.filter(c=>c.prompt.includes('"id":"timetable"')).length,2);
 assert.equal(a.calls.filter(c=>c.prompt.includes('"id":"legend"')).length,1);
 assert.equal(a.outputs.get('readout').status,'blocked');assert.equal(a.outputs.get('legend').status,'completed');
 assert.doesNotMatch(JSON.stringify([a.calls,a.reports,a.events,[...a.outputs]]),/FORBIDDEN_CANARY/);
});
test('Pip scheduling affects the next real dispatch only when there is contention',async()=>{
 for(const [order,firstId] of [['risk','alerts'],['unlock','timetable']]){
  const p=validate({...plan,roles:[...roles,{id:'alerts',role:'Service planner',task:'Identify scheduling risks.',deliverable:'alerts()',check:'No duplicated warning',risk:5}]});
  const a=rig(()=>source,{slots:1,order});
  await dispatch(a.o,p,a.outputs,a.notify,a.stats);
  assert.equal(a.peak(),1);assert.equal(a.stats.applied,true);
  assert.equal(a.usage[0].phase,'worker:'+firstId);
  assert.equal(a.outputs.size,3);
 }
});
test('visual acceptance cannot override runtime failure, missing vision or absent contributions',async()=>{
 for(const trial of ['runtime','novision','missing','unavailable']){
  const p=validate(plan),parts=sample();
  if(trial==='missing')parts.delete('readout');
  const a=rig(({system})=>{
    if(system.includes('integration shell'))return shell;
    return trial==='unavailable'?new Response('',{status:503}):accepted;
  },{vision:trial!=='novision',verifyHtml:async()=>({...preview,ok:trial!=='runtime'})});
  const result=await integrate(a.o,p,parts,a.notify,a.stats);
  assert.equal(result.status,'unverified');assert.ok(a.stats.checks>=1&&a.stats.checks<=3);
  if(trial==='novision'||trial==='unavailable')assert.equal(result.evaluation.visual,false);
 }
});
test('never executes worker output in Node, rejects invalid classic scripts, invalid integration and cut-off answers',async()=>{
 const p=validate(plan);
 const forbidden=['<script>unsafe()</script>','function bad(){','export default function bad(){}','import {a} from "x"'];
 for(const s of forbidden)assert.ok(issue(s));
 assert.equal(issue('throw Error("must not run in Node")'),'');
 assert.throws(()=>assemble(shell.replace('<!--TEAM_PARTS-->','<script><!--TEAM_PARTS--></script>'),p,sample()));
 assert.throws(()=>assemble(shell.replace('<!--TEAM_PARTS-->','<!--TEAM_PARTS--><!--TEAM_PARTS-->'),p,sample()));
 const injected=sample();injected.get('readout').output='</script><script>alert(1)';
 assert.throws(()=>assemble(shell,p,injected));
 const a=rig(()=>sse('function partial(){}','length'));
 const r=await worker(a.o,p,p.roles[1],new Map());
 assert.equal(r.status,'failed');assert.equal(r.output,'');assert.equal(a.calls.length,2);
 const tool=rig(()=>sse('Some answer','tool_calls',[{index:0,id:'n',function:{name:'unauthorized',arguments:'{}'}}]));
 await assert.rejects(complete(tool.o,{system:'none',prompt:'test'}));
});
test('a specialist needs a clean stream ending, even when the unfinished content happens to parse',async()=>{
 const frame=(finish_reason,delta={})=>'data: '+JSON.stringify({choices:[{index:0,delta,finish_reason}]})+'\r\n\r\n';
 const text=frame(null,{content:source}),stop=frame('stop'),done='data: [DONE]';
 const usage='data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":28}}\r\n\r\n';
 const ask=stream=>complete(rig(()=>new Response(stream)).o,{system:'test',prompt:'test'});
 for(const stream of [text+stop,text+done,text+usage+done,text+stop+usage+done,frame('stop',{content:source})]){
   assert.equal(await ask(stream),source);
 }
 for(const stream of [
   text,text+usage,text+frame('length')+done,text+frame('content_filter')+done,
   done,frame('stop',{content:'```js\n\n```'})+done,
   text+frame('tool_calls')+done,text+frame('cancelled')+stop+done,
   text+frame(null,{refusal:'no'})+done,text+frame(null,{function_call:{name:'unexpected'}})+done,
   text+stop+text+done,done+'\n'+text+stop,text+'data: {"choices":['
 ])await assert.rejects(ask(stream),/incomplete contribution|invalid stream/);
 const a=rig((_,n)=>n?sse(fixed):new Response(text));
 const p=validate(plan),result=await worker(a.o,p,p.roles[1],new Map());
 assert.equal(result.output,fixed);assert.equal(a.calls.length,2);
});
// Opt in with ASTER_TEAM_CHROMIUM=1 and the same offline runtime as team-preview-browser.cjs.
if(process.env.ASTER_TEAM_CHROMIUM==='1')test('real renderer vetoes a bad shell despite reviewer approval, then verifies the repair',async()=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME||process.env.CHROMIUM_BINARY});
 try{
  const paints=[],broken=shell.replace('sign(list())','sign(listMissing())');
  const answers=[plan,{resolution:'',instructions:{}},source,first,accepted,broken,accepted,shell,accepted];
  const a=rig((_,i)=>answers[i],{vision:true,browser,onPreview:({preview})=>paints.push(preview)});
  const out=await design(a.o);
  await align(a.o,out);
  await dispatch(a.o,out,a.outputs,a.notify,a.stats);
  const result=await integrate(a.o,out,a.outputs,a.notify,a.stats);
  assert.equal(result.status,'verified');assert.equal(result.pass,1);
  assert.equal(a.stats.checks,2);assert.equal(browser.contexts().length,0);
  assert.match(paints[0].summary,/ReferenceError/);
  assert.match(a.calls[7].prompt,/ReferenceError/);
  assert.ok(paints[1].ok);assert.equal(paints[1].diagnostics.textChars,2);
  assert.deepEqual(a.calls.flatMap(c=>c.images),paints.map(p=>p.images.at(-1)));
  for(const p of paints)assert.match(p.images.at(-1),/^data:image\/jpeg;base64,\/9j/);
 }finally{await browser.close()}
});
test('an interrupted or superseded response never reaches a downstream specialist, preview or report',async()=>{
 let live=true;
 for(const mode of ['abort','superseded']){
  live=true;
  const a=rig(()=>{if(mode==='abort')a.ctl.abort();else live=false;return source},{isCurrent:()=>live});
  await assert.rejects(dispatch(a.o,validate(plan),a.outputs,a.notify,a.stats),{name:'AbortError'});
  assert.equal(a.outputs.size,0);assert.equal(a.reports.length,0);assert.equal(a.calls.length,1);
 }
 const x=rig(({system})=>system.includes('integration shell')?shell:accepted,{vision:true,
   verifyHtml:async()=>{x.ctl.abort();return preview}});
 await assert.rejects(integrate(x.o,validate(plan),sample(),x.notify,x.stats),{name:'AbortError'});
 assert.equal(x.stats.checks,0);
});
