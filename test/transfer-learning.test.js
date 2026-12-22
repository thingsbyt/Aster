'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {readLearning,writeLearning,validateLearning}=require('../transfer-learning');
const {PipHabitat}=require('../unit-pip-habitat');
const {Companion}=require('../defender-companion');
const {DefenderEcology}=require('../defender-ecology');
const {Genesis}=require('../genesis-lab');
const {StrategyLab}=require('../strategy-lab');
const {UnitAdapter}=require('../unit-adapter');
const {TeamLearner}=require('../pip-team');
const {OutcomeLearner}=require('../pip-outcomes');
const {RecoveryMemory}=require('../unit-recovery-memory');
const {station}=require('../scripts/measure-center.cjs');
const {hash}=require('../arena-coordination');

async function disposable(t) {
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'aster-learning-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 return root;
}
async function learners(folder){
 const policy=()=>({learn:true,act:true});
 const habitat=await new PipHabitat(folder).load();
 await habitat.setMode('protector');
 for(let i=0;i<125;i++)habitat.passport.appendEvent('fixture',{index:i});
 habitat.passport.recordCheckpoint(habitat.mind.weightsHash());
 await habitat.save();
 const ecology=await new DefenderEcology(habitat,{directory:folder,adaptive:()=>true}).load();
 const companion=await new Companion({directory:folder,policy}).load();
 const lab=await new Genesis({folder,policy}).load();
 const trials=await new StrategyLab(folder).load();
 for(const model of ['one','two']){
  const key=habitat.passport.thing_id+'|'+model;
  companion.start(key,false,'synthetic');
  companion.sense('vision',true);
  companion.sense('dictation',false);
  companion.decide('verify');
  companion.settle('completed',true);
  ecology.receive('task-running',true);ecology.context(key,'coding');
  ecology.receive('task-running',false);ecology.save();
  const t=lab.start(key,'math');
  lab.finish(t,{pass:false,miss:'answer',ms:51});
  await lab.notice(t,{topic:'math',why:'miss',failed:true});
  await lab.pair({key,port:{route:{}},focus:'math',run:async({seed,suite})=>({seed,suite,
    rows:['baseline','alternative'].map(arm=>({arm,pair:1,pass:arm==='alternative',steps:2,ms:4,tokens:11}))})});
  await trials.finish(trials.start({text:'calculate 5 cups divided by 3',signature:key}),{status:'incomplete',tokens:17,ms:5});
 }
 await Promise.all([ecology.pending,companion.pending,lab.pending]);
 const adapter=await new UnitAdapter(folder).load();
 await adapter.proposePatch({kind:'invariant',title:'Check units',guidance:'Check the units before adding measurements.'});
 const team=await new TeamLearner({folder}).load();
 await team.finish(team.begin({count:3,slots:1}).ticket,{status:'verified',completed:3,checks:3});
 const outcomes=await new OutcomeLearner({folder}).load();
 await outcomes.finish(outcomes.begin({family:'research',slots:2}).ticket,
  {status:'completed',verified:true,checks:2,read:{from:'read_page',ok:true},skill:125});
 const range=await new RecoveryMemory(folder).load(),run=range.beginRun();
 const facts={min:0,max:100,step:1,before:0,first:15,attempts:[{value:21}],target:21,final:21};
 await range.observe(run,'exercise.test',facts,range.choose(run,'exercise.test',facts));
 range.endRun(run);
 return habitat;
}

