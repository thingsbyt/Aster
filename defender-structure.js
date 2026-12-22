'use strict';
// A search over representations, not values. A pure validator is the oracle.
// Only model-created numeric fields in new geometry are eligible. Never repair
// user actions, permissions, commands, units, source text or an edited design.
const operations=['tuple','vector','decimal'];
const vectorFields=['at','rot','pivot','size'];
function convert(x){
 if(typeof x!=='string'||! /^-?(?:0|[1-9]\d{0,6})(?:\.\d{1,9})?$/.test(x)||x.replace(/\D/g,'').length>15)return x;
 return Number(x);
}
function variant(input,path){
 const raw=structuredClone(input);
 let total=0;
 const steps=[];
 for(const op of path){
  const before=total;
  function scalar(x){
   if(op!=='decimal')return x;
   const y=convert(x);if(x!==y)total++;return y;
  }
  function vector(v,axes){
   if(op==='tuple'&&Array.isArray(v)&&v.length===1&&Array.isArray(v[0])&&v[0].length===axes.length){
    total++;return v[0];
   }
   if(op==='vector'&&v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===axes.length&&axes.every(a=>Object.hasOwn(v,a))){
    total++;return axes.map(a=>v[a]);
   }
   return Array.isArray(v)&&op==='decimal'?v.map(scalar):v;
  }
  for(const obj of [...(Array.isArray(raw.assets)?raw.assets:[]),...(Array.isArray(raw.parts)?raw.parts:[]),...(Array.isArray(raw.joints)?raw.joints:[])]){
   if(!obj||typeof obj!=='object')continue;
   for(const key of vectorFields)if(Object.hasOwn(obj,key))obj[key]=vector(obj[key],['x','y','z']);
   for(const key of ['height','angle','phase','period','sides','roughness','metalness'])if(Object.hasOwn(obj,key))obj[key]=scalar(obj[key]);
   for(const [key,axes] of [['poses',['x','y','z']],['route',['x','z']],['vertices',['x','y','z']],['points',['x','y','z','radius']]])
    if(Array.isArray(obj[key]))obj[key]=obj[key].map(p=>vector(p,axes));
   if(op==='decimal'&&Array.isArray(obj.rings))obj.rings=obj.rings.map(p=>Array.isArray(p)?p.map(scalar):p);
  }
  if(total!==before)steps.push(op);
 }
 return {raw,steps,total};
}
function search(cycle,kind,input,verify){
 if(!input||!['layout','shape'].includes(kind)||!cycle.valid()||!cycle.gate().act||cycle.probes>=18||cycle.solution)return null;
 if(JSON.stringify(input).length>64000)return null;
 const seen=new Set();
 const run=path=>{
  const v=variant(input,path);
  if(!v.total||v.total>48||seen.has(v.steps.join('.'))||cycle.probes>=18)return null;
  seen.add(v.steps.join('.'));cycle.probes++;
  try{
   const value=verify(v.raw);
   if(!value||value.invalid?.length)return null;
   return {value,path:v.steps,count:v.total};
  }catch{return null;}
 };
 const past=cycle.rows.filter(r=>r.kind===kind&&r.seen>=2&&!r.cool).sort((a,b)=>b.seen-a.seen);
 // All representations reduce to the same numeric tuples. An observed
 // combination may take the fast path only if it still passes every check.
 let selected=past.length?run(past[0].path):null;
 const reused=!!selected;
 if(!selected&&cycle.forks===0){
  const candidates=operations.filter(op=>variant(input,[op]).total);
  if(!candidates.length)return null;
  const jobs=candidates.map(op=>({name:op==='tuple'?'Nesting':op==='vector'?'Axes':'Numbers',test:true,run:()=>{
   const value=run([op]);
   return {value,detail:value?'This representation passed alone.':'One change alone did not pass.'};
  }}));
  if(jobs.length<3)jobs.push({name:'Combine',test:true,run:()=>{
   const value=run(operations);
   return {value,detail:value?'The combined representation passed.':'The combined check found no further solution.'};
  }});
  const answers=cycle.split(jobs,1).filter(Boolean);
  if(answers.length){
   if(new Set(answers.map(a=>JSON.stringify(a.value))).size>1)return null;
   selected=answers.sort((a,b)=>a.count-b.count)[0];
  }else if(jobs.length===3&&candidates.length===3)selected=run(operations);
 }
 if(!selected||!cycle.valid())return null;
 cycle.solution={kind,path:selected.path,id:kind==='shape'?selected.value.id:null};
 cycle.open={kind,resolved:true,observed:selected.path};
 cycle.broadcast(reused?'Rechecked a learned repair':'Local repair passed',selected.count+' representation change(s). Waiting for export checks.');
 return selected.value;
}
// Compare a measurable promise to the actual Blender receipt, never to labels
// in a generated description of success. Treat the estimate as a review flag.
function footprint(a,c){
 if(!['water','terrain','road'].includes(a.category)||!Array.isArray(c?.metersXYZ))return [];
 const out=[];
 for(const [axis,key] of [[0,'east[ -]west'],[2,'north[ -]south']]){
  const m=String(a.design).match(new RegExp('(?:^|[^0-9.,])([1-9][0-9]{1,3}(?:\\.[0-9]+)?)\\s*m(?:et(?:er|re)s?)?\\s+'+key+'\\b','i'));
  if(!m||a.poses.length!==1||a.poses[0][3]!==0||a.poses[0][4]!==1)continue;
  const goal=Number(m[1]),actual=c.metersXYZ[axis];
  if(Number.isFinite(actual)&&Math.abs(actual-goal)>Math.max(3,goal*.15))
   out.push(a.id+' / '+(axis?'Z':'X')+' extent '+actual.toFixed(2)+' m differs from the design target '+goal+' m. Inspect protruding geometry and preserve the other dimensions.');
 }
 return out;
}
module.exports={search,footprint};
