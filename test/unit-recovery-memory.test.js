'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {RecoveryMemory, reviewRange} = require('../unit-recovery-memory');
const {runRangeFeedback} = require('../range-feedback');

const F = {min:0,max:100,step:1,before:10,target:73};
const positive = () => ({...F, first:57, attempts:[{value:70},{value:73}], final:73});
const failed = () => ({...F, first:57, attempts:[{value:66},{value:70}], final:70});
const easy = () => ({...F, first:73, attempts:[], final:73});
const file = 'unit-recovery-memory.v1.json';
async function setup(t, options) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-range-mem-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  return {dir, m:await new RecoveryMemory(dir, options).load()};
}
async function record(m, host, facts, run) {
  const own = !run, r = run || m.beginRun(), c = m.choose(r, host, facts);
  try { return await m.observe(r, host, facts, c); } finally { if (own) m.endRun(r); }
}
function advise(m, host, facts=F) {const r=m.beginRun(); try {return m.adviseRange(r,host,facts);} finally {m.endRun(r);} }
function receipt(o=positive()) {
  const values=o.first === null ? [] : [o.first,...o.attempts.map(a=>a.value)];
  return {action:'drag', status:'matched', requested:o.target, before:o.before, first_after:o.first, after:o.final,
    min:o.min, max:o.max, step:o.step, corrections:Math.max(0,values.length-1),
    attempts:values.map((after,i)=>({before:i ? values[i-1] : o.before, after, end_fraction:(i+1)/8}))};
}
async function pointer(m, host, raw, requested=raw.requested) {
  const r=m.beginRun(); try { const t=m.beginPointer(r,host,requested); return await m.observePointer(r,host,raw,t); } finally {m.endRun(r);}
}

test('review compares the requested number with real readbacks; an assertion in text is irrelevant', () => {
  let r=reviewRange({...positive(),success:false,reported:'not done'});
  assert.deepEqual([r.requested,r.before,r.first,r.mismatch,r.correction,r.corrections,r.final,r.verified,r.outcome,r.evidence],
    [73,10,57,true,'value-guided pointer adjustment',2,73,true,'repaired','benefit']);
  r=reviewRange({...failed(),success:true,reported:'success'});
  assert.deepEqual([r.verified,r.outcome,r.final,r.evidence],[true,'not-matched',70,'counterexample']);
  r=reviewRange({...positive(),final:null,reported:'successful'});
  assert.deepEqual([r.mismatch,r.corrections,r.final,r.verified,r.outcome,r.evidence],[true,2,null,false,'unresolved','none']);
  r=reviewRange({...F,first:57,attempts:[],final:57});
  assert.deepEqual([r.outcome,r.mismatch,r.corrections,r.evidence],['not-matched',true,0,'none']);
  assert.equal(reviewRange(easy()).evidence,'no-added-benefit');
  assert.equal(reviewRange({...F,before:F.target,first:null,attempts:[],final:F.target}).outcome,'already-at-target');
  assert.equal(reviewRange(null).outcome,'unresolved');
});

test('strict numeric evidence: invalid domains, unattainable goals, absent reads and over-budget chains abstain', () => {
  const bad=[{target:'73'},{step:'1'},{step:0},{min:100},{first:Infinity},{final:NaN},{final:72},{target:101},
    {target:72.4},{attempts:'success'},{attempts:[{value:null},{value:73}]},{attempts:[{value:1},{value:2},{value:73}]},
    {attempts:[{value:73},{value:73}]},{before:NaN},{first:-1},{max:Number.MAX_VALUE,min:-Number.MAX_VALUE}];
  for(const patch of bad){const r=reviewRange({...positive(),...patch}); assert.equal(r.evidence,'none',JSON.stringify(patch));}
  const decimals={min:0,max:1,step:.1,before:0,target:.3,first:.1,attempts:[{value:.1+.2}],final:.1+.2};
  assert.equal(reviewRange(decimals).outcome,'repaired');
  assert.equal(reviewRange({...decimals, attempts:[{value:.2}],final:.2}).outcome,'not-matched');
  assert.equal(reviewRange({...decimals, min:.09,before:.3,target:.1,first:.2,attempts:[{value:.1}],final:.1}).outcome,'repaired');
  assert.equal(reviewRange({...F, step:null, first:60, attempts:[{value:72.999}], final:72.999}).outcome,'not-matched');
});

