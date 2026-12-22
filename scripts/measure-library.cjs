'use strict';
// Paired local retrieval on test notes and installed reference material.
// No connection to a real profile, model, network or external account.
// Optional --previous=<source folder> evaluates identical frozen practice
// histories with the earlier host and resolver for a separate code comparison.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {fixtures,records,questions}=require('./measure-field-work.cjs');
const F=require('../pip-field'),D=require('../pip-discovery'),R=require('../pip-resolver');
const {LocalWiki}=require('../local-wiki'),host=require('../pip-field-host');
const seeds=[2863,4013,6163];
function train(seed){
 const next=D.random(seed);
 let b=F.bank();
 for(let at=1;at<=12;at++)b=F.round(b,{seed:1+next(2147483646),at,curriculum:'explore',auto:true});
 assert.ok(F.valid(b));
 return JSON.parse(JSON.stringify(b));
}
function bench(config,bank,engine=host){
 const wiki=new LocalWiki(config);
 if(bank){
  const state={cfg:{playground:true},d:{discovery:bank},g:{enabled:()=>true},s:{policy:()=>({learn:true,act:true})},school:{stopped:false}};
  wiki.center={titleSuggestion:(rows,q)=>engine.resolve(state,rows,q)};
 }
 return wiki;
}
function probes(rows,source){
 const tests=questions(rows,source);
 // A compound filename or a title pasted without separators and mistyped.
 // Exercise all records, including short labels and ones with numbers.
 for(const [n,{title,id}] of rows.entries()){
  const s=title.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const k=Math.floor(s.length*.5),a=s.slice(0,k),b=s.slice(k);
  const query=n%3===0?a+b.slice(1):n%3===1?a+b[0]+b:b.length>=2?a+b[1]+b[0]+b.slice(2):a;
  tests.push({kind:'filename',query,expected:id,remove:null},{kind:'removedFile',query,expected:null,remove:id});
 }
 return tests;
}
function tally(byKind,kind,hit,expected,base){
 const r=byKind[kind]??={n:0,correct:0,wrong:0,abstained:0,tentative:0,addedWrong:0};
 r.n++;
 if(hit?.tentative)r.tentative++;
 if(!hit)r.abstained++;
 else if(hit.id===expected)r.correct++;
 else {r.wrong++; if(!base)r.addedWrong++;}
}
async function main(){
 const prev=process.argv.find(x=>x.startsWith('--previous='))?.slice(11);
 const earlier=prev?require(path.resolve(prev,'pip-field-host.js')):null;
 const {corpora,npmVersion}=fixtures();
 const histories=seeds.map(train);
 const initial=JSON.stringify(histories);
 const report={npmVersion,seeds,rounds:12,documents:{},perCorpus:{},all:{}};
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'aster-title-eval-'));
 try{
  for(const [name,source] of Object.entries(corpora)){
   const rows=records(source);
   report.documents[name]=rows.length;
   let pool=rows;
   const config={file:path.join(tmp,'unused.json'),library:{list:()=>pool}};
   const arms={off:bench(config),cold:bench(config,{...F.bank(),resolver:R.certify(D.empty())})};
   histories.forEach((bank,i)=>{
    if(earlier)arms['prior'+i]=bench(config,bank,earlier);
    arms['trained'+i]=bench(config,bank);
   });
   const group=report.perCorpus[name]={};
   for(const {kind,query,expected,remove} of probes(rows,source)){
    pool=remove===null?rows:rows.filter(r=>r.id!==remove);
    let baseline;
    for(const [arm,wiki] of Object.entries(arms)){
     const out=await wiki.search({query,scope:'sources'}),hit=out.results[0];
     if(arm==='off')baseline=out;
     if(baseline.results.length)assert.deepEqual(out,baseline);
     else if(hit){
      assert.equal(hit.tentative,true);assert.equal(out.results.length,1);
      assert.ok(pool.some(r=>r.id===hit.id&&r.content.startsWith(hit.snippet)));
     }
     for(const totals of [group,report.all])tally(totals[arm]??={},kind,hit,expected,baseline.results[0]);
    }
   }
  }
  assert.equal(JSON.stringify(histories),initial);
  console.log(JSON.stringify(report,null,2));
 }finally{fs.rmdirSync(tmp);}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
