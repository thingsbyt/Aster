'use strict';
// Only the idle clock is accelerated. The actual worker, journal, school
// scheduler, search, training gates and profile reload are used throughout.
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os');
const {station}=require('./measure-center.cjs');
const field=require('./field-exam.json');
const rows=field.map(([title,content],i)=>({id:String(i),title,content,freshness:'fresh'}));
const digest=x=>JSON.parse(JSON.stringify(x));
async function main(){
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-discovery-idle-'));
 try{
  let now=Date.now();
  const env={folder,rows,now:()=>now};
  let st=await station(env);
  for(let i=0;i<2;i++){now+=15000;await st.s.school.tick();}
  const curve=[];
  async function audit(){
   const stats={correct:0,wrong:0,empty:0,tentative:0};
   for(const [i,[,,,query]] of field.entries()){
    const hit=(await st.wiki.search({query,scope:'sources'})).results[0];
    stats[!hit?'empty':hit.id===String(i)?'correct':'wrong']++;
    if(hit?.tentative)stats.tentative++;
   }
   const d=st.c.snapshot().discovery;
   curve.push({round:d.round,seen:d.spatial.seen,exact:d.spatial.warm,fresh:d.spatial.fresh,active:d.active,...stats});
   return stats;
  }
  await audit();
  const times=[],history=[];
  for(let i=1;i<=50;i++){
   now+=190000;
   const start=performance.now();
   await st.s.school.tick();
   times.push(Math.round(performance.now()-start));
   const d=st.c.snapshot().discovery;
   assert.equal(d.issue,false,'worker issue '+i);
   assert.equal(d.round,i,'scheduler at '+i+' '+st.c.snapshot().status);
   assert.equal(d.spatial.seen,i*8);
   assert.ok(d.history[0].auto);
   history.push(d.history[0].seed);
   if(i===1)assert.equal(d.history[0].observed,true);
   if(i%10===0){
    await audit();
    const prior=digest(st.c.d.discovery);
    st=await station(env);
    assert.deepEqual(st.c.d.discovery,prior);
   }
  }
  const last=st.c.snapshot().discovery;
  const raw=await fs.readFile(st.c.file,'utf8');
  for(const [title,,,query] of field){
   assert.ok(!raw.includes(title));assert.ok(!raw.includes(query));
  }
  const out={curve,restarts:5,automaticRounds:50,titles:rows.length,seeds:history,
   latest:{edits:last.edits,experts:last.experts,depth:last.depth},journalBytes:Buffer.byteLength(raw),
   medianTickMs:times.sort((a,b)=>a-b)[24],maxTickMs:times.at(-1)};
  assert.equal(last.spatial.warm,require('./grid-results.json').curve.at(-1).warm);
  console.log(JSON.stringify(out,null,2));
 }finally{await fs.rm(folder,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
