'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const V=require('../verification-help'),B=require('../web-boundary');
const R=require('../local-rank'),F=require('../context-flow'),D=require('../defender-outcomes');
const C=require('./studio/coverage.cjs');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {ChatStore}=require('../chat-store');
const url='https://events.example/tickets',host='events.example';
const wall={url,title:'Just a moment...',text:'Verifying you are human. Please wait.'};
const listing={url,title:'Summer concerts',text:'Select seats.'};
test('Recognize human gates without treating regular pages or footer notices as challenges',()=>{
 for(const text of ['Please verify that you are human','I’m not a robot','Verify you’re human','To continue, please complete the security check.','Checking if you are human.']){
  const p={url,text};
  assert.equal(V.verificationWall('read_page',p)?.host,host,text);
  const b=V.blockedObservation(p);assert.equal(b.readable,false);assert.deepEqual(b.links,[]);assert.equal(b.text,'');
  assert.ok(V.verificationWall('open_site',JSON.stringify(b)));
 }
 assert.ok(V.verificationWall('read_page',wall));
 for(const p of [listing,{...listing,text:'Security news. Learn how to verify you are human'},{...listing,title:'Just a moment...'}, {...wall,offset:125},{...wall,text:'A'.repeat(3000)},{...wall,url:'file:///notes'}])
  assert.equal(V.verificationWall('read_page',p),null);
});
test('A premature Resume asks again with a fresh ID. No polling or automatic grant.',async()=>{
 let latest,visits=0;
 const gate=new V.HumanCheck(e=>latest=e);
 const p=V.handoff({gate,options:{valid:()=>true,host,signal:new AbortController().signal,allow:()=>assert.fail()},refresh:async()=>++visits===1?wall:listing});
 const first=latest.id;await new Promise(r=>setImmediate(r));assert.equal(visits,0);
 gate.choose({id:first,action:'resume'});await new Promise(r=>setImmediate(r));
 assert.equal(visits,1);assert.equal(latest.again,true);assert.notEqual(latest.id,first);
 assert.throws(()=>gate.choose({id:first,action:'resume'}));
 gate.choose({id:latest.id,action:'resume'});const after=await p;
 assert.equal(after.human_check,'rechecked');assert.equal(visits,2);assert.equal(latest,null);
});
test('Challenge handoff is bounded, same site only, cancellable and cannot manufacture a source',async()=>{
 let count=0;
 const options={valid:()=>true,host,signal:new AbortController().signal};
 const gate={wait:async()=>{count++;return 'resume';}};
 assert.equal(await V.handoff({gate,options,refresh:async()=>wall}),null);assert.equal(count,4);
 assert.equal(await V.handoff({gate,options,refresh:async()=>({...listing,url:'https://other.example/'})}),null);
 assert.equal(await V.handoff({gate,options:{...options,signal:AbortSignal.abort()},refresh:()=>assert.fail()}),null);
 assert.equal(await V.handoff({gate,options,timeout:0,refresh:()=>assert.fail()}),null);
});
test('Local address and insecure embedded transport restrictions apply to browser destinations',()=>{
 for(const v of ['https://[fc00::21]/','http://[fe80::1]/','http://[::ffff:127.0.0.1]/','http://127.1','http://100.64.0.1','https://router.local./','http://localhost./','http://192.168.0.1/','https://name@example.com','http://0x7f000001','file:///private'])assert.throws(()=>B.assertPublic(v),undefined,v);
 for(const v of ['https://example.org','https://[2606:4700:4700::1111]/','https://8.8.8.8'])assert.doesNotThrow(()=>B.assertPublic(v));
 assert.throws(()=>B.transport({resourceType:'script',referrer:url,url:'http://example.org/main.js'}));
 assert.throws(()=>B.transport({resourceType:'webSocket',initiatorOrigin:url,url:'ws://example.org'}));
 B.transport({resourceType:'script',referrer:url,url:'https://example.org/main.js'});
});
test('Archive retrieval preserves literal offsets, supports reordered keywords and never mixes chats',()=>{
 const items=[{id:'old',role:'user',text:'general rules '.repeat(110)+'Galata ferry berth 17'},...Array.from({length:300},(_,i)=>({id:i,text:'other unrelated ferry details'}))];
 const [match]=R.archiveSearch(items,'berth 17');
 assert.equal(match.id,'old');assert.ok(match.excerpt.includes('berth 17'));assert.equal(items[0].text.slice(match.offset,match.offset+match.excerpt.length),match.excerpt);
 assert.equal(R.archiveSearch(items,'berth Galata')[0].id,'old');
 assert.equal(R.archiveSearch(items.slice(1),'berth Galata').length,0);
 assert.equal(R.rank([{text:'İstanbul'}],'istanbul').length,1);
 assert.deepEqual(R.rank(items,'the and'),[]);
});
test('Asset-specific evidence retains relevant records and preserves the original index order',()=>{
 const f=[{title:'Boat',quote:'Ferry port'},{title:'Architecture',quote:'Galata Tower'}];
 assert.deepEqual(R.relevantFacts(f,'galata_tower'),[f[1]]);
 assert.deepEqual(R.relevantFacts(f,'Unrelated'),f);
});
test('Large observations are archived once before shortening, preserve valid JSON and do not hide a failed save',async()=>{
 const raw=JSON.stringify({text:'City '.repeat(8000),links:[{number:7,href:url}]});
 let archived;
 const a=await F.observation('read_page',raw,async v=>{archived=v;});
 assert.equal(archived[0].content,raw);assert.ok(a.length<=10500);assert.equal(JSON.parse(a).links[0].number,7);assert.match(a,/archive/);
 const b=await F.observation('read_page',raw,async()=>{throw Error('closed')});assert.doesNotMatch(b,/archive/);
 assert.equal(await F.observation('read_page','small',()=>assert.fail()),'small');
 assert.equal((await F.observation('other',raw,()=>assert.fail())).length,18000);
});
test('Long chat keeps its prefix when capacity permits, honors correlated measurements and invalidates on edits',async()=>{
 const flow=F.createBudget();
 const messages=[{role:'system',content:'Keep this.'},...Array.from({length:11},()=>({role:'user',content:'x'.repeat(9100)}))];
 const req={messages,currentRequest:messages.at(-1),options:{tools:[],modelContext:131072,outputTokens:8192},signal:new AbortController().signal,
  planWebTrim:()=>[],compactMessages:()=>false};
 const snapshot=JSON.stringify(messages);assert.equal(await flow.prepare(req),8192);assert.equal(JSON.stringify(messages),snapshot);
 flow.accept({prompt_tokens:126000,cached_tokens:120000});
 assert.equal(await flow.prepare(req),5072);messages[0].content='Edited';assert.equal(await flow.prepare(req),8192);
});
test('Istanbul requirements remain distinct, including camera tour plurals, weather, route and vendor evidence',()=>{
 const brief='Cats and seagulls, changing weather, reflections, cinematic camera tours, trams, street vendors and ferries.';
 const p={plan:{assets:[{id:'cat',category:'animal'},{id:'ship',category:'boat'}]}};
 const rows=C.rows(C.compile(brief),p);
 assert.equal(rows.filter(r=>r.state==='seen').length,1);
 const gaps=C.unconfirmed(brief,p).join(' ');
 for(const name of ['Seagulls','Changing weather','Trams','Street vendors','Reflections','Custom camera sequence','Ferries'])assert.ok(gaps.includes(name),name);
 assert.doesNotMatch(gaps,/Road layout/);
 const prior=C.compile(brief);const next=C.compile('Remove cats. Add trees.',prior);
 assert.ok(!next.includes('cat')&&next.includes('tree')&&next.includes('gull'));
 assert.deepEqual(C.compile('without weather and no seasons'),[]);
 assert.deepEqual(C.compile('View',['bad','untrusted','cat']),['cat']);
});
test('Reject loss of existing routes, subjects or instances. Explicit user changes win.',()=>{
 const a={category:'boat',id:'ferry',poses:[[0,0,0]],route:[[0,0],[5,0]]};
 const b={category:'animal',id:'cat',poses:[[0,0,0],[1,1,1]]};
 const before={assets:[a,b]},next={assets:[{...a,route:[]},{...b,poses:[b.poses[0]]}]};
 assert.deepEqual(C.lost(before,next),['ferry route','cat placements']);
 assert.deepEqual(C.lost(before,{assets:[a]},'Remove the cat.'),[]);
 assert.deepEqual(C.lost(before,{assets:[a]},'Remove the cat.',true),['cat subject']);
});
test('A nicer but incomplete revision cannot displace the prior export',()=>{
 const first={issues:['ferry off center'],missing:[],reviewed:4};
 assert.equal(C.compare(first,{issues:[],missing:['cat missing'],reviewed:3}).keep,0);
 assert.equal(C.compare(first,{issues:['bridge offset'],missing:[],reviewed:4}).keep,0);
 assert.equal(C.compare(first,{issues:[],missing:[],reviewed:4}).outcome,'improved');
 assert.equal(C.compare(first,first).outcome,'unchanged');
});
test('Intervention guidance uses bounded outcomes, once per completed task and only with learning on',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-110-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const db=await new ChatStore(dir).load(),id=db.data.activeId;
 const entry={kind:'scene',stage:'incomplete',lines:[]};
 for(const yes of [false,true,true]){
  await db.startTask(id,'Test scene');
  for(let i=0;i<2;i++)await db.saveOversight(id,entry,{outcome:'regressed'},yes);
  await db.finishTask(id,'incomplete');
 }
 const reload=await new ChatStore(dir).load(),row=(await reload.get(id)).reviewLessons;
 assert.equal(D.tally(row,'scene').regressed,2);
 assert.match(D.hint(row,'scene'),/smallest/);assert.equal(D.hint(row,'research'),'');
 assert.equal(D.compare(['source'],['different']),'regressed');assert.equal(D.compare(['source'],[]),'improved');
 const temp={};for(let i=0;i<100;i++)D.record(temp,'scene','improved');assert.ok(temp.reviewLessons.outcomes.scene.improved<=24);
});

