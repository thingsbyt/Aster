'use strict';
// Offline, held-out local retrieval. No vectors, external services or user
// files. The encoder is optional in Aster. This measures the BM25 path.
// Add --baseline=path/to/Aster_0.22.0 for a byte-for-byte JSON comparison
// of the off arm against the original LocalWiki. Use --details for all rows.
// --seeds=5 repeats the trained arm with five independent training histories.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {LocalWiki}=require('../local-wiki'),D=require('../pip-discovery');
const R=require('../pip-resolver'),F=require('../pip-field'),H=require('../pip-field-host');
const base=path.resolve(__dirname,'..');
const previous=process.argv.find(x=>x.startsWith('--baseline='))?.slice(11);
const Original=previous?require(path.resolve(previous,'local-wiki.js')).LocalWiki:null;
const tokens=s=>s.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
const joined=s=>tokens(s).join('');
const code=s=>tokens(s).map(w=>w[0]).join('').toUpperCase();
const clean=s=>s.replace(/\s+/g,' ').trim();
function releases(){
 const list=[];
 for(const name of fs.readdirSync(base).sort()){
  if(!/^CHECKS_0\.(?:[6-9]|1\d|2[0-2])\.\d+\.md$/.test(name))continue;
  const source=fs.readFileSync(path.join(base,name),'utf8');
  for(const m of source.matchAll(/^#{2,} +([^\r\n]+)/gm)){
   const title=clean(m[1]),content=clean(source.slice(m.index+m[0].length).split(/\r?\n#/)[0]).slice(0,500);
   list.push({title,content});
  }
 }
 return list;
}
function npmManual(){
 const bin=path.dirname(process.execPath);
 const root=[path.join(bin,'node_modules/npm'),path.resolve(bin,'../lib/node_modules/npm'),path.resolve(bin,'../share/nodejs/npm')]
  .find(root=>fs.existsSync(path.join(root,'docs/content/commands/npm-install.md')));
 if(!root)return null;
 const dir=path.join(root,'docs/content/commands'),records=[];
 for(const name of fs.readdirSync(dir).sort()){
  if(!/^npm-.+\.md$/.test(name))continue;
  const src=fs.readFileSync(path.join(dir,name),'utf8');
  const title=src.match(/^description: +([^\r\n]+)/m)?.[1];
  if(!title)continue;
  const text=src.split(/^### Description\s*$/m)[1]||src.split(/^---\s*$/m)[2]||'';
  records.push({title,content:clean(text).slice(0,500)});
 }
 return {records,version:JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version};
}
function fixtures(){
 const hand=require('./field-exam.json').map(([title,content,clear,irregular])=>({title,content,clear,irregular}));
 const manual=npmManual();
 return {npmVersion:manual?.version||'unavailable',corpora:{everyday:hand,releases:releases(),...(manual?{npm:manual.records}:{})}};
}
// Preserve the first occurrence of a duplicated heading and remove exact
// title overlap with calibration. Never use these cases to fit a threshold.
function records(rows){
 const seen=new Set(require('../aster-handbook').sections.map(x=>joined(x.title)));
 return rows.filter(({title})=>{
  const key=joined(title);
  if(tokens(title).length<2||seen.has(key))return false;
  seen.add(key);return true;
 }).map(({title,content},i)=>({id:String(i),title,content,freshness:'fresh',shelf:'reference',provenance:'offline test'}));
}
function questions(rows,source){
 const tests=[];
 for(const {id,title} of rows){
  const original=source.find(x=>x.title===title);
  const add=(kind,query,remove=false)=>tests.push({kind,query,expected:remove?null:id,remove:remove?id:null});
  add('clear',original.clear||title);
  let query=original.irregular;
  if(!query){
   const i=Number(id),abbr=code(title);
   // Rotate query formats by the manual's order. The typo operation swaps
   // neighbours instead of deleting characters as in calibration.
   if(i%3===0&&abbr.length>=3&&rows.filter(x=>code(x.title)===abbr).length===1)query=abbr;
   else if(i%3===1)query=tokens(title).map(s=>s.length<4?s:s[0]+s[2]+s[1]+s.slice(3)).join(' ');
   else query=joined(title);
  }
  add('irregular',query);
  // Exact same cue and distractors after withholding the intended record.
  // BM25 may still surface related text. Count wrong top hits in all arms.
  add('absent',query,true);
  tests.push({kind:'changedID',query:joined(title)+'6093',expected:null,remove:null});
 }
 return tests;
}
function train(seed){
 let bank=F.bank();
 const draw=D.random(seed);
 for(let i=1;i<=12;i++)bank=F.round(bank,{seed:1+draw(2147483646),at:i,auto:true});
 bank=JSON.parse(JSON.stringify(bank));
 assert.ok(F.valid(bank));
 return bank;
}
function counts(){return {n:0,right:0,wrong:0,empty:0,suggestions:0};}
function tally(c,hit,expected){
 c.n++;
 if(!hit)c.empty++;
 else if(hit.id===expected)c.right++;
 else c.wrong++;
 if(hit?.tentative)c.suggestions++;
}
async function evaluate(source,histories,file,report){
 const rows=records(source),cases=questions(rows,source);
 const table={},sample=[];
 let pool=rows;
 const config={file,library:{list:()=>pool}};
 const baseline=Original&&new Original(config);
 const control=R.certify(D.empty());
 assert.ok(control);
 const off=new LocalWiki(config),cold=new LocalWiki(config);
 cold.center={titleSuggestion:(r,q)=>R.resolve(control,r,q)};
 const runs=histories.map(({bank,summary})=>{
  const state={cfg:{playground:true},d:{discovery:bank},g:{enabled:()=>true},s:{policy:()=>({learn:true,act:true})},school:{stopped:false}};
  const learned=new LocalWiki(config);
  learned.center={titleSuggestion:(r,q)=>H.resolve(state,r,q)};
  return {learned,summary};
 });
 for(const {kind,query,expected,remove} of cases){
  const summary=table[kind]??={off:counts(),cold:counts(),learned:counts(),gainsOverCold:0,lossesToCold:0};
  const args={query,scope:'sources'};
  pool=remove===null?rows:rows.filter(x=>x.id!==remove);
  const before=await off.search(args);
  if(baseline)assert.deepEqual(before,await baseline.search(args));
  const outputs={off:before,cold:await cold.search(args)};
  const predictions=[];
  for(const {learned,summary:stats} of runs){
   const outcome=await learned.search(args);
   if(before.results.length)assert.deepEqual(outcome,before);
   const hit=outcome.results[0];
   tally(stats[kind]??=counts(),hit,expected);
   if(!outputs.learned)outputs.learned=outcome;
   predictions.push(hit?.id??null);
  }
  const row={kind,query,expected};
  for(const [arm,output] of Object.entries(outputs)){
   const hit=output.results[0];
   if(before.results.length)assert.deepEqual(before,output);
   if(hit?.tentative){
    assert.equal(before.results.length,0);
    assert.equal(output.results.length,1);
    assert.ok(pool.some(x=>x.id===hit.id&&x.content.startsWith(hit.snippet)));
   }
   tally(summary[arm],hit,expected);
   row[arm]=hit?.id??null;
  }
  if(row.learned===expected&&row.cold!==expected)summary.gainsOverCold++;
  if(row.learned!==expected&&row.cold===expected)summary.lossesToCold++;
  if(report)sample.push({...row,predictions});
  else if(row.learned!==null&&row.learned!==expected)sample.push(row);
 }
 return {titles:rows.length,tests:cases.length,table,...(report?{titlesByID:rows.map(x=>x.title),answers:sample}:{wrongTopHits:sample})};
}
async function main(){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'aster-retrieval-'));
 try{
  const n=Number(process.argv.find(x=>x.startsWith('--seeds='))?.slice(8)??1);
  assert.ok(Number.isInteger(n)&&n>=1&&n<=20,'Choose 1 to 20 training seeds');
  const histories=Array.from({length:n},(_,i)=>{
   const seed=(20261216+Math.imul(i,0x9e3779b1))>>>0;
   const bank=train(seed);
   return {bank,before:JSON.stringify(bank),summary:{seed,promotion:F.summary(bank).resolver}};
  });
  const bank=histories[0].bank,{corpora,npmVersion}=fixtures(),sets={};
  for(const [name,rows] of Object.entries(corpora))
   sets[name]=await evaluate(rows,histories,path.join(folder,'unused.json'),process.argv.includes('--details'));
  for(const run of histories)assert.equal(JSON.stringify(run.bank),run.before);
  console.log(JSON.stringify({npmVersion,verifiedAgainstOriginal:!!Original,
   rounds:bank.memory.round,promotion:F.summary(bank).resolver,
   arms:{off:'BM25',cold:'BM25 + calibrated untrained overlap',learned:'BM25 + calibrated trained suggestions'},
   counts:'A right hit identifies the requested record. Empty is correct on absent and changedID probes. Repeated probes share titles.',
   sets,trainingHistories:histories.map(h=>h.summary),
   note:'Per-corpus tables show the first seed. Training histories repeat the same queries with independent initial seeds.'},null,2));
 }finally{fs.rmdirSync(folder);}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});

module.exports={fixtures,records,questions,evaluate};
