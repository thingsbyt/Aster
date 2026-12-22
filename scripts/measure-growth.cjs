'use strict';
// Independent test file is opened only by the second process, after the
// persisted controller has been frozen. It never ships in the app build.
const assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),fs=require('node:fs/promises');
const {execFileSync}=require('node:child_process');
const {Growth,sections}=require('../arena-study'),{createDesk}=require('../aster-tools');
const C=require('../arena-coordination'),{LocalEncoder}=require('../local-encoder');
const {performance}=require('node:perf_hooks');
const run=async()=>{
 const [, ,mode,folder]=process.argv;
 if(!mode){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-growth-'));
  try{
   const call=op=>JSON.parse(execFileSync(process.execPath,[__filename,op,dir],{timeout:230000,encoding:'utf8'}));
   const a=call('learn'),b=call('evaluate');
   assert.equal(a.id,b.id);assert.notEqual(a.pid,b.pid);
   console.log(JSON.stringify({training:a,evaluation:b},null,2));
  }finally{await fs.rm(dir,{recursive:true,force:true});}
  return;
 }
 assert.ok(/^aster-growth-[a-zA-Z0-9]+$/.test(path.basename(folder))&&path.resolve(path.dirname(folder))===path.resolve(os.tmpdir()));
 const g=await new Growth({folder}).load();
 if(mode==='learn'){
  assert.equal(g.state,null);
  const start=performance.now();
  await g.train();
  console.log(JSON.stringify({pid:process.pid,id:C.hash(g.state),ms:Math.round(performance.now()-start),...g.snapshot().result}));
  return;
 }
 assert.equal(mode,'evaluate');assert.ok(g.state);
 const id=C.hash(g.state),encoder=new LocalEncoder();
 const held=new Set(sections().blind.map(x=>x.id));
 const unseen=require('../test/arena-unseen.json');
 const plain=createDesk({wiki:{encoder}}),trained=createDesk({wiki:{encoder},growth:g});
 const read=async(d,query)=>(JSON.parse(await d.call('handbook',{action:'search',query})).results||[]).map(r=>r.id);
 const training=new Set(require('../arena-course.json').flatMap(x=>x.questions.concat(x.examples).map(q=>q.trim().toLowerCase())));
 const timers={baseline:[],learned:[]},rows=[];
 const timed=async(d,q,k)=>{const t=performance.now();const r=await read(d,q);timers[k].push(performance.now()-t);return r;};
 try{
  const queries=unseen.flatMap(d=>d.questions);
  assert.equal(queries.length,172);assert.equal(new Set(queries).size,queries.length);
  assert.ok(queries.every(q=>!training.has(q.trim().toLowerCase())));
  await encoder.encode(queries);
  await encoder.encode(g.ctx.vectors);
  const rank=(arr,target)=>arr.indexOf(target)+1;
  for(const d of unseen)for(const q of d.questions){
   const x=await C.measure(g.ctx,q,encoder);
   assert.equal(x.dense,g.state.dense);
   const a=()=>timed(plain,q,'baseline'),b=()=>timed(trained,q,'learned');
   const [base,live]=rows.length%2?[await a(),await b()]:[await b(),await a()].reverse();
   const values={base:rank(base,d.id),live:rank(live,d.id)};
   const programs=[...C.single,C.average,g.state.fixedProgram,g.state.treeProgram,g.state.program];
   const names=[...C.labels,'Equal mix','Learned mix','Recursive','Candidate'];
   programs.forEach((p,i)=>values[names[i]]=rank(C.apply(p,x).results.slice(0,4).map(s=>s.id),d.id));
   assert.equal(values.live,g.active()?values.Candidate:values.base);
   rows.push({id:d.id,unseen:held.has(d.id),values,base,q,first:live[0]});
  }
  const used=g.used,active=g.active();
  assert.equal(id,C.hash(g.state));
  function summary(items){
   const scores={};
   for(const k of Object.keys(items[0].values)){
    const xs=items.map(row=>row.values[k]);
    scores[k]={first:xs.filter(r=>r===1).length,top4:xs.filter(Boolean).length};
   }
   const win=items.filter(x=>x.values.live===1&&x.values.base!==1);
   const loss=items.filter(x=>x.values.live!==1&&x.values.base===1);
   return {n:items.length,scores,wins:win.length,losses:loss.length,improved:win.map(r=>r.id),regressed:loss.map(r=>r.id)};
  }
  await g.retire();const restored=await new Growth({folder}).load();
  assert.equal(restored.active(),false);
  const third=createDesk({wiki:{encoder},growth:restored});
  for(const [i,q] of queries.entries())assert.deepEqual(await read(third,q),rows[i].base);
  const median=a=>+a.sort((x,y)=>x-y)[Math.floor(a.length/2)].toFixed(2);
  console.log(JSON.stringify({pid:process.pid,id,active,used,medianWarmMs:[median(timers.baseline),median(timers.learned)],all:summary(rows),heldTopics:summary(rows.filter(x=>x.unseen)),restored:queries.length,cases:rows.map(x=>[x.q,x.id,x.base[0],x.first])}));
 }finally{encoder.stop();}
};
run().catch(e=>{console.error(e);process.exitCode=1;});
