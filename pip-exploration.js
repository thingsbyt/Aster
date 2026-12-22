'use strict';
// The teacher changes an observation process. It cannot tell the learner
// which transformation made a question, or even which direction it ran.
// Only free-standing predictions on unseen examples can add a specialist.
const D=require('./pip-discovery'),Recipe=require('./pip-recipe');
const operations='ardvgmsujhcn';
const words={a:'accumulate',r:'rank',d:'measure changes',v:'reverse',g:'keep direction',m:'rescale',s:'sort',u:'collapse repeats',j:'erase spaces',h:'take initials',c:'count lengths',n:'scramble'};
const draw=(n,f)=>Array.from({length:n},(_,i)=>f(i));
const geneOK=g=>typeof g==='string'&&g.length>0&&g.length<=3&&[...g].every(k=>operations.includes(k));
const count=(v,limit=1e9)=>Number.isSafeInteger(v)&&v>=0&&v<=limit;
const ruleOK=r=>Array.isArray(r)&&r.length===3&&r[2]===2&&D.valid(r);
const key=x=>JSON.stringify(x);
const list=(rows,max)=>Array.isArray(rows)&&rows.length<=max&&Object.keys(rows).length===rows.length&&
 Array.from(rows).every((_,i)=>Object.hasOwn(rows,i));
const exactKeys=(x,keys)=>!!x&&!Array.isArray(x)&&typeof x==='object'&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const recordOK=r=>exactKeys(r,['gene','inverse','parent','seen','interest','probes','tried','kept','rule','before','after','tests','losses','cost','source'])&&
 geneOK(r.gene)&&typeof r.inverse==='boolean'&&(!r.parent?r.parent==='':geneOK(r.parent))&&count(r.seen,32)&&
 Number.isFinite(r.interest)&&r.interest>=0&&r.interest<=1&&count(r.probes,64)&&count(r.tried,256)&&
 typeof r.kept==='boolean'&&(!r.rule?r.rule===null:ruleOK(r.rule))&&r.tests===16&&count(r.before,16)&&count(r.after,16)&&count(r.losses,r.before)&&count(r.cost,64)&&
 (!r.kept||r.rule&&r.after===16&&!r.losses&&!r.cost&&r.after>=r.before+4)&&['disagreement','mutation','sample','random','model'].includes(r.source);
