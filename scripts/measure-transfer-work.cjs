'use strict';
// Compare matched snapshots via the real LocalWiki fallback. Same existing
// search engine, training history, scope and query in both arms.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {fixtures,records,questions}=require('./measure-field-work.cjs');
const {LocalWiki}=require('../local-wiki'),D=require('../pip-discovery'),F=require('../pip-field'),H=require('../pip-field-host');
const seeds=[314159,265358,979323,846264,338327,950288,419716,939937];
function train(seed){
 let b=F.bank();const r=D.random(seed);
 for(let i=1;i<=16;i++)b=F.round(b,{seed:r(2147483646)+1,at:i,curriculum:'explore'});
 assert.ok(F.valid(b));return b;
}
function build(bank,config){
 const state={cfg:{playground:true},d:{discovery:bank},g:{enabled:()=>true},s:{policy:()=>({learn:true,act:true})},school:{stopped:false}};
 const wiki=new LocalWiki(config);
 wiki.center={titleSuggestion:(rows,q)=>H.resolve(state,rows,q)};return wiki;
}
async function run(){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'transfer-work-'));
 try{
  const {corpora,npmVersion}=fixtures(),total={},perSeed=[];
  for(const seed of (process.argv.includes('--pilot')?[17,77]:seeds)){
   const bank=train(seed),core={...bank,applications:undefined},counts={};
   for(const [name,source] of Object.entries(corpora)){
    const rows=records(source);let pool=rows;
    const config={file:path.join(folder,'unused.json'),library:{list:()=>pool}},a=build(core,config),b=build(bank,config);
    for(const {kind,query,expected,remove} of questions(rows,source)){
     pool=remove===null?rows:rows.filter(x=>x.id!==remove);
     const seek=async w=>(await w.search({query,scope:'sources'})).results[0];
     const x=await seek(a),y=await seek(b);
     if(x)assert.deepEqual(y,x);
     const before=(x?.id??null)===expected,after=(y?.id??null)===expected;
     const c=counts[kind]??={n:0,before:0,after:0,gains:0,losses:0,extraWrong:0};
     c.n++;c.before+=+before;c.after+=+after;c.gains+=+(!before&&after);c.losses+=+(before&&!after);c.extraWrong+=+(!x&&!!y&&!after);
    }
   }
   perSeed.push({seed,certified:bank.applications?.length||0,counts});
   for(const [k,row] of Object.entries(counts)){
    const g=total[k]??={};for(const [field,n] of Object.entries(row))g[field]=(g[field]||0)+n;
   }
  }
  const report={npmVersion,description:'16 rounds per independent history. Identical title probes repeat across histories. No personal files. Before removes only newly transferred rule suggestions.',total,perSeed};
  console.log(JSON.stringify({total,certified:perSeed.map(r=>r.certified)}));
  if(process.argv.includes('--save')&&perSeed.length===seeds.length)fs.writeFileSync(path.join(__dirname,'results','transfer-work.json'),JSON.stringify(report,null,2)+'\n');
 }finally{fs.rmdirSync(folder);}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