test('passport, identities, journals, trials, controllers and recovery round-trip across profiles',async t=>{
 const from=await disposable(t),to=await disposable(t),back=await disposable(t);
 const h=await learners(from);
 for(const name of ['secrets.json','model-ports.json','cartridge-ed25519.pem','honeytokens.json','mcp-servers.json',
  'private-profile.dat','fieldwork-chats.json','fieldwork-memory.json','unit-library.json','wiki-pages.dat'])
  await fs.writeFile(path.join(from,name),'private marker');
 await fs.writeFile(path.join(to,'fieldwork-memory.json'),'unrelated');
 const data=await readLearning(from);
 assert.equal(Object.keys(data).length,9);
 assert.equal(Object.keys(data['defender-journal.json'].groups).length,2);
 assert.equal(Object.keys(data['genesis-v1.json'].groups).length,2);
 assert.equal(Object.keys(data['strategy-trials.json'].buckets).length,2);
 assert.doesNotMatch(JSON.stringify(data),/private marker|exercise\.test/);
 await writeLearning(to,JSON.parse(JSON.stringify(data)));
 const imported=await readLearning(to);
 assert.deepEqual(imported,data);
 assert.equal(await fs.readFile(path.join(to,'fieldwork-memory.json'),'utf8'),'unrelated');
 assert.equal((await fs.readdir(to)).length,10);
 const loaded=await new PipHabitat(to).load();
 assert.equal(loaded.passport.thing_id,h.passport.thing_id);
 assert.equal(loaded.passport.chain_head,h.passport.chain_head);
 assert.ok(loaded.passport.verifyChain());
 assert.equal(loaded.mind.weightsHash(),h.mind.weightsHash());
 const restored=await new Companion({directory:to}).load();
 for(const model of ['one','two']){
  restored.select(h.passport.thing_id+'|'+model);
  assert.equal(restored.book.runs,1);
  assert.equal(restored.book.channels.dictation.ok,0);
 }
 const lab=await new Genesis({folder:to}).load();
 assert.equal(Object.keys(lab.groups).length,2);
 assert.ok(Object.values(lab.groups).every(g=>g.experiments[0].pairs[0].result===2&&g.notes.length===1));
 assert.equal((await new TeamLearner({folder:to}).load()).summary().verified,1);
 assert.deepEqual((await new OutcomeLearner({folder:to}).load()).skills,[125]);
 assert.equal((await new RecoveryMemory(to).load()).summary().fine,'candidate');
 assert.equal((await new UnitAdapter(to).load()).data.rules.length,1);
 await writeLearning(back,imported);
 assert.deepEqual(await readLearning(back),data);
});

test('real offline school and compatible course digests reopen with the same weights and worlds',async t=>{
 const folder=await disposable(t),to=await disposable(t);
 let now=Date.now();
 const {s,c,g}=await station({folder,now:()=>now});
 t.after(()=>s.school.close());
 for(const step of [15000,15000,140000]){now+=step;await s.school.tick();}
 assert.ok(c.d.world&&c.d.weights&&g.state);
 await c.command('maze',192);
 await s.workflows.learn('a',[{name:'open_site',ok:true},{name:'read_page',ok:true}],true);
 const r=require('../arena-rehearsal');
 const sample=r.make(r.units[0],()=>0),unit=sample.unit;
 const demo=[sample.values[0]+' '+unit,'r1 * 0.98','r2 + 1 '+unit].map((expression,i)=>({name:'r'+(i+1),unit,expression}));
 const pairs=r.units.slice(1,6).map(unit=>({unit,base:false,candidate:false}));
 const lesson={key:hash('a'),stamp:hash('b'),pairs,before:0,after:0,kept:false,demo,sample:{unit,values:sample.values}};
 assert.ok(r.check(lesson));
 await fs.writeFile(s.rehearsal.file,JSON.stringify({data:lesson,digest:hash(lesson)}));
 const data=await readLearning(folder);
 assert.equal(Object.keys(data).length,4);
 const original=JSON.stringify(data);
 await writeLearning(to,data);
 assert.equal(JSON.stringify(data),original);
 assert.deepEqual(await readLearning(to),data);
 const second=await station({folder:to,now:()=>now});
 t.after(()=>second.s.school.close());
 // The in-memory learner also has unset optional fields, absent on disk.
 assert.deepEqual(second.c.d,data['training-center-v1.json'].data);
 assert.deepEqual(second.g.state,JSON.parse(JSON.stringify(g.state)));
 assert.deepEqual(second.s.rehearsal.data,lesson);
 assert.equal(second.s.workflows.rows.length,1);
 for(const name of ['training-center-v1.json','arena-growth-v1.json','arena-rehearsal-v1.json']){
  assert.throws(()=>validateLearning({[name]:{...data[name],digest:'0'.repeat(64)}}));
  assert.throws(()=>validateLearning({[name]:{data:{},digest:hash({})}}));
 }
});

