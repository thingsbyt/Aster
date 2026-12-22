(function(){
'use strict';
// A local population of data-only plans. A leaf is a sequence of capabilities
// already allowed by the host. A controller chooses between two independently
// viable policies. Any validated controller is itself eligible to be a child.
// Nothing here executes operations, changes permissions or generates code.
function logC(n,k){let x=0;for(let i=1;i<=Math.min(k,n-k);i++)x+=Math.log((n-i+1)/i);return x;}
function fisher(a,b){
  const wins=a.passes+b.passes;
  let p=0;
  for(let k=b.passes;k<=Math.min(b.n,wins);k++)p+=Math.exp(logC(b.n,k)+logC(a.n,wins-k)-logC(a.n+b.n,wins));
  return Math.min(1,p);
}

const MAX_ROWS=192,MAX_NODES=31,MAX_POLICIES=10,MAX_FEATURES=24;
const integer=(v,limit=1e7)=>Number.isSafeInteger(v)&&v>=0&&v<=limit;
const count=v=>integer(v)?v:0;
const key=p=>JSON.stringify(p);
const nodes=p=>typeof p==='string'?1:1+nodes(p[1])+nodes(p[2]);
const depth=p=>!p||typeof p==='string'?0:1+Math.max(depth(p[1]),depth(p[2]));
const leaf=(p,size)=>typeof p==='string'&&p.length>0&&p.length<=3&&new Set(p).size===p.length&&
  [...p].every(c=>/^[0-9]$/.test(c)&&+c<size);
function valid(p,size,budget={left:MAX_NODES}){
 if(--budget.left<0)return false;
 return leaf(p,size)||Array.isArray(p)&&p.length===3&&integer(p[0],MAX_FEATURES-1)&&
   valid(p[1],size,budget)&&valid(p[2],size,budget);
}
function choose(p,mask){
 while(Array.isArray(p))p=mask&(1<<p[0])?p[1]:p[2];
 return p;
}
function clean(raw,size){
 const rows=Array.isArray(raw?.rows)?raw.rows.slice(-MAX_ROWS).filter(r=>Array.isArray(r)&&r.length===3&&
   integer(r[0],2**MAX_FEATURES-1)&&leaf(r[1],size)&&(r[2]===0||r[2]===1)):[];
 const population=Array.isArray(raw?.population)?raw.population.slice(-MAX_POLICIES).filter(p=>Array.isArray(p)&&valid(p,size)):[];
 const pending=raw?.pending;
 const arms={};
 for(const name of ['baseline','guided','offspring']){
  const arm=raw?.arms?.[name],n=count(arm?.n);
  arms[name]={n,passes:Math.min(count(arm?.passes),n)};
 }
 return {rows,population,arms,seen:count(raw?.seen),formed:count(raw?.formed),retired:count(raw?.retired),
  compared:count(raw?.compared),tested:count(raw?.tested),reviews:count(raw?.reviews),used:count(raw?.used),misses:count(raw?.misses),
  gains:count(raw?.gains),rest:count(raw?.rest),last:integer(raw?.last,4)?raw.last:0,
  pending:pending&&Array.isArray(pending.program)&&valid(pending.program,size)&&integer(pending.age,MAX_ROWS)?
   {program:pending.program,age:Math.min(rows.length,pending.age),second:pending.second===true}:null};
}
function load(raw,allowed){
 const groups={};
 for(const [kind,actions] of Object.entries(allowed)){
  if(actions.length>=2&&raw?.[kind])groups[kind]=clean(raw[kind],actions.length);
 }
 return groups;
}
function report(groups){
 const all=Object.values(groups||{}),sum=k=>all.reduce((n,r)=>n+r[k],0);
 const arms={};
 for(const name of ['baseline','guided','offspring']){
  const total=k=>all.reduce((n,r)=>n+(r.arms?.[name]?.[k]||0),0);
  arms[name]={n:total('n'),passes:total('passes')};
 }
 return {arms,depth:Math.max(0,...all.map(r=>depth(r.population.at(-1)))),
  population:all.reduce((n,r)=>n+r.population.length,0),pending:all.filter(r=>r.pending).length,
  formed:sum('formed'),retired:sum('retired'),compared:sum('compared'),tested:sum('tested'),reviews:sum('reviews'),
  observations:sum('seen'),used:sum('used'),gains:sum('gains')};
}
// Match episodes by the signals that existed BEFORE the intervention. No
// guessed rewards or treating an untried recommendation as a success.
function strata(rows){
 const m=new Map();
 for(const [mask,plan,y] of rows){
  if(!m.has(mask))m.set(mask,new Map());
  const data=m.get(mask);
  if(!data.has(plan))data.set(plan,{n:0,passes:0});
  const a=data.get(plan);a.n++;a.passes+=y;
 }
 return m;
}
function compare(program,cases){
 const [bit,left,right]=program;
 const branches=[0,0],benefit=[0,0],selected={n:0,passes:0},alternative={n:0,passes:0};
 for(const [mask,cell] of cases){
  const a=choose(left,mask),b=choose(right,mask);
  if(a===b)continue;
  const side=(mask>>bit)&1;
  const best=cell.get(side?a:b),other=cell.get(side?b:a);
  if(!best||!other)continue;
  const pairs=Math.min(best.n,other.n);
  branches[side]+=pairs;
  benefit[side]+=pairs*(best.passes/best.n-other.passes/other.n);
  // Conservative bound for unequal arms. Discard the best excess outcomes
  // from the proposed branch and the worst excess from its competitor.
  selected.n+=pairs;alternative.n+=pairs;
  selected.passes+=Math.max(0,best.passes-(best.n-pairs));
  alternative.passes+=Math.min(pairs,other.passes);
 }
 return {coverage:Math.min(...branches),gain:Math.min(...benefit),selected,alternative};
}
function discover(r){
 const counts=new Map();
 for(const [,p,ok] of r.rows)if(ok)counts.set(p,1+(counts.get(p)||0));
 const leaves=[...counts].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([p])=>p);
 if(leaves.length<2)return null;
 const cases=strata(r.rows);
 let variation=0;
 for(const k of cases.keys())variation|=k^r.rows[0][0];
 if(!variation)return null;
 // Parent selection has no preferred task, operation, bit, branch or depth.
 const programs=[...leaves,...r.population.slice(-4)],incumbent=r.population.at(-1);
 let winner=null,gain=0;
 for(const left of programs)for(const right of programs){
  if(left===right||1+nodes(left)+nodes(right)>MAX_NODES)continue;
  if(incumbent&&left!==incumbent&&right!==incumbent)continue;
  for(let bit=0;bit<MAX_FEATURES;bit++)if(variation&(1<<bit)){
   const child=[bit,left,right];
   if(r.population.some(p=>key(p)===key(child)))continue;
   const trial=compare(child,cases);r.tested++;
   if(trial.coverage>=2&&trial.gain>gain){gain=trial.gain;winner=child;}
  }
 }
 return winner;
}
// Pure crossover cannot invent an operation. A new sequence must be tried
// and observed like any other proposal. It inherits no parent's score.
function cross(rows){
 const parents=[...new Set(rows.filter(r=>r[2]).map(r=>r[1]))];
 const tried=new Set(rows.map(r=>r[1])),plans=new Set();
 for(const a of parents.slice(-8))for(const b of parents.slice(-8)){
  if(a===b)continue;
  for(let i=1;i<=a.length;i++)for(let j=0;j<b.length;j++){
   const child=a.slice(0,i)+b.slice(j);
   if(child.length<=3&&new Set(child).size===child.length&&!tried.has(child))plans.add(child);
  }
 }
 return [...plans];
}
function select(r,mask,draw,excluded=[]){
 if(!r||r.rest)return null;
 const root=r.population.at(-1);
 const usable=path=>path&&![...path].some(c=>excluded.includes(+c));
 const plan=root&&choose(root,mask);
 if(usable(plan)){
  const baseline=draw(4)===0;
  return {plan,arm:baseline?'baseline':'guided',depth:depth(root)};
 }
 if(!r.pending&&r.rows.length>=8&&draw(4)===0){
  const novel=cross(r.rows).filter(usable);
  if(novel.length)return {plan:novel[draw(novel.length)],arm:'offspring',depth:0};
 }
 return null;
}
// Measure every eligible assignment, including ignored guidance, separately
// from path discovery. These counters never authorize a promotion or action.
function outcome(r,assignment,pass){
 if(!r?.arms||!Object.hasOwn(r.arms,assignment?.arm)||typeof pass!=='boolean')return false;
 const arm=r.arms[assignment.arm];
 if(arm.n>=1e7)return false;
 arm.n++;arm.passes+=+pass;
 return true;
}
function observe(r,mask,plan,pass,assignment,size){
 if(!integer(mask,2**MAX_FEATURES-1)||!leaf(plan,size)||typeof pass!=='boolean')return;
 r.seen++;if(r.rest)r.rest--;
 r.rows.push([mask,plan,+pass]);if(r.rows.length>MAX_ROWS)r.rows.shift();
 const active=r.population.at(-1);
 if(active&&assignment?.arm==='guided'&&plan===assignment.plan&&choose(active,mask)===plan){
  r.used++;r.gains+=+pass;r.misses=pass?0:r.misses+1;
  if(r.misses>=2){
   r.population.pop();r.retired++;r.misses=0;r.pending=null;r.rest=4;r.rows=[];r.last=3;
   return 'Retired a controller after repeated verified losses. Earlier policies remain available.';
  }
 }
 if(r.pending){
  const candidate=r.pending;
  candidate.age++;
  const audit=compare(candidate.program,strata(r.rows.slice(-candidate.age)));
  // Inspect at most twice, at predeclared amounts of matched data. Spend a
  // decreasing share across all reviews rather than retesting after each turn.
  // A conservative screen, not a causal guarantee on observational histories.
  const review=audit.coverage>=(candidate.second?10:5);
  if(review)r.reviews++;
  if(review&&audit.gain>0&&audit.selected.passes>audit.alternative.passes&&
     fisher(audit.alternative,audit.selected)<=0.01/(r.reviews*(r.reviews+1))){
   r.compared+=audit.selected.n;
   r.population.push(candidate.program);
   if(r.population.length>MAX_POLICIES)r.population.shift();
   r.pending=null;r.formed++;r.misses=0;r.last=2;
   return 'Fresh observations supported both branches. An optional controller formed at depth '+depth(candidate.program)+'.';
  }
  if(candidate.age>=MAX_ROWS||review&&(candidate.second||audit.gain<=0)){
   r.pending=null;r.last=4;
   return 'Retired an unconfirmed combination. Existing guidance unchanged.';
  }
  if(review)candidate.second=true;
 }else if(!r.rest&&r.rows.length>=8&&r.seen%4===0){
  const program=discover(r);
  if(program){r.pending={program,age:0,second:false};r.last=1;return 'Comparing new coordination against its components on later observations.';}
 }
}

const excerpts=(()=>{
const stop=new Set('the a an and or of to for in on at is are was were it this that i me my you your we our with from what how do does can could would please tell use about'.split(' '));
function words(text){
 return (String(text??'').normalize('NFKC').toLowerCase().replace(/\u0307/g,'').match(/[\p{L}\p{N}]{2,64}/gu)||[]).filter(w=>!stop.has(w));
}
const width=520;
const features=['Word coverage','Rare words','Nearby matches','Centering','Repeat support','Original excerpt'];
function windows(text,query,origin){
 const terms=[...new Set(words(query))].slice(0,24);
 const original={offset:origin};
 if(terms.length<2||text.length<=width||text.length>65536)return [original];
 const hits=[],freq=new Map(),target=new Set(terms);
 for(const m of text.matchAll(/[\p{L}\p{N}]{2,64}/gu)){
  const k=m[0].toLowerCase();
  if(target.has(k)){freq.set(k,(freq.get(k)||0)+1);hits.push([m.index,k]);}
  if(hits.length>600)return [original];
 }
 if(freq.size<2)return [original];
 const starts=new Set([origin]);
 const sum=[...freq.values()].reduce((s,n)=>s+1/n,0);
 for(const [pos] of hits){
  let i=Math.max(0,Math.min(text.length-width,pos-width/2));
  if(i>0&&i<text.length-width)i=Math.max(0,text.lastIndexOf(' ',i)+1);
  starts.add(i);
 }
 const out=[];
 for(const offset of starts){
  const counts=new Map();let middle=0,repeats=0;
  for(const [pos,k] of hits){
   if(pos<offset)continue;if(pos+k.length>offset+width)break;
   const strength=1-Math.abs(pos-offset-width/2)/(width/2);
   counts.set(k,Math.max(strength,counts.get(k)||0));
   if(strength>.55)middle++;
   repeats++;
  }
  const f=[counts.size/terms.length,[...counts.keys()].reduce((s,k)=>s+1/freq.get(k),0)/sum,
    Math.min(1,middle/terms.length),[...counts.values()].reduce((s,n)=>s+n,0)/terms.length,
    Math.log1p(repeats)/Math.log1p(hits.length),Number(offset===origin)];
  // A replacement may never lose matched terms or an exact phrase.
  if(out.length&&([...out[0].terms].some(k=>!counts.has(k))||
    text.slice(origin,origin+width).toLowerCase().includes(query.toLowerCase())&&!text.slice(offset,offset+width).toLowerCase().includes(query.toLowerCase())))continue;
  out.push({offset,f,terms:new Set(counts.keys())});
 }
 return out;
}
const dot=(w,x)=>x.reduce((a,v,i)=>a+v*w[i],0);
function choose(candidates,weights){
 if(!weights||candidates.length<2)return candidates[0];
 const baseline=candidates[0];
 const best=candidates.reduce((best,r)=>dot(weights,r.f)>dot(weights,best.f)?r:best);
 return dot(weights,best.f)-dot(weights,baseline.f)>(weights[features.length]||0)?best:baseline;
}
function apply(hit,text,query,weights){
 if(!weights||!query||typeof text!=='string'||!hit.snippet||text.slice(hit.offset,hit.offset+hit.snippet.length)!==hit.snippet)return hit;
 const i=choose(windows(text,query,hit.offset),weights).offset;
 if(i===hit.offset)return hit;
 const snippet=text.slice(i,i+width);
 return {...hit,snippet,content:snippet,summary:snippet,offset:i,matchedBy:[...(hit.matchedBy||[]),'Learned window']};
}
function usable(w){return Array.isArray(w)&&w.length===features.length+1&&w.at(-1)>=0&&w.every(n=>Number.isFinite(n)&&Math.abs(n)<100);}
return {width,features,windows,dot,choose,apply,usable};
})();

// Signals contain only a stable channel name and a host-verified boolean.
// Predict BEFORE observing. Keep a moving estimate to stay sensitive to change.
function identifier(k){return typeof k==='string'&&/^[a-z][a-z0-9_]{0,30}$/.test(k)&&!Object.hasOwn(Object.prototype,k);}
function senses(data){
 const bank={};
 for(const [name,x] of Object.entries(data||{}).slice(0,24)){
  if(!identifier(name)||!x||!integer(x.n)||!integer(x.ok,x.n)||!x.n||
     ![x.p,x.error,x.expected].every(v=>Number.isFinite(v)&&v>=0&&v<=1)||typeof x.last!=='boolean')continue;
  bank[name]={n:x.n,ok:x.ok,p:x.p,error:x.error,expected:x.expected,last:x.last};
 }
 return bank;
}
function sense(bank,name,ok){
 if(!identifier(name)||typeof ok!=='boolean'||(!Object.hasOwn(bank,name)&&Object.keys(bank).length>=24))throw Error('Invalid channel');
 const prev=bank[name]||{n:0,ok:0,p:.5},expected=prev.p;
 const n=prev.n>=1e7?Math.floor(prev.n/2):prev.n,yes=n===prev.n?prev.ok:Math.floor(prev.ok/2);
 const p=expected+(Number(ok)-expected)/Math.min(24,n+3);
 bank[name]={n:n+1,ok:yes+Number(ok),last:ok,expected,error:Math.abs(Number(ok)-expected),p};
 return {...bank[name]};
}
function curiosity(bank){
 return Object.entries(senses(bank)).map(([name,r])=>({name,...r,
  priority:r.error+1/Math.sqrt(1+r.n)})).sort((a,b)=>b.priority-a.priority);
}
function preference(rows,kind){
 return rows.filter(x=>x.kind===kind&&x.vote).slice(-12).reduce((a,x)=>a*.8+x.vote*(x.arm?1:-1),0);
}
function recovery(rows,mode){
 if(mode==='standard')return false;
 const votes=rows.filter(x=>['pause','check'].includes(x.kind)&&x.vote).slice(-12);
 const score=votes.reduce((a,x)=>a*.8+x.vote*(x.kind==='pause'?-1:1),0);
 return score>0||(mode==='prefer'&&score===0);
}
// A host must declare equivalent feature meanings and ordered capabilities.
// No executable plugin, access grant or raw observation is read from a file.
const version=1,protocol='pip.state';
function create({features=[],capabilities={},groups={},channels={},reader=null,feedback=[],mode='auto'}={}){
 if(!Array.isArray(features)||features.length>24||!features.every(identifier)||new Set(features).size!==features.length||
  Object.keys(capabilities).length>32||!['auto','prefer','standard'].includes(mode)||reader!==null&&!excerpts.usable(reader))throw Error('Invalid manifest');
 const contracts={};
 for(const [kind,actions] of Object.entries(capabilities)){
  if(!identifier(kind)||!Array.isArray(actions)||actions.length<2||actions.length>10||!actions.every(identifier)||
     new Set(actions).size!==actions.length)throw Error('Invalid capabilities');
  contracts[kind]=[...actions];
 }
 const observations=feedback.filter(r=>r.vote&&identifier(r.kind)&&[1,-1].includes(r.vote)&&[1,0].includes(r.arm))
  .slice(-64).map(({kind,arm,vote})=>({kind,arm,vote}));
 return {protocol,version,features:[...features],capabilities:contracts,groups:load(groups,contracts),channels:senses(channels),
  reader:reader&&[...reader],feedback:observations,mode};
}
function bind(input,host){
 const memory=typeof input==='string'?JSON.parse(input):input;
 if(memory?.version!==version||memory?.protocol!==protocol)throw Error('Incompatible Pip state');
 const d=create(memory);
 if(!host||key(d.features)!==key(host.features))throw Error('Incompatible observation contract');
 for(const [name,ops] of Object.entries(d.capabilities)){
  if(!Object.hasOwn(host.capabilities,name)||key(ops)!==key(host.capabilities[name]))throw Error('Incompatible capability order');
 }
 // Training and selection require a host-supplied vocabulary. No tool invocation.
 const bucket=kind=>{
  if(!Object.hasOwn(d.capabilities,kind))throw Error('Unknown skill');
  return d.groups[kind]??=clean(null,d.capabilities[kind].length);
 };
 const mask=signals=>{
  if(!Array.isArray(signals)||signals.some(s=>!d.features.includes(s)))throw Error('Unknown feature');
  return signals.reduce((m,s)=>m|(1<<d.features.indexOf(s)),0);
 };
 return {
  learn(kind,signals,actions,ok){
   const b=bucket(kind),ops=d.capabilities[kind],m=mask(signals);
   if(!Array.isArray(actions)||actions.some(s=>!ops.includes(s))||typeof ok!=='boolean')throw Error('Unknown outcome');
   const path=actions.map(a=>ops.indexOf(a)).join('');
   if(!leaf(path,ops.length))throw Error('Invalid path');
   const root=b.population.at(-1);
   return observe(b,m,path,ok,root&&choose(root,m)===path?{plan:path,arm:'guided'}:null,ops.length);
  },
  recommend(kind,signals){
   const plan=bucket(kind).population.at(-1),m=mask(signals);
   return plan?[...choose(plan,m)].map(i=>d.capabilities[kind][i]):[];
  },
  sense:(name,ok)=>sense(d.channels,name,ok),curiosity:()=>curiosity(d.channels),
  prefer:kind=>preference(d.feedback,kind),check:()=>recovery(d.feedback,d.mode),
  excerpt:(hit,text,query)=>excerpts.apply(hit,text,query,d.reader),
  progress:()=>report(d.groups),snapshot:()=>create(d)
 };
}
const api={outcome,clean,load,report,select,observe,depth,choose,valid,cross,fisher,
 sense,senses,curiosity,preference,recovery,create,bind,excerpts,protocol,version};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else globalThis.PipCore=api;
})();
