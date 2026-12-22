(function(scope){
'use strict';
// A small predictive control experiment. The learner below takes only paired
// instrument readings and anonymous action numbers. The simulator supplies
// episodes, checks success and makes coordinates available to the replay.
// Training, strategy selection, one-step checks and final trials use distinct
// random streams. No target coordinates, hidden velocities or test grades
// enter the fitted representation, predictor or cross-round history.
function random(seed){
 let v=seed>>>0;
 return ()=>{v=(v+0x6D2B79F5)>>>0;let t=v;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;};
}
const vec=(n,f=()=>0)=>Array.from({length:n},(_,i)=>f(i));
function dot(a,b){let s=0;for(let j=0;j<a.length;j++)s+=a[j]*b[j];return s;}
function sq(a,b){let s=0;for(let j=0;j<a.length;j++)s+=(a[j]-b[j])**2;return s;}
function remove(v,q){const k=dot(v,q);for(let j=0;j<v.length;j++)v[j]-=k*q[j];}
function axes(rows,relative){
 // Pivoted orthogonalization. Stop when remaining variation is small
 // relative to the first independent direction, with no prescribed rank.
 const pool=rows.map(x=>x.slice()),basis=[];
 let cutoff=1e-12;
 for(let i=0;i<rows[0].length;i++){
  let best=-1,norm=cutoff;
  for(let j=0;j<pool.length;j++){
   const t=dot(pool[j],pool[j]);if(t>norm){best=j;norm=t;}
  }
  if(best<0)break;
  if(i===0)cutoff=norm*relative**2;
  const q=pool[best].map(v=>v/Math.sqrt(norm));basis.push(q);
  for(const v of pool)remove(v,q);
 }
 return basis;
}
function representation(samples,raw=false){
 const n=samples[0].x.length;
 const noise=raw?[]:axes(samples.map(({x,twin})=>x.map((v,i)=>v-twin[i])),.035);
 const stable=samples.map(({x})=>{const v=x.slice();for(const q of noise)remove(v,q);return v;});
 const basis=axes(stable,.025);
 if(!basis.length)throw Error('No stable signal');
 return x=>basis.map(q=>dot(q,x));
}
function fit(samples,encode,actions){
 const size=encode(samples[0].x).length,n=size+actions+1;
 const m=vec(n,()=>vec(n+size));
 for(const {x,action,y} of samples){
  const u=encode(x).concat(vec(actions,i=>Number(i===action)),1),all=u.concat(encode(y));
  for(let j=0;j<n;j++)for(let k=0;k<all.length;k++)m[j][k]+=u[j]*all[k];
 }
 for(let j=0;j<n;j++)m[j][j]+=.001;
 for(let i=0;i<n;i++){
  let p=i;for(let k=i+1;k<n;k++)if(Math.abs(m[k][i])>Math.abs(m[p][i]))p=k;
  [m[i],m[p]]=[m[p],m[i]];
  const denom=m[i][i];
  for(let j=i;j<n+size;j++)m[i][j]/=denom;
  for(let k=0;k<n;k++)if(i!==k){
   const f=m[k][i];for(let j=i;j<n+size;j++)m[k][j]-=f*m[i][j];
  }
 }
 const w=m.map(r=>r.slice(n));
 function predict(z,action,out=new Array(size)){
  for(let j=0;j<size;j++){
   let v=w[n-1][j]+(actions?w[size+action][j]:0);
   for(let k=0;k<size;k++)v+=z[k]*w[k][j];
   out[j]=v;
  }
  return out;
 }
 function choose(z,goal,h){
  // Receding horizon. Enumerate hypothetical actions, execute the first,
  // discard the rest and plan again from the observation after the move.
  const tmp=vec(h,()=>new Array(size));
  let lowest=Infinity,best=0;
  function visit(now,k,first,path){
   for(let a=0;a<actions;a++){
    const next=predict(now,a,tmp[k]),cost=sq(next,goal);
    if(k===h-1){
     if(cost+path<lowest){lowest=cost+path;best=k?first:a;}
    }else if(path+.05*cost<lowest)visit(next,k+1,k?first:a,path+.05*cost);
   }
  }
  visit(z,0,0,0);
  return best;
 }
 return {encode,size,predict,choose};
}
function makeWorld(seed){
 const r=random(seed),n=9+Math.floor(4*r()),theta=2*Math.PI*r(),decay=.32+.6*r(),force=.43+.46*r();
 // Different hidden mechanisms. Some actuators take one or two extra
 // ticks to respond. The learner never receives this lag or the state size.
 const lag=Math.floor(3*random(seed^0x4a12de9f)()),width=4+2*lag;
 const controls=vec(4,i=>[Math.cos(theta+i*Math.PI/2)*force,Math.sin(theta+i*Math.PI/2)*force]).concat([[0,0]]);
 for(let i=4;i>0;i--){const k=Math.floor((i+1)*r());[controls[i],controls[k]]=[controls[k],controls[i]];}
 const matrix=axes(vec(n,()=>vec(n,()=>r()-.5)),1e-10);
 const gain=vec(n,()=>.85+.3*r());
 function read(state,g){
  const latent=state.concat(vec(n-state.length,()=>8*g()-4)).map((v,i)=>v*gain[i]);
  return matrix.map(q=>dot(q,latent)+.004*(g()-.5));
 }
 function move(state,action){
  const queue=state.slice(4).concat(controls[action]);
  const vx=state[2]*decay+queue[0],vy=state[3]*decay+queue[1];
  return [state[0]+vx,state[1]+vy,vx,vy,...queue.slice(2)];
 }
 function pairs(count,salt){
  const g=random(seed^salt);
  return vec(count,()=>{
   const z=[12*g()-6,12*g()-6,5*g()-2.5,5*g()-2.5,...vec(width-4,()=>2*g()-1)],action=Math.floor(controls.length*g());
   return {x:read(z,g),twin:read(z,g),action,y:read(move(z,action),g)};
  });
 }
 function episode(model,h,trialSeed,record){
  const g=random(trialSeed);
  const start=vec(2,()=>g()*8-4);
  let goal;
  do{goal=vec(2,()=>g()*8-4);}while(sq(start,goal)<4);
  const atRest=vec(width-2),target=model.encode(read(goal.concat(atRest),g)),path=[];
  let state=start.concat(atRest),z=model.encode(read(state,g)),success=false;
  for(let step=1;step<=14;step++){
   const action=model.choose(z,target,h);
   const prediction=Math.sqrt(sq(model.predict(z,action),target));
   state=move(state,action);
   const signals=read(state,g);z=model.encode(signals);
   if(record)path.push({x:state[0],y:state[1],action,step,signals,distance:Math.sqrt(sq(z,target)),prediction});
   if(Math.hypot(state[0]-goal[0],state[1]-goal[1])<=.65&&Math.hypot(state[2],state[3])<=.65){success=true;break;}
  }
  return {start,goal,path,success};
 }
 return {pairs,episode,n,actions:controls.length};
}
function rmse(probe,model){
 let total=0;
 for(const p of probe)total+=sq(model.predict(model.encode(p.x),p.action),model.encode(p.y));
 return Math.sqrt(total/(probe.length*model.size));
}
function experiment(seed,prior=null,round=1,controls=false){
 if(!Number.isInteger(seed)||seed<1||seed>4294967295)throw Error('Choose a positive 32-bit seed');
 const world=makeWorld(seed),samples=world.pairs(160,0xa51a39b2);
 const encode=representation(samples),model=fit(samples,encode,world.actions);
 const blind=fit(samples,encode,0);
 const probe=world.pairs(64,0x50197c47),episodes=16;
 const runs=(h,i,train,m=model,trace=false)=>world.episode(m,h,(seed^Math.imul(i+1,0x9e3779b9)^(train?0x5e47c30f:0xbc6117e3))>>>0,trace);
 // Validation wins tune a bounded, recency-weighted prior over controllers.
 // With no previous lessons, ties go to the shorter search.
 const checks=vec(4,h=>vec(6,i=>Number(runs(h+1,i,true).success)).reduce((a,b)=>a+b,0));
 // Group systems by the rank learned from the paired readings, never by
 // the simulator's delay or seed. A different rank starts a new table row.
 const context=prior?.contexts?.find(x=>x.rank===model.size);
 const priorScores=context?.scores||[0,0,0,0];
 const votes=checks.map((v,k)=>v+priorScores[k]);
 const horizon=votes.indexOf(Math.max(...votes))+1;
 const scores=checks.map((v,k)=>.8*priorScores[k]+.2*v/6);
 const contexts=[{rank:model.size,scores,visits:Math.min(1000000,1+(context?.visits||0))},
  ...(prior?.contexts||[]).filter(x=>x.rank!==model.size)].slice(0,12);
 const raw=controls?fit(samples,representation(samples,true),world.actions):null;
 let unfiltered=0,fixedTwo=0,fixedThree=0,fixedFour=0,fresh=0,solved=0,baseline=0;
 const trials=vec(episodes,i=>{
  const a=runs(horizon,i,false,model,true),b=runs(1,i,false,model,true);
  solved+=Number(a.success);baseline+=Number(b.success);
  if(controls){
   unfiltered+=Number(runs(horizon,i,false,raw).success);
   fixedTwo+=Number(runs(2,i,false).success);
   fixedThree+=Number(runs(3,i,false).success);
   fixedFour+=Number(runs(4,i,false).success);
   const short=checks.indexOf(Math.max(...checks))+1;
   fresh+=Number(runs(short,i,false).success);
  }
  return {start:a.start,goal:a.goal,planned:a.path,greedy:b.path,success:a.success,greedySuccess:b.success};
 });
 return {round,episodes,solved,baseline,horizon,sensors:world.n,active:model.size,trials,checks,contexts,
  error:rmse(probe,model),blindError:rmse(probe,blind),...(controls?{unfiltered,fixedTwo,fixedThree,fixedFour,fresh}:{})};
}
function advance(previous,seed,round){
 if(previous!==undefined&&!valid(previous))throw Error('Invalid previous planner');
 const {trials,checks,contexts,...forecast}=experiment(seed,previous,round);
 // Always show the first audit episode, including a failure. Never retain
 // simulated coordinates or observation vectors in the real profile.
 forecast.trace=trials[0].planned.map(({step,distance,prediction,action})=>({step,distance,prediction,action}));
 forecast.success=trials[0].success;
 const p={contexts,forecast};
 if(!valid(p))throw Error('Invalid prediction record');
 return p;
}
function valid(p){
 const bounded=(x,m)=>Number.isFinite(x)&&x>=0&&x<=m;
 const int=(x,m)=>Number.isInteger(x)&&bounded(x,m);
 const shape=(o,names)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k));
 const dense=(a,limit)=>Array.isArray(a)&&a.length<=limit&&Object.keys(a).length===a.length&&Array.from(a).every((_,i)=>Object.hasOwn(a,i));
 const f=p?.forecast;
 return shape(p,['contexts','forecast'])&&shape(f,['round','episodes','solved','baseline','horizon','sensors','active','error','blindError','trace','success'])&&dense(p.contexts,12)&&p.contexts.length>0&&p.contexts.length<=12&&
  new Set(p.contexts.map(c=>c?.rank)).size===p.contexts.length&&
  p.contexts.every(c=>shape(c,['rank','visits','scores'])&&int(c.rank,12)&&c.rank>0&&int(c.visits,1000000)&&c.visits>0&&
   dense(c.scores,4)&&c.scores.length===4&&c.scores.every(x=>bounded(x,1)))&&
  f.active===p.contexts[0].rank&&
  int(f.round,1000000)&&f.round>0&&f.episodes===16&&int(f.solved,f.episodes)&&int(f.baseline,f.episodes)&&
  int(f.horizon,4)&&f.horizon>0&&int(f.sensors,12)&&f.sensors>=8&&int(f.active,f.sensors)&&f.active>0&&
  bounded(f.error,1e4)&&bounded(f.blindError,1e4)&&typeof f.success==='boolean'&&
  dense(f.trace,14)&&f.trace.length>=1&&f.trace.length<=14&&
  f.trace.every((t,i)=>shape(t,['step','distance','prediction','action'])&&t.step===i+1&&int(t.action,4)&&bounded(t.distance,1e4)&&bounded(t.prediction,1e4));
}
const api={experiment,advance,valid,fit,representation};
if(typeof module==='object'&&module.exports)module.exports=api;
else scope.PipPrediction=api;
})(globalThis);
