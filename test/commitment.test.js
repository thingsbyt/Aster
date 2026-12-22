'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {readCompletion}=require('../stream');
const {Companion}=require('../defender-companion');
const {question,inspect,buildRequest,keepGoal,stopOnly}=require('../defender-commitment');
const {resolveFillFieldTarget}=require('../unit-control-surface');
const {verificationWall}=require('../verification-help');
const {auditFor,requestedCount}=require('../ticket-check');
const prompt='research the last supper by davinci and create a hyper realistic 3d interactive three.js version with each asset detailed on its own first and put into the environment. lastly, you need to verify your work and you can judge it by how realistic it looks.';
const ask='which skill are you using? the atomic asset building etc?';
const ticket='Find a concert on Ticketmaster near Portland. I will bring my partner and a child (12). Look for good seats in the next month but skip the first 4 days.';
const call=(name,args)=>({name,args});
const use=call('memory_skill',{action:'use_skill',id:'atomic'});
const draw=call('draft',{action:'start_new',name:'scene.html',content:'<!doctype html><button>rotate</button>'});
const preview=call('draft',{action:'preview',name:'scene.html'});
const key=call('verify_preview',{action:'test_key',key:'Right',expression:'window.rotation'});
const errors=call('verify_preview',{action:'errors'});
const view=call('browse',{action:'view_page'});
async function replay(goal,turns,{hook,reviewGoal,abort,override,genesis,pipHabitat}={}){
 const events=[],calls=[],requests=[],directions=[],control=new RunControl();
 const observer=new Companion({policy:()=>({learn:true,act:true}),rand:()=>0});
 observer.start('example');control.onSideQuestion=()=>observer.signal('aside');
 const skill={id:'atomic',name:'Atomic Asset Engineering'};
 let page='',img,turn=0,draft=null;
 const data=await runUnitAgent({model:'qwen4-35b-a3b',endpoint:'http://127.0.0.1:8081/v1',
  modelContext:131072,modelOutputLimit:4096,thinking:'none',outputTokens:900,control,activeSignal:control.signal,
  maxSteps:14,getSlots:()=>1,history:[],profileJson:'{}',reviewGoal,readCompletion,getViewUrl:()=>page,
  genesis,pipHabitat,companion:observer,readCurrentDraft:async()=>draft,getSkills:()=>[skill],recordTaskDirection:async x=>directions.push(x),
  takePendingPageImage(){const x=img;img=null;return x;},
  event:(k,v)=>events.push([k,v]),
  fetchFn:async(url,init)=>{
   const body=JSON.parse(init.body);requests.push(body);
   const t=turns[turn++]||'I have no more steps.';
   if(abort&&turn===abort)control.stop();
   const delta=t.name?{tool_calls:[{index:0,id:'call'+turn,type:'function',function:{name:t.name,arguments:JSON.stringify(t.args)}}]}:{content:t};
   const chunks=[{choices:[{delta,finish_reason:t.name?'tool_calls':'stop'}]},'[DONE]'].map(x=>Buffer.from('data: '+(typeof x==='string'?x:JSON.stringify(x))+'\n\n'));
   return new Response(Readable.toWeb(Readable.from(chunks)),{headers:{'content-type':'text/event-stream'}});
  },
  runLegacyTool:async(name,args)=>{
   calls.push(name);
   hook?.(control,name);
   const replace=override?.(name,args);if(replace)return replace;
   if(name==='use_skill')return JSON.stringify(skill);
   if(name==='draft_start_new'){
    draft={name:'scene.html',version:1,resumed:false};
    return JSON.stringify(draft);
   }
   if(name==='sandbox_save_draft'){
    assert.equal(args.path,draft.name);assert.equal(args.version,draft.version);
    draft.matchingCopies=['scene.html'];return 'Saved sandbox file: scene.html';
   }
   if(name==='draft_preview'){
    page='fieldwork-preview://project/scene.html';
    return JSON.stringify({name:'scene.html',version:1,url:page,consoleErrors:[],blockedRequests:[]});
   }
   if(name==='preview_test_key')return JSON.stringify({comparison:'changed',before:1,after:2});
   if(name==='preview_errors')return '[]';
   if(name==='view_page'){
    img={url:page,title:'Example',data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+f3wAAAAASUVORK5CYII='};
    return JSON.stringify({url:page,title:'Example',captured:true});
   }
   throw Error('Unexpected call '+name);
  }
 },goal);
 return {...data,calls,events,requests,directions,snap:observer.snapshot()};
}
test('answer which skill immediately, without cancelling generation, issuing a tool or steering',()=>{
 const c=new RunControl(),sig=c.beginRequest();
 assert.match(c.sideAnswer(ask),/no successful/i);c.recordSkill('Atomic Asset Engineering');
 assert.match(c.sideAnswer(ask),/Atomic Asset Engineering/);
 assert.equal(sig.aborted,false);assert.deepEqual(c.takeDirections(),[]);
 for(const s of ['which skill are you using? stop now','can you build it?','what skill are you using? use a different one.','what skill are you using? instead research x'])assert.equal(question(s),'');
 assert.equal(stopOnly('please stop!'),true);assert.equal(stopOnly('stop painting and do a diagram instead'),false);
});
test('actual Unit loop: diversion, premature sign-off, working draft, latest visual review and test',async()=>{
 const x=await replay(prompt,[use,'Shall I continue with visual reference study and start asset construction?',draw,preview,key,errors,view,'The preview ran and the rotation changed.'],{hook(c,n){if(n==='use_skill')c.nudge(ask);}});
 assert.deepEqual(x.directions,[]);assert.ok(x.events.some(([k,v])=>k==='assistant-message'&&/Atomic Asset Engineering/.test(v)));
 assert.equal(x.requests.length,8);assert.equal(x.trace.status,'completed');assert.match(x.answer,/rotation changed/);
 assert.ok(x.calls.includes('preview_test_key'));assert.equal(x.snap.counts.rescues,1);
 assert.ok(x.snap.counts.verified===1);assert.ok(!JSON.stringify(x.history).includes('Shall I continue'));
});
test('explanation uses a tool-free turn, followed by an explicit resume, without losing assignment',async()=>{
 const x=await replay('Build an HTML scene',[use,'I am comparing shapes.',draw,'I made the scene.'],{hook(c,n){if(n==='use_skill')c.nudge('what is your approach?');}});
 assert.deepEqual(x.directions,[]);assert.equal(x.requests[1].tool_choice,'none');assert.match(JSON.stringify(x.requests[2].messages.at(-1)),/Resume the original/);
 assert.ok(x.calls.includes('draft_start_new'));assert.equal(x.trace.status,'completed');
});
test('model repeatedly offers instead of building: limited retry, incomplete receipt, zero credit',async()=>{
 const x=await replay(prompt,['Shall I continue?','Ready to start?']);
 assert.equal(x.requests.length,2);assert.equal(x.trace.status,'incomplete');assert.equal(x.snap.counts.verified,0);
 assert.match(x.answer,/No working build/);
});
test('a draft alone cannot finish a requested visual verification',async()=>{
 const x=await replay(prompt,[draw,'Ready','Looks perfect']);
 assert.equal(x.trace.status,'incomplete');assert.match(x.answer,/rendered image/);assert.doesNotMatch(x.answer,/Looks perfect/);assert.equal(x.requests.length,3);
});
test('a queued check-in preserves the original build and never becomes a steering instruction',async()=>{
 const x=await replay('Build an HTML scene',[use,draw,'The scene has been written.'],{hook(c,n){if(n==='use_skill')c.nudge('are you continuing?');}});
 assert.deepEqual(x.directions,[]);
 assert.ok(x.events.some(([k,v])=>k==='assistant-message'&&/active/.test(v)));
 assert.equal(x.requests.length,3);assert.equal(x.trace.status,'completed');
 assert.doesNotMatch(JSON.stringify(x.requests),/are you continuing/);
});
test('a real change of task remains an instruction',async()=>{
 const dir='Stop building. Just answer in plain text instead.';
 const x=await replay(prompt,[use,'Here is the summary.'],{hook(c){c.nudge(dir);}});
 assert.deepEqual(x.directions,[dir]);assert.equal(x.requests.length,2);assert.match(x.answer,/summary/);
});
test('a generic tool question cannot hijack a local build or create an approval',async()=>{
 const x=await replay('Build an interactive HTML scene',[use,call('ask_user',{question:'Shall I continue?'}),draw,'Done.']);
 assert.equal(x.snap.counts.rescues,1);assert.ok(!x.calls.includes('ask_user'));assert.ok(x.calls.includes('draft_start_new'));
 assert.match(JSON.stringify(x.requests[2].messages),/No new approval/);
 const {redundantAsk}=require('../defender-commitment'),generic={question:'Shall I proceed?'};
 const pending=inspect({input:prompt});
 for(const other of [{question:'Should I sign in?'},{...generic,options:['Ok','No']},{question:'Which texture pack do you want?'}]){
  assert.equal(redundantAsk(other,pending),false);
 }
 assert.equal(redundantAsk(generic,inspect({input:prompt+' Ask me before you start.'})),false);
});
test('optional follow-up after verified research does not trigger more work',()=>{
 const complete={input:'Research museums in Milan',answer:'Here is the list. Would you like me to continue?',actions:[{name:'record_evidence',ok:true}]};
 assert.deepEqual(inspect(complete),{});
 assert.deepEqual(inspect({...complete,actions:[{name:'read_page',ok:true}],answer:'Would you like me to build a dashboard?'}),{});
});
test('explicit human decision or access barrier never gets a retry',async()=>{
 for(const answer of ['I am blocked by a missing dependency.','I need your permission.','Sign in to continue.']){
  const x=await replay(prompt,[answer,draw]);assert.ok(x.answer.includes(answer));assert.equal(x.requests.length,1);assert.deepEqual(x.calls,[]);assert.equal(x.trace.status,'incomplete');
 }
 for(const input of ['Write a prompt to build a 3D game.','How do I make a game?','Do not create a 3D model.','Build an HTML game, plan only.'])assert.equal(buildRequest(input),false,input);
 assert.equal(inspect({input:prompt,restricted:true}).canRetry,false);
});
test('a hold for approval cannot open a save prompt and leaves an actionable reason',async()=>{
 const x=await replay(prompt+' Get my approval before testing.',[draw,'I need your permission to run the preview.']);
 assert.equal(x.trace.status,'incomplete');assert.deepEqual(x.calls,['draft_start_new']);
 assert.match(x.answer,/permission to run/);
});
test('aborted work never begins the build',async()=>{
 const x=await replay(prompt,[use,draw],{hook(c,n){if(n==='use_skill')c.nudge('stop');}});
 assert.equal(x.trace.status,'stopped');assert.deepEqual(x.calls,['use_skill']);
});
test('a group ticket request, age ignored, and restricted continuation retain audit boundaries',async()=>{
 assert.ok(auditFor(ticket));assert.equal(requestedCount(ticket),3);
 assert.equal(requestedCount('tickets for a 12 year old'),0);
 assert.equal(requestedCount('me and my partner and kids'),0);
 assert.equal(requestedCount('find 4 adjacent seats, I will bring my partner and a child (12)'),4);
 const skip='Skip the blocked action and complete the request using a simpler read-only path on approved sources.';
 const reviewGoal=keepGoal({status:'paused_for_review',goal:ticket},skip);
 assert.equal(reviewGoal,ticket);assert.equal(keepGoal({status:'completed',goal:ticket},'continue'),'');
 assert.equal(keepGoal({status:'incomplete',goal:ticket},'start another task'),'');
 const x=await replay(skip,['I found the best seats in row 7. Your IP is blocked.'],{reviewGoal});
 assert.equal(x.trace.status,'incomplete');assert.match(x.answer,/Group of 3/);assert.doesNotMatch(x.answer,/IP|row 7/);
});
test('conflicting label and number refused before on-site fill',()=>{
 const lastPage='https://example.test/',lastFields=[{label:'City or Zip Code'},{label:'Artist, Event or Venue'}];
 const opts={currentUrl:lastPage,lastPage,lastFields,expected_label:'City or Zip Code'};
 assert.throws(()=>resolveFillFieldTarget({...opts,number:2}),e=>e.unitControlKind==='intent-conflict');
 assert.equal(resolveFillFieldTarget(opts).number,1);
});
test('verification notice detected in visible body of a short page with no frame',()=>{
 for(const text of ['Your Browsing Activity Has Been Paused','Your Browsing Activity Has Been Stopped','Your Browsing Activity Has Been Suspended.']){
  const wall=verificationWall('read_page',{url:'https://example.org/',title:'',text});assert.ok(wall);assert.equal(wall.blocked,false);
 }
 assert.equal(verificationWall('read_page',{url:'https://example.org',title:'',text:'Help article: Your Browsing Activity Has Been Paused'}),null);
});

function streamStudy(resume){
 const {Genesis}=require('../genesis-lab');
 const calls=[],lab=new Genesis({policy:()=>({learn:true,act:true})});
 return {lab,key:'fixture',resume,calls,pulse:x=>calls.push(x),check:x=>calls.push(x),frame:x=>calls.push(x)};
}
test('Genesis live path catches blank previews and rechecks before credit after interruption',async()=>{
 const genesis=streamStudy();let first=true;
 const x=await replay(prompt,[use,draw,preview,key,errors,view,'Done.',preview,key,errors,view,'Preview tested.'],{genesis,
   hook(c,n){if(n==='use_skill')c.nudge(ask);},
   override(n){if(n==='draft_preview'&&first){first=false;return JSON.stringify({name:'scene.html',version:1,witness:{state:'flat'},consoleErrors:[],blockedRequests:[]});}}});
 assert.ok(genesis.calls.includes('verify'),JSON.stringify(genesis.calls));
 assert.equal(x.calls.filter(a=>a==='draft_preview').length,2);assert.equal(x.trace.status,'completed');
 assert.equal(genesis.lab.snapshot('fixture').stats.runs,1);
});
test('Genesis arithmetic route actually sends smaller schemas while preserving general tool access on other work',async()=>{
 const genesis=streamStudy(),calc=call('sandbox',{action:'calculate',steps:[{name:'total',expression:'17*19+3',unit:'1'}]});
 const opts={genesis,override:n=>n==='calculate_quantities'?JSON.stringify({rows:[{name:'total',value:326,unit:'1'}]}):null};
 const x=await replay('Calculate 17 * 19 + 3',[calc,'Result 326'],opts);
 const base=await replay('Calculate 17 * 19 + 3',[calc,'Result 326'],{override:opts.override});
 assert.ok(x.calls.includes('calculate_quantities'));assert.equal(x.answer,base.answer);
 const size=r=>JSON.stringify(r.requests[0].tools).length;
 assert.ok(size(x)<size(base)/2,size(x)+' vs '+size(base));assert.ok(genesis.calls[0].hit>0);
 assert.ok(genesis.calls[0].used>0&&genesis.calls[0].window>0,JSON.stringify(genesis.calls));
 const other=await replay('Calculate 17 * 19 + 3 and look it up online',['Unknown'],{genesis});
 assert.ok(size(other)>size(x));
 console.log('Scalar schema characters',size(base),size(x));
});
test('Genesis restores the checkpoint on the wire only and never marks it as user history',async()=>{
 const resume={checks:'Build an interactive HTML project and verify it',existing:true,note:'Project checkpoint test note'};
 const genesis=streamStudy(resume),x=await replay('continue',['Shall I continue?',preview,key,errors,'Tested.'],{genesis});
 assert.ok(genesis.calls.includes('verify'));assert.ok(!genesis.calls.includes('build'));
 assert.ok(JSON.stringify(x.requests[0]).includes(resume.note));
 assert.ok(!JSON.stringify(x.history).includes(resume.note));assert.ok(!x.requests[0].messages[0].content.includes(resume.note));
});
test('Defender harvest to automatic journal through a real Unit build without the manual library path',async()=>{
 const {Station}=require('../genesis-control'),{Genesis}=require('../genesis-lab'),{PipHabitat}=require('../unit-pip-habitat');
 const policy=()=>({learn:true,act:false}),lab=new Genesis({policy}),key=()=> 'demo',events=[];
 const station=new Station({lab,key,policy,port:{route:null},busy:()=>false,project:()=>null,focus:()=> 'auto',event:(t,d)=>events.push(t)});
 const school=station.teach({probe:async()=>null});
 const pipHabitat=await new PipHabitat().load();await pipHabitat.setMode('observe');
 const finish=pipHabitat.finishEpisode.bind(pipHabitat);
 pipHabitat.finishEpisode=async summary=>{
   // Inject only the surprise trajectory. The production controller must
   // construct, filter, classify, journal and consume the proposal itself.
   Object.assign(pipHabitat.activeEpisode,{peakSurprise:.6,finalSurprise:.01});
   return finish(summary);
 };
 const genesis=station.task({key:key(),send:()=>{}});
 const x=await replay(prompt,[use,'Shall I continue?',draw,preview,keyForTest(),errors,view,'The preview ran and the rotation changed.'],{genesis,pipHabitat,hook(c,n){if(n==='use_skill')c.nudge(ask);}});
 assert.equal(x.trace.status,'completed');
 assert.equal(school.info().items[0]?.topic,'build',JSON.stringify({study:lab.snapshot(key()),has:!!pipHabitat.curiosityProposal,events}));
 assert.equal(school.info().items[0].count,1);
 assert.equal(pipHabitat.curiosityProposal,null);assert.ok(events.includes('education'));
 function keyForTest(){return call('verify_preview',{action:'test_key',key:'Right',expression:'window.rotation'});}
});

test('Unit hands a contradicted city measurement to Director and records the corrected count',async()=>{
 const measure=call('verify_preview',{action:'evaluate',expression:'window.blockCount'});
 const x=await replay('Build an interactive HTML city and verify it.',[draw,preview,key,errors,measure,'I verified 874 city blocks.','I measured 340 city blocks.'],{
  override:n=>n==='preview_evaluate'?JSON.stringify({value:340}):null
 });
 assert.ok(x.calls.includes('preview_evaluate'));
 assert.ok(x.requests.some(r=>JSON.stringify(r).includes('Current preview reports 340 city blocks.')),JSON.stringify([x.calls,x.answer,x.requests.at(-1).messages.at(-1),x.events.filter(([k])=>k==='oversight').slice(-2)]));
 assert.equal(x.trace.status,'completed');assert.match(x.answer,/340 city blocks/);assert.doesNotMatch(x.answer,/874/);
 assert.doesNotMatch(JSON.stringify(x.history),/874 city blocks|One detail check before delivery/);
});
