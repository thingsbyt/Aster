'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto');
const {atomic}=require('./atomic-write');

// The learner gets counters and enumerations only. It cannot replay a tool,
// inspect a conversation or grant itself permission to perform any action.
const families=['build','research','browse','analysis','team','general'];
const statuses=['completed','incomplete','failed','stopped'];
const reasons=['none','unknown','unverified','missing','stalled','error','timeout','limit',
 'blocked','permission','approval','privacy','payment','manual','cancelled','stopped','unavailable'];
const strategies=['inspect','change','verify','resume'];
// Only an extraction outcome for a distinct, permitted same-target reader.
// It is deliberately separate from the final answer's verification grade.
const readers=['read_article','read_page','draft_search'];
const tactics={
 inspect:'Inspect current state and the last error before deciding what to change.',
 change:'Test a different permitted approach instead of repeating the same operation.',
 verify:'Define the required evidence first, then independently check the result.',
 resume:'Verify the last saved checkpoint and preserve valid work before continuing.'
};
const limit=384,maxCount=1000000;
const integer=(x,max)=>Number.isSafeInteger(x)&&x>=0&&x<=max;
const allowed=p=>{try{return (typeof p==='function'?p():p)===true}catch{return false}};
const digest=rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
// Optional numeric columns keep version 1 counters usable after rollback.
function column(data,name,bound){
 const values=data[name];
 return Array.isArray(values)&&values.length===data.rows.length&&
   values.every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=bound)&&
   data[name+'Digest']===digest([data.digest,values])?values:data.rows.map(()=>0);
}
// [family, actual slots or 0, existing draft, status, grade, actions, errors,
// checks, recovery attempts, elapsed ms, reason, observed strategy bitmask]
function valid(r){
 if(!Array.isArray(r)||r.length!==12)return false;
 const [family,slots,draft,status,verified,,,,,ms,reason,mask]=r;
 return integer(family,families.length-1)&&integer(slots,65535)&&integer(draft,1)&&
  integer(status,statuses.length-1)&&integer(verified,1)&&r.slice(5,9).every(n=>integer(n,maxCount))&&
  integer(ms,604800000)&&integer(reason,reasons.length-1)&&integer(mask,15)&&
  (!verified||(status===0&&reason===0&&r[7]>0));
}
function totals(){
 return {runs:0,completed:0,verified:0,failed:0,incomplete:0,stopped:0,actions:0,errors:0,
  checks:0,recoveries:0,recovered:0,elapsedMs:0};
}
function tally(t,[,,,status,verified,actions,errors,checks,recoveries,elapsedMs]){
 t.runs++;t[statuses[status]]++;t.verified+=verified;t.actions+=actions;t.errors+=errors;
 t.checks+=checks;t.recoveries+=recoveries;t.recovered+=Number(verified&&recoveries>0);t.elapsedMs+=elapsedMs;
}
// A handoff, approval wait or explicit stop is not a failed tactic.
function comparable(r){return r[3]!==3&&r[10]<reasons.indexOf('blocked')&&(r[4]||r[3]!==0)}
function issue(r){
 if(r[4])return '';
 const reason=reasons[r[10]];
 if(reason==='limit'||reason==='timeout')return 'ran out of time or budget';
 if(reason==='missing')return 'lacked a required result';
 if(reason==='stalled'||r[8]>1)return 'stalled or required multiple retries';
 if(reason==='error'||r[6])return 'ended with unresolved errors';
 return 'ended without verification';
}
function adviceFor(rows,context){
 if(!context)return '';
 const [family,slots,draft]=context;
 const similar=rows.filter(r=>r[0]===family&&r[1]===slots&&r[2]===draft&&comparable(r)).slice(-12);
 // Stay quiet after two verified results or without a repeated difficulty.
 const recent=similar.slice(-4),latest=recent.slice(-2).reverse().find(r=>!r[4]);
 if(!latest)return '';
 const what=issue(latest),misses=recent.filter(r=>issue(r)===what);
 if(misses.length<2)return '';
 const observation=misses.length+' of '+recent.length+' recent comparable '+families[family]+' runs '+what+'. ';
 // Compare recorded recoveries only. Mixed tactics cannot earn individual
 // credit, and a run is never evidence that an alternative would have failed.
 const ranked=strategies.map((strategy,i)=>{
  const trials=similar.filter(r=>r[8]>0&&r[11]===(1<<i));
  const hits=trials.filter(r=>r[4]).length;
  return {strategy,hits,n:trials.length,latest:trials.at(-1)?.[4],score:(hits+1)/(trials.length+2)};
 }).filter(t=>t.latest&&t.hits>=2&&t.score>.5).sort((a,b)=>b.score-a.score||b.n-a.n);
 const best=ranked[0];
 if(best)return observation+best.hits+' of '+best.n+' comparable recoveries using '+best.strategy+
  ' ended verified. '+tactics[best.strategy];
 if(what==='ran out of time or budget')return observation+'Test the smallest useful result first and leave time to verify it.';
 if(what==='stalled or required multiple retries')return observation+tactics.change;
 if(what==='ended with unresolved errors')return observation+tactics.inspect;
 return observation+(draft?tactics.resume:tactics.verify);
}
class OutcomeLearner{
 constructor({folder,enabled=true,act=true}={}){
  this.file=folder?path.join(folder,'pip-outcomes-v1.json'):null;
  this.policy=enabled;this.act=act;this.persistent=false;this.corrupt=false;
  this.rows=[];this.reads=[];this.emptyReads=[];this.skills=[];this.tickets=new WeakMap();this.queue=Promise.resolve();
 }
 get enabled(){return allowed(this.policy)}
 async load(){
  if(!this.file)return this;
  this.queue=this.queue.then(async()=>{
   try{
    const st=await fs.lstat(this.file);
    if(!st.isFile()||st.size>65536)throw Error();
    const data=JSON.parse(await fs.readFile(this.file,'utf8'));
    if(data?.version!==1||!Array.isArray(data.rows)||data.rows.length>limit||
       !data.rows.every(valid)||data.digest!==digest(data.rows))throw Error();
    this.reads=column(data,'reads',readers.length);
    this.emptyReads=column(data,'emptyReads',2);
    this.skills=column(data,'skills',2**48-1);
    this.rows=data.rows;this.corrupt=false;this.persistent=true;
   }catch(e){
    this.rows=[];this.reads=[];this.emptyReads=[];this.skills=[];this.corrupt=e.code!=='ENOENT';this.persistent=!this.corrupt;
   }
  });
  await this.queue;return this;
 }
 begin({family,slots,hasDraft,eligible=true}={}){
  const f=families.indexOf(family);
  if(!this.enabled||eligible!==true||f<0)return {ticket:null,advice:''};
  const ticket=Object.freeze({}),context=[f,integer(slots,65535)?slots:0,Number(hasDraft===true)];
  this.tickets.set(ticket,context);
  return {ticket,advice:allowed(this.act)?adviceFor(this.rows,context):''};
 }
 recovery(ticket,reader,mode='error'){
  const context=this.tickets.get(ticket),id=readers.indexOf(reader)+1;
  if(!context||!id||!this.enabled||!allowed(this.act)||this.corrupt)return false;
  // Older ledgers pooled thrown errors with empty pages. Keep that history
  // for the original error path. An empty result now needs its own evidence.
  const samples=mode==='error'?this.reads:mode==='empty'&&id<=2?this.emptyReads:null;
  if(!samples)return false;
  // Transfer across topics, never across distinct failure directions. Two
  // recent successful switches enable earlier observation. A miss retires
  // the recommendation immediately, until two more switches succeed.
  let hits=0;
  for(let i=this.rows.length-1;i>=Math.max(0,this.rows.length-64);i--){
   if(this.rows[i][1]!==context[1]||Math.abs(samples[i])!==id)continue;
   if(samples[i]<0)return false;
   if(++hits>=2)return true;
  }
  return false;
 }
 // Fingerprint only the screened skill version, never the request. Positive
 // entries mean a repeated tool stall, negative entries reset the count
 // after a checked result or one trial without the suggestion.
 workflow(ticket,text){
  const context=this.tickets.get(ticket);
  if(!context||!this.enabled||!allowed(this.act)||this.corrupt||!text)return 0;
  const key=createHash('sha256').update(text).digest().readUIntBE(0,6);
  let stalls=0;
  for(let i=this.rows.length-1;i>=Math.max(0,this.rows.length-64);i--){
   if(Math.abs(this.skills[i])!==key||context.some((v,k)=>v!==this.rows[i][k]))continue;
   if(this.skills[i]<0)break;
   if(++stalls===2)return -key;
  }
  return key;
 }
 async finish(ticket,result={}){
  const context=this.tickets.get(ticket);
  if(!context)return this.summary();
  this.tickets.delete(ticket);
  if(!this.enabled||!result||result.eligible===false)return this.summary();
  const {status,actions=0,errors=0,checks=0,recoveries=0,elapsedMs=0,reason='none'}=result;
  const code=reasons.includes(reason)?reasons.indexOf(reason):1;
  const verified=Number(status==='completed'&&result.verified===true&&checks>0&&code===0);
  const mask=Array.isArray(result.strategies)?strategies.reduce((m,s,i)=>result.strategies.includes(s)?m|(1<<i):m,0):0;
  const row=[...context,statuses.indexOf(status),verified,actions,errors,checks,recoveries,elapsedMs,code,mask];
  if(!valid(row))return this.summary();
  this.rows.push(row);
  const read=result.read,reader=readers.indexOf(read?.from)+1;
  const admissible=reader&&typeof read.ok==='boolean'&&code!==1&&code<reasons.indexOf('blocked')&&
   (status==='completed'||status==='incomplete'&&!read.ok);
  const sample=admissible?(read.ok?reader:-reader):0;
  this.reads.push(read?.mode===undefined||read.mode==='error'?sample:0);
  this.emptyReads.push(read?.mode==='empty'&&reader<=2?sample:0);
  this.skills.push(allowed(this.act)&&Number.isSafeInteger(result.skill)&&Math.abs(result.skill)<2**48?result.skill:0);
  if(this.rows.length>limit){this.rows.shift();this.reads.shift();this.emptyReads.shift();this.skills.shift();}
  if(this.file&&!this.corrupt){
   const epoch=this.tickets;
   this.queue=this.queue.then(async()=>{
    if(epoch!==this.tickets||this.corrupt)return;
    const rows=this.rows.slice(),data={version:1,rows,digest:digest(rows)};
    for(const name of ['reads','emptyReads','skills'])if(this[name].some(Boolean)){
     data[name]=this[name].slice();data[name+'Digest']=digest([data.digest,data[name]]);
    }
    await fs.mkdir(path.dirname(this.file),{recursive:true});
    await atomic(this.file,JSON.stringify(data));
    this.persistent=true;
   }).catch(()=>{this.persistent=false});
   await this.queue;
  }
  return this.summary();
 }
 summary(){
  const enabled=this.enabled,active=enabled&&allowed(this.act);
  const s={enabled,active,persistent:this.persistent,corrupt:this.corrupt,window:limit,
   ...totals(),byFamily:{},bySlots:{},byStrategy:{},advice:active?adviceFor(this.rows,this.rows.at(-1)):''};
  for(const r of this.rows){
   tally(s,r);tally(s.byFamily[families[r[0]]]??=totals(),r);tally(s.bySlots[r[1]]??=totals(),r);
   for(let i=0;i<strategies.length;i++)if(r[11]&(1<<i))tally(s.byStrategy[strategies[i]]??=totals(),r);
  }
  return s;
 }
 async forget(){
  this.rows=[];this.reads=[];this.emptyReads=[];this.skills=[];this.tickets=new WeakMap();
  if(!this.file)return;
  const work=this.queue.then(async()=>{
   await fs.rm(this.file,{force:true});this.corrupt=false;this.persistent=true;
  });
  this.queue=work.catch(()=>{this.persistent=false});
  await work;
 }
}
module.exports={OutcomeLearner};