function valid(b){
 return exactKeys(b,['round','skills','origins','kept','tried','recent','last'])&&count(b.round,1000000)&&b.round>0&&
 list(b.skills,16)&&b.skills.every(ruleOK)&&new Set(b.skills.map(key)).size===b.skills.length&&
 list(b.origins,16)&&b.origins.length===b.skills.length&&b.origins.every(x=>(exactKeys(x,['gene','inverse'])||
  exactKeys(x,['gene','inverse','recipe'])&&Recipe.valid(x.recipe)&&Recipe.gene(x.recipe)===x.gene&&x.recipe.inverse===x.inverse)&&geneOK(x.gene)&&typeof x.inverse==='boolean')&&
 count(b.kept,b.round)&&b.kept>=b.skills.length&&count(b.tried)&&list(b.recent,32)&&b.recent.length===Math.min(32,b.round)&&
 b.recent.every(recordOK)&&recordOK(b.last)&&key(b.recent[0])===key(b.last);
}
function shape(seq,k,rng){
 if(k==='a'){let acc=rng(100);return seq.map(v=>acc+=v);}
 if(k==='d'||k==='g')return seq.slice(1).map((v,i)=>k==='d'?v-seq[i]:Math.sign(v-seq[i]));
 if(k==='m'){const f=2+rng(8),b=rng(150);return seq.map(v=>f*v+b);}
 if(k==='v')return seq.slice().reverse();
 if(k==='s')return seq.slice().sort((a,b)=>a-b);
 if(k==='u')return [...new Set(seq)];
 if(k==='n'){const v=seq.slice();for(let i=v.length-1;i;i--){const j=rng(i+1);[v[i],v[j]]=[v[j],v[i]];}return v;}
 if(k==='r'){const sorted=[...new Set(seq)].sort((a,b)=>a-b);return seq.map(v=>sorted.indexOf(v));}
 if(k==='j')return seq.filter(x=>x!==32);
 const parts=[];let current=[];
 for(const v of seq){if(v!==32)current.push(v);else if(current.length){parts.push(current);current=[];}}
 if(current.length)parts.push(current);
 return parts.map(group=>k==='c'?group.length:group[0]);
}
function example(task,rng){
 const text=/[jhc]/.test(task.gene),n=9+rng(11),alphabet=4+rng(60),length=3+rng(5);
 const options=task.recipe?Recipe.streams(task.recipe,rng):draw(7,()=>{
  if(text)return draw(length,()=>draw(3+rng(6),()=>97+rng(26))).flatMap((a,i)=>i?[32,...a]:a);
  return draw(n,()=>1+rng(alphabet));
 });
 const answer=rng(options.length);
 const transform=x=>{
  for(const k of task.gene)x=shape(x,k,rng);
  return x.length?x:[0];
 };
 return task.inverse?{query:options[answer],choices:options.map(transform),answer}:
  {query:transform(options[answer]),choices:options,answer};
}
function spawn(history,rng,origins=[]){
 // Reuse a productive change in a different context, or make a fresh probe.
 const ancestors=origins.filter(x=>x.gene.length<3);
 const plateau=history.length>=6&&!history.slice(0,6).some(x=>x.kept);
 const parent=ancestors.length&&rng(5)<(plateau?4:2)?ancestors[rng(ancestors.length)].gene:'';
 const k=operations[rng(operations.length)],gene=rng(2)?parent+k:k+parent;
 return {gene,inverse:!!rng(2),parent};
}
// The separate examiner can draw novel interventions without a learner,
// a task ID, the evolving population, or a seed from a training round.
function challenges(seed,n){
 if(!count(seed,4294967295)||!seed||!count(n,1024))throw Error('Invalid challenge request');
 const r=D.random(seed);
 return draw(n,()=>{
  const gene=draw(1+r(3),()=>operations[r(operations.length)]).join('');
  return example({gene,inverse:!!r(2)},r);
 });
}
function rules(bank,rng){
 const ops=['','d','g','s','r','u','v','j','bh','bc'],out=new Map();
 const add=(a,b)=>{const q=[a,b,2];if(D.valid(q))out.set(key(q),q);};
 for(const a of ops)for(const b of ops)add(a,b);
 const fragments=ops.slice(1).concat(bank.flatMap(r=>r.slice(0,2)).filter(Boolean));
 for(let i=0;out.size<128&&i<300;i++){
  const a=fragments[rng(fragments.length)]+ops[1+rng(ops.length-1)],b=ops[rng(ops.length)];
  if(rng(2))add(a,b);else add(b,a);
 }
 return [...out.values()];
}
function observe(memory,skills,{query,choices}){
 const judge=D.judge(query,choices),base=judge(memory.program);
 const old=skills.map(judge).filter(r=>r.exact);
 // Previously accepted specialists retain priority. A new rule cannot
 // displace one that applies to the same input.
 const prior=old[0]||base;
 return {judge,prior,decide:rule=>{
  if(old.length||!rule)return prior;
  const r=judge(rule);return r.exact?r:prior;
 }};
}
function match(memory,state,query,choices){
 if(!state?.skills?.length)return D.match(memory,query,choices);
 const {index,score,lead}=observe(memory,state.skills,{query,choices}).prior;
 return {index,score,lead};
}
function advance(previous,memory,seed,mode='active',recipe=null){
 if(recipe!==null&&(!Recipe.valid(recipe)||mode!=='active'))throw Error('Invalid proposed experiment');
 if(previous&&!valid(previous)||!D.validMemory(memory)||!count(seed,4294967295)||!seed||!['active','random'].includes(mode))throw Error('Invalid exploration state');
 const rng=D.random((seed^0x51c82361)>>>0||1);
 const origins=previous?.origins||[];
 const recent=previous?.recent||[],skills=previous?.skills||[],pool=rules(skills,rng);
 // Equal cost in both arms. Hold the evaluation stream apart from selection.
 const probes=5,per=3;
 const candidates=draw(probes,i=>{
  const task=recipe&&i===0?{gene:Recipe.gene(recipe),inverse:recipe.inverse,parent:'',recipe}:spawn(recent,rng,origins),past=recent.filter(r=>r.gene===task.gene&&r.inverse===task.inverse);
  let misses=0;const credit=pool.map(()=>0);
  for(let n=0;n<per;n++){
   const row=example(task,rng),o=observe(memory,skills,row);
   misses+=Number(o.prior.index!==row.answer);
   for(let j=0;j<pool.length;j++){
    const q=o.judge(pool[j]);if(q.exact&&q.index===row.answer&&o.prior.index!==row.answer)credit[j]++;
   }
  }
  // A high error alone is not a useful question. Prefer gaps that some
  // rival hypothesis can close. Repeated failures reduce future priority.
  const bridge=Math.max(...credit)/per,interest=(.8*bridge+.2*misses/per)/Math.sqrt(1+past.length);
  return {...task,seen:past.length,interest,bridge,credit};
 });
 // A proposed explanation that also predicts an independent intervention
 // gets more attention. A one-off success or a stubborn unsolvable
 // challenge is weak evidence. Rare attempts still get their chance.
 for(const c of candidates){
  const bonus=Math.max(...c.credit.map((n,i)=>n<2?0:candidates.reduce((sum,x)=>sum+Number(x.gene!==c.gene&&x.credit[i]>=2),0)));
  c.utility=c.interest+bonus/per+(c.bridge===1?.16:0);
 }
 const pick=rng(candidates.length);
 const task=recipe?candidates[0]:mode==='random'?candidates[pick]:candidates.reduce((a,b)=>a.utility>=b.utility?a:b);
 const train=draw(10,()=>example(task,rng));
 const scores=pool.map(rule=>({rule,hits:0,loss:0}));
 for(const row of train){
  const o=observe(memory,skills,row);
  for(const item of scores){
   const r=o.judge(item.rule);
   if(!r.exact)continue;
   if(r.index===row.answer)item.hits++;else item.loss++;
  }
 }
 for(const [i,item] of scores.entries())item.transfer=candidates.reduce((ok,c)=>ok+Number(c.gene!==task.gene&&c.credit[i]>=2),0);
 scores.sort((a,b)=>b.hits-a.hits||a.loss-b.loss||b.transfer-a.transfer||key(a.rule).length-key(b.rule).length);
 const best=scores[0],rule=best.hits>=9&&!best.loss?best.rule:null;
 const check=D.random((seed^0x6dd827dc)>>>0||1);
 let before=0,after=0,losses=0,cost=0;
 for(let i=0;i<16;i++){
  const row=example(task,check),o=observe(memory,skills,row),a=o.prior.index===row.answer,b=o.decide(rule).index===row.answer;
  before+=Number(a);after+=Number(b);losses+=Number(a&&!b);
 }
 // New rule must not spoil previously correct ordinary examples. These are
 // generated independently of the original training and its audit.
 if(rule){
  const F=require('./pip-field');
  for(let kind=0;kind<F.families.length;kind++)for(const row of F.cases(kind,check(2147483646)+1,5)){
   const o=observe(memory,skills,row);
   if(o.prior.index===row.answer&&o.decide(rule).index!==row.answer)cost++;
  }
 }
 let kept=!!rule&&after===16&&before<=12&&!losses&&!cost&&!skills.some(r=>key(r)===key(rule));
 let nextSkills=skills.slice(),nextOrigins=origins.slice();
 if(kept&&skills.length>=16){
  // Consolidate a redundant specialist only if the reduced bank preserves
  // all former wins on fresh rehearsals of every retained skill and on
  // fresh ordinary tasks. The oldest safe retirement is preferred.
  const F=require('./pip-field');
  const replay=origins.flatMap(t=>draw(8,()=>example(t,check))).concat(
   F.families.flatMap((_,k)=>F.cases(k,check(2147483646)+1,5)),draw(16,()=>example(task,check)));
  const needed=new Set();
  for(const r of replay){
   const judge=D.judge(r.query,r.choices),first=skills.findIndex(q=>judge(q).exact);
   if(first<0||judge(skills[first]).index!==r.answer)continue;
   const alt=skills.slice(first+1).concat([rule]).map(judge).find(x=>x.exact)||judge(memory.program);
   if(alt.index!==r.answer)needed.add(first);
  }
  const index=skills.findIndex((_,i)=>!needed.has(i));
  if(index<0)kept=false;
  else {nextSkills.splice(index,1);nextOrigins.splice(index,1);}
 }
 const {gene,inverse,parent,seen,interest}=task;
 const last={gene,inverse,parent,seen,interest,probes:probes*per,tried:pool.length,kept,rule,before,after,tests:16,losses,cost,
  source:recipe?'model':mode==='random'?'random':task.bridge?'disagreement':parent?'mutation':'sample'};
 if(kept){nextSkills.push(rule);nextOrigins.push(recipe?{gene,inverse,recipe}:{gene,inverse});}
 const out={round:Math.min((previous?.round||0)+1,1000000),skills:nextSkills,origins:nextOrigins,kept:Math.min((previous?.kept||0)+Number(kept),1000000),
  tried:(previous?.tried||0)+pool.length,last,recent:[last,...recent].slice(0,32)};
 if(!valid(out))throw Error('Invalid exploration outcome');
 return out;
}
function summary(b){
 if(!b)return null;
 if(!valid(b))throw Error('Invalid exploration record');
 const explain=r=>({...r,question:(r.inverse?'Compare changed alternatives':'Recover a changed signal')+' / '+[...r.gene].map(k=>words[k]).join(', '),
  rule:r.rule?D.describe(r.rule):'',reason:({model:'The local model proposed this experiment after reviewing measured results.',disagreement:'A rival rule explained a missed example.',mutation:'Pip varied a previously useful experiment.',sample:'Pip sampled a less familiar observation.',random:'Unranked control experiment.'})[r.source]});
 return {round:b.round,skills:b.skills.length,kept:b.kept,tried:b.tried,interest:b.last.interest,last:explain(b.last),recent:b.recent.slice(0,8).map(explain)};
}
module.exports={valid,match,advance,summary,challenges};
