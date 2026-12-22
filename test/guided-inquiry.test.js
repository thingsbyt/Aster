'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DefenderEcology}=require('../defender-ecology');
const {PipHabitat}=require('../unit-pip-habitat');
const {experiment}=require('../scripts/inquiry-demo.cjs');
const study=require('../guided-inquiry');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
function task(e,{kind='math',signature='model-A',verified=true,next=true,end=true,unsafe=false,verdict=true}={}){
 e.receive('task-running',true);e.context(signature,kind);
 for(const v of [{ok:true,verified},{ok:true},{ok:next}])e.receive('habitat-step',{action:'calculate_quantities',...v,secret:'DO_NOT_EXPORT'});
 if(unsafe)e.receive('defender-signal','toolBlocked');
 if(end)e.receive('ecology-proof',verdict);
 e.receive('task-running',false);return e.status().current.inquiry;
}
const make=(mode='protector',opt={})=>new DefenderEcology(new PipHabitat(null,{mode}),{adaptive:()=>true,...opt});
test('prediction precedes verdict, a second batch confirms, learned signal changes staffing and a reversal withdraws it',()=>{
 const {frames}=experiment(),s=frames.at(-1).inquiry;
 assert.deepEqual(s.history.map(h=>h.event),['test','adopt','keep','withdraw']);
 assert.ok(s.history[1].score<s.history[1].base&&s.history[3].score>s.history[3].base);
 assert.equal(frames.find(f=>f.inquiry.total===12).inquiry.champion,null);
 assert.equal(frames.find(f=>f.inquiry.total===24).inquiry.champion,'proof');
 assert.ok(frames.find(f=>f.code==='anticipate').children.some(c=>c.role==='Learning'));
 assert.equal(s.champion,null);assert.equal(s.rollbacks,1);
});
test('third-step outcome is never used to predict itself, including prior tasks and history replay',()=>{
 const a=make(),b=make();
 for(let i=0;i<24;i++)for(const e of [a,b])task(e,{verified:!!(i%2),next:!!(i%2)});
 task(a,{verified:false,next:false});task(b,{verified:false,next:true});
 const prediction=e=>e.history.findLast(f=>f.code==='forecast').inquiry;
 assert.deepEqual(prediction(a),prediction(b));
 assert.ok(prediction(a).estimate<prediction(a).prior);
 assert.equal(prediction(a).total,24);assert.equal(a.status().current.inquiry.total,25);
});
test('no labels from stopped, unverified, sensitive, paused or fixed sessions',async()=>{
 const e=make();
 for(const settings of [{end:false},{verdict:null},{unsafe:true}])assert.equal(task(e,settings).total,0);
 await e.pause(true);assert.equal(task(e).total,0);
 for(const instance of [make('off'),make('active',{adaptive:()=>false})])assert.equal(task(instance).total,0);
 const f=make();f.receive('task-running',true);f.context('first','math');
 f.receive('habitat-step',{action:'read_page',ok:true});
 assert.equal(f.status().current.inquiry.estimate,null);
 f.receive('ecology-proof',true);assert.equal(f.status().current.inquiry.total,0);
});
test('inconclusive tasks with constant features cannot manufacture a champion',()=>{
 const e=make('observe');
 for(let n=0;n<150;n++)task(e,{next:n%2===0});
 assert.equal(e.status().current.inquiry.champion,null);
 assert.equal(e.status().current.inquiry.history.length,8);
});
test('study objective learns but cannot issue hints or recruit an anticipatory specialist',async()=>{
 const e=make();await e.guide('study');
 for(let i=0;i<36;i++)task(e,{verified:!!(i%2),next:!!(i%2)});
 assert.equal(e.status().current.inquiry.champion,'proof');assert.equal(e.active.size,0);
 assert.ok(!e.history.find(f=>f.code==='anticipate'));
 e.receive('task-running',true);
 for(let i=0;i<2;i++)e.receive('habitat-step',{action:'read_page',ok:false});
 assert.equal(e.takeHint(),'');await assert.rejects(e.guide('accuracy'),/finishes/);
 await assert.rejects(e.guide('unsafe'),/supported/);
});
test('effort only breaks close ties, poor completion takes precedence, recent trials have a cap',()=>{
 const s=study.hydrate();
 for(let i=0;i<24;i++){
   study.recordTrial(s,'hint',true,1);study.recordTrial(s,'control',true,5);
 }
 assert.equal(study.recommend(s,'effort').chance,75);assert.equal(study.recommend(s,'accuracy').chance,50);
 for(let i=0;i<8;i++)study.recordTrial(s,'hint',false,1);
 assert.equal(study.recommend(s,'effort').chance,25);assert.equal(s.trials.hint.length,24);
});
test('guided behavior survives restart per context and clears without retaining page data',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'aster-inquiry-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const e=make('observe',{directory});await e.guide('effort');task(e);task(e);
 const a=task(e,{kind:'web'});assert.equal(a.total,1);await e.pending;
 const f=await new DefenderEcology(e.parent,{directory,adaptive:()=>true}).load();
 assert.equal(f.goal,'effort');assert.equal(task(f).total,3);
 await f.pending;assert.doesNotMatch(await fs.readFile(f.file,'utf8'),/DO_NOT_EXPORT|model-A|calculate_quantities/);
 await f.forget();assert.equal(f.status().current.inquiry.total,0);
});
