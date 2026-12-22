'use strict';
// Learn how to place a limited excerpt inside an already selected source.
// No changes to source ranking, authority, IDs, quotes or permissions.
const {words}=require('./local-rank');
const {hash,records}=require('./arena-coordination');
const {setImmediate:yieldTurn}=require('node:timers/promises');
const {width,features,windows,dot,choose,apply,usable}=require('./pip-core').excerpts;
function score(rows,weights,prior){
 let before=0,after=0,gains=0,losses=0;
 for(const r of rows){
  const a=r.valid(choose(r.candidates,prior)),b=r.valid(choose(r.candidates,weights));
  if(a)before++;if(b)after++;if(!a&&b)gains++;if(a&&!b)losses++;
 }
 return {before,after,gains,losses,total:rows.length};
}
const qualifies=(r,gate)=>r.total>=gate.minChecks&&r.gains>=gate.minGains&&r.losses===0;
async function study({signal,emit=()=>{},prior,gate,seed=0,docs=records(require('./aster-handbook'))}){
 // Only public built-in text. Each partition uses disjoint articles. Generate
 // short search probes and hide a whole span, never its position, from the learner.
 const groups=[[],[],[]];
 const sorted=docs.slice().sort((a,b)=>hash(a.id).localeCompare(hash(b.id)));
 sorted.forEach((r,i)=>groups[i%4<2?0:i%4-1].push(r));
 const {retrieve}=require('./knowledge-search');
 async function generate(items,stage){
  const rows=[];
  for(let i=0;i<items.length;i++){
   signal.throwIfAborted();
   const selected=Array.from({length:Math.min(6,items.length)},(_,j)=>items[(i+j)%items.length]);
   const text=selected.map(x=>x.title+'\n'+x.content).join('\n\n');
   for(let t=0;t<selected.length;t++){
    const target=selected[t].content,at=text.indexOf(target);
    if(target.length<130||at<0)continue;
    const n=Number.parseInt(hash([seed,i,t]).slice(0,6),16);
    const anchor=at+50+n%(target.length-110);
    const terms=[...new Set(words(text.slice(anchor-65,anchor+65)).filter(x=>x.length>3))];
    if(terms.length<3)continue;
    const query=[...terms.slice(0,2),terms.at(-1),...words(selected[t].title).slice(-1)].join(' ');
    const hit=(await retrieve([{id:'public',title:'',content:text}],{query,limit:1,mode:'lexical'})).results[0];
    if(!hit)continue;
    const candidates=windows(text,query,hit.offset);
    rows.push({query,topic:selected[t].title,anchor,candidates,valid:r=>r.offset<=anchor-50&&r.offset+width>=anchor+50});
   }
   emit(stage,i+1,items.length);await yieldTurn();
  }
  return rows;
 }
 const fit=await generate(groups[0],'Preparing');
 // Pairwise logistic learning. Only numerical differences reach the optimizer.
 const w=Array(features.length).fill(0);
 for(let epoch=0;epoch<6;epoch++){
  for(const {candidates,valid} of fit){
   if(candidates.length<2)continue;
   const a=candidates.filter(valid),b=candidates.filter(x=>!valid(x));if(!a.length||!b.length)continue;
   for(let j=0;j<Math.min(12,Math.max(a.length,b.length));j++){
    const d=a[(epoch+j)%a.length].f.map((x,k)=>x-b[(epoch+j)%b.length].f[k]);
    const step=.045/(1+Math.exp(dot(w,d)));
    for(let k=0;k<w.length;k++)w[k]+=step*d[k];
   }
  }
  signal.throwIfAborted();emit('Fitting',epoch+1,6);await yieldTurn();
 }
 const weights=w.map(n=>+n.toFixed(5));
 // Calibrate the minimum advantage on practice mistakes only. Close
 // comparisons keep the original text, including any literal match.
 let threshold=0;
 for(const {candidates,valid} of fit){
  const best=choose(candidates,weights);
  if(valid(candidates[0])&&!valid(best))threshold=Math.max(threshold,dot(weights,best.f)-dot(weights,candidates[0].f));
 }
 weights.push(threshold);
 const checks=[],illustrations=[];
 for(const [i,stage] of ['Testing','Transfer'].entries()){
  const rows=await generate(groups[i+1],stage);
  checks.push(score(rows,weights,prior));
  for(const gain of [true,false]){
   const r=rows.find(x=>x.valid(choose(x.candidates,prior))!==gain&&x.valid(choose(x.candidates,weights))===gain);
   if(r)illustrations.push({stage,topic:r.topic,query:r.query,gain,target:r.anchor,
    before:choose(r.candidates,prior).offset,after:choose(r.candidates,weights).offset});
  }
 }
 signal.throwIfAborted();
 return {weights,checks,illustrations,training:fit.length,kept:usable(weights)&&checks.every(r=>qualifies(r,gate))};
}
module.exports={features,apply,study,usable,qualifies};
