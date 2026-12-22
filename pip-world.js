(function(){
'use strict';
// Finite, fully observed, deterministic environments. No host, actions or
// objective are built in. The caller decides which transitions are safe to try.
const id=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,36}$/.test(x);
const ensure=b=>{if(!b)throw Error('Incompatible observation');};
const permutations=a=>a.length?a.flatMap((v,i)=>permutations(a.filter((_,k)=>i!==k)).map(row=>[v,...row])):[[]];
class World{
 constructor(key,buttons,rows=[]){
  ensure(id(key)&&Array.isArray(buttons)&&buttons.length>=2&&buttons.length<=6&&buttons.every(id)&&new Set(buttons).size===buttons.length);
  ensure(Array.isArray(rows)&&rows.length<=4096);
  this.key=key;this.buttons=Object.freeze(buttons.slice());this.edges=new Map();this.surprises=0;
  for(const item of rows){
   ensure(Array.isArray(item)&&item.length===3&&id(item[0])&&buttons.includes(item[1])&&id(item[2]));
   const [s,a,t]=item;ensure(!this.edges.has(s+':'+a));this.edges.set(s+':'+a,t);
  }
 }
 static load(x){ensure(x?.version===1);return new World(x.key,x.buttons,x.rows);}
 snapshot(){return {version:1,key:this.key,buttons:this.buttons.slice(),rows:[...this.edges].map(([k,v])=>[...k.split(':'),v])};}
 fork(){return World.load(this.snapshot());}
 predict(s,a){return this.edges.get(s+':'+a);}
 observe(s,a,t){
  ensure(id(s)&&id(t)&&this.buttons.includes(a));
  const k=s+':'+a,p=this.edges.get(k);ensure(p!==undefined||this.edges.size<4096);
  this.edges.set(k,t);
  if(p!==undefined&&p!==t)this.surprises++;
  return {new:p===undefined,surprised:p!==undefined&&p!==t};
 }
 // Merge into a new learner. A disagreement is a fresh question, never a
 // majority vote from identical inherited copies. Originals remain available.
 unite(children){
  const result=this.fork(),conflict=new Set();
  for(const c of children){
   ensure(c instanceof World&&this.key===c.key&&this.buttons.join(':')===c.buttons.join(':'));
   for(const [k,t] of c.edges){
    if(result.edges.has(k)&&result.edges.get(k)!==t)conflict.add(k);
    else result.edges.set(k,t);
   }
  }
  for(const k of conflict)result.edges.delete(k);
  ensure(result.edges.size<=4096);return result;
 }
 // Breadth-first search over observed effects. With no goal the nearest
 // unexplained transition is the goal. All equal choices are sampled.
 search(start,target,draw,reserved){
  let fallback=null;
  ensure(id(start)&&(target==null||id(target)));
  const q=[[start,[]]],seen=new Set([start]);
  for(let i=0;i<q.length;i++){
   const [s,path]=q[i];if(s===target)return path;
   const next=this.buttons.slice();
   if(target==null){
    for(let j=next.length-1;j>0;j--){const k=draw(j+1);[next[k],next[j]]=[next[j],next[k]];}
   }
   for(const a of next){
    const t=this.predict(s,a);
    if(t===undefined){
     if(target==null){
      if(!reserved?.has(s+':'+a))return path.concat(a);
      fallback??=path.concat(a);
     }
     continue;
    }
    if(!seen.has(t)){seen.add(t);q.push([t,path.concat(a)]);}
   }
  }
  return fallback;
 }
 plan(s,goal){ensure(id(goal));return this.search(s,goal);}
 explore(s,draw,reserved){return this.search(s,null,draw,reserved)?.[0]||null;}
 assign(starts,draw){
  // One observation round, one lease per unresolved transition. A lease expires
  // on the next round, so losing a worker cannot strand an inspection.
  ensure(Array.isArray(starts)&&starts.length<=12&&starts.every(id));
  // A common exploratory order is drawn once. Favor controls seen to
  // produce changes while giving less sampled controls an uncertainty bonus.
  // No environment-specific control labels enter the score.
  if(!this.order){
   this.order=this.buttons.slice();
   for(let j=this.order.length-1;j>0;j--){const k=draw(j+1);[this.order[j],this.order[k]]=[this.order[k],this.order[j]];}
  }
  const stats=new Map(this.buttons.map(a=>[a,{moved:0,n:0}]));
  for(const [k,t] of this.edges){
   const [s,a]=k.split(':'),x=stats.get(a);x.n++;x.moved+=Number(s!==t);
  }
  const priority=a=>{
   const x=stats.get(a);
   return (x.moved+1)/(x.n+2)*this.order.indexOf(a)+1/Math.sqrt(x.n+2);
  };
  const jobs=starts.map((at,i)=>{
   const queue=[[at,[]]],seen=new Set([at]),choices=[];
   for(let j=0;j<queue.length;j++){
    const [s,path]=queue[j];
    for(const a of this.buttons){
     const t=this.predict(s,a);
     if(t===undefined){
      choices.push({worker:i,from:at,via:path[0]||a,state:s,control:a,distance:path.length,tie:draw(1000000)/1000000/this.buttons.length-priority(a)});
     }else if(!seen.has(t)){
      seen.add(t);queue.push([t,path.concat(a)]);
     }
    }
   }
   return choices;
  });
  const result=starts.map(()=>null),claimed=new Set(),destinations=new Set();
  // Choose nearby tests first. Break ties by how many alternatives a worker
  // has. Split up where possible without wasting a move to do it.
  const tasks=jobs.flat().sort((a,b)=>a.distance-b.distance||jobs[a.worker].length-jobs[b.worker].length||a.tie-b.tie);
  for(const distance of new Set(tasks.map(t=>t.distance))){
   for(const separate of [true,false])for(const job of tasks){
    if(job.distance!==distance||result[job.worker]||claimed.has(job.state+':'+job.control)||separate&&destinations.has(job.state))continue;
    result[job.worker]=job;claimed.add(job.state+':'+job.control);destinations.add(job.state);
   }
   if(result.every(Boolean))break;
  }
  return result;
 }
 probes(states,max){
  // Prefer states whose known effects distinguish several controls at once.
  const score=s=>new Set(this.buttons.map(a=>this.predict(s,a)).filter(Boolean)).size;
  return [...new Set(states)].sort((a,b)=>score(b)-score(a)).slice(0,max);
 }
 // For changed effects, test possible one-to-one channel assignments against
 // observations from a sandbox. Unknown edges supply no evidence. Require
 // cross-state support, then let the host verify on fresh states.
 calibrate(samples){
  ensure(Array.isArray(samples)&&samples.length<=512);
  const ops=this.buttons;
  const rows=samples.map(([s,a,t])=>{ensure(id(s)&&id(t)&&ops.includes(a));return [s,ops.indexOf(a),t];});
  const fits=[];
  for(const map of permutations(ops)){
   const support=ops.map(()=>new Set());let possible=true;
   for(const [s,i,t] of rows){
    const predicted=this.predict(s,map[i]);if(predicted===undefined)continue;
    if(predicted!==t){possible=false;break;}
    support[i].add(s);
   }
   if(possible)fits.push({map,support});
  }
  if(fits.length!==1||fits[0].support.some(s=>s.size<2))return null;
  const {map}=fits[0],m=new World(this.key,ops);
  for(const [s,a,t] of this.snapshot().rows)m.observe(s,ops[map.indexOf(a)],t);
  return m;
 }
}
if(typeof module!=='undefined'&&module.exports)module.exports={World};
else globalThis.PipWorld={World};
})();