test('one true repair creates later advisory choice, not a grant, same-run rehearsal, or unrelated advice', async t => {
  const {m,dir}=await setup(t); const run=m.beginRun();
  assert.deepEqual(await fs.readdir(dir),[]);
  assert.deepEqual(m.adviseRange(run,'train.test',F),{policy:'neutral',tier:'none',guidance:null});
  const r=await record(m,'train.test',positive(),run);
  assert.deepEqual([r.change,r.tier,r.independent],['candidate','candidate',false]);
  assert.equal(m.adviseRange(run,'another.test',F).policy,'neutral');
  assert.equal((await record(m,'unrelated.test',positive(),run)).counted,false);
  assert.equal(m.summary().fine,'candidate'); m.endRun(run);
  const next=m.beginRun(); const advice=m.adviseRange(next,'next.test',{min:-200,max:100,step:2,before:-100});
  assert.deepEqual(Object.keys(advice).sort(),['guidance','policy','tier']);
  assert.equal(advice.policy,'goal-aware'); assert.equal(advice.tier,'candidate'); assert.match(advice.guidance,/target_value/);
  for(const no of [null,{}, {...F,step:'any'},{...F,step:null},{...F,step:10},{...F,target:F.before},{...F,target:500}])
    assert.equal(m.adviseRange(next,'next.test',no).policy,'neutral');
  for(const host of [null,'user:secret@next.test','https://next.test/path','127.0.0.1','foo.localhost','localhost','foo.test:443'])
    assert.equal(m.adviseRange(next,host,F).policy,'neutral');
  assert.equal(m.adviseRange({},'next.test',F).policy,'neutral'); m.endRun(next);
});

test('promotion requires an independent run AND site-group; duplicates never prove transfer', async t => {
  const {m}=await setup(t); const r=m.beginRun();
  await record(m,'alpha.publisher.test',positive(),r);
  for(let i=0;i<4;i++) {const x=await record(m,`different-${i}.test`,positive(),r);assert.equal(x.independent,false);}
  m.endRun(r);
  for(const host of ['publisher.test','billing.publisher.test','ALPHA.PUBLISHER.TEST.']){
    const x=await record(m,host,positive()); assert.equal(x.tier,'candidate'); assert.equal(x.independent,false);
  }
  const proved=await record(m,'another-publisher.test',positive());
  assert.equal(proved.change,'supported'); assert.equal(proved.independent,true);
  assert.equal(advise(m,'next.test').tier,'supported');
  // Grouping on the last two labels intentionally refuses to prove transfers across co.uk siblings.
  const {m:second}=await setup(t); await record(second,'one.co.uk',positive());
  assert.equal((await record(second,'two.co.uk',positive())).tier,'candidate');
});

test('failure or no benefit suspends advice, independent counterevidence revokes it; missing finals do neither', async t => {
  const {m}=await setup(t); await record(m,'learn-a.test',positive()); await record(m,'learn-b.test',positive());
  let r=await record(m,'blind.test',{...positive(),final:null}); assert.equal(r.learned,false);assert.equal(advise(m,'holdout.test').tier,'supported');
  r=await record(m,'one.test',failed()); assert.deepEqual([r.change,r.tier,r.challenged,r.independent],['challenged','supported',true,false]);
  assert.equal(advise(m,'holdout.test').policy,'neutral');assert.equal(m.summary().fine,'challenged');
  r=await record(m,'again.one.test',failed()); assert.equal(r.tier,'supported');assert.equal(r.independent,false);
  r=await record(m,'two.test',easy()); assert.deepEqual([r.change,r.tier,r.independent],['revoked','none',true]);
  assert.equal(advise(m,'holdout.test').policy,'neutral');
});

test('single-use trial, correct run, exact host and target/domain are all required, including across promotion-related sites', async t => {
  const {m,dir}=await setup(t); const r=m.beginRun(),other=m.beginRun(),s='a.scope.test',f=positive();
  const wrong = [
    () => m.observe(r,s,f,null),
    () => m.observe(r,s,f,{...m.choose(r,s,F)}),
    () => m.observe(other,s,f,m.choose(r,s,F)),
    () => m.observe(r,'b.scope.test',f,m.choose(r,s,F)),
    () => m.observe(r,s,{...f,before:20},m.choose(r,s,F)),
    () => m.observePointer(r,s,receipt(),m.beginPointer(r,s,72)),
    () => m.observe(r,'https://scope.test',f,m.choose(r,s,F)),
  ];
  for(const call of wrong){const x=await call(); assert.equal(x.learned,false);assert.equal(x.counted,false);}
  const last=m.choose(r,s,F); m.cancelTrial(last);assert.equal((await m.observe(r,s,f,last)).counted,false);
  const oldest=m.choose(r,s,F);for(let n=0;n<9;n++) m.choose(r,s,F);
  assert.equal((await m.observe(r,s,f,oldest)).counted,false);
  const bound=m.choose(r,s,F);const withheld=await m.observe(r,s,{...f,final:null},bound);
  assert.equal(withheld.review.outcome,'unresolved');assert.equal((await m.observe(r,s,f,bound)).counted,false);
  const revoked=m.choose(r,s,F);m.endRun(r);assert.equal((await m.observe(r,s,f,revoked)).counted,false);
  assert.deepEqual(await fs.readdir(dir),[]);
  assert.equal((await record(m,s,f,other)).tier,'candidate');m.endRun(other);
});

