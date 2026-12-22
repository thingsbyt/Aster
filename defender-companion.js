'use strict';
// Closed vocabulary only. No prompts, file names, domains, screenshots or skills
// enter this notebook. A change of model, adapter or passport starts a new study.
const {randomInt,createHash}=require('node:crypto');
const fs=require('node:fs/promises'),path=require('node:path');
const {atomic}=require('./aster-shield');
const {phases}=require('./defender-commitment');
const bridge=require('./pip-bridge'),core=require('./pip-core');
const topics=['seats','source','math'];
const facts=['start','skill','read','act','edit','test','look','pass','miss','aside','wall','partial','seats','build','verify','resume','stop','done','unknown','failed'];
const number=n=>Number.isSafeInteger(n)&&n>=0&&n<=1e8?n:0;
const windows=()=>Object.fromEntries(phases.map(x=>[x,[]]));
const blank=()=>({runs:0,verified:0,unknown:0,incomplete:0,stops:0,questions:0,wall:0,rescues:0,recovered:0,
  channels:{},recovery:'auto',decisions:[],trials:windows(),journal:[],practice:{},weak:{seats:0,source:0,math:0}});
function restore(x){
 const b=blank();
 b.decisions=bridge.restore(x?.decisions);
 b.channels=core.senses(x?.channels);
 if(['auto','prefer','standard'].includes(x?.recovery))b.recovery=x.recovery;
 for(const k of Object.keys(b))if(typeof b[k]==='number')b[k]=number(x?.[k]);
 for(const p of phases)b.trials[p]=Array.isArray(x?.trials?.[p])?x.trials[p].filter(y=>[0,1,2,3].includes(y)).slice(-48):[];
 for(const t of topics){
   b.weak[t]=Math.min(8,number(x?.weak?.[t]));
   b.practice[t]=Array.isArray(x?.practice?.[t])?x.practice[t].filter(y=>[0,1,2,3].includes(y)).slice(-24):[];
 }
 if(Array.isArray(x?.journal))b.journal=x.journal.slice(-8).filter(j=>j&&facts.includes(j.end)&&Array.isArray(j.path)).map(j=>({path:j.path.filter(p=>facts.includes(p)).slice(-12),end:j.end}));
 return b;
}
const hash=s=>createHash('sha256').update(String(s)).digest('hex').slice(0,24);
function compare(trials){
 const scores=[0,1].map(a=>{const r=trials.filter(n=>(n>>1)===a),wins=r.filter(n=>n&1).length;
   return {n:r.length,wins,mean:(wins+1)/(r.length+2)};});
 const gap=scores[1].mean-scores[0].mean;
 // Small bounded preference. Continuous exploration, rolling evidence, no
 // irreversible promotion. This is a routing heuristic, not significance.
 return {scores,lean:Math.min(...scores.map(x=>x.n))>=5&&Math.abs(gap)>=.15?(gap>0?1:0):null};
}
function lesson(b,focus){
 const list=topics.map(topic=>{
   const attempts=b.practice[topic],n=attempts.length;
   const base=attempts.filter(x=>x&1).length,hint=attempts.filter(x=>x&2).length;
   const lost=n-base;
   // Practice budget goes to observed friction, missed controls and unexplored topics.
   const priority=(focus===topic?20:0)+b.weak[topic]+(lost+1)/(n+2)+1/Math.sqrt(n+1);
   return {topic,n,base,hint,weak:b.weak[topic],priority};
 });
 return list.sort((a,b)=>b.priority-a.priority)[0];
}
class Companion {
 constructor({directory,policy=()=>({}),publish=()=>{},rand=n=>randomInt(n)}={}){
  this.file=directory&&path.join(directory,'defender-journal.json');
  this.policy=policy;this.publish=publish;this.rand=rand;this.groups={};this.focus='auto';this.name='Pip';
  this.pending=Promise.resolve();this.current=null;this.key=hash('initial');this.corrupt=false;
 }
 async load(){
  if(this.file)try{
    const d=JSON.parse(await fs.readFile(this.file,'utf8'));
    if(d.v!==1||!d.groups||typeof d.groups!=='object'||Array.isArray(d.groups))throw Error();
    for(const [k,v] of Object.entries(d.groups).slice(-16))if(/^[0-9a-f]{24}$/.test(k))this.groups[k]=restore(v);
    if(topics.includes(d.focus))this.focus=d.focus;
    if(validName(d.name)&&!(d.name==='Defender'&&!d.named))this.name=d.name;
    this.named=d.named===true;
  }catch(e){if(e.code!=='ENOENT')this.corrupt=true;}
  return this;
 }
 save(){
  if(!this.file||this.corrupt)return;
  const payload=JSON.stringify({v:1,name:this.name,named:!!this.named,focus:this.focus,groups:this.groups});
  this.pending=this.pending.then(()=>atomic(this.file,payload)).then(()=>this.error=false,()=>this.error=true);
 }
 forget(){this.groups={};this.current=null;this.corrupt=false;this.save();this.emit();}
 set({name,focus}){
  if(!validName(name)||![...topics,'auto'].includes(focus))throw Error('Use a short name and a valid topic.');
  this.named=true;this.name=name;this.focus=focus;this.save();this.emit();
 }
 select(signature){
  if(this.current)return;
  this.key=hash(signature);
 }
 get book(){return this.groups[this.key]||restore();}
 remember(b){
  delete this.groups[this.key];this.groups[this.key]=b;
  if(Object.keys(this.groups).length>16)delete this.groups[Object.keys(this.groups)[0]];
  this.save();
 }
 pause(){if(this.current)this.current.eligible=false;}
 emit(){
  if(this.current&&!this.policy().learn)this.pause();
  try{this.publish(this.snapshot());}catch{/* UI teardown must never interrupt a run. */}
 }
 snapshot(){
  const b=this.book,r=this.current,p=this.policy();
  return {name:this.name,focus:this.focus,error:!!(this.error||this.corrupt),live:!!r,
   path:r?r.path.slice():b.journal.at(-1)?.path||[],counts:{...b,channels:undefined,decisions:undefined,recovery:undefined,trials:undefined,journal:undefined,practice:undefined,weak:undefined},
   studies:phases.map(k=>({phase:k,...compare(b.trials[k])})),journal:b.journal.slice().reverse(),
   question:lesson(b,this.focus),practice:topics.map(t=>lesson(b,t)),learning:!!p.learn,active:!!p.act,mode:p.mode||'observe'};
 }
 decide(kind,arm){return bridge.record(this,kind,arm);}
 preferCheck(){return bridge.recover(this);}
 approach(kind,defaultArm=0){
  const pref=bridge.lean(this,kind);
  return Math.abs(pref)<.25?defaultArm:Number(pref>0);
 }
 start(signature,ticket=false,chat){
  this.select(signature);
  this.current={scope:chat&&bridge.scope(chat),recorded:new Set(),decision:0,path:['start'],arm:null,phase:null,aside:0,wall:false,ticket,topic:ticket?'seats':null,
    eligible:!!this.policy().learn,interventions:0};
  this.emit();
 }
 signal(code){
  const r=this.current;
  if(!r||!facts.includes(code))return;
  if(code==='aside')r.aside++;
  if(code==='wall')r.wall=true;
  if(code==='seats')r.topic='seats';
  r.path.push(code);r.path=r.path.slice(-12);this.emit();
 }
 sense(name,received){
  if(!this.policy().learn||this.corrupt||this.current?.eligible===false||typeof received!=='boolean')return;
  const b=this.book;core.sense(b.channels,name,received);this.remember(b);
 }
 action(name,ok,verified,edit){
  if(!this.current)return;
  if(['view_page','preview_screenshot','preview_capture'].includes(name))this.sense('vision',ok);
  if(!this.current.ticket&&name==='calculate_quantities')this.current.topic='math';
  if(!this.current.topic&&/^(record_evidence|read_sources_together|read_page)$/.test(name))this.current.topic='source';
  const code=!ok?'miss':edit?'edit':name==='use_skill'?'skill':name==='view_page'?'look':
   /^preview_|^draft_preview$/.test(name)?'test':verified?'pass':/read|open|search/.test(name)?'read':'act';
  this.signal(code);
 }
 rescue(phase){
  const r=this.current;
  if(!r||!phases.includes(phase))return 0;
  const policy=this.policy();
  r.interventions++;
  if(r.interventions===1&&r.eligible&&policy.learn&&policy.act){
    const {lean}=compare(this.book.trials[phase]);
    r.phase=phase;r.arm=lean===null?this.rand(2):this.rand(4)===0?1-lean:lean;
  }
  if(r.interventions===1&&r.phase)r.arm=this.approach(phase,r.arm);
  this.signal(phase);
  return r.interventions===1?r.arm||0:0;
 }
 settle(status,proof,data={}){
  const r=this.current;if(!r)return;
  const p=this.policy(),b=this.book;
  const held=r.wall||status==='paused_for_review'||status==='stopped'||data.declined;
  const trusted=['completed','incomplete'].includes(status)&&!held&&!data.steers&&!data.unscored&&!data.integrity&&!data.flagged&&!data.drift&&typeof proof==='boolean';
  const end=held?(r.wall?'wall':'stop'):status==='incomplete'||status==='failed'?'partial':
    trusted?proof?'done':'failed':'unknown';
  if(r.eligible&&p.learn){
    for(const row of b.decisions)if(r.recorded.has(row.id))row.end=end;
    b.runs++;b.questions+=r.aside;
    if(r.wall)b.wall++;
    if(r.interventions)b.rescues++;
    if(end==='done'){b.verified++;if(r.interventions)b.recovered++;}
    else if(end==='unknown')b.unknown++;
    else if(held)b.stops++;
    else b.incomplete++;
    if(r.topic&&trusted&&['partial','failed'].includes(end))b.weak[r.topic]=Math.min(8,b.weak[r.topic]+1);
    if(r.phase&&trusted&&p.act&&r.interventions===1){
      b.trials[r.phase].push(2*r.arm+Number(end==='done'));
      b.trials[r.phase]=b.trials[r.phase].slice(-48);
    }
    b.journal.push({end,path:[...r.path,end].slice(-12)});b.journal=b.journal.slice(-8);
    this.remember(b);
  }
  this.current=null;this.emit();
 }
 recordPractice(topic,report){
  if(!topics.includes(topic)||!this.policy().learn||this.current)return false;
  const b=this.book,rows=report.rows;
  if((report.suite&&report.suite!==topic)||!Array.isArray(rows)||rows.length!==2||
    rows.some(x=>!x||x.pair!==1||!Number.isInteger(x.steps)||x.steps<1||typeof x.pass!=='boolean'||/timeout|protocol error/.test(x.reason)))return false;
  const a=rows.find(x=>x.arm==='baseline'),c=rows.find(x=>x.arm==='alternative');
  if(!a||!c)return false;
  b.practice[topic]=[...b.practice[topic],Number(a.pass)+2*Number(c.pass)].slice(-24);
  b.weak[topic]=Math.max(0,b.weak[topic]-1);this.remember(b);this.emit();return true;
 }
}
function validName(s){return typeof s==='string'&&/^[\p{L}][\p{L}\p{M} '0-9-]{0,21}$/u.test(s);}
module.exports={Companion,compare,restore,lesson,topics};
