'use strict';
// Pure local exercises only. Neither prompts nor tool arguments from a user's job enter this module.
const {worksheet}=require('./quantity-worksheet'),{readCompletion}=require('./stream');
const {randomInt}=require('node:crypto'),{hash}=require('./arena-coordination');
const {local}=require('./defender-school'),{atomic}=require('./aster-shield');
const fs=require('node:fs/promises'),path=require('node:path');
const units=['USD','EUR','GBP','kg','km','m','s','J','kWh','L'].filter(unit=>{
 try{return worksheet({steps:[{name:'row1',expression:'(2 '+unit+')',unit}]})[0].value===2;}catch{return false;}
});
function make(unit,draw=randomInt){
 const a=draw(8)+2,b=draw(70)+10,c=draw(8)+2,d=draw(70)+10,p=draw(17)+2,extra=draw(19)+1;
 const direction=draw(2)?1:-1;
 const text=a+' groups of '+b+' '+unit+' plus '+c+' groups of '+d+' '+unit+'. '+
  (direction===1?'Increase':'Decrease')+' that subtotal by '+p+'%, then add '+extra+' '+unit+'.';
 const values=[a*b+c*d,(a*b+c*d)*(100+direction*p)/100];
 values.push(values[1]+extra);
 return {unit,text,values};
}
function grade(task,steps){
 if(!Array.isArray(steps)||steps.length!==3)return null;
 const normalized=steps.map((x,i)=>({name:'r'+(i+1),unit:task.unit,expression:x?.expression}));
 for(let i=0;i<steps.length;i++){
  const x=steps[i];
  if(x?.name!==normalized[i].name||x?.unit!==task.unit||typeof x.expression!=='string'||x.expression.length>130||
    !/^[a-zA-Z0-9 .()+*/-]+$/.test(x.expression))return null;
  const words=x.expression.match(/[a-zA-Z][a-zA-Z0-9]*/g)||[];
  if(words.some(w=>w!==task.unit&&!normalized.slice(0,i).some(r=>r.name===w)))return null;
  if(i&&!words.includes(normalized[i-1].name))return null;
 }
 try{
  const rows=worksheet({steps:normalized});
  return rows.every((r,i)=>Math.abs(r.value-task.values[i])<1e-7)?normalized:null;
 }catch{return null;}
}
async function solve(port,task,demo,signal,coach=false){
 const messages=[{role:'system',content:'Use a unit-aware worksheet. Output JSON only, an object with a steps array of three {name,expression,unit} objects named r1, r2 and r3 for subtotal, adjusted subtotal and total. Use the preceding row by name. All units must be the requested unit. Ordinary arithmetic + - * / and parentheses. No functions.'+
 (coach?' Attach the unit inside each measured quantity. Group each quantity in parentheses. Bare factors have unit 1. A unit field cannot convert scalar input into measured input.':'')+
 (demo?' Example of validated worksheet syntax on unrelated quantities: '+JSON.stringify({steps:demo}):'')},
 {role:'user',content:task.text}];
 const res=await port.fetch(port.route.endpoint+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({model:port.route.model,stream:true,max_tokens:350,temperature:0,reasoning_effort:'none',response_format:{type:'json_object'},messages}),signal});
 if(!res.ok)throw Error('Teacher unavailable');
 const out=await readCompletion(res);
 signal.throwIfAborted();
 if(out.finish_reason==='length'||out.tool_calls?.length)return null;
 try{return grade(task,JSON.parse(out.content).steps);}catch{return null;}
}
function passed(r){
 return r.pairs.length===5&&r.after>=r.before+2&&r.pairs.every(pair=>!pair.base||pair.candidate);
}
async function trial({port,signal,emit=()=>{},draw=randomInt,solveTask=solve}){
 if(!local(port.route))throw Error('This activity needs a local model');
 const pool=[...units],next=()=>make(pool.splice(draw(pool.length),1)[0],draw);
 let sample,demo;
 for(let i=0;i<3&&!demo;i++){
  signal.throwIfAborted();emit({stage:'Rehearsing',done:i,total:3});
  sample=next();demo=await solveTask(port,sample,null,signal,true);
 }
 if(!demo)throw Error('No verified example');
 const pairs=[];
 for(let i=0;i<5;i++){
  const task=next(),r={unit:task.unit};
  for(const candidate of (draw(2)?[true,false]:[false,true])){
   signal.throwIfAborted();
   emit({stage:'Comparing',done:pairs.length,total:5,arm:candidate?'Example':'Original'});
   r[candidate?'candidate':'base']=!!await solveTask(port,task,candidate?demo:null,signal);
  }
  pairs.push(r);
 }
 signal.throwIfAborted();
 const result={pairs,before:pairs.filter(x=>x.base).length,after:pairs.filter(x=>x.candidate).length};
 result.kept=passed(result);
 return {...result,sample:{unit:sample.unit,values:sample.values},demo};
}
function exampleText(data){
  const rows=grade(data.sample,data.demo);
  if(rows)return 'Optional worksheet syntax from a passed local trial. These example numbers are unrelated to this job. '+JSON.stringify({steps:rows});
}
function check(r){
 return r&&(r.transfer===undefined||require('./arena-transfer').valid(r.transfer))&&Array.isArray(r.pairs)&&r.pairs.length===5&&r.pairs.every(x=>units.includes(x?.unit)&&typeof x.base==='boolean'&&typeof x.candidate==='boolean')&&
  r.before===r.pairs.filter(x=>x.base).length&&r.after===r.pairs.filter(x=>x.candidate).length&&passed(r)===r.kept&&
  units.includes(r.sample?.unit)&&Array.isArray(r.sample.values)&&r.sample.values.length===3&&r.sample.values.every(Number.isFinite)&&
  new Set([r.sample.unit,...r.pairs.map(p=>p.unit)]).size===6&&!!grade(r.sample,r.demo);
}
class Rehearsal{
 constructor(folder){this.file=folder&&path.join(folder,'arena-rehearsal-v1.json');this.epoch=0;this.io=Promise.resolve();}
 async load(){
  if(this.file)try{
   const raw=await fs.readFile(this.file,'utf8');if(raw.length>12000)throw Error();
   const {data,digest}=JSON.parse(raw);
   if(hash(data)===digest&&check(data))this.data=data;
  }catch{}
  return this;
 }
 request(s){
  const key=hash(s.key());
  const r=s.lab.snapshot(s.key()).recent.filter(x=>x.family==='math'&&x.pass===false);
  if(!r.length)return;
  const stamp=hash([key,r]);
  if(this.data?.stamp!==stamp)return {key,stamp};
 }
 async run(s,job,port,signal,valid){
  const epoch=this.epoch,g=s.growth;
  try{
   const row=await trial({port,signal,emit:p=>g.send(p)});
   if(signal.aborted||epoch!==this.epoch||!valid()||!check(row))return;
   if(row.kept){
    const tests=await require('./arena-transfer').challenge(port,exampleText(row),signal,p=>g.send(p));
    if(signal.aborted||epoch!==this.epoch||!valid())return;
    row.transfer=tests.map(({unit,base,example})=>({unit,base,example}));
    if(!check(row))return;
   }
   const data={...row,...job};
   this.io=this.io.catch(()=>{}).then(async()=>{
    if(signal.aborted||epoch!==this.epoch||!valid())return;
    if(this.file)await atomic(this.file,JSON.stringify({data,digest:hash(data)}));
    if(epoch===this.epoch)this.data=data;
   });
   await this.io;
   return row;
  }finally{g.send(null);}
 }
 view(key){
  if(!this.data||this.data.key!==hash(key))return;
  const {before,after,kept}=this.data;const t=this.data.transfer;
  return {before,after,kept,eligible:kept&&require('./arena-transfer').improves(t),
   transfer:t?{before:t.filter(x=>x.base).length,after:t.filter(x=>x.example).length,total:t.length}:null};
 }
 advice(key){
  if(!this.view(key)?.kept)return;
  if(!require('./arena-transfer').improves(this.data.transfer))return;
  return exampleText(this.data);
 }
 clear(){
  this.epoch++;this.data=null;
  this.io=this.io.catch(()=>{}).then(async()=>{if(this.file)await fs.rm(this.file,{force:true});});
  return this.io;
 }
}
module.exports={exampleText,Rehearsal,trial,make,grade,passed,check,units};