test('real pointer receipt adapter checks numeric chain, cap, actual final, and claimed status is not evidence', async t => {
  const {m,dir}=await setup(t), good=receipt();
  const malformed=[null,'success',{...good,after:null},{...good,corrections:0},{...good,status:'unsupported'},
    {...good,attempts:[...good.attempts,{before:73,after:73}],corrections:3},
    {...good,first_after:65},{...good,attempts:[good.attempts[0],{before:41,after:70},good.attempts[2]]},
    {...good,attempts:[good.attempts[0],good.attempts[1],{before:70,after:'73'}]},
    {...good,attempts:[good.attempts[0],good.attempts[1],{before:70,after:72}]},
    {...good,attempts:[],corrections:0,first_after:null,after:73}];
  for(const bad of malformed){const x=await pointer(m,'tap.test',bad,73); assert.equal(x.learned,false);assert.equal(x.review.evidence,'none');}
  const claim=await pointer(m,'no-words.test',{...receipt(failed()),status:'matched',reason:'success'});
  assert.equal(claim.review.evidence,'counterexample');assert.deepEqual(await fs.readdir(dir),[]);
  const observed=await pointer(m,'privacy-check.test',{...good,status:'not_matched',reason:'user credentials must never be saved',url:'https://example.org/id',min:0,success:false});
  assert.equal(observed.review.outcome,'repaired'); assert.equal(observed.tier,'candidate');
});

// Held out from training: independent scale/start/target, track width/thumb inset,
// and a unique host. Only the deterministic test fixture chooses to follow advice;
// no real browser, model compliance, or independent ownership is claimed here.
function surface({min,max,step,before,width,inset}) {
  let value=before, moves=0;
  return {value:()=>value, moves:()=>moves, drag(point){moves++; const fraction=Math.max(0,Math.min(1,(point-inset)/(width-2*inset)));
    value=Math.max(min,Math.min(max,min+Math.round((max-min)*fraction/step)*step)); return value;}};
}
async function episode(config, advice) {
  const {min,max,step,before,target,width}=config, e=surface(config);
  if(advice.policy==='goal-aware') {
    // Invoke the actual shared gesture controller. Only Electron input/readback is
    // replaced by the deterministic quantized rail. Keep its budget and logic intact.
    return runRangeFeedback({requested:target,range:{min,max,step,value:before,base:min,rtl:false,left:0,right:width,top:0,bottom:20},
      start:{x:0,y:10},bounds:{width,height:20},drag:async(_from,to)=>{e.drag(to.x);},observe:async()=>e.value()});
  }
  // Matched untrained baseline: same initial approximation and quantization. The
  // independent evaluator can read actual state even though the blind tactic stopped.
  const x=Math.max(0,Math.min(width-1,Math.round(width*(target-min)/(max-min)))),first=e.drag(x);
  return {action:'drag',status:first===target?'matched':'not_matched',requested:target,before,first_after:first,after:first,min,max,step,
    corrections:0, attempts:[{before,after:first,end_fraction:x/width}]};
}
test('held-out intervention changes choice AND observed goal attainment; no-benefit, unrelated and withheld controls', async t => {
  const {m:trained}=await setup(t), {m:control}=await setup(t), {m:withheld}=await setup(t);
  const train={min:0,max:100,step:1,before:20,target:76,width:160,inset:9};
  // Existing goal-aware controller is supplied, not learned; first use is user/host-chosen.
  const r=await episode(train,{policy:'goal-aware'}); assert.notEqual(r.first_after,r.requested);assert.equal(r.after,r.requested);
  assert.equal((await pointer(trained,'training.test',r)).tier,'candidate');
  assert.equal((await pointer(withheld,'training.test',{...r,after:null})).counted,false);
  const unseen={min:-30,max:130,step:2,before:4,target:98,width:193,inset:11};
  const ca=advise(control,'never-seen.test',unseen), ta=advise(trained,'never-seen.test',unseen), wa=advise(withheld,'never-seen.test',unseen);
  assert.deepEqual([ca.policy,ta.policy,wa.policy],['neutral','goal-aware','neutral']);
  const [naive,smart,censored]=await Promise.all([episode(unseen,ca),episode(unseen,ta),episode(unseen,wa)]);
  assert.equal(naive.after,censored.after); assert.equal(naive.after,smart.first_after);assert.notEqual(naive.after,unseen.target);
  assert.deepEqual([naive.after,smart.after,censored.after],[104,98,104]);
  assert.equal(smart.after,unseen.target); assert.ok(smart.corrections>0);assert.equal(naive.corrections,0);
  assert.equal((await pointer(trained,'never-seen.test',smart)).change,'supported');
  // Same learned group, unseen simple layout. Feedback adds nothing: not counted as a win.
  const easyLayout={...unseen,width:240,inset:0};const [oldEasy,newEasy]=await Promise.all([episode(easyLayout,ca),episode(easyLayout,advise(trained,'flat.test',easyLayout))]);
  assert.deepEqual([newEasy.after,newEasy.corrections],[oldEasy.after,0]);
  const noBenefit=await pointer(trained,'flat.test',newEasy);assert.equal(noBenefit.review.evidence,'no-added-benefit');assert.equal(noBenefit.challenged,true);
  const unrelated={...unseen,target:90,step:20,before:10};assert.equal(advise(trained,'unrelated.test',unrelated).policy,'neutral');
});

