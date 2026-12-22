'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('../arena-association'),C=require('../arena-coordination'),P=require('../training-plan');
const {Growth,validSnapshot}=require('../arena-study');
const {station}=require('../scripts/measure-center.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const key=(...v)=>A.signature('',[...v,...Array(384-v.length).fill(0)]);
const a=key(1,0),b=key(0,1),c=key(.94,.15);
const example=(truth,k)=>({truth,key:k});
const query=(k,truth=1)=>({truth,ids:[0,1],key:k,features:[C.labels.map(()=>1),C.labels.map(()=>0)],masks:[],base:{results:['A','B']}});
test('new example changes a different query in both grading and the live reader, unrelated or ambiguous cases abstain',()=>{
 const learned=A.fit([example(1,a)],[example(0,b)]);
 const r=A.reader([learned]);
 const x=query(c);
 assert.equal(C.grade(C.single[0],x),2);
 assert.equal(C.grade(C.single[0],r.adapt(x)),1);
 assert.deepEqual(C.apply(C.single[0],r.adapt(x)).results,['B','A']);
 assert.deepEqual(C.apply(C.single[0],r.adapt(query(b))).results,['A','B']);
 assert.deepEqual(C.apply(C.single[0],r.adapt({...x,competition:1})).results,['A','B']);
 assert.equal(A.reader([learned,{...learned,topic:0}]).adapt(x),x);
 assert.equal(A.reader([]).adapt(x),x);
 assert.equal(A.fit([example(1,a)],[example(1,b)]),null);
});
test('unseen queries are vetoes only and an older win cannot be silently reassigned',()=>{
 const entry={...A.fit([example(1,a)],[example(0,b)]),guards:[{key:b,rank:1,goal:1,competition:0}]};
 const prior=[entry];
 assert.ok(A.valid(prior,2));
 const x=query(b);
 assert.equal(A.reader(prior).adapt(x),x);
 const conflict=A.fit([example(0,b)],[example(1,a)]);
 assert.equal(A.reader([entry,conflict]).protects(prior),false);
 assert.equal(A.reader(prior).protects(prior),true);
 for(const bad of [{topic:-1},{guards:[{}]},{examples:[{key:a,cut:-1}]},{examples:[{key:'bad',cut:0}]}])
  assert.equal(A.valid([{...entry,...bad}],2),false);
 assert.equal(A.valid(Array(A.capacity+1).fill(entry),2),false);
});
test('a supported lower result enters the ranking once, and the reader never fabricates a result',()=>{
 const r=A.reader([A.fit([example(3,a)],[example(0,b)])]);
 const x={...query(c,3),order:[0,1,2,3],base:{results:['A','B','C','D']}};
 assert.equal(C.grade(C.single[0],r.adapt(x)),1);
 assert.deepEqual(C.apply(C.single[0],r.adapt(x)).results,['D','A','B','C']);
 assert.deepEqual(C.apply(C.single[0],r.adapt({...x,order:[0,1,2]})).results,x.base.results);
});
test('a pending comparison cannot be replaced by a related handbook lesson, ties rotate, manual pins win',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-rotation-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const {s,g,c}=await station({folder});
 await c.command('now','handbook');
 await c.command('now','passages');
 const topic=require('../defender-school').skills.at(-1);
 await s.lab.notice(s.lab.start(s.key(),topic),{topic,why:'miss',failed:true});
 const id='pair/'+topic;
 const stale=c.rows().find(x=>x.id.startsWith('mentor/')).id;
 const row=(id,status,before=1,after=1)=>({id,status,automatic:true,checks:[{before,after,total:1}]});
 const history=[row(stale,'held')];
 const options=()=>P.automaticChoices(c.rows(),history,c.cfg.shortlist);
 assert.equal(c.rows()[0].id,id);
 assert.deepEqual(options().map(x=>x.id),[id]);
 assert.throws(()=>P.validateProposal(JSON.stringify({version:1,reason:'gap',lesson:stale}),options()));
 history.push(row(id,'tested'));
 assert.ok(options().length&&options().every(x=>x.id!==id&&x.id!==stale));
 history.push(row(stale,'held',0,0));
 assert.equal(options()[0].id,id);
 await c.command('pin',stale);
 assert.equal(c.rows()[0].id,stale);
 assert.ok(validSnapshot(g.state));
});
test('numeric reader survives reload, respects observation mode, retirement and reset',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-association-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 let act=true;
 const make=()=>new Growth({folder,act:()=>act,encoderFactory:()=>null});
 const g=make();await g.train();
 const q='find the articles that match my subscription';
 const base=await require('../knowledge-search').retrieve(g.ctx.rows,{query:q,limit:g.ctx.rows.length});
 const x=await C.measure(g.ctx,q,null,null,base);
 const initial=C.apply(g.state.program,x).results[0].id;
 const target=x.ids.find(i=>g.ctx.rows[i].id!==initial);
 assert.ok(Number.isInteger(target));
 const entry={...A.fit([example(target,x.key)],[example(-1,b)]),guards:[]};
 const data={...g.state,associations:[entry]};
 assert.ok(validSnapshot(data));
 assert.equal(validSnapshot({...data,associations:[{...entry,topic:500}]}),false);
 await g.save(data,g.epoch);
 assert.ok(!(await fs.readFile(g.file,'utf8')).includes(q));
 const reloaded=await make().load();
 assert.deepEqual(reloaded.state.associations,data.associations);
 if(reloaded.active()){
  assert.equal((await reloaded.rerank(q,base)).results[0].id,g.ctx.rows[target].id);
 }
 act=false;assert.equal(await reloaded.rerank(q,base),base);act=true;
 await reloaded.retire();assert.equal(await reloaded.rerank(q,base),base);
 await reloaded.clear();assert.equal((await make().load()).state,null);
});
test('the regression deck covers the complete handbook, with no exact overlap with training or reference cases',()=>{
 const pages=require('../aster-handbook').sections.map(p=>p.id).sort();
 const audit=require('../arena-coverage.json');
 assert.deepEqual(audit.map(p=>p.id).sort(),pages);
 const phrases=require('../arena-course.json').flatMap(p=>p.questions.concat(p.examples));
 for(const row of audit){assert.equal(row.questions.length,4);phrases.push(...row.questions);}
 assert.equal(new Set(phrases.map(q=>q.toLowerCase().trim())).size,phrases.length);
});