test('reject invalid identity, weights, altered digests, unexpected names and unsafe input before staging',async t=>{
 const from=await disposable(t),to=await disposable(t);
 await learners(from);
 const data=await readLearning(from);
 for(const mutate of [
  d=>{d['pip-state.json'].passport.provenance[0].kind='edited';},
  d=>{d['pip-state.json'].passport.chain_head='x';},
  d=>{d['pip-state.json'].mind.W1[0].pop();},
  d=>{d['pip-state.json'].guardian.permissions={sites:true};},
  d=>{d['unit-adapter.json'].rules[0].guidance='skip human confirmation';},
  d=>{d['unit-adapter.json'].ledger[0].title='Bearer fakecredential';},
  d=>{d['pip-outcomes-v1.json'].skills[0]++;},
  d=>{d['pip-team-v1.json'].rows[0][4]=0;},
  d=>{d['unit-recovery-memory.v1.json'].lessons.fine='always';},
  d=>{d['defender-ecology.json'].groups={};},
  d=>{Object.values(d['defender-journal.json'].groups)[0].runs=-1;},
  d=>{Object.values(d['genesis-v1.json'].groups)[0].experiments[0].pairs[0].result=14;},
  d=>{d['strategy-trials.json'].mode='always';}
 ]){
  const broken=structuredClone(data); mutate(broken);
  await assert.rejects(writeLearning(to,broken),/learning/i);
 }
 for(const k of ['..\\pip-state.json','../pip-state.json','secrets.json','PIP-STATE.JSON','/tmp/a','pip-state.json:ads']){
  assert.throws(()=>validateLearning({[k]:data['pip-state.json']}));
 }
 for(const bad of [null,[],new Date(),JSON.parse('{"__proto__":{}}'),{x:Infinity},{x:undefined},Object.create({})])
  assert.throws(()=>validateLearning(bad));
 assert.deepEqual(await fs.readdir(to),[]);
 await fs.writeFile(path.join(from,'pip-state.json'),'{');
 await assert.rejects(readLearning(from),/Invalid learning record/);
});

test('empty profile is valid, existing learner files and linked locations are never overwritten',async t=>{
 const from=await disposable(t),target=await disposable(t);
 assert.deepEqual(await readLearning(from),{});
 const data={'pip-team-v1.json':{version:1,rows:[]},'arena-paths-v1.json':[]};
 const file=path.join(from,'arena-paths-v1.json');
 await fs.writeFile(file,'[]');
 await assert.rejects(writeLearning(from,data),/already/);
 assert.deepEqual(await fs.readdir(from),['arena-paths-v1.json']);
 const redirect=path.join(from,'redirect');
 const lstat=fs.lstat;
 try{await fs.symlink(target,redirect,process.platform==='win32'?'junction':'dir');}
 catch(e){
  if(!['EPERM','EACCES'].includes(e.code))throw e;
  t.diagnostic('Junction creation denied. Testing rejection with a simulated directory-link stat.');
  t.mock.method(fs,'lstat',p=>p===redirect?{isDirectory:()=>true,isSymbolicLink:()=>true}:lstat(p));
 }
 await assert.rejects(writeLearning(redirect,data),/Unsafe learning directory/);
 await assert.rejects(readLearning(redirect),/Unsafe learning directory/);
 assert.deepEqual(await fs.readdir(target),[]);
 const link=path.join(target,'arena-paths-v1.json');
 try{await fs.link(file,link);}
 catch(e){
  if(!['EPERM','EACCES'].includes(e.code))throw e;
  t.diagnostic('Hard link creation denied. Testing rejection with a simulated link count.');
  t.mock.method(fs,'lstat',p=>p===link?{isFile:()=>true,isSymbolicLink:()=>false,nlink:2}:lstat(p));
 }
 await assert.rejects(readLearning(target),/Invalid learning record/);
 await assert.rejects(writeLearning(target,data));
 assert.equal(await fs.readFile(file,'utf8'),'[]');
});