test('A missing seagull gets one additive design without replacing the cat or inventing geometry',async()=>{
 const O=require('./studio/originals.cjs'),composer=require('./studio/composer.cjs');
 const spec={category:'animal',design:'Detailed cat',poses:[[0,0,0]],id:'cat'};
 const scene=O.manifest({assets:[spec]});
 const keys=C.compile('cats and seagulls');
 const run=items=>composer.completeInventory(scene,keys,{log(){},stop(){},brief:'Cats and seagulls',ask:async(sys,message)=>{
  const input=JSON.parse(message);assert.deepEqual(input.missing,['Seagulls']);return JSON.stringify({assets:items});
 }});
 const bird={...spec,id:'seagull',design:'A gull in flight'};
 const final=await run([bird]);assert.deepEqual(final.assets[0],scene.assets[0]);assert.equal(final.assets[1].id,'seagull');
 for(const changed of [[spec],[{...bird,parts:[{}]}],[bird,spec],[{...bird,id:'bad/path'}],[{...bird,id:'dog'}]])
  assert.equal(await run(changed),scene);
 assert.equal(await composer.completeInventory(scene,['cat'],{ask:()=>assert.fail()}),scene);
});
test('Real review checks actually feed learning with the observed before and after result',()=>{
 const r=require('../defender-review').create('Give me exactly three bullet points.');
 assert.ok(r.review('One').retry);assert.equal(r.review('- One\n- Two\n- Three').gaps.length,0);
 const e=r.end('completed');assert.equal(e.lesson.outcome,'improved');assert.equal(e.summary.trace.length,2);
 const p=require('../defender-review').create('Give me exactly three bullet points.');
 p.review('One');p.review('Two');assert.equal(p.end('incomplete').lesson.outcome,undefined);
});
test('The active Studio chat selects the earlier export when the revision introduces a new issue',async t=>{
 const studio=require('./studio/chat.cjs'),{RunControl}=require('../run-control');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-revision-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 let pass=0,version,keys;
 const reply=await studio.execute({brief:'A cat and a tree in Blender with weather',mode:'build',originals:true,web:false},{
   chatId:'fixture',control:new RunControl(),log(){},documents:dir,attached:[],scrub:s=>s,preview(){},check(){},direction(){},
   hasBlender:()=>true,port:()=>({route:{model:'test'}}),requirements:r=>keys=r.map(s=>s.key),
   ask:async(sys,msg)=>{
    if(sys.includes('scene director'))return JSON.stringify({assets:[{id:'cat',category:'animal',poses:[[0,0,0]],design:'Cat'},{id:'tree',category:'plant',poses:[[3,0,0]],design:'Tree'}]});
    if(sys.includes('3D artist')){
     if(sys.includes('REVISION.'))return JSON.stringify({edits:[{index:0,set:{size:[1.4,1,1]}}]});
     return JSON.stringify({parts:[{shape:'box',size:[JSON.parse(msg).subject.id==='cat'?1:2,1,1],at:[0,.5,0],color:'#888888'}]});
    }
    const id=JSON.parse(msg).checks[0].id;
    return JSON.stringify({reviews:[{id,observed:'solid on the ground',another:false,defect:(pass===1&&id==='cat'||pass===2&&id==='tree')?'offset':''}]});
   },
   createHost(d,sig,log,ready){return {closeView(){},record(){},async build(plan,n){
    pass=n;version=path.join(d,'v'+n);await fs.mkdir(version);
    await fs.writeFile(path.join(version,'plan.json'),JSON.stringify(plan));await fs.writeFile(path.join(version,'index.html'),'test');
    ready(version,plan,n);return {checks:plan.assets.map(a=>({id:a.id,bottom:0})),count:2};
   },async frame(i,a,id,n){return {image:id+'-'+a+'-'+pass,contrast:90};}}}
 });
 assert.equal(pass,2);assert.equal(reply.build.version,'v1');assert.equal(reply.decision.outcome,'regressed');
 assert.equal(reply.complete,false);assert.match(reply.answer,/Kept the first export/);
 assert.deepEqual(reply.build.requirements,keys);assert.match(reply.answer,/Changing weather/);
});
test('Bounded challenge review honors origin, date, held tab and cancellation',async()=>{
 const options={host,signal:new AbortController().signal,valid:()=>true};
 const gate={wait:async()=> 'resume'};
 const after=await V.handoff({gate,options,refresh:async()=>({...listing,url:'http://events.example'})});assert.equal(after,null);
 let valid=true;
 assert.equal(await V.handoff({gate,options:{...options,valid:()=>valid},refresh:async()=>{valid=false;return listing}}),null);
});
test('Part count limits reach the artist. A wrong large design gets a single corrected attempt before export.',async()=>{
 const {partBudget}=require('./studio/composer.cjs');
 const brief='Build a 3D moving Istanbul ferry in Blender. Use 12 to 18 carefully placed parts.';
 assert.deepEqual(partBudget(brief,1),{min:12,max:18});
 assert.equal(partBudget(brief,2),null);assert.equal(partBudget('Use a mast 25 meters tall',1),null);
 assert.deepEqual(partBudget('Use exactly 4 parts per asset',2),{min:4,max:4});
 const E=require('./studio/engine.cjs');
 const signal=new AbortController().signal;let count=0;
 const done=Error('verified');
 await assert.rejects(E.run({mode:'build',originals:true,brief,refs:[],web:false,model:'test',direct:true,requirements:C.compile(brief)},{
  signal,log(){},ask:async(sys,msg)=>{
   if(sys.includes('scene director'))return JSON.stringify({assets:[{id:'ferry',category:'boat',poses:[[0,0,0]],route:[[0,0],[1,0]],design:'Boat'}]});
   count++;assert.match(sys,/12 to 18 parts/);assert.match(msg,/carefully placed/);
   if(count===2)assert.match(msg,/Proposed 51 parts/);
   return JSON.stringify({parts:Array.from({length:count===1?51:16},(_,i)=>({shape:'box',size:[1,1,1],at:[i,.5,0],color:'#876543'}))});
  },async build(p){assert.equal(count,2);assert.equal(p.assets[0].parts.length,16);throw done;}
 }),e=>e===done);
});
test('Desktop verification handoff re-reads on request and rejects origin changes before reading',async()=>{
 const src=await fs.readFile(path.join(__dirname,'../main.js'),'utf8');
 const code=src.slice(src.indexOf('async function handleVerificationWall('),src.indexOf('const blockedVerifications='));
 let currentUrl=url,prompt,reads=0;
 const wc={getURL:()=>currentUrl,isDestroyed:()=>false},view={webContents:wc};
 const a=new AbortController(),ctrl={hasPending:()=>false};
 const scope={view,normalView:view,siteGate:{allowed:()=>true,inScope:()=>true,authDenied:()=>false},event:()=>{},visualSnapshot:null,pendingPageImage:null,
    hostFromPageUrl:x=>new URL(x).hostname,verificationAccess:{candidate:()=>null},controller:a,control:ctrl,verificationWall:V.verificationWall,
    handoff:V.handoff,humanCheck:new V.HumanCheck(e=>{prompt=e;},2000)};
 const run=Function(...Object.keys(scope),code+'\nreturn handleVerificationWall;')(...Object.values(scope));
 const read=async()=>{reads++;return JSON.stringify(listing)};
 const observed=V.verificationWall('read_page',{url,text:'Verify you are human.'});
 const task=run(observed,read,a,ctrl);
 assert.equal(reads,0);assert.ok(prompt);scope.humanCheck.choose({id:prompt.id,action:'resume'});
 assert.equal((await task).human_check,'rechecked');assert.equal(reads,1);
 const changed=run(observed,read,a,ctrl);currentUrl='http://events.example/';
 assert.throws(()=>scope.humanCheck.choose({id:prompt.id,action:'resume'}));
 scope.humanCheck.choose({id:prompt.id,action:'pause'});assert.equal(await changed,null);assert.equal(reads,1);
});
test('Desktop chat keeps general oversight without launching a Blender job',async()=>{
 const src=await fs.readFile(path.join(__dirname,'../main.js'),'utf8');
 assert.doesNotMatch(src,/buildFromChat|blender-result|studio\/chat\.cjs|studio\/recovery\.cjs/);
 assert.match(src,/saveOversight:.*chats\.saveOversight/);
 assert.match(src,/experiment:emit=>ecology/);
});
test('Explicit path geometry is preserved even when the local model labels it beam',()=>{
 const O=require('./studio/originals.cjs');
 const shape={shape:'beam',color:'#6b6b6b',points:[[2,3,4,.04],[2,3,5,.04]]};
 const result=O.body({parts:[shape]});assert.equal(result.parts[0].shape,'sweep');
 assert.deepEqual(result.parts[0].points,shape.points);
 assert.throws(()=>O.body({parts:[{...shape,points:[[0,0,0]]}]}));
 assert.equal(O.body({parts:[{shape:'beam',color:'#666666'}]}).parts[0].shape,'beam');
});
test('Disconnected parts and a shallow support footprint are reported without changing the shape',()=>{
 const contact=require('./studio/contact.cjs');
 const shape={id:'boat',category:'boat',parts:[[0,.5,0,2,1,3],[0,2,0,2,1,17]].map(v=>({shape:'box',at:v.slice(0,3),size:v.slice(3),rot:[0,0,0]}))};
 const before=structuredClone(shape);
 const actual=contact.fit(shape,{});
 assert.match(actual.issues.join(' '),/disconnected parts/);assert.match(actual.issues.join(' '),/hull support/);
 assert.deepEqual(shape,before);
});
