(function(root){
'use strict';
// Portable data-only learner. Inputs are streams and alternative streams. No
// host names, tool privileges, words, labels or correct indices in a program.
const ops='bcdfghjprstuv',metrics=3,maximum=7;
const names={b:'split at boundaries',c:'count each block',d:'take changes',f:'join blocks',g:'compare neighbours',h:'keep first',j:'drop gaps',p:'pairs',r:'relative ranks',s:'sort',t:'triples',u:'remove repeats',v:'reverse'};
const conditions=['first confidence','second confidence','first minus second confidence','first lead','second lead','first minus second lead','input length','relative length','distinct fraction','gap fraction','agreement','second minus first confidence','second minus first lead'];
// Reversing a decision's children must also reverse all order-dependent tests.
const reversed=[1,0,11,4,3,12,6,7,8,9,10,2,5];
const scoreNames=['overlap','coverage','alignment'];
const leaf=p=>Array.isArray(p)&&p.length===3;
const depth=p=>leaf(p)?0:1+Math.max(depth(p[2]),depth(p[3]));
const nodes=p=>leaf(p)?1:nodes(p[2])+nodes(p[3]);
const size=p=>leaf(p)?1+p[0].length+p[1].length:size(p[2])+size(p[3])+2;
const signature=p=>JSON.stringify(p);
const describe=p=>leaf(p)?[p[0],p[1]].map(s=>Array.from(s,c=>names[c]).join(', ')||'raw').join(' vs ')+' / '+scoreNames[p[2]]:conditions[p[0]]+' < '+Number(p[1].toPrecision(5));
const int=(n,b)=>Number.isSafeInteger(n)&&n>=0&&n<=b;
const script=s=>typeof s==='string'&&s.length<=5&&Array.from(s).every(c=>ops.includes(c));
const list=(a,n)=>Array.isArray(a)&&a.length<=n&&Object.keys(a).length===a.length&&
 Array.from(a).every((_,i)=>Object.hasOwn(a,i));
function valid(p,d=0){
 if(!list(p,4)||d>maximum)return false;
 if(leaf(p))return script(p[0])&&script(p[1])&&int(p[2],metrics-1);
 return p.length===4&&int(p[0],conditions.length-1)&&Number.isFinite(p[1])&&Math.abs(p[1])<=512&&valid(p[2],d+1)&&valid(p[3],d+1)&&nodes(p)<=maximum+1;
}
const empty=()=>({v:1,round:0,program:['','',0],moves:[],edits:[]});
const credit=v=>Number.isFinite(v)&&v>0&&v<=1000;
const edit=a=>list(a,5)&&a.length===5&&a.slice(0,4).every(script)&&int(a[4],metrics-1)&&
 a[0].length+a[1].length<=5&&a[2].length+a[3].length<=5;
function validMemory(x){
 return x?.v===1&&!Array.isArray(x)&&['v','round','program','moves'].every(k=>Object.hasOwn(x,k))&&
 Object.keys(x).length===(Object.hasOwn(x,'edits')?5:4)&&int(x.round,1000000)&&valid(x.program)&&
 list(x.moves,48)&&x.moves.every(a=>list(a,4)&&a.length===4&&script(a[0])&&script(a[1])&&int(a[2],2)&&credit(a[3]))&&
 (!('edits' in x)||list(x.edits,24)&&x.edits.every(a=>list(a,6)&&a.length===6&&edit(a.slice(0,5))&&credit(a[5])));
}
function ensure(value){if(!value)throw Error('Invalid discovery input');}
function raw(x){
 if(typeof x==='string'){
  ensure(x.length>0&&x.length<=512);
  const values=Array.from(x.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim(),c=>c.codePointAt(0)).slice(0,512);
  ensure(values.length);return values;
 }
 ensure(Array.isArray(x)&&x.length>0&&x.length<=512&&Array.from(x).every(v=>Number.isFinite(v)&&Math.abs(v)<=1e9));
 return x;
}
const bits=new DataView(new ArrayBuffer(8));
function hash(h,n){
 // Include fractional bits and large values instead of truncating all readings
 // between -1 and 1 to the same integer. This is a fingerprint, not encryption.
 if((n>>>0)===n)return Math.imul(h^n,16777619);
 bits.setFloat64(0,n);
 return Math.imul(Math.imul(h^bits.getUint32(0),16777619)^bits.getUint32(4),16777619);
}
function op(groups,k){
 if(k==='f')return [groups.flat()];
 if(k==='b'){
  const out=[];
  for(const g of groups){
   let part=[];
   for(const v of g)if(v!==32)part.push(v);else if(part.length){out.push(part);part=[];}
   if(part.length)out.push(part);
  }
  return out;
 }
 return groups.map(g=>{
  if(k==='c')return [g.length];
  if(k==='h')return g.slice(0,1);
  if(k==='j')return g.filter(x=>x!==32);
  if(k==='s')return g.slice().sort((a,b)=>a-b);
  if(k==='u')return [...new Set(g)];
  if(k==='v')return g.slice().reverse();
  if(k==='r'){
   const rank=new Map([...new Set(g)].sort((a,b)=>a-b).map((x,i)=>[x,i]));
   return g.map(x=>rank.get(x));
  }
  if(k==='d'||k==='g')return g.slice(1).map((x,i)=>k==='d'?x-g[i]:Math.sign(x-g[i]));
  const w=k==='p'?2:3;
  return g.slice(w-1).map((_,i)=>{
   let h=2166136261;
   for(let t=i;t<i+w;t++)h=hash(h,g[t]);
   return h>>>0;
  });
 }).filter(g=>g.length);
}
function stream(value,limit){
 const array=raw(value),cache=new Map([['',[array]]]),reps=new Map();
 function build(k){
  if(!cache.has(k))cache.set(k,op(build(k.slice(0,-1)),k.at(-1)));
  return cache.get(k);
 }
 function project(k){
  if(reps.has(k))return reps.get(k);
  const data=build(k).flat(),freq=new Map();
  for(const v of data)freq.set(v,(freq.get(v)||0)+1);
  if(cache.size>limit+1){cache.clear();cache.set('',[array]);}
  if(reps.size>=limit)reps.clear();
  const out={data,freq,n:data.length};if(limit)reps.set(k,out);return out;
 }
 return {array,project};
}
function similarity(a,b,k){
 if(!a.n||!b.n)return 0;
 let n=0;
 if(k===2){
  for(let i=0;i<a.n;i++)if(a.data[i]===b.data[i])n++;
  return n/Math.max(a.n,b.n);
 }
 const [lo,hi]=a.freq.size>b.freq.size?[b,a]:[a,b];
 for(const [v,t] of lo.freq)n+=Math.min(t,hi.freq.get(v)||0);
 return k===0?2*n/(a.n+b.n):n/a.n;
}
function trial(query,choices,limit=0){
 ensure(list(choices,512)&&choices.length>1);
 const x=stream(query,limit),ys=choices.map(y=>stream(y,limit));
 const len=x.array.length,ratio=len/Math.max(1,ys.reduce((s,y)=>s+y.array.length,0)/ys.length);
 return {x,ys,props:[len,ratio,new Set(x.array).size/(len||1),x.array.filter(t=>t===32).length/(len||1)],cache:new Map()};
}
function sense(t,p){
 const a=t.x.project(p[0]);
 let first=0,second=0,index=-1;
 for(let i=0;i<t.ys.length;i++){
  const score=similarity(a,t.ys[i].project(p[1]),p[2]);
  if(score>first){second=first;first=score;index=i;}else second=Math.max(second,score);
 }
 return {index:first>second?index:-1,score:first,lead:first-second};
}
function features(t,a,b){
 return [a.score,b.score,a.score-b.score,a.lead,b.lead,a.lead-b.lead,...t.props,+(a.index===b.index),b.score-a.score,b.lead-a.lead];
}
function decide(t,p){
 if(t.cache.has(p))return t.cache.get(p);
 let y;
 if(leaf(p))y=sense(t,p);
 else{
  const a=decide(t,p[2]),b=decide(t,p[3]);
  y=features(t,a,b)[p[0]]<p[1]?a:b;
 }
 t.cache.set(p,y);return y;
}
function match(memory,query,choices){
 ensure(validMemory(memory));return decide(trial(query,choices),memory.program);
}
function matchAll(memory,query,choices){
 ensure(validMemory(memory));const t=trial(query,choices),p=memory.program;
 return [decide(t,p),...leaves(p).map(q=>decide(t,q))];
}
function example(r,limit){
 ensure(r&&Array.isArray(r.choices)&&int(r.answer,r.choices.length-1));
 return {t:trial(r.query,r.choices,limit),y:r.answer};
}
function fingerprint(t){
 // Ignore option order and answers in the overlap check. These transient IDs
 // are never retained in memory. Hosts still own the independent test split.
 const id=x=>x.array.reduce(hash,2166136261)>>>0;
 return [id(t.x),...t.ys.map(id).sort((a,b)=>a-b)].join('.');
}
function prepare(rows,exam=false,used=[]){
 let size=0;
 for(const r of rows){
  ensure(r&&list(r.choices,512));
  for(const x of [r.query,...r.choices]){
   ensure(typeof x==='string'||Array.isArray(x));
   size+=Math.max(8,x.length);
  }
  ensure(size<=(exam?131072:65536));
 }
 const seen=new Set(used),limit=Math.min(48,Math.floor(260000/size));
 const data=rows.map(r=>{
  const entry=example(r,limit),id=fingerprint(entry.t);
  ensure(!seen.has(id));seen.add(id);
  return entry;
 });
 return {data,seen:[...seen]};
}
function compare(data,before,after){
 const r={n:data.length,before:0,after:0,gains:0,losses:0};
 for(const {t,y} of data){
  const a=decide(t,before).index===y,b=decide(t,after).index===y;
  r.before+=+a;r.after+=+b;r.gains+=+(!a&&b);r.losses+=+(a&&!b);
 }
 return r;
}
// Conditional null for this one fixed comparison: hold both predictions,
// including abstentions, fixed. Give each row an independent uniform answer.
// Accumulate the exact distribution of changes in the number of correct
// answers. A paired sign test alone would over-credit a guesser replacing an
// abstainer. This does not account for correlated rows or repeated experiments.
function randomTail(data,before,after,observed){
 const n=data.length,prob=new Float64Array(2*n+1);
 let lo=n,hi=n;prob[n]=1;
 for(const {t} of data){
  const a=before?decide(t,before).index:-1,b=decide(t,after).index;
  if(a===b)continue;
  const gain=b<0?0:1/t.ys.length,loss=a<0?0:1/t.ys.length;
  let next=0;
  for(let i=lo;i<=hi;i++){
   const mass=prob[i];
   if(loss)prob[i-1]+=mass*loss;
   prob[i]=next+mass*(1-gain-loss);next=mass*gain;
  }
  if(loss)lo--;
  if(gain)prob[++hi]=next;
 }
 let tail=0;for(let i=Math.max(lo,n+observed);i<=hi;i++)tail+=prob[i];
 return Math.min(1,tail);
}
function evaluate(m,other,rows){
 ensure(validMemory(m)&&validMemory(other)&&list(rows,4096));
 const r={n:0,before:0,after:0,gains:0,losses:0};
 for(const row of rows){
  const next=compare([example(row,0)],m.program,other.program);
  for(const k in r)r[k]+=next[k];
 }
 return r;
}
function leaves(p){return leaf(p)?[p]:leaves(p[2]).concat(leaves(p[3]));}
// Fit an arbiter from the *disagreements* of two existing predictors.
// Either child may itself be a learned arbiter. Splits, direction, threshold,
// pair of children and the need for another level are selected by evidence.
function merge(data,p,q){
 if(nodes(p)+nodes(q)>maximum+1||Math.max(depth(p),depth(q))>=maximum)return null;
 const errors=[];
 for(const {t,y} of data){
  const a=decide(t,p),b=decide(t,q);
  if((a.index===y)===(b.index===y))continue;
  errors.push({f:features(t,a,b),sign:a.index===y?1:-1});
 }
 if(errors.length<2)return null;
 const total=errors.reduce((v,x)=>v+x.sign,0);
 let best=Math.abs(total),result=null;
 for(let k=0;k<conditions.length;k++){
  errors.sort((a,b)=>a.f[k]-b.f[k]);
  let sign=0;
  for(let j=0;j+1<errors.length;j++){
   sign+=errors[j].sign;
   const l=errors[j].f[k],h=errors[j+1].f[k],diff=sign*2-total;
   if(l===h||Math.abs(diff)<=best)continue;
   const mid=(l+h)/2,threshold=mid>l?mid:h;
   best=Math.abs(diff);result=diff>0?[k,threshold,p,q]:[reversed[k],threshold,q,p];
  }
 }
 return result;
}
function random(seed){
 let state=seed>>>0;
 return n=>{state^=state<<13;state^=state>>>17;state^=state<<5;return Math.floor((state>>>0)/4294967296*n);};
}
// A reusable mutation is an operation on two scripts, not a complete leaf:
// (a,b,m) -> (prefix1 + a + suffix1, prefix2 + b + suffix2, metric).
// Either side may stay unchanged. Compound edits can grow across rounds.
function applyEdit(p,e){return [e[0]+p[0]+e[1],e[2]+p[1]+e[3],e[4]];}
function propose(memory,rows,{seed=1,adaptive=true,fragmentsOnly=false}={}){
 ensure(validMemory(memory)&&list(rows,160)&&rows.length>=8&&int(seed,4294967295)&&seed>0);
 const rng=random(seed),{data,seen}=prepare(rows),parent=memory.program;
 const missed=data.filter(x=>decide(x.t,parent).index!==x.y);
 if(!missed.length)return {program:parent,tries:0,proposals:[],origins:[],seen,missed:0,editTries:0};
 const sample=missed.slice(0,22);
 const tried=new Map(),fragments=adaptive?memory.moves.slice(0,14):[];
 const edits=adaptive&&!fragmentsOnly?(memory.edits||[]).slice(0,12):[];
 let editTries=0;
 const primitive=()=>ops[rng(ops.length)];
 function measure(p,origin=null,learned=false){
  const id=signature(p);if(tried.has(id))return;
  if(!valid(p))return null;
  if(learned)editTries++;
  let ok=0,lead=0;
  for(const {t,y} of sample){
   const a=decide(t,p);ok+=+(a.index===y);lead+=a.index===y?a.lead:-a.lead;
  }
  const rank=ok+lead/(sample.length*3)-size(p)*.001;
  const item={p,rank,ok,origin};tried.set(id,item);return item;
 }
 function mutate(p,e,learned=false){measure(applyEdit(p,e),[p,e],learned);}
 const ordered=()=>[...tried.values()].sort((a,b)=>b.rank-a.rank);
 const base=['','',0];
 measure(base);
 for(const c of ops)for(const [a,b] of [[c,c],[c,''],['',c]])mutate(base,['',a,'',b,0]);
 for(const old of leaves(parent))measure(old);
 // Transforms that only expose internal boundaries (flat values unchanged)
 // can become productive once composed with a second operation.
 for(const c of ops){
  const probes=sample[0].t.ys.slice(0,2);
  if(!probes.some(y=>{const v=op([y.array],c);return v.length>1&&v.flat().length<=y.array.length;}))continue;
  for(const k of ops)for(const [a,b] of [[c,c],['',c],[c,'']])mutate([a,b,0],['',a?k:'','',b?k:'',0]);
 }
 for(const f of fragments)measure(f.slice(0,3));
 for(let round=0;round<3;round++){
  const top=ordered().slice(0,9);
  const limit=101+round*32;
  // Try the most supported edits on the current leaders, then draw more
  // mutations stochastically. Leave part of each round for unguided search.
  const guided=tried.size+Math.floor((limit-tried.size)*.4);
  for(let i=0;i<edits.length*top.length&&tried.size<guided;i++){
   mutate(top[i%top.length].p,edits[Math.floor(i/top.length)].slice(0,5),true);
  }
  for(let step=0;tried.size<limit&&step<240;step++){
   const p=top[rng(top.length)].p;
   const learned=fragments.length&&rng(3)===0?fragments[rng(fragments.length)]:null;
   const c=primitive(),side=rng(3);
   const first=learned?learned[0]:side===0?'':c,second=learned?learned[1]:side===1?'':c;
   const a=rng(2),b=rng(2);
   mutate(p,[a?first:'',a?'':first,b?second:'',b?'':second,rng(metrics)]);
  }
  // Even after a streak of duplicate or overlong mutations, all ablations
  // pay the same distinct candidate budget.
  for(const a of ops){
   if(tried.size>=limit)break;
   for(const b of ops){
    if(tried.size>=limit)break;
    mutate([a,a,0],['',b,'',b,0]);
   }
  }
 }
 const strategies=ordered().slice(0,12);
 let best=parent,bestScore=data.length-missed.length,winner=null;
 for(const candidate of strategies){
  const {p}=candidate;
  for(const q of [p,merge(data,parent,p)]){
   if(!q)continue;
   const result=compare(data,parent,q);
   if(result.after>bestScore||result.after===bestScore&&size(q)<size(best)){
    best=q;bestScore=result.after;winner=candidate;
   }
  }
 }
 // Confidence on a small error sample may rank a complicated variant first.
 // Always audit the edit that produced the actual nominated specialist.
 const shortlist=(winner?[winner,...strategies.filter(x=>x!==winner)]:strategies).slice(0,3);
 return {program:best,tries:tried.size,missed:missed.length,proposals:shortlist.map(r=>r.p),origins:shortlist.map(r=>r.origin),seen,editTries};
}
function faded(rows){
 const scores=new Map();
 for(const m of rows){
  const value=m.at(-1)*.93;if(value>=.05)scores.set(signature(m.slice(0,-1)),value);
 }
 return scores;
}
function store(scores,limit){
 return [...scores].filter(([,s])=>s>=.05).sort((a,b)=>b[1]-a[1]).slice(0,limit)
  .map(([id,s])=>[...JSON.parse(id),+Math.min(1000,s).toFixed(6)]);
}
// The examiner supplies disjoint validation trials only after all search ends.
function check(memory,proposal,exam){
 ensure(validMemory(memory)&&proposal&&valid(proposal.program)&&list(exam,400)&&exam.length>=12&&list(proposal.proposals,3));
 ensure(!proposal.seen||list(proposal.seen,160)&&proposal.seen.every(id=>typeof id==='string'&&id.length<=5700));
 ensure(!proposal.origins||list(proposal.origins,3)&&proposal.origins.length===proposal.proposals.length);
 const {data}=prepare(exam,true,proposal.seen||[]),q=proposal.program;
 const r=compare(data,memory.program,q);
 const children=leaf(q)?[]:q.slice(2).map(p=>compare(data,p,q));
 const nullTail=randomTail(data,memory.program,q,r.gains-r.losses);
 // Experience outside this validation mix is unobservable here. A host that
 // cares about retention must include fresh probes for earlier skills.
 const retained=r.gains>=2&&r.gains>2*r.losses&&r.losses*10<=r.before&&nullTail<=.005&&children.every(x=>x.after>x.before);
 const scores=faded(memory.moves),learned=faded(memory.edits||[]);
 const failures=data.filter(({t,y})=>decide(t,memory.program).index!==y);
 for(const [i,p] of proposal.proposals.entries()){
  ensure(leaf(p)&&valid(p));
  const result=compare(data,memory.program,p);
  const id=signature(p);
  const supported=retained&&leaves(q).some(x=>signature(x)===id)||randomTail(data,null,p,result.after)<=.005;
  if(supported&&result.gains>=2)scores.set(id,(scores.get(id)||0)+result.gains/(1+result.losses));
  const origin=proposal.origins?.[i];
  if(!origin)continue;
  ensure(list(origin,2)&&origin.length===2);
  const [base,e]=origin;
  ensure(leaf(base)&&valid(base)&&edit(e)&&signature(applyEdit(base,e))===id);
  // Re-run the same candidate without the edit. Credit belongs only to
  // incremental fixes on unseen errors. Counterexamples reduce support.
  const lift=compare(failures,base,p),key=signature(e);
  const change=(lift.gains-lift.losses)/(1+lift.losses);
  if((supported&&lift.gains>=2)||change<0)learned.set(key,(learned.get(key)||0)+change);
 }
 const moves=store(scores,48),edits=store(learned,24);
 const next={v:1,round:Math.min(1000000,memory.round+1),program:retained?q:memory.program,moves,edits};
 ensure(validMemory(next));
 return {next,retained,compared:r,children,nullTail};
}
// Share the transient projections for a bounded set of candidate rules.
// A caller receives only matches, never the trial's internal cache.
function judge(query,choices){
 const t=trial(query,choices,20);
 return p=>{
  ensure(valid(p));
  const r=decide(t,p);
  if(!leaf(p)||r.index<0||r.score!==1)return {...r,exact:false};
  const x=t.x.project(p[0]),y=t.ys[r.index].project(p[1]);
  return {...r,exact:p[2]===2&&x.n===y.n&&x.n>=3&&x.freq.size>=2&&r.lead>=.15};
 };
}
const api={judge,empty,validMemory,valid,describe,leaves,depth,nodes,match,matchAll,propose,check,evaluate,random};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PipDiscovery=api;
})(globalThis);
