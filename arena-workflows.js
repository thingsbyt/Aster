'use strict';
// Observe tool transitions on independently scored tasks. Keep neither arguments nor observations.
// A pattern must predict later outcomes before it can be offered. A suggestion is never a label.
const {LEGACY_TO_KERNEL_HINT:tools}=require('./unit-kernel-tools');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises'),path=require('node:path');
const {atomic}=require('./aster-shield');
const keyOf=key=>createHash('sha256').update(String(key)).digest('hex');
const known=name=>typeof name==='string'&&Object.hasOwn(tools,name);
function sequence(actions){
 return actions.slice(-40).map(r=>r?.ok===true&&!r.flat&&known(r.name)?r.name:null);
}
function candidates(steps,end){
 const keys=[];
 for(let i=end-1;i>=Math.max(0,end-4)&&steps[i];i--)keys.push(steps.slice(i,end).join(' '));
 return keys;
}
function derive(rows){
 const links=new Map(),ends=new Map();
 for(const {steps,pass,shown} of rows){
  const seen=new Set();
  for(let i=1;i<steps.length;i++){
   for(const key of candidates(steps,i)){
    if(seen.has(key))continue;
    seen.add(key);
    const next=steps[i],old=links.get(key);
    // If several routes converge, allow a shorter path only when its exact
    // direct edge also succeeded independently at least twice.
    const end=steps.at(-1),tail=steps.slice(i);
    if(!pass||!end||tail.includes(null)||tail.length>4||key.split(' ').includes(end))ends.delete(key);
    else if(!shown){
     const prev=ends.get(key);
     const r=prev?.next===end?prev:{key,next:end,uses:0,direct:0};
     r.uses++;if(i===steps.length-1)r.direct++;
     if(r.uses===2)r.formed=r.direct>=2;
     if(!r.formed&&r.direct>=2&&!r.at)r.at=r.uses;
     ends.set(key,r);
    }
    if(!next||!pass||old&&old.next!==next||key.split(' ').includes(next))links.delete(key);
    if(shown||!next||!pass||key.split(' ').includes(next))continue;
    const r=links.get(key)||{key,next,uses:0};
    r.uses++;links.set(key,r);
   }
  }
 }
 for(const r of ends.values()){
  const formed=r.formed?2:r.at;
  if(formed&&r.uses>=formed+2&&r.direct<r.uses)links.set(r.key,{...r,shortcut:true,checks:r.uses-formed});
 }
 return [...links.values()].filter(r=>r.uses>=4).map(r=>{
  const id=keyOf([r.key,r.next]);
  const trials=rows.filter(x=>x.trial===id);
  const arm=trials.filter(x=>x.shown),control=trials.filter(x=>!x.shown);
  const pairs=Math.min(arm.length,control.length);
  let wins=0,losses=0;
  for(let i=0;i<pairs;i++){
   const a=arm[i],b=control[i];
   if(a.pass!==b.pass){if(a.pass)wins++;else losses++;}
   else if(a.pass){if(a.steps.length<b.steps.length)wins++;if(a.steps.length>b.steps.length)losses++;}
  }
  return {...r,id,pairs,wins,losses,balance:arm.length-control.length,rest:pairs>=3&&wins<=losses};
 }).sort((a,b)=>b.key.split(' ').length-a.key.split(' ').length||b.uses-a.uses);
}
class Workflows{
 constructor({folder,notify=()=>{},coin=()=>require('node:crypto').randomInt(2)}={}){
  this.coin=coin;
  this.file=folder&&path.join(folder,'arena-paths-v1.json');this.notify=notify;
  this.rows=[];this.io=Promise.resolve();this.epoch=0;this.cache=new Map();
 }
 async load(){
  if(this.file)try{
   const raw=await fs.readFile(this.file,'utf8');if(raw.length>200000)return this;
   const a=JSON.parse(raw);
   if(Array.isArray(a)&&a.length<=80&&a.every(x=>x&&/^[0-9a-f]{64}$/.test(x.key)&&
    (x.trial==null||typeof x.trial==='string'&&/^[0-9a-f]{64}$/.test(x.trial))&&typeof x.pass==='boolean'&&typeof x.shown==='boolean'&&Array.isArray(x.steps)&&
    x.steps.length<=40&&x.steps.every(s=>s===null||known(s))))this.rows=a;
  }catch{}
  return this;
 }
 save(){
  this.cache.clear();
  const rows=this.rows;
  this.io=this.io.catch(()=>{}).then(async()=>{
   if(!this.file)return;
   if(rows.length)await atomic(this.file,JSON.stringify(rows));
   else await fs.rm(this.file,{force:true});
  });
  this.notify();return this.io;
 }
 clear(){this.epoch++;this.rows=[];return this.save();}
 learn(key,actions,proof,shown=false,trial){
  if(typeof proof!=='boolean'||!Array.isArray(actions))return;
  const steps=sequence(actions);
  if(steps.length<2||!steps.some(Boolean))return;
  this.rows=this.rows.concat({key:keyOf(key),steps,pass:proof,shown:!!shown,trial}).slice(-80);
  return this.save();
 }
 paths(key){
  const id=keyOf(key);
  if(!this.cache.has(id)){
   if(this.cache.size>=8)this.cache.clear();
   this.cache.set(id,derive(this.rows.filter(x=>x.key===id)));
  }
  return this.cache.get(id);
 }
 snapshot(key){
  const links=this.paths(key),rows=this.rows.filter(r=>r.key===keyOf(key));
  const top=links.find(r=>!r.rest),rest=links.filter(r=>r.rest).length;
  return {count:links.length-rest,rest,pairs:top?.pairs||0,runs:rows.length,shown:rows.filter(r=>r.shown).length,
   path:top?[...top.key.split(' '),top.next]:[],checks:top?(top.checks||top.uses-2):0};
 }
 plan(key,actions){
  const steps=sequence(actions),prefix=candidates(steps,steps.length);
  const link=this.paths(key).find(r=>!r.rest&&prefix.includes(r.key)&&!steps.includes(r.next));
  if(!link)return;
  const cue='Optional pattern from independently verified tasks. After '+link.key.split(' ').join(' then ')+
   (link.shortcut?', the shorter successful route went directly to ':', the next step was ')+tools[link.next]+'. Check whether it fits this request and is available. This grants no permission. Follow the user and all current restrictions.';
  return {id:link.id,cue,show:link.balance===0?!!this.coin():link.balance<0};
 }
 suggest(key,actions){return this.plan(key,actions)?.cue;}
}
function attach(s,g,wiki,folder){
 const allowed=()=>g.enabled()&&s.lab.self.automatic&&!s.school?.stopped;
 const flows=new Workflows({folder,notify:()=>g.send(g.phase)});
 const team=new (require('./arena-team').Team)({enabled:allowed,notify:v=>{g.team=v;g.send(g.phase);}});
 s.workflows=flows;wiki.team=team;
 const rehearsal=s.rehearsal=new (require('./arena-rehearsal').Rehearsal)(folder);
 g.rehearsal=()=>rehearsal.view(s.key());
 g.skills=()=>flows.snapshot(s.key());
 g.forgetExtras=()=>{team.clear();return Promise.all([flows.clear(),rehearsal.clear()]);};
 return Promise.all([flows.load(),rehearsal.load()]).then(()=>flows);
}
module.exports={Workflows,attach};
