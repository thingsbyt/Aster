'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../arena-coordination'),M=require('../arena-mentor');
const {Growth,decide,sections,validate,validSnapshot}=require('../arena-study');
const {Station}=require('../genesis-control'),{Genesis}=require('../genesis-lab');
const book=require('../aster-handbook'),course=require('../arena-course.json');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const src=require('./arena-growth-recording.json');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function samples(n=120){
 return Array.from({length:n},(_,i)=>{
  const k=i%3;
  return {batch:i%2,truth:0,ids:[1,0],masks:[k],features:[C.labels.map((_,j)=>+(j!==k)),C.labels.map((_,j)=>+(j===k))]};
 });
}
test('disjoint topic split, separate examples, unseen questions and full article coverage',()=>{
 validate(course);
 const {build,blind}=sections();
 assert.equal(build.length+blind.length,book.sections.length);
 assert.ok(!build.some(r=>blind.some(t=>t.id===r.id)));
 const norm=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const train=new Set(course.flatMap(x=>x.questions.concat(x.examples).map(norm)));
 const test=require('./arena-unseen.json').flatMap(x=>x.questions.map(norm));
 assert.equal(new Set(test).size,172);assert.ok(test.every(q=>!train.has(q)));
 assert.throws(()=>validate(course.slice(1)));
});
test('evolves a controller over controllers when distinct readers have complementary strengths',()=>{
 const train=samples(),blind=samples(57),p=C.evolve(train),d=decide(p,blind);
 assert.equal(C.depth(p.tree),2);assert.ok(C.nodes(p.tree)<=15&&C.valid(p.tree));
 assert.equal(d.chosen.first,57);assert.equal(d.accepted,true);
 assert.ok(d.chosen.first>d.fixed.first);assert.equal(d.depth,2);
 const reverse=blind.map(x=>({...x,masks:[(x.masks[0]+1)%3]}));
 const drift=decide(p,reverse);assert.equal(drift.depth,0);assert.equal(drift.accepted,false);
 const flat=C.evolve(train.map(x=>({...x,masks:[1]})));
 assert.equal(C.depth(flat.tree),0);
});
test('score improvement on one batch cannot hide a decline on another',()=>{
 const vals=samples(36).filter(x=>x.masks[0]<2);
 const validation=vals.map((x,i)=>({...x,batch:x.masks[0]})).filter((x,i)=>x.batch||i<10);
 assert.ok(C.stats(C.single[1],validation).first>C.stats(C.single[0],validation).first);
 const d=decide({fixed:C.single[1],tree:C.single[1]},validation);
 assert.equal(d.accepted,false);assert.equal(d.stable,false);
 assert.ok(!C.valid({w:[Infinity]}));assert.ok(!C.valid({split:-1,cut:0}));
});
test('no change without an executed practice and no reading from an incompatible encoder',async()=>{
 const g=new Growth({enabled:()=>false}),base={vectorCount:1,results:[1,2]};
 assert.equal(await g.rerank('x',base),base);await assert.rejects(g.train());
 assert.equal(g.state,null);assert.equal(g.snapshot().active,false);
});
test('cancellation abandons a partial practice run and grants no credit',async()=>{
 const g=new Growth({encoderFactory:()=>null,notify:v=>{if(v.phase?.done>0)g.stop();}});
 await assert.rejects(g.train());assert.equal(g.current,null);assert.equal(g.state,null);
 assert.equal(g.snapshot().phase,null);
});
test('only public observation fields can reach a lesson, with exploration and optional direction',()=>{
 const note={pass:false,family:'not-public',tools:['draft_preview','private text'],miss:'unknown private',prompt:'private'};
 const clean=M.channel(note);assert.deepEqual(clean.tools,['draft preview']);assert.ok(!JSON.stringify(clean).includes('private'));
 const g={state:{lessons:[]}};
 assert.equal(M.choose(g,[note],null,()=>0).source,'Experience');
 g.state.lessons=Array.from({length:4},()=>({source:'Experience',id:'build'}));
 assert.equal(M.choose(g,[note],null,()=>0).source,'Exploration');
 assert.equal(M.choose(g,[note],'feeds').page.id,'feeds');
 assert.throws(()=>M.choose(g,[note],'constructor'));
});
test('reject malformed, repeated, unsafe and pre-existing lessons',()=>{
 const qs=Array.from({length:6},(_,i)=>'Can I compare example number '+i+' with another one?');
 const parse=values=>M.parse(JSON.stringify(values),book.sections[0],x=>!x.includes('hidden'));
 assert.deepEqual(parse(qs),qs);
 for(const bad of [qs[1],'<script>run</script>','hidden in a question',course[0].questions[0],'https://example.com/test',null])assert.throws(()=>parse([bad,...qs.slice(1)]));
 assert.throws(()=>parse(qs.slice(2)));
});
test('automatic study checks model idleness and spends one attempt per new experience',async()=>{
 let now=Date.now(),busy=false,free=false;
 const policy=()=>({learn:true}),lab=new Genesis({policy});
 const port={route:{endpoint:'http://127.0.0.1:8081/v1',pref:{}}};
 const s=new Station({lab,port,policy,key:()=>'test',focus:()=>null,busy:()=>busy,event(){}});
 const school=s.teach({clock:()=>now,probe:async()=>({free,slots:2})});
 s.screenAdvice=()=>true;
 const g=new Growth({});M.attach(s,g);g.state={lessons:Array(12).fill({source:'Exploration'})};
 g.record({action:'private operation',ok:false});assert.equal(g.request(),false);
 g.record({action:'read_page',ok:false});assert.equal(g.request(),true);
 let count=0;port.fetch=async()=>{count++;throw Error('No model');};
 await school.tick();assert.equal(count,0);
 now+=130000;await school.tick();assert.equal(count,0);
 now+=180000;free=true;busy=true;await school.tick();assert.equal(count,0);
 busy=false;await school.tick();assert.equal(count,1);assert.equal(s.current,null);
 assert.equal(school.info().spent,1);assert.equal(g.state.lessons.length,12);
 port.route={...port.route,endpoint:'https://example.org/v1'};assert.equal(g.canTeach(),false);
 await assert.rejects(g.manual());await tick();
});
test('saved numeric state reloads, checks integrity, retains misses and honors retirement',async()=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-study-test-'));
 try{
  const g=new Growth({folder,encoderFactory:()=>null});await g.train();
  assert.ok(validSnapshot(g.state));
  const restored=await new Growth({folder}).load();
  assert.deepEqual(restored.state,g.state);
  const raw=await fs.readFile(g.file,'utf8');assert.ok(!raw.includes(course[0].examples[0]));
  await assert.rejects(restored.review(false));await assert.rejects(restored.train());
  await restored.retire();assert.equal((await new Growth({folder}).load()).active(),false);
  await fs.writeFile(g.file,raw.replace('version','broken'));assert.equal((await new Growth({folder}).load()).state,null);
  await restored.clear();assert.equal(restored.state,null);await assert.rejects(fs.stat(g.file));
 }finally{await fs.rm(folder,{force:true,recursive:true});}
});
test('user feedback is single-use and repeated losses disable intervention',async()=>{
 const g=new Growth({});g.state={sum:{accepted:true},misses:0,treeProgram:C.single[0],lessons:[]};
 for(let i=0;i<2;i++){
  assert.equal(g.active(),true);g.feedback=true;await g.review(false);await assert.rejects(g.review(false));
 }
 assert.equal(g.state.misses,2);assert.equal(g.active(),false);
});
test('every recorded win and loss recomputes from the 172 independently measured first choices',()=>{
 const {proof:p,series}=src;
 assert.equal(p.cases.length,p.n);
 const tally=f=>p.cases.filter(f).length;
 assert.equal(tally(([,id,a,b])=>a!==id&&b===id),p.wins);
 assert.equal(tally(([,id,a,b])=>a===id&&b!==id),p.losses);
 assert.equal(tally(([,id,,b])=>b===id),p.scores.live.first);
 assert.equal(tally(([,id],i)=>p.initialFirst[i]===id),p.initial.first);
 assert.equal(p.restored,p.n);assert.equal(series.length,5);
 assert.ok(p.cases.every(([,id,a,b])=>[id,a,b].every(k=>Object.hasOwn(book.byId,k))));
 const old=require('./arena-rejected.json').evaluation;
 assert.ok(old.all.scores.live.first<old.all.scores.base.first);
});

test('patch-only setup version changes preserve the same learned handbook, real content changes invalidate it',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'patch-deck-'));
 t.after(()=>fs.rm(folder,{force:true,recursive:true}));
 const open=()=>new Growth({folder,encoderFactory:()=>null}).load();
 const g=await open();await g.train();
 const oldBook=JSON.parse(JSON.stringify(C.records(book)).replaceAll(book.version,book.version.replace(/\.\d+$/,'.0')));
 const restore=async()=>{
  const data={...g.state,version:C.hash([3,oldBook,course])};
  await fs.writeFile(g.file,JSON.stringify({data,digest:C.hash(data)}));
  return (await open()).state;
 };
 assert.deepEqual((await restore()).program,g.state.program);
 oldBook[0].content+=' Topic changed.';
 assert.equal(await restore(),null);
});
