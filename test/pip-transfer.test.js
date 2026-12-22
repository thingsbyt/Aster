'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const M=require('../pip-maze'),R=require('../pip-relations'),P=require('../pip-motor'),S=require('../pip-shop');
const L=require('../pip-lesson'),{Trial,infer}=require('../pip-transfer'),{World}=require('../pip-world');
const {station}=require('../scripts/measure-center.cjs');
test('two bodies discover an effective condition, replay after JSON and fail the counterfactuals',()=>{
 for(const i of [1211,5591,34501,192,33]){
  const host=R.environment(i),first=R.finish(new R.Session(host,i));
  assert.ok(first.done&&first.evidence.required);
  assert.equal(first.evidence.s,first.evidence.alone);
  assert.equal(first.evidence.s,first.evidence.relocated);
  assert.equal(first.evidence.others[0],host.site);
  const warm=R.finish(new R.Session(host,i,JSON.parse(JSON.stringify(first.brain.snapshot()))));
  assert.ok(warm.done&&warm.moves<first.moves);
  const alone=R.finish(new R.Session(R.environment(i,false),i));assert.ok(!alone.done&&alone.stuck);
 }
});
test('learner observations and proposed actions are invariant to arbitrary renaming',()=>{
 const host=R.environment(42789),a=new R.Learner(host.actions,123),b=new R.Learner(['x','y','z','o','e'],123);
 const rep=v=>({pos:v.pos.map(k=>'unfamiliar'+(9001-host.point(k))),on:v.on});
 let state=host.initial;
 for(let j=0;j<800;j++){
  const x=a.choose(state),y=b.choose(rep(state));assert.equal(x.i,y.i);assert.equal(a.actions.indexOf(x.a),b.actions.indexOf(y.a));
  const next=host.apply(state,x.i,x.a),ok=next.pos.includes(host.goal);
  a.observe(state,x.i,x.a,next,ok);b.observe(rep(state),y.i,y.a,rep(next),ok);
  if(ok)return;
  state=next;
 }
 assert.fail('Did not solve');
});
test('consensus forecasts must survive independent checks and retire on contradiction',()=>{
 const host=M.build(387),draw=L.rng(289),{w}=M.complete(host,null,draw),target=M.disguise(host,draw);
 const sample=L.collect(target,draw,73).w;
 assert.equal(infer([w],sample,{budget:1}).reason,'search limit');
 const t=new Trial([w],sample,draw);assert.equal(t.state,'checking');assert.equal(t.extra,null);
 const wrong=new Trial([w],sample,draw);
 const [s,a,p]=wrong.challenge[0];wrong.record(s,a,p==='wrong'?'other':'wrong');assert.equal(wrong.state,'rejected');assert.equal(wrong.extra,null);
 for(const [s,a] of t.challenge)t.record(s,a,target.read(s,a));
 assert.equal(t.state,'active');assert.equal(t.known.edges.size,sample.edges.size+4);
 t.record(s,a,'wrong');assert.equal(t.state,'withdrawn');assert.equal(t.extra,null);assert.equal(t.known.predict(s,a),'wrong');
});
test('unrelated controls, empty archive and evidence shortage cause abstention',()=>{
 const w=new World('empty',['t','u']);w.observe('red','t','blue');
 assert.equal(new Trial([],w,L.rng(10)).state,'abstained');
 const host=M.build(8421),wrong=M.challenge(8421,null,[],true);
 assert.notEqual(wrong.report.status,'active');
 const team=M.solve(new M.Team(host,918));assert.ok(team.done);assert.equal(team.duplicates,0);
});
test('pointer recovers without using its host matrix or clicking outside a target',()=>{
 const host=P.desk(98213),trial=new P.Task(host);
 while(!host.done&&!trial.failed){if(trial.moves===12)host.swap();trial.step()}
 assert.equal(host.errors,0);assert.ok(host.done&&trial.motor.withdrawals>0);
 const motor=new P.Motor();for(let i=0;i<4;i++)motor.observe(motor.command([10,0]),[0,0]);assert.ok(motor.blocked);
});
test('shopping exam uses frozen decisions and cannot write answers into training data',()=>{
 const x=new S.Study(919199);while(!x.review)x.step();const saved=x.snapshot();
 assert.equal(x.actions,120);
 const copy=new S.Choices(saved.rows);
 const a=S.exam(21212,copy,saved.positions,100);
 assert.deepEqual(copy.snapshot(),saved.rows);
 assert.ok(a.scores[2]>a.scores[0]&&a.scores[2]>a.scores[1]);
 for(const item of a.samples)assert.equal(item.success[2],item.clicks.every((i,j)=>item.page.test(j,i)));
 const reversed=new S.Choices();
 for(let i=0;i<30;i++){reversed.observe('n',[i],i<12)}
 assert.equal(reversed.select('n',[[22],[1]],[0,1]),1);
});
test('saved maze reopens in Aster, exporter is standalone, clearing removes receipt',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-lab-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const {c}=await station({folder});
 await assert.rejects(c.command('maze',{seed:1,score:1}));await assert.rejects(c.command('maze',-1));
 const {maze}=await c.command('maze',192);assert.ok(maze.verified);
 const b=await station({folder});assert.deepEqual(b.c.d.maze,maze);
 const zip=await require('jszip').loadAsync(await require('../pip-capsule').bundle({},null,[],maze));
 const ctx=require('node:vm').createContext({});
 for(const name of ['pip-world','pip-transfer','pip-lesson','pip-maze','pip-relations','pip-motor','pip-shop'])require('node:vm').runInContext(await zip.file(name+'.js').async('string'),ctx);
 const d=JSON.parse(await zip.file('maze.json').async('string')),core=ctx.PipRelations;
 assert.equal(core.finish(new core.Session(core.environment(d.seed),d.seed^0xf45a,d.memory)).moves,maze.warm);
 await b.c.clear();assert.equal(b.c.snapshot().maze,null);
});
