'use strict';
// Independent transfer benchmark. All qualifying installed dependency manuals,
// including short notes. Questions are synthetic. The text and offsets are real.
// Only an existing source's excerpt can change. The target is a concealed
// sentence span. Neither arm receives the expected answer or character index.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {station,manual}=require('./measure-center.cjs');
const {words}=require('../local-rank'),{hash}=require('../arena-coordination');
const fields=()=>({attempts:0,off:0,on:0,won:0,lost:0,changed:0});
async function run(){
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-source-transfer-'));
 const rows=[];let time=Date.now();
 const env={folder,rows,now:()=>time};
 const a=await station(env);
 for(let i=0;i<a.c.cfg.startup.length;i++){time+=15000;await a.s.school.tick();}
 const b=await station(env),c=await station({...env,act:false});
 assert.ok(b.c.active()&&!c.c.active());
 const report={total:fields(),manuals:[],examples:[]};
 for(const id of (await fs.readdir(path.join(__dirname,'..','node_modules'))).sort()){
  let text;
  try{text=await manual(id);}catch{continue;}
  if(text.length<1500||text.length>65536)continue;
  const all=text.split(/\n\s*\n/g).map(s=>s.trim()).filter(s=>s.length>=120&&s.length<=480&&/^[a-z]/i.test(s)&&words(s).length>12&&text.indexOf(s)===text.lastIndexOf(s));
  if(!all.length)continue;
  rows.splice(0,rows.length,{id,title:id,content:text,freshness:'fresh'});
  const row={id,...fields()};report.manuals.push(row);
  for(const p of all.sort((x,y)=>hash(x).localeCompare(hash(y))).slice(0,20)){
   const terms=[...new Set(words(p).filter(w=>w.length>3))];if(terms.length<6)continue;
   // Surrounding terms only. The middle third of the paragraph is the target.
   const query=[terms.at(-1),terms[1],terms.at(-2),terms[0]].join(' ');
   const from=text.indexOf(p)+Math.floor(p.length/3),to=text.indexOf(p)+Math.ceil(p.length*2/3);
   const get=async e=>(await e.wiki.search({query})).results[0];
   const x=await get(c),y=await get(b);
   if(!x||!y)throw Error('No matching source');
   for(const h of [x,y]){assert.equal(h.id,id);assert.equal(text.slice(h.offset,h.offset+h.snippet.length),h.snippet);}
   const correct=h=>h.offset<=from&&h.offset+h.snippet.length>=to;
   const off=correct(x),on=correct(y);
   for(const a of [report.total,row]){
    a.attempts++;if(off)a.off++;if(on)a.on++;if(!off&&on)a.won++;if(off&&!on)a.lost++;if(x.offset!==y.offset)a.changed++;
   }
   if(off!==on)report.examples.push({id,query,from,to,original:x.offset,learned:y.offset,off,on});
  }
 }
 console.log(JSON.stringify(report,null,2));
}
run().catch(e=>{console.error(e);process.exitCode=1;});
