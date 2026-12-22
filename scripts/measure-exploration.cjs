'use strict';
// Reproduce with node scripts/measure-exploration.cjs --final [--save].
// Neither the default two-history pilot nor --pilot8 can score the blind
// suite or overwrite the report.
// Run in a clean process. No live site, profile, model request or user content.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {isMainThread,Worker,parentPort,workerData}=require('node:worker_threads');
const F=require('../pip-field'),D=require('../pip-discovery'),W=require('../test/field-worlds.cjs');
const N=24,checkpoints=[0,8,16],held='92b5604daf540c675616fd2d';
const seed=(...x)=>W.seed('exploration-contrast-v1',...x);
function digest(value){return createHash('sha256').update(value).digest('hex');}
const copy=x=>JSON.parse(JSON.stringify(x));

// Independent author received the observation/choice interface and everyday
// matching brief only. No solver source, other task definitions or logs.
const blindNames = ["parcelLabel", "voiceOrder", "recipeNote", "folderSearch",
                    "doorChime", "washerPower", "bikeRide", "kitchenScale"];
function blind(name, random) {
  const answer = random(7), ids = Array.from({length:7}, (_,i) => i);
  const noise = n => random(2*n+1)-n;
  const rotate = (a,k) => a.slice(k).concat(a.slice(0,k));
  const shuffle = a => {
    a = a.slice();
    for (let i=a.length-1; i>0; i--) {
      const j = random(i+1);
      [a[i],a[j]] = [a[j],a[i]];
    }
    return a;
  };
  const words = s => shuffle(s.split(" "));
  let choices, query;
  switch (name) {
    case "parcelLabel": {
      const digits = shuffle(["0","5",...words("1 2 3 4 6 7 8 9").slice(0,5)]);
      const prefix = words("PK BX RT ZK LD MR")[0];
      choices = ids.map(i => prefix+"-"+rotate(digits,i).join("").replace(/^(.{4})/,"$1-"));
      query = choices[answer].replace(/-/g," ").replace("0","O").replace("5","S");
      break;
    }
    case "voiceOrder": {
      const colors = words("blue green white red yellow black pink silver");
      const items = words("mugs bowls plates cups napkins glasses spoons forks");
      const tables = words("four eight two six ten five");
      choices = ids.map(i => "two "+colors[i%3]+" "+items[Math.floor(i/3)]+" for table "+tables[i%2]);
      query = choices[answer].replace(/^two/,"to").replace(/four$/,"for").replace(/eight$/,"ate").replace(/two$/,"too");
      break;
    }
    case "recipeNote": {
      const food = words("lentils tomatoes spinach cumin garlic feta mint basil onions peppers carrots beans rice peas");
      const rows = ids.map(i => [0,1,3].map(k => food[(i+k)%7]));
      choices = rows.map(a => [...a,"olive oil","salt"].join(", "));
      query = shuffle([...shuffle(rows[answer]).slice(0,2),"olive oil","salt"]).join(" + ");
      break;
    }
    case "folderSearch": {
      const rooms = words("garden patio kitchen porch garage bedroom balcony basement hallway");
      const jobs = words("lighting flooring painting shelving repairs wiring heating storage");
      const year = 2021+random(7), topics = ids.map(i => rooms[i%3]+" "+jobs[Math.floor(i/3)]);
      choices = topics.map(s => s+" estimates "+year+".pdf");
      const s = topics[answer], k = 1+random(s.indexOf(" ")-2);
      query = s.slice(0,k)+s[k+1]+s[k]+s.slice(k+2)+" estimate";
      break;
    }
    case "doorChime": {
      const notes = shuffle([0,2,4,5,7,9,11,12,14,16]).slice(0,7), root = 52+random(12);
      choices = ids.map(i => [root,...rotate(notes,i).map(n => n+root),root]);
      const shift = 2+random(6);
      query = choices[answer].map(n => n+shift);
      break;
    }
    case "washerPower": {
      const cycle = [18,180,230,175,25,580,620,30,340,730,450,15].map(v => v+noise(Math.floor(v/8)));
      const surge = 230+random(101), background = 35+random(55);
      choices = ids.map(i => cycle.map((v,j) => v+(j===i+2 ? surge : 0)));
      query = choices[answer].map(v => v+background+noise(6));
      break;
    }
    case "bikeRide": {
      const speeds = [0,12,19,25,17,9,0,14,22,28,23,16,8,0].map(v => v ? v+noise(3) : 0);
      const boost = 8+random(5), missed = 10+random(3);
      choices = ids.map(i => speeds.map((v,j) => v+(j===i+2 || j===i+3 ? boost : 0)));
      query = choices[answer].filter((_,j) => j!==missed).map(v => Math.max(0,v+noise(1)));
      break;
    }
    case "kitchenScale": {
      let total = 0;
      const grams = Array.from({length:10}, () => total+=40+5*random(19)), extra = 35+5*random(6);
      choices = ids.map(i => grams.map((v,j) => v+(j>=i+1 ? extra : 0)));
      query = choices[answer].map(g => Math.round(g/2.83495));
      break;
    }
    default: throw new Error("Unknown test");
  }
  return {query,choices,answer};
}

