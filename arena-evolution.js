'use strict';
// One search implementation for desktop practice and the offline numeric lab.
// Yield real incumbents so a view can follow the derivation without inventing events.
(function(root){
const labels=['Original','Heading','Index','Body','Topic vector','Passage vector','Character overlap','Term coverage','Index vector','Mean of passages','Nearest example','Example centroid','Example words'];
const count=labels.length;
function weights(p,x){
 while(p.split!==undefined)p=x.masks[p.split]<p.cut?p.left:p.right;
 return p.w;
}
function rankOrder(p,x){
 const w=weights(p,x);
 return x.features.map((a,i)=>{let v=0;for(let j=0;j<count;j++)v+=w[j]*a[j];return {i,v};})
  .sort((a,b)=>Math.abs(a.v-b.v)<=1e-10?a.i-b.i:b.v-a.v).map(o=>o.i);
}
function apply(p,x){
 if(!p||!x.ids.length)return x.base;
 const results=x.base.results;
 return {...x.base,results:[...rankOrder(p,x).map(i=>results[i]),...results.slice(x.ids.length)]};
}
function grade(p,x){
 const ix=x.ids.indexOf(x.truth);
 if(ix===-1)return 0;
 const w=weights(p,x);
 let ahead=0;
 for(let i=0;i<x.features.length;i++){
  let diff=0;
  for(let j=0;j<count;j++)diff+=w[j]*(x.features[i][j]-x.features[ix][j]);
  if(diff>1e-10||Math.abs(diff)<=1e-10&&i<ix)ahead++;
 }
 return ahead+1;
}
function tally(ranks){
 const total=ranks.length,first=ranks.filter(x=>x===1).length,top4=ranks.filter(x=>x&&x<=4).length;
 return {first,top4,total};
}
const stats=(p,items)=>tally(items.map(x=>grade(p,x)));
const single=labels.map((_,i)=>({w:labels.map((__,k)=>+(k===i))}));
const average={w:labels.map(()=>1/count)};
function nodes(p){return p.w?1:1+nodes(p.left)+nodes(p.right);}
function depth(p){return p.w?0:1+Math.max(depth(p.left),depth(p.right));}
function valid(p,budget={n:15}){
 if(--budget.n<0||!p||typeof p!=='object')return false;
 if(Array.isArray(p.w))return p.split===undefined&&p.w.length===count&&p.w.every(t=>Number.isFinite(t)&&t>=0&&t<=1)&&Math.abs(p.w.reduce((a,b)=>a+b,0)-1)<1e-6;
 return Number.isSafeInteger(p.split)&&p.split>=0&&p.split<2*count-1&&Number.isFinite(p.cut)&&valid(p.left,budget)&&valid(p.right,budget);
}
const credit=rank=>rank?+(rank===1)+.5*(rank<=4)+.2/rank:0;
// Preserve strategies by the distinct practice cases they solve. Only these
// numerical programs cross rounds. Re-score every parent on the new sample.
function archive(rows,first){
 const useful=[],covered=first.scores.map(v=>v>1.5);
 const candidates=Array.from(rows);
 while(useful.length<5){
  let best,gain=0;
  for(const row of candidates){
   let n=0;
   for(let j=0;j<covered.length;j++)if(!covered[j]&&row.scores[j]>1.5)n++;
   if(n>gain||n===gain&&n>0&&row.value>best.value){gain=n;best=row;}
  }
  if(!best)break;
  useful.push({program:best.p,unique:gain});
  for(let j=0;j<covered.length;j++)if(best.scores[j]>1.5)covered[j]=true;
 }
 return useful;
}
function* search(items,inherited=[]){
 if(items.length<24)throw Error('More practice needed.');
 let attempts=0;
 const cache=new Map();
 const track=p=>{
  const id=JSON.stringify(p);if(cache.has(id))return cache.get(id);
  attempts++;
  const scores=items.map(x=>credit(grade(p,x)));
  const row={p,scores,value:scores.reduce((a,b)=>a+b,0)-.4*(nodes(p)-1)};
  cache.set(id,row);return row;
 };
 const order=(a,b)=>b.value-a.value||nodes(a.p)-nodes(b.p);
 const original=single.map(track);
 const visitors=inherited.slice(0,5).filter(x=>valid(x.program)).map(x=>track(x.program));
 let pool=[...original,track(average)].sort(order);
 const steps=[];
 // Recombine diverse parents. Retain the strongest fixed mixture separately.
 for(let g=0;g<5;g++){
  const next=new Set(pool),best=pool[0].value;
  for(const a of pool.slice(0,5))for(const b of new Set([...pool.slice(0,6),...original])){
   if(a===b)continue;
   const w=a.p.w.map((v,i)=>(v+b.p.w[i])*.5);
   next.add(track({w}));
  }
  pool=[...next].sort(order).slice(0,12);
  steps.push({type:'mix',tried:attempts,first:stats(pool[0].p,items).first});
  yield {...steps.at(-1),program:pool[0].p};
  if(pool[0].value<=best+1e-8)break;
 }
 const fixed=pool[0],signals=[];
 for(let k=0;k<items[0].masks.length;k++){
  const values=items.map(t=>t.masks[k]).sort((a,b)=>a-b);
  for(const cut of new Set([.25,.5,.75].map(q=>values[Math.floor(q*values.length)]))){
   const left=items.map(x=>x.masks[k]<cut),n=left.filter(Boolean).length;
   if(Math.min(n,items.length-n)>=8)signals.push({split:k,cut,left});
  }
 }
 // A controller can become a child. Require actual complementary wins and
 // charge for each extra node. No instructor chooses the split or depth.
 let lead=fixed;
 while(nodes(lead.p)<15){
  let best=lead,trialCount=0;
  // Give the archived specialists places in the same bounded parent pool.
  const alternatives=[...new Set([...visitors,...pool])].filter(x=>x!==lead&&!original.includes(x));
  const parents=new Set([lead,...alternatives.slice(0,4),...original]);
  for(const a of parents)for(const b of parents){
   const cost=nodes(a.p)+nodes(b.p);
   if(a===b||cost>14)continue;
   for(const s of signals){
    let l=0,r=0,sum=0;trialCount++;
    for(let i=0;i<items.length;i++){
     const va=a.scores[i],vb=b.scores[i];
     if(s.left[i]){l+=va-vb;sum+=va;}else{r+=vb-va;sum+=vb;}
    }
    if(l<1||r<1||sum-.4*cost<=best.value+1e-8)continue;
    best=track({split:s.split,cut:s.cut,left:a.p,right:b.p});
   }
  }
  if(best===lead)break;
  lead=best;pool=[lead,...pool];
  steps.push({type:'selector',tried:trialCount,first:stats(lead.p,items).first});yield {...steps.at(-1),program:pool[0].p};
 }
 return {fixed:fixed.p,tree:lead.p,steps,archive:archive(cache.values(),lead)};
}
function compare(a,b,items){
 let wins=0,losses=0;
 for(const x of items){
  const l=grade(a,x)===1,r=grade(b,x)===1;
  if(l&&!r)wins++;if(r&&!l)losses++;
 }
 return {wins,losses};
}
function decide(proposal,validation){
 const base=single[0];
 const methods=single.map((p,i)=>({name:labels[i],...stats(p,validation)}));
 const original=methods[0],fixed=stats(proposal.fixed,validation),tree=stats(proposal.tree,validation);
 const prior=stats(average,validation);
 const best=Math.max(...methods.map(x=>x.first),prior.first);
 // Extra structure has to beat the best simpler competitor without losing top-four recall.
 const useTree=tree.first>Math.max(best,fixed.first)&&tree.top4>=fixed.top4;
 const program=useTree?proposal.tree:proposal.fixed,chosen=useTree?tree:fixed;
 const diff=compare(program,base,validation);
 const stable=validation.every(x=>x.batch!=null)&&[...new Set(validation.map(x=>x.batch))].every(batch=>{
  const subset=validation.filter(x=>x.batch===batch),a=stats(program,subset),b=stats(base,subset);
  return a.first>=b.first&&a.top4>=b.top4;
 });
 const accepted=stable&&chosen.first>=best&&chosen.first>=original.first+2&&chosen.top4>=original.top4&&diff.wins>diff.losses;
 return {accepted,stable,program,methods,original,chosen,prior,fixed,tree,diff,depth:depth(program),nodes:nodes(program)};
}

function evolve(items,notify=()=>{},inherited=[]){
 const iter=search(items,inherited);
 for(;;){
  const step=iter.next();
  if(step.done)return step.value;
  notify(step.value);
 }
}
const api={apply,grade,evolve,search,compare,valid,stats,single,average,labels,nodes,depth,decide};
if(typeof module==='object'&&module.exports)module.exports=api;else root.ArenaEvolution=api;
})(globalThis);
