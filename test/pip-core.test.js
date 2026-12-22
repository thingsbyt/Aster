'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {Companion}=require('../defender-companion'),core=require('../pip-core'),capsule=require('../pip-capsule');
const {World}=require('../pip-world'),{play}=require('../pip-playground'),bridge=require('../pip-bridge');
const Zip=require('jszip'),policy=()=>({learn:true,act:true});
test('an independent host can start without Aster and learn a conditional strategy with an unrelated vocabulary',()=>{
 for(const reverse of [false,true]){
  const host={features:['contrast'],capabilities:{sense:reverse?['audio','optical']:['optical','audio']}};
  const m=core.bind(core.create(host),host);
  assert.deepEqual(m.recommend('sense',[]),[]);
  for(let j=0;j<24;j++)for(const a of host.capabilities.sense)for(const lit of [false,true])
    m.learn('sense',lit?['contrast']:[],[a],(a==='optical')===lit);
  const out=JSON.stringify(m.snapshot()),b=core.bind(out,host);
  assert.deepEqual(b.recommend('sense',['contrast']),['optical']);assert.deepEqual(b.recommend('sense',[]),['audio']);
  assert.ok(b.progress().depth>0);assert.throws(()=>core.bind(out,{...host,capabilities:{sense:host.capabilities.sense.slice().reverse()}}));
  assert.throws(()=>b.learn('sense',[],['unavailable'],true));
  assert.throws(()=>b.learn('sense',[],['audio'],null));
 }
});
test('export runs in a fresh JS world with no require, filesystem, model, network or Aster globals',async()=>{
 const c=new Companion({policy});c.start('local',false,'do_not_export');c.sense('vision',true);const row=c.decide('pause');c.settle('incomplete',null);
 await bridge.change(c,'do_not_export',{id:row.id,vote:-1});
 const p=play(null,729),data=capsule.capture(c),zip=await Zip.loadAsync(await capsule.bundle(data,p));
 const ctx=vm.createContext({});
 for(const f of ['pip-core.js','pip-world.js'])vm.runInContext(await zip.file(f).async('string'),ctx);
 const raw=await zip.file('pip-memory.json').async('string');
 assert.ok(!raw.includes(row.id)&&!raw.includes('do_not_export')&&!raw.includes(row.scope));
 const host=ctx.PipCore.bind(raw,{features:data.features,capabilities:data.capabilities});
 assert.equal(host.check(),true);assert.equal(host.curiosity()[0].name,'vision');
 host.sense('proximity',true);assert.equal(host.curiosity().length,2);
 const w=ctx.PipWorld.World.load(JSON.parse(await zip.file('world.json').async('string')));
 assert.equal(w.edges.size,p.known);
});
test('unexpected acquisition failure reprioritizes an input without retaining any content',()=>{
 const c=new Companion({policy});for(let i=0;i<9;i++){c.sense('dictation',true);c.sense('vision',true);}
 c.sense('vision',false);const curiosity=capsule.curiosity(c);
 assert.equal(curiosity[0].name,'vision');assert.ok(curiosity[0].error>.8);
 assert.throws(()=>core.sense({},'bad input',true));
});
test('unification can create a path no individual knows, removes disagreements and rejects incompatible worlds',()=>{
 const p=new World('lab',['a','b']);const l=p.fork(),r=p.fork();
 l.observe('blue','a','red');r.observe('red','b','yellow');
 for(const b of [l,r,p])assert.equal(b.plan('blue','yellow'),null);
 const m=p.unite([l,r]);assert.deepEqual(m.plan('blue','yellow'),['a','b']);
 r.observe('blue','a','gray');const ambiguous=p.unite([l,r]);
 assert.equal(ambiguous.plan('blue','yellow'),null);assert.deepEqual(m.plan('blue','yellow'),['a','b']);
 assert.equal(m.calibrate([['red','a','yellow']]),null);
 assert.throws(()=>p.unite([new World('other',['a','b'])]));
});
test('independent exploration survives serialization, recovers opaque controls and proves a composed path',()=>{
 let x=play(null,223343),any=false;
 for(let i=0;i<7;i++){
  if(x.route.length){any=true;const w=World.load(x.memory);assert.ok(x.route.every(t=>w.predict(t.s,t.a)===t.t));}
  if(x.complete)break;
  const next=play(JSON.parse(JSON.stringify(x)));assert.equal(next.before,x.united);x=next;
 }
 assert.equal(x.united,x.goals);assert.equal(x.complete,true);assert.ok(x.surprise>0);
 assert.ok(x.remap.verified);assert.equal(x.remap.after,x.remap.goals);
 if(!any)assert.ok(Array.from({length:6},(_,i)=>play(null,i+1)).some(x=>x.route.length>0));
});
test('simultaneous invented probes never double-book a state and control, release on next round',()=>{
 const w=new World('signals',['a','b','c']),draw=n=>0;
 const jobs=w.assign(['node','node','node','node'],draw);
 assert.equal(jobs.filter(Boolean).length,3);assert.equal(new Set(jobs.filter(Boolean).map(j=>j.control)).size,3);
 for(const j of jobs.filter(Boolean).slice(1))w.observe(j.state,j.control,'node');
 const retry=w.assign(['node'],draw)[0];assert.equal(retry.control,jobs[0].control);
 for(let i=0;i<10;i++){
  const x=play(null,i+1);assert.equal(x.duplicates,0);assert.equal(x.probesMade+x.travel+x.idle,72);
  assert.equal(x.probesMade,x.known);
 }
});