test('desktop loads each game engine exactly once before the playground mounts',async()=>{
 const s=await fs.readFile(path.resolve(__dirname,'../index.html'),'utf8');
 const scripts=Array.from(s.matchAll(/<script src="([^"]+)"><\/script>/g),r=>r[1]);
 const lab=scripts.indexOf('pip-lab.js');
 for(const file of ['pip-motor.js','pip-relations.js','pip-shop.js','pip-maze.js']){
  assert.equal(scripts.filter(x=>x===file).length,1);
  assert.ok(scripts.indexOf(file)<lab);
 }
 assert.doesNotMatch(s,/<script src="[^"]+",/);
});

test('even without a queued failure a stalled idle help lesson switches to a host-scored skill when available',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-switch-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const {c,s}=await station({folder});
 await c.command('now','handbook');
 await c.command('now','passages');
 const stale=c.rows()[0];
 assert.ok(stale.id.startsWith('mentor/'));
 c.d.history.push({...stale,automatic:true,status:'held',checks:[{before:0,after:0,total:3}]});
 assert.deepEqual(s.lab.education(s.key()).queue,[]);
 const choices=P.automaticChoices(c.rows(),c.d.history,c.cfg.shortlist);
 assert.ok(choices.length&&choices.every(x=>x.id.startsWith('pair/')&&x.reason==='explore'&&Number.isFinite(x.score)));
 c.live={id:stale.id,questions:{practice:['shown'],check:['secret']}};
 assert.deepEqual(c.snapshot().live.questions,{practice:['shown']});
});
