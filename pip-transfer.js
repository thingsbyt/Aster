(function(){
'use strict';
// Pure learner. Inputs are observed effects, never a simulator, state decoder,
// goals or action meanings. A correspondence renames states AND controls.
// All feasible interpretations must agree before any prediction is made.
const {World}=typeof module!=='undefined'&&module.exports?require('./pip-world'):globalThis.PipWorld;
function index(w){
 const {buttons,rows}=w.snapshot();
 const states=[...new Set(rows.flatMap(([s,,t])=>[s,t]))];
 const at=new Map(states.map((s,i)=>[s,i]));
 const edges=rows.map(([s,a,t])=>[at.get(s),buttons.indexOf(a),at.get(t)]);
 const table=states.map(()=>buttons.map(()=>-1));
 for(const [i,a,j] of edges)table[i][a]=j;
 return {states,buttons,edges,table};
}
function infer(memories,target,{budget=60000,limit=768}={}){
 if(!Array.isArray(memories)||memories.length>12||!Number.isInteger(budget)||budget<1||budget>200000||
    !Number.isInteger(limit)||limit<1||limit>2048)throw Error('Invalid search bounds');
 const x=index(target),k=x.buttons.length,n=x.states.length;
 const empty=reason=>({reason,compatible:0,models:0,guesses:[]});
 if(n<3||n>40||k>5||x.edges.length<k+1)return empty('insufficient data');
 if(new Set(x.edges.map(e=>e[1])).size<k)return empty('untried control');
 const votes=new Int16Array(n*k).fill(-2),compatible=new Set();
 let models=0,steps=0,cut=false;
 const degrees=x.states.map((_,i)=>x.edges.reduce((c,[s,,t])=>c+(i===s)+(i===t),0));
 // Explore the most constrained states first. A known source state determines
 // all successors. The inverse is never assumed to be unique.
 for(const [which,w] of memories.entries()){
  if(cut)break;
  if(w.buttons.length!==k)continue;
  const y=index(w),m=y.states.length;
  if(m<n||m>40||y.edges.length!==m*k)continue;
  const perm=[],taken=new Set();
  function visit(map,rev){
   if(cut||++steps>budget){cut=true;return}
   let changed=true;
   while(changed){
    changed=false;
    for(const [s,a,t] of x.edges)if(map[s]>=0){
     const next=y.table[map[s]][perm[a]];
     if(map[t]===next)continue;
     if(map[t]>=0||rev[next]>=0)return;
     map[t]=next;rev[next]=t;changed=true;
    }
   }
   let pivot=-1,best=-1;
   for(let i=0;i<n;i++)if(map[i]<0){
    let score=degrees[i];
    for(const [s,,t] of x.edges)if(s===i&&map[t]>=0)score+=2*k;
    if(score>best){best=score;pivot=i}
   }
   if(pivot<0){
    if(++models>limit){cut=true;return}
    compatible.add(which);
    for(let s=0;s<n;s++)for(let a=0;a<k;a++)if(x.table[s][a]<0){
     const t=rev[y.table[map[s]][perm[a]]],i=s*k+a;
     if(votes[i]===-2)votes[i]=t;
     else if(votes[i]!==t)votes[i]=-1;
    }
    return;
   }
   for(let j=0;j<m&&!cut;j++)if(rev[j]<0){
    if(++steps>budget){cut=true;return}
    let possible=true;
    for(const [s,a,t] of x.edges)if(s===pivot){
     const next=y.table[j][perm[a]];
     if((s===t)!==(next===j)||map[t]>=0&&map[t]!==next||rev[next]>=0&&rev[next]!==t){possible=false;break}
    }
    if(!possible)continue;
    const sub=map.slice(),back=rev.slice();sub[pivot]=j;back[j]=pivot;
    visit(sub,back);
   }
  }
  function assign(){
   if(perm.length===k){visit(new Int16Array(n).fill(-1),new Int16Array(m).fill(-1));return}
   for(let j=0;j<k&&!cut;j++)if(!taken.has(j)){
    taken.add(j);perm.push(j);assign();perm.pop();taken.delete(j);
   }
  }
  assign();
 }
 // A truncated search cannot establish consensus, even with one apparent fit.
 if(cut)return empty('search limit');
 const guesses=[];
 for(let i=0;i<votes.length;i++)if(votes[i]>=0)guesses.push([x.states[Math.floor(i/k)],x.buttons[i%k],x.states[votes[i]]]);
 return {reason:models?(guesses.length?'candidate':'ambiguous'):'no match',compatible:compatible.size,models,guesses};
}
function checks(result,draw){
 // Prefer distinct states and controls. Leave predictions for the actual trial.
 const pool=result.guesses.slice(),chosen=[],places=new Set(),ops=new Set();
 for(let i=pool.length-1;i>0;i--){const j=draw(i+1);[pool[i],pool[j]]=[pool[j],pool[i]];}
 while(chosen.length<4&&pool.length){
  const value=([s,a,t])=>Number(!places.has(s))*4+Number(!ops.has(a))*2+Number(t!==s);
  pool.sort((x,y)=>value(y)-value(x));
  const row=pool.shift();chosen.push(row);places.add(row[0]);ops.add(row[1]);
 }
 return chosen.length===4&&places.size>=2&&ops.size>=2&&result.guesses.length>4?chosen:[];
}
// The host owns the interventions. Proposals are frozen before observation.
// DIRECT evidence and INFERRED effects are always separate stores.
class Trial{
 constructor(memories,target,draw,options){
  this.known=target.fork();this.result=infer(memories,this.known,options);
  this.challenge=checks(this.result,draw);this.passed=0;this.state=this.challenge.length?'checking':'abstained';
  this.reason=this.challenge.length?'testing':this.result.guesses.length?'too few independent checks':this.result.reason;
  this.forecast=new Map(this.result.guesses.map(([s,a,t])=>[s+':'+a,t]));this.extra=null;
 }
 reject(reason){
  this.state=this.state==='active'?'withdrawn':'rejected';this.reason=reason;this.extra=null;
 }
 record(s,a,t){
  const prior=this.known.predict(s,a),pred=this.forecast.get(s+':'+a);
  this.known.observe(s,a,t);
  if(this.state!=='checking'&&this.state!=='active')return;
  if(prior!==undefined&&prior!==t){this.reject('unstable observation');return}
  if(pred!==undefined&&pred!==t){this.reject('prediction failed');return}
  if(this.state==='active'){this.extra.observe(s,a,t);return}
  const check=this.challenge[this.passed];
  if(check[0]!==s||check[1]!==a||prior!==undefined){this.reject('invalid check');return}
  if(++this.passed===this.challenge.length){
   this.extra=this.known.fork();
   for(const row of this.result.guesses)this.extra.observe(...row);
   this.state='active';this.reason='passed checks';
  }
 }
 plan(s,goal){
  // Never displace an already demonstrated route.
  return this.known.plan(s,goal)??this.extra?.plan(s,goal)??null;
 }
}
const api={infer,Trial};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else globalThis.PipTransfer=api;
})();