function courses(history,final){
 const groups={
  practice:F.families.map((name,i)=>({name,rows:F.cases(i,seed('practice',history,i),N)})),
  transfer:W.names.map(name=>({name,rows:W.make(name,seed('transfer',history),N)}))
 };
 if(final)groups.blind=blindNames.map(name=>{
  const r=W.random(seed('blind',history,name));
  return {name,rows:Array.from({length:N},()=>blind(name,r))};
 });
 if(final)groups.near=[{
  name:'Fresh observation changes',
  rows:require('../pip-exploration').challenges(seed('near',history),128)
 }];
 for(const domain of Object.values(groups).flat()){
  assert.equal(domain.rows.length,domain===groups.near?.[0]?128:N);
  for(const {query,choices,answer} of domain.rows){
   assert.equal(choices.length,7);
   if(domain!==groups.near?.[0])assert.equal(choices.map(v=>JSON.stringify(v)).filter(v=>v===JSON.stringify(choices[answer])).length,1);
   assert.ok(Number.isInteger(answer)&&answer>=0&&answer<7&&query.length>0);
  }
 }
 return groups;
}
const blank=()=>({n:0,duplicateChoices:0,ambiguousTarget:0,base:0,random:0,active:0,baseAbstain:0,randomAbstain:0,activeAbstain:0,
 gainedVsBase:0,lostVsBase:0,gainedVsRandom:0,lostVsRandom:0});
