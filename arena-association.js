'use strict';
// Local, bounded corrections for the handbook reader. No tool or action is selectable here.
// Fit each radius only on the training split. The test split can veto a change, never fit one.
const {words}=require('./local-rank');
const {createHash}=require('node:crypto');
const size=384,capacity=16;
function signature(query,embedding){
 let a=embedding;
 if(!a){
  a=new Float64Array(size);
  const terms=words(query);
  for(const token of terms.concat(terms.slice(1).map((t,i)=>terms[i]+' '+t))){
   const h=createHash('sha256').update(token).digest().readUInt32LE(0);
   a[(h>>>1)%size]+=h&1?1:-1;
  }
 }
 if(a.length!==size)return null;
 const peak=Math.max(...Array.from(a,Math.abs));
 if(!peak||!Number.isFinite(peak))return null;
 return Buffer.from(a.map(n=>Math.round(127*n/peak))).toString('base64');
}
function vector(code){
 const v=Int8Array.from(Buffer.from(code,'base64'));
 const norm=Math.hypot(...v)||1;
 return Float64Array.from(v,x=>x/norm);
}
function dot(a,b){let s=0;for(let i=0;i<a.length;i++)s+=a[i]*b[i];return s;}
function fit(fresh,training){
 if(!fresh.length||fresh.some(x=>!x.key||x.truth!==fresh[0].truth))return null;
 const topic=fresh[0].truth;
 const negatives=training.filter(x=>x.key&&x.truth!==topic).map(x=>vector(x.key));
 if(!negatives.length)return null;
 const examples=fresh.map(({key})=>{
  const v=vector(key);
  // The closest counterexample defines the boundary of support for this example.
  return {key,cut:Math.min(1,Math.max(0,...negatives.map(n=>dot(n,v))))};
 });
 return {topic,examples};
}
function valid(bank,topics){
 const code=k=>typeof k==='string'&&k.length===512&&/^[a-zA-Z0-9+/]+$/.test(k);
 return Array.isArray(bank)&&bank.length<=capacity&&bank.every(b=>b&&Number.isInteger(b.topic)&&b.topic>=0&&b.topic<topics&&
   Array.isArray(b.examples)&&b.examples.length>=1&&b.examples.length<=4&&b.examples.every(e=>e&&code(e.key)&&Number.isFinite(e.cut)&&e.cut>=0&&e.cut<=1)&&
   Array.isArray(b.guards)&&b.guards.length<=3&&b.guards.every(g=>g&&code(g.key)&&Number.isFinite(g.competition)&&g.competition>=0&&g.competition<=1.01&&Number.isInteger(g.rank)&&g.rank>=0&&g.rank<=4&&[1,4].includes(g.goal)));
}
function reader(bank=[]){
 const entries=bank.flatMap(b=>b.examples.map(e=>({topic:b.topic,v:vector(e.key),cut:e.cut})));
 function predict(key,competition=0){
  if(!key||!entries.length)return;
  const v=vector(key);
  let best=0,id;
  for(const e of entries){
   const margin=dot(v,e.v)-Math.max(competition,e.cut);
   if(margin>best+1e-7){best=margin;id=e.topic;}
   else if(best>0&&Math.abs(margin-best)<=1e-7&&id!==e.topic)id=undefined;
  }
  return id;
 }
 function adapt(x){
  // Abstain when a previously indexed example or passage is at least as close.
  const id=predict(x.key,x.competition);
  if(id==null)return x;
  const at=x.ids.indexOf(id);
  // Normal scoring uses the first 12 retrieved candidates. A learned example may
  // bring a lower ranked match into contention, never invent a missing result.
  let {base,ids,features}=x;
  const raised=features[0]?.map(()=>2);
  if(!raised)return x;
  if(at>=0)features=features.map((v,i)=>i===at?raised:v);
  else{
   const idx=x.order?.indexOf(id)??-1;
   if(idx<ids.length)return x;
   if(base){
    const results=base.results.slice();
    results.splice(ids.length,0,...results.splice(idx,1));
    base={...base,results};
   }
   ids=ids.concat(id);features=features.concat([raised]);
  }
  return {...x,ids,features,base};
 }
 // Old successful checks are vetoes only. Never include a check in the example index.
 function protects(previous){
  return previous.every(b=>b.guards.every(g=>{
   const suggested=predict(g.key,g.competition);
   if(suggested===b.topic)return true;
   if(!g.rank||g.rank>g.goal)return false;
   return suggested==null||g.rank<g.goal;
  }));
 }
 return {adapt,protects};
}
module.exports={fit,valid,reader,signature,capacity};