test('persistence has only finite vocabulary, no samples/bytes/URLs/ids; reboot cannot join old site witnesses', async t => {
  const {m,dir}=await setup(t); const numbers={min:1000000,max:1001000,step:1,before:1000088,target:1000701,first:1000611,attempts:[{value:1000701}],final:1000701};
  await record(m,'private-subdomain.company.test',{...numbers,url:'https://private.test/accounts/secret',runId:'private-uuid'});
  const files=await fs.readdir(dir);assert.deepEqual(files,[file]);const raw=await fs.readFile(path.join(dir,file),'utf8');
  assert.ok(Buffer.byteLength(raw)<512);assert.doesNotMatch(raw,/private|company|1000|1001|secret|uuid|url|site|runId|guidance/i);
  assert.deepEqual(JSON.parse(raw),{version:1,lessons:{coarse:'none',fine:'candidate',continuous:'none'},challenged:{coarse:false,fine:false,continuous:false}});
  const reboot=await new RecoveryMemory(dir).load();assert.equal(advise(reboot,'b.test').tier,'candidate');
  assert.equal((await record(reboot,'new.test',numbers)).tier,'candidate'); // first witness here, no cross-restart promotion
  assert.equal((await record(reboot,'sub.new.test',numbers)).tier,'candidate');
  assert.equal((await record(reboot,'other.test',numbers)).tier,'supported');
  const miss={...numbers,attempts:[{value:1000651}],final:1000651}; await record(reboot,'bad.test',miss);
  const again=await new RecoveryMemory(dir).load();assert.equal(advise(again,'z.test').policy,'neutral'); // remembered challenge, not its site
  assert.equal((await record(again,'bad2.test',miss)).tier,'supported');assert.equal((await record(again,'bad3.test',miss)).change,'revoked');
});

test('opt-out blocks both recommendation and evidence writes, including a trial spanning disable', async t => {
  let on=false;const {m,dir}=await setup(t,{enabled:()=>on});const r=m.beginRun();
  assert.equal((await record(m,'optout.test',positive(),r)).counted,false);assert.deepEqual(await fs.readdir(dir),[]);
  on=true;await m.load();await record(m,'a.test',positive(),r);m.endRun(r);const original=await fs.readFile(path.join(dir,file),'utf8');
  const more=m.beginRun(), ticket=m.beginPointer(more,'b.test',F.target);on=false;
  assert.equal(m.adviseRange(more,'b.test',F).policy,'neutral');assert.equal((await m.observePointer(more,'b.test',receipt(),ticket)).counted,false);
  assert.equal(m.summary().fine,'none');assert.equal(await fs.readFile(path.join(dir,file),'utf8'),original);
  on=true;assert.equal((await m.observePointer(more,'b.test',receipt(),ticket)).counted,false);m.endRun(more);
  assert.equal(advise(m,'b.test').tier,'candidate');
});

test('unknown version, injected fields and oversize stores fail closed and are not overwritten', async t => {
  for(const data of [JSON.stringify({version:2,lessons:{}}),'{not json','x'.repeat(513),JSON.stringify({version:1,lessons:{fine:'candidate',coarse:'none',continuous:'none'},challenged:{fine:false,coarse:false,continuous:false},secret:'never-read-back'})]){
    const {dir}=await setup(t);const f=path.join(dir,file);await fs.writeFile(f,data);const m=await new RecoveryMemory(dir).load();
    assert.equal(advise(m,'b.test').policy,'neutral');assert.equal((await record(m,'b.test',positive())).learned,false);assert.equal(await fs.readFile(f,'utf8'),data);
  }
});