function add(target,row){
 for(const field of Object.keys(row))target[field]=(target[field]||0)+row[field];
 return target;
}
function compare(rows,b,c){
 const out=blank();
 for(const {query,choices,answer} of rows){
  const keys=choices.map(v=>JSON.stringify(v));
  out.duplicateChoices+=+(new Set(keys).size<keys.length);
  out.ambiguousTarget+=+(keys.filter(v=>v===keys[answer]).length>1);
  const x=D.match(b.memory,query,choices).index;
  const y=F.match(c,query,choices).index;
  const z=F.match(b,query,choices).index;
  for(const i of [x,y,z])assert.ok(Number.isInteger(i)&&i>=-1&&i<choices.length);
  out.n++;
  out.base+=+(x===answer);out.random+=+(y===answer);out.active+=+(z===answer);
  out.baseAbstain+=+(x<0);out.randomAbstain+=+(y<0);out.activeAbstain+=+(z<0);
  out.gainedVsBase+=+(x!==answer&&z===answer);out.lostVsBase+=+(x===answer&&z!==answer);
  out.gainedVsRandom+=+(y!==answer&&z===answer);out.lostVsRandom+=+(y===answer&&z!==answer);
 }
 assert.equal(out.active-out.base,out.gainedVsBase-out.lostVsBase);
 assert.equal(out.active-out.random,out.gainedVsRandom-out.lostVsRandom);
 return out;
}
function budget(){
 return {tried:0,probes:0,kept:0,validations:0,nominated:0};
}
function account(log,x){
 const {tried,probes,kept}=x.last;
 for(const n of [tried,probes,Number(kept)])assert.ok(Number.isSafeInteger(n)&&n>=0,'Invalid budget count');
 add(log,{tried,probes,kept:Number(kept),validations:x.last.tests,nominated:+!!x.last.rule});
}
function measure({index,final}){
 const A=require('../pip-exploration'),history=seed(final?held:'pilot',index);
 const snapshots={},cost={coreTries:0,active:budget(),random:budget()};
 let b=F.bank(),random;
 snapshots[0]=[b,b];
 for(let at=1;at<=checkpoints.at(-1);at++){
  const s=seed('train',history,at);
  b=copy(F.round(b,{seed:s,at,curriculum:'explore'}));
  assert.ok(F.valid(b));
  random=copy(A.advance(random,b.memory,s,'random'));
  cost.coreTries+=b.history[0].tries;
  account(cost.active,b.explore);account(cost.random,random);
  if(checkpoints.includes(at)){
   // The live title calibrations belong to the active branch only. These
   // experiments use the matcher alone and exclude the live resolver.
   const a={...b,applications:[],undo:null}, c={...a,explore:random};
   assert.ok(F.valid(a)&&F.valid(c));
   snapshots[at]=copy([a,c]);
  }
 }
 cost.active.skills=b.explore.skills.length;cost.random.skills=random.skills.length;
 // Generate the exam only after training. All conditions in a history
 // get identical core predictions, choices, labels and exam examples.
 const groups=courses(history,final),summary={},byDomain={};
 for(const t of checkpoints){
  const pair=snapshots[t],check=digest(JSON.stringify(pair));
  const row=summary[t]={};
  for(const [g,domains] of Object.entries(groups)){
   const aggregate=row[g]=blank();
   for(const {name,rows} of domains){
    const entry=compare(rows,...pair);
    add(aggregate,entry);
    if(t===checkpoints.at(-1))(byDomain[g]??={})[name]=entry;
   }
   if(t===0)assert.equal(aggregate.gainedVsBase+aggregate.lostVsBase+aggregate.gainedVsRandom+aggregate.lostVsRandom,0);
  }
  assert.equal(digest(JSON.stringify(pair)),check,'Scoring must be read only');
 }
 return {index,history,cost,summary,byDomain,examDigest:digest(JSON.stringify(groups))};
}
// One observation per independently initialized history. The 24 repeated
// queries in a domain are correlated and do not determine precision here.
function signs(w,l){
 const n=w+l;
 if(!n)return 1;
 const end=Math.min(w,l);
 let term=1,count=1;
 for(let k=1;k<=end;k++){term*=((n+1-k)/k);count+=term;}
 return Math.min(1,2*count/(2**n));
}
function pool(rows){
 const out=blank();
 for(const row of rows)add(out,row);
 for(const key of ['base','random']){
  const wins=rows.filter(r=>r.active>r[key]).length,losses=rows.filter(r=>r.active<r[key]).length;
  out['historiesVs'+(key==='base'?'Base':'Random')]={wins,ties:rows.length-wins-losses,losses,signP:signs(wins,losses)};
 }
 return out;
}
async function benchmark(final,pilot8=false){
 const start=performance.now(),count=final?16:pilot8?8:2,jobs=Math.min(count,4);
 const pending=Array.from({length:count},(_,i)=>i),histories=[];
 async function work(){
  while(pending.length){
   const index=pending.shift();
   const answer=await new Promise((resolve,reject)=>{
    const w=new Worker(__filename,{workerData:{index,final}});
    w.once('message',resolve);w.once('error',reject);
    w.once('exit',code=>reject(Error('Worker exited without a result ('+code+')')));
   });
   histories[index]=answer;
  }
 }
 await Promise.all(Array.from({length:jobs},work));
 assert.equal(new Set(histories.map(h=>h.examDigest)).size,count);
 const totals={},byDomain={};
 for(const t of checkpoints){
  const groups=totals[t]={};
  for(const g of Object.keys(histories[0].summary[t])){
   groups[g]=pool(histories.map(h=>h.summary[t][g]));
   if(t===checkpoints.at(-1)){
    const results=byDomain[g]={};
    for(const name of Object.keys(histories[0].byDomain[g]))
     results[name]=pool(histories.map(h=>h.byDomain[g][name]));
   }
  }
 }
 const cost={coreTries:0,active:budget(),random:budget()};
 for(const h of histories){
  cost.coreTries+=h.cost.coreTries;
  for(const k of ['active','random'])add(cost[k],h.cost[k]);
  delete h.byDomain;
 }
 const sourceFiles=['pip-field.js','pip-discovery.js','pip-exploration.js','pip-recipe.js','test/field-worlds.cjs','scripts/measure-exploration.cjs'];
 const sourceSha256=Object.fromEntries(sourceFiles.map(name=>[name,digest(fs.readFileSync(path.join(__dirname,'..',name)))]));
 return {
  mode:final?'final':'pilot',root:final?held:'pilot',histories:count,checkpoints,perDomain:N,nearPerHistory:128,
  design:[
   'Models share one core per history. Base uses the core alone. Active and random add the same capped exploration procedure with different challenge choices.',
   'Actual search counts are reported separately. Skills counts are sums of final sizes. Only nominated rules incur the additional ordinary-case checks and the two arms may differ in compute cost. Elapsed time covers the entire run, including scoring and process costs.',
   'Cases are scored once per condition at each checkpoint. They are withheld from training. Abstentions are misses. Wins and losses at history level compare counts on identical cases.',
   'Practice uses unseen samples from the eight training families. Transfer uses the twelve existing external generators. Blind uses eight separately authored synthetic everyday distortions withheld from the pilot.',
   'Near uses 128 fresh observation changes per history from the same generator as exploration. Every condition sees the same samples even if a transformation loses information. Ambiguous targets are counted using the original source index. No cases were replaced or removed.',
   'These tasks are synthetic seven-choice matching. Neither the exam size nor the number of cases implies that many independent real tasks. A history is the replication unit. signP is the two-sided exact binomial sign test on non-tied histories. Values are unadjusted exploratory comparisons.'
  ],cost,totals,byDomain,perHistory:histories,sourceSha256,
  runtime:{node:process.version,workers:jobs,elapsedSeconds:+((performance.now()-start)/1000).toFixed(2)}
 };
}
if(!isMainThread&&require.main===module)parentPort.postMessage(measure(workerData));
else if(require.main===module){
 const final=process.argv.includes('--final');
 if(!final&&process.argv.includes('--save'))throw Error('Only final results may be saved.');
 benchmark(final,process.argv.includes('--pilot8')).then(report=>{
  console.table(Object.entries(report.totals).flatMap(([round,group])=>Object.entries(group).map(([suite,r])=>({
   round,suite,n:r.n,base:r.base,random:r.random,active:r.active,added:r.gainedVsBase,lost:r.lostVsBase
  }))));
  console.log(JSON.stringify({cost:report.cost,runtime:report.runtime}));
  if(final&&process.argv.includes('--save'))fs.writeFileSync(path.join(__dirname,'results','exploration.json'),JSON.stringify(report,null,2)+'\n');
 }).catch(e=>{console.error(e);process.exitCode=1;});
}
module.exports={benchmark};
