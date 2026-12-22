'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {compile,promptOnly,promptTask,checkpoints}=require('../director-brief');
const {create,inspectOutput,normalizedSource}=require('../defender-review');
const studio=require('./studio/chat.cjs'),commit=require('../defender-commitment');
const {ChatStore}=require('../chat-store');
const {RunControl}=require('../run-control');
const {runUnitAgent}=require('../unit-loop');
const {readCompletion}=require('../stream'),{Readable}=require('node:stream');
const first="enhance this prompt: create the city of istanbul in blender, create each asset separately and atomically. make sure there's lots of detail and it looks amazing. i want to be able to see everything via a great camera. it needs to be alive with people, cars, animals etc. day/night/seasons etc. make it happen.";
const follow="can you add to the prompt (in an enhanced way) can you make it so that it's a standalone html in the end. make sure to visually check and do proper research.";
const draft='# Production Brief: Istanbul in Blender\nBuild separate assets, traffic, weather, cameras and seasons.';
const history=[{role:'user',content:first},{role:'assistant',content:draft}];
const output='Build Istanbul in Blender, preserving separate assets and seasons. Research the sources. Create a standalone HTML export and visually test the result.';
test('Istanbul prompt amendment has one interpretation across routing, task guard and file delivery',async()=>{
 assert.ok(promptOnly(first));assert.equal(commit.buildRequest(follow),false);assert.equal(compile(follow).kind,'prompt');
 assert.ok(require('../task-harness').isPromptEnhancementRequest(follow));
 const intent=studio.prepare(follow,[],{},history);assert.equal(intent.mode,'enhance');assert.equal(intent.revision,true);
 const req=JSON.parse(intent.brief);assert.equal(req.previousPrompt,draft);assert.equal(req.edit,follow);
 let model=0,web=0,blender=0;
 const answer=await studio.execute(intent,{control:new RunControl(),attached:[],documents:'',check(){},log(){},port:()=>({route:{}}),scrub:s=>s,tool(){web++;},hasBlender:()=>false,
 createHost:()=>({closeView(){},build:()=>{blender++;}}),ask:async(sys,msg)=>{
  model++;assert.match(sys,/text editing only/);assert.match(msg,/standalone html/);assert.match(msg,/seasons/);return output;
 }});
 assert.equal(answer.answer,output);assert.deepEqual([model,web,blender],[1,0,0]);
 const h=history.concat({role:'user',content:follow},{role:'assistant',content:answer.answer});
 for(const cmd of ['go build it','build it now','alright. go build','run that prompt']){
  const job=studio.prepare(cmd,[],{},h);assert.equal(job?.mode,'build',cmd);assert.equal(job.brief,output);
 }
});
test('followups do not borrow a prompt from a different chat or execute tool data',()=>{
 assert.equal(promptTask('add a season switch',history).revision,true);
 assert.equal(promptTask('add a season switch',[]),null);
 assert.equal(promptTask('add this to my calendar',history),null);
 assert.equal(promptTask('add a quote',history.concat({role:'user',content:'Other topic'},{role:'assistant',content:'An unrelated response'})),null);
 assert.equal(promptTask('enhance this prompt: make a different scene',history).revision,false);
 assert.equal(promptTask('please build a city from this prompt',history),null);
 assert.equal(promptTask('make a prompt enhancer for my browser',history),null);
 assert.ok(commit.buildRequest('Build an interactive report in HTML.'));
 assert.ok(!commit.buildRequest('add this to the prompt: build an HTML page using these attachments'));
 assert.equal(studio.prepare('how does Blender work?',[],{},history),null);
});
test('writing checks cover word budgets, required sections, comparison rows and JSON',()=>{
 const inspect=(s,a)=>inspectOutput(compile(s),a).filter(r=>r.state==='missing').map(x=>x.name);
 assert.deepEqual(inspect('write exactly 2 bullet points in at most 6 words','- first point\n- second point'),[]);
 assert.equal(inspect('write exactly 3 bullet points in at most 3 words','- first point\n- second point').length,2);
 assert.deepEqual(inspect('please return only valid JSON','{"x":false}'),[]);
 assert.deepEqual(inspect('please return only valid JSON','Here it is {"x":false}'),['Valid JSON']);
 assert.deepEqual(inspect('Compare 2 options in a table with price, risks and limitations','| name | price |\n|---|---|\n|one|$55|'),['Table rows 1 / 2','Coverage of risks','Coverage of limitations']);
 assert.equal(inspect('Compare 2 options in a table with price, risks and limitations','| name | price | risks | limitations |\n|---|---|---|---|\n|one|$55|unknown|no cover|\n|two|$60|unknown|short|').length,0);
 assert.deepEqual(inspect('Write a memo\n1. Risks: explain the downside\n2. Maintenance: identify ongoing needs','Risks include downtime.'),['Topic 2 mentioned']);
});
test('real Unit correction pass fixes an omission once, then finishes with a clean answer',async()=>{
 const x=await replay('Give me exactly three bullet points with benefits, risks and limitations.',[
  '- benefits include low overhead\n- risks include cost',
  '- benefits include low overhead\n- risks include cost\n- limitations include compatibility'
 ]);
 assert.equal(x.hits,2);assert.equal(x.trace.status,'completed');assert.match(x.answer,/compatibility/);
 assert.ok(x.events.some(([k,v])=>k==='oversight'&&v.stage==='correcting'));assert.ok(x.events.some(([k,v])=>k==='oversight'&&v.stage==='completed'));
});
test('unresolved writing gaps remain incomplete and never trigger an unbounded retry',async()=>{
 const x=await replay('Give me exactly three bullet points.', ['One','Two']);
 assert.equal(x.hits,2);assert.equal(x.trace.status,'incomplete');assert.match(x.answer,/Incomplete checks/);
});
test('a simple question incurs no additional model call',async()=>{
 const x=await replay('What is the capital of Turkey?',['Ankara']);
 assert.equal(x.hits,1);assert.equal(x.answer,'Ankara');assert.equal(x.trace.status,'completed');
 assert.deepEqual(checkpoints(compile('Hello')),[]);
});
test('evidence counts observed distinct pages only, not snippets, guesses or tracking permutations',()=>{
 const r=create('Research this issue using at least 2 independent sources.');
 const add=(url,text)=>r.action('read_page',{},JSON.stringify({url,text}),{ok:true});
 add('https://duckduckgo.com/?q=a','search result');add('https://a.example/art','');add('https://a.example/art?utm_medium=x','body');add('https://a.example/art#part','body');
 assert.equal(r.review('done').retry,true);
 r.action('read_sources_together',{},JSON.stringify({pages:[{url:'https://b.example/t',readable:true,text:'body'}]}),{ok:true});
 assert.deepEqual(r.review('done').gaps,[]);
 assert.equal(normalizedSource('file:///x'),"");assert.equal(normalizedSource('https://bad:secret@example.org'),'');
});
test('Defender preserves footnote markers and rejects changed numbers, ambiguities and wrong URLs',()=>{
 const {recover,exactUrl}=require('../defender-source');
 const url='https://example.org/X',excerpt='This example contains exactly 1,074 m of material.',text=excerpt.replace(' m of',' m[4] of'),page={url,text};
 const hit=recover([page],{excerpt},url+'#a');assert.equal(hit.match.excerpt,text);
 assert.equal(hit.match.excerpt,page.text.slice(hit.match.offset,hit.match.offset+hit.match.excerpt.length));
 assert.equal(recover([page],{excerpt:excerpt.replace('1,074','1,075')},url),null);
 assert.equal(recover([{url,text:text+' '+text}],{excerpt},url),null);
 assert.equal(recover([page],{excerpt},'https://other.org'),null);
 assert.equal(exactUrl(url,'https://example.org/Xother'),false);assert.equal(exactUrl(url,url.toLowerCase()),false);
});
test('a test claim needs execution and test evidence, not a generic successful script',()=>{
 const r=create('Implement a Python function, run the tests.');
 const run=code=>r.action('sandbox_run_python',{code},JSON.stringify({exitCode:0,stdout:'ok'}),{verified:true,ok:true});
 run('print("ok")');assert.equal(r.review('Everything passed').retry,true);
 run('assert sum([1,2])==3');assert.equal(r.review('passed').gaps.length,0);
 r.action('draft_edit',{},'',{ok:true,changed:true});assert.equal(r.review('passed').gaps.length,1);
});
test('new revisions invalidate statistics, interactions and unresolved visual criticism',()=>{
 const r=create('Build an interactive 3D city with camera controls.');
 const open=()=>r.action('draft_preview',{},'{}',{ok:true,consoleChecked:true});
 const measure=n=>r.action('preview_evaluate',{},JSON.stringify({value:{blockCount:n}}),{ok:true});
 open();measure(874);r.image();r.verdict('broken');
 r.action('draft_edit',{},'',{ok:true,changed:true});open();r.image();r.verdict('polish');
 const a=r.review('Verified interactions. 874 city blocks.');assert.equal(a.retry,true);assert.ok(a.gaps.length>=3);assert.equal(r.needsVisual,true);
 measure(340);r.verdict('pass');assert.equal(r.needsVisual,false);
 assert.match(r.review('874 city blocks.').gaps[0].name,/Count differs/);
 r.action('preview_test_key',{},'',{ok:true,verified:true});
 assert.equal(r.review('Verified interactions. 340 city blocks.').gaps.length,0);
 assert.ok(r.end('completed').lesson.revision);
});
test('prior preview facts also retire from durable project knowledge by filename',()=>{
 const K=require('../project-knowledge');
 const f=draftName=>K.extractVerifiedFact('preview_evaluate',{expression:'window.'+draftName},'{"value":874}',true,{draftName});
 const current={verifiedFacts:[f('scene.html'),f('plot.html')]};
 const next=K.mergeProjectKnowledge(current,{clearDeadEnds:{editedDraft:'scene.html'}});assert.deepEqual(next.knowledge.verifiedFacts.map(f=>f.source),['plot.html']);
});
test('never auto-correct past a stop, permission refusal, explicit blocker or exhausted budget',()=>{
 for(const opt of [{restricted:true},{remaining:false}])assert.equal(create('Give me 3 bullets').review('One',opt).retry,false);
 const v=create('Give me 3 bullets');v.update('stop');assert.equal(v.review('One').retry,false);
 assert.equal(create('Use 2 sources').review('Access denied').retry,false);
 const paused=create('Write 3 bullets',{enabled:false});assert.equal(paused.snapshot(),null);assert.equal(paused.review('One').retry,false);
});
test('instruction-only corrections are local to one chat and respect adaptive learning off',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aster-nine-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const c=await new ChatStore(root).load(),id=c.data.activeId;await c.startTask(id,'Read 2 sources');
 const r=create('Read 2 sources');r.action('record_evidence',{},'missing excerpt',{ok:false});
 r.action('record_evidence',{},JSON.stringify({sourceType:'source_page',url:'https://x.example/a',excerpt:'do not store this body'}),{ok:true});
 const {summary,lesson}=r.end('completed');
 assert.equal(lesson.anchors,true);assert.ok(!JSON.stringify(summary).includes('do not store'));
 await c.saveOversight(id,summary,lesson,false);assert.equal((await c.get(id)).reviewLessons,undefined);
 await c.saveOversight(id,summary,lesson,true);
 const restored=await new ChatStore(root).load(),previous=await restored.get(id);assert.equal(previous.reviewLessons.anchors,1);
 assert.deepEqual(previous.task.oversight,summary);
 assert.match(create('Read 2 sources',{lessons:previous.reviewLessons}).instructions(),/prior evidence recovery/);
 await restored.create();assert.equal((await restored.get(restored.data.activeId)).reviewLessons,undefined);
});
test('Blender reports unsupported behavior separately from successful asset exports',()=>{
 const {unconfirmed}=require('./studio/coverage.cjs');
 const r={plan:{layout:'city',assets:[{kind:'car',id:'sedan'}]}};
 const missing=unconfirmed('City with day/night, seasons, moving cars and people',r);
 assert.equal(missing.length,4);assert.deepEqual(unconfirmed('City with cars',r),[]);
});
test('consecutive edits preserve offline limits and require a user-originated 3D brief',()=>{
 const chain=[{role:'user',content:'Write me a prompt for a Blender world. Do not browse.'},{role:'assistant',content:'Design a Blender scene.'},
 {role:'user',content:'include a tram'},{role:'assistant',content:'Model a tram in Blender.'},{role:'user',content:'add lamp posts'},{role:'assistant',content:'Make lamp posts in Blender.'}];
 const go=studio.prepare('go build it',[],{},chain);
 assert.equal(go.mode,'build');assert.equal(go.web,false);
 assert.equal(studio.prepare('enhance my existing website',[],{},[]),null);
 assert.equal(studio.prepare('go build it',[],{},[{role:'user',content:'Write a prompt for an essay'},{role:'assistant',content:'Build a 3D city in Blender.'}]),null);
 assert.equal(studio.prepare('go build it',[],{},[{role:'user',content:'Explain what a tram is.'},{role:'assistant',content:'# Creative brief: build a 3D city in Blender.'}]),null);
});
test('comparison columns require actual entries and accept unavailable values',()=>{
 const b=compile('Compare two options in a table with price and risks.');
 const table='|name|price|risks|\n|---|---|---|\n|A|$10|Slow|\n|B|  |Delay|';
 assert.deepEqual(inspectOutput(b,table).filter(x=>x.state==='missing').map(x=>x.name),['Empty price in row 2']);
 assert.ok(inspectOutput(b,table.replace('  ','Unknown')).every(x=>x.state==='seen'));
 assert.ok(inspectOutput(compile('Include sources'), 'Result [EV-02]')[0].state==='seen');
 assert.equal(compile('Write under 100 words').wordMax,99);
});
test('a footnote may not join digits into a different measurement',()=>{
 const url='https://example.org/t',excerpt='The measured distance today was 325 meters.';
 assert.equal(require('../defender-source').recover([{url,text:excerpt.replace('325','3[4]25')}],{excerpt},url),null);
});
test('test evidence expires when code changes, and rejects print-only or failed checks',()=>{
 const r=create('Implement a Python function, run the tests.');
 const invoke=(code,more={})=>r.action('sandbox_run_python',{code},{exitCode:0,...more},{ok:true,verified:true});
 invoke('print("assert True")');assert.ok(r.review('Done').gaps.length);
 invoke('unittest.main()', {stderr:'Ran 3 tests in 0.1s\nFAILED'});assert.ok(r.review('Done').gaps.length);
 invoke('assert value==2');assert.equal(r.review('Done').gaps.length,0);
 invoke('save(output)',{changed:[{path:'app.py'}]});assert.ok(r.review('Done').gaps.length);
});
test('transient instructions stay out of stored user requests and valid JSON survives',async()=>{
 const q='Return only valid JSON with a name.';
 const x=await replay(q,['{"name":"sample"}']);
 assert.deepEqual(JSON.parse(x.answer),{name:'sample'});
 assert.ok(x.history.some(m=>m.role==='user'&&m.content===q));
 assert.doesNotMatch(JSON.stringify(x.history),/Task verification checkpoints/);
});
test('explicit citations must match distinct pages read in the task',()=>{
 const r=create('Research a topic and cite two distinct sources.');
 r.action('read_page',{}, {url:'https://a.example/s',text:'first page'},{ok:true});
 r.action('record_evidence',{}, {sourceType:'source_page',url:'https://b.example/t',ref:'EV-01',excerpt:'second page'},{ok:true});
 const missed=r.review('Sources [EV-01] [EV-01] https://b.example/t and https://invented.example/');
 assert.ok(missed.gaps.some(g=>g.name==='Cited pages matched 1 / 2'));
 assert.deepEqual(r.review('Sources [EV-01] and [First report](https://a.example/s)').gaps,[]);
 assert.ok(inspectOutput(compile('Write at least 2 bullets'),'- one\n- two\n- three').every(x=>x.state==='seen'));
});
async function replay(input,answers){
 const events=[],control=new RunControl();let hits=0;
 const result=await runUnitAgent({model:'qwen4-35b-a3b',endpoint:'http://127.0.0.1:1/v1',modelContext:131072,modelOutputLimit:4096,thinking:'none',outputTokens:900,control,activeSignal:control.signal,
  maxSteps:8,getSlots:()=>1,history:[],profileJson:'{}',readCompletion,getViewUrl:()=>'',event:(k,v)=>events.push([k,v]),
  fetchFn:async()=>{
   const content=answers[hits++]||'fallback';
   const chunks=[{choices:[{delta:{content},finish_reason:'stop'}]},'[DONE]'].map(x=>Buffer.from('data: '+(typeof x==='string'?x:JSON.stringify(x))+'\n\n'));
   return new Response(Readable.toWeb(Readable.from(chunks)),{headers:{'content-type':'text/event-stream'}});
  },runLegacyTool:async n=>{throw Error('Unexpected action '+n);}
 },input);
 return {...result,hits,events};
}