test('atomic rename failure preserves the previous file and usable tier, cleans temp, later real trial can commit', async t => {
  const {m,dir}=await setup(t);await record(m,'a.test',positive());const f=path.join(dir,file),original=await fs.readFile(f,'utf8'),rename=fs.rename;
  try {fs.rename=async()=>{throw Object.assign(new Error('fake test failure'),{code:'EPERM'});};
    const failure=await record(m,'b.test',positive());assert.equal(failure.change,'storage-unavailable');assert.equal(failure.learned,false);
    assert.equal(m.summary().fine,'candidate');assert.equal(await fs.readFile(f,'utf8'),original);assert.deepEqual(await fs.readdir(dir),[file]);
  } finally {fs.rename=rename;}
  assert.equal((await record(m,'c.test',positive())).tier,'supported');
});

test('concurrent valid observations update distinct groups without losing the other aggregate', async t => {
  const {m,dir}=await setup(t);const coarse={min:0,max:100,step:10,before:10,target:80,first:60,attempts:[{value:80}],final:80};
  await Promise.all([record(m,'one.test',positive()),record(m,'two.test',coarse)]);
  assert.deepEqual(m.summary(),{coarse:'candidate',fine:'candidate',continuous:'none'});
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir,file),'utf8')).lessons,m.summary());
});


test('explicit forget works with learning disabled, is selective, invalidates pending receipts and forgets witness identities', async t => {
  let enabled=true; const {m,dir}=await setup(t,{enabled:()=>enabled});
  await record(m,'a.test',positive());const run=m.beginRun(), outstanding=m.beginPointer(run,'b.test',F.target);
  await fs.writeFile(path.join(dir,'unrelated.txt'),'must remain');enabled=false;
  assert.deepEqual(await m.forget(),{forgotten:true});assert.deepEqual(await fs.readdir(dir),['unrelated.txt']);
  assert.equal(await fs.readFile(path.join(dir,'unrelated.txt'),'utf8'),'must remain');enabled=true;
  assert.equal((await m.observePointer(run,'b.test',receipt(),outstanding)).counted,false);assert.equal(advise(m,'z.test').policy,'neutral');
  assert.equal((await record(m,'b.test',positive())).change,'candidate'); // cannot join first-ever witness before reset
  await m.forget();await m.forget();assert.deepEqual(await fs.readdir(dir),['unrelated.txt']);
});

test('forget serializes after a write already handed to the OS; no queued receipt resurrects the lesson', async t => {
  const {m,dir}=await setup(t);const run=m.beginRun(), f=positive(),ticket=m.choose(run,'a.test',f);
  let release, entered; const started=new Promise(r=>entered=r), blocked=new Promise(r=>release=r), orig=fs.rename;
  fs.rename=async(...args)=>{entered();await blocked;return orig(...args);};
  try {
    const write=m.observe(run,'a.test',f,ticket); await started;
    const b=m.beginRun(); const late=m.choose(b,'b.test',f),queued=m.observe(b,'b.test',f,late);
    const a=m.forget(),duplicate=m.forget();assert.equal(a,duplicate);assert.equal(advise(m,'z.test').policy,'neutral');
    release();await write;assert.equal((await queued).counted,false);assert.deepEqual(await a,{forgotten:true});
    assert.deepEqual(await fs.readdir(dir),[]);assert.deepEqual(m.summary(),{coarse:'none',fine:'none',continuous:'none'});
  } finally {release();fs.rename=orig;}
});

test('explicit forget does not claim deletion on failure; local advice pauses and a subsequent retry can clear the file', async t => {
  const {m,dir}=await setup(t);await record(m,'a.test',positive()); const f=path.join(dir,file), saved=await fs.readFile(f,'utf8'),orig=fs.unlink;
  try {fs.unlink=async()=>{throw Object.assign(new Error('fake lock'),{code:'EPERM'});};
    await assert.rejects(m.forget(),/may remain on disk/);assert.equal(await fs.readFile(f,'utf8'),saved);
    assert.equal(advise(m,'z.test').policy,'neutral');assert.equal((await record(m,'b.test',positive())).counted,false);
  } finally {fs.unlink=orig;}
  assert.deepEqual(await m.forget(),{forgotten:true});assert.deepEqual(await fs.readdir(dir),[]);assert.equal(advise(m,'z.test').policy,'neutral');
});
