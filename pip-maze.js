(function(){
'use strict';
const node=typeof module!=='undefined'&&module.exports;
const {World}=node?require('./pip-world'):globalThis.PipWorld;
const L=node?require('./pip-lesson'):globalThis.PipLesson;
const {rng,permute}=L;
const dirs=[[0,-1],[1,0],[0,1],[-1,0]],buttons=['a','b','c','d'];
// The host creates geometry and labels. Neither its wall table nor its cell
// numbers are arguments to the policy below.
function build(seed,width=7,height=5,gate=false,terminal=false){
 if(!Number.isInteger(seed)||!Number.isInteger(width)||!Number.isInteger(height)||width<3||height<3||width*height>300)throw Error('Invalid maze');
 const n=width*height,draw=rng(seed),walls=Array(n).fill(15);
 const neighbor=(s,i)=>{
  const [dx,dy]=dirs[i],x=s%width+dx,y=Math.floor(s/width)+dy;
  if(terminal&&((s===n-1&&i!==3)||(y*width+x===n-1&&i!==1)))return -1;
  return x>=0&&x<width&&y>=0&&y<height?y*width+x:-1;
 };
 function open(s,i){walls[s]&=~(1<<i);walls[neighbor(s,i)]&=~(1<<((i+2)%4))}
 // Randomized depth-first generation, with a few extra cycles.
 const stack=[0],seen=new Set(stack);
 while(stack.length){
  const s=stack.at(-1),j=permute([0,1,2,3],draw).find(i=>neighbor(s,i)>=0&&!seen.has(neighbor(s,i)));
  if(j===undefined){stack.pop();continue}
  open(s,j);stack.push(neighbor(s,j));seen.add(stack.at(-1));
 }
 for(let i=0;i<n;i++)if(draw(12)===0){const j=draw(4);if(neighbor(i,j)>=0)open(i,j)}
 const entry=0,exit=n-1;
 const latch=gate?1+draw(n-2):-1;
 // A latched maze unlocks its exit when the switch is crossed. States include
 // the observable light. Cell IDs do not encode coordinates or distances.
 const tags=permute(Array.from({length:n*(gate?2:1)},(_,i)=>'q'+i.toString(36)),draw);
 const places=new Map(tags.map((x,i)=>[x,i]));
 const order=permute([0,1,2,3],draw);
 const point=s=>places.get(s)%n,lit=s=>gate&&places.get(s)>=n;
 const move=(s,j)=>{
  const i=point(s);
  if(walls[i]&(1<<j))return s;
  const to=neighbor(i,j);
  return tags[to+(lit(s)||to===latch?n:0)];
 };
 // The goal is a signal at the exit, not an impassable tile. It can be
 // crossed while inactive. Reaching it with the signal on is the only win.
 const read=(s,a)=>move(s,order[buttons.indexOf(a)]);
 return {seed,width,height,gate,n,walls,tags,entry,exit,latch,buttons:buttons.slice(),start:tags[entry],goal:tags.at(-1),read,point,lit,order,move};
}
function policy(memory,at,goal,draw){
 const route=memory.plan(at,goal);
 if(route?.length)return {a:route[0],why:'route',remaining:route.length};
 const a=memory.explore(at,draw);
 if(!a)return null;
 return {a,why:memory.predict(at,a)===undefined?'test':'travel'};
}
class Runner{
 constructor(host,seed,memory=null,goal=host.goal){
  this.host=host;this.seed=seed;this.goal=goal;this.at=host.start;this.draw=rng(seed);
  this.brain=memory?memory.fork():new World('walker',host.buttons);
  this.initial=this.brain.edges.size;this.moves=0;this.bumps=0;this.newEffects=0;this.changes=0;
  this.visited=new Set([this.at]);this.done=this.at===this.goal;
 }
 next(){
  return this.done?null:policy(this.brain,this.at,this.goal,this.draw);
 }
 step(intent=this.next()){
  if(!intent||this.done)return null;
  const s=this.at,a=intent.a,t=this.host.read(s,a),outcome=this.brain.observe(s,a,t);
  this.at=t;this.moves++;this.bumps+=Number(s===t);this.newEffects+=+outcome.new;this.changes+=+outcome.surprised;
  this.visited.add(t);this.done=t===this.goal;
  return {...intent,s,t,novel:outcome.new,surprise:outcome.surprised,done:this.done};
 }
}
function finish(r,max=100000){while(!r.done&&r.moves<max)if(!r.step())break;return r}
function disguise(host,draw){
 // Independent aliases for sensors and actuators. Shuffle both presentation
 // order and action meaning. No lookup table is returned to the learner.
 const shuffled=permute(host.tags.map((_,i)=>'u'+i.toString(36)),draw);
 const to=new Map(host.tags.map((s,i)=>[s,shuffled[i]])),from=new Map(shuffled.map((s,i)=>[s,host.tags[i]]));
 const keys=permute(['w','x','y','z'],draw);
 let ops;do{ops=permute(host.buttons,draw)}while(ops.join()===host.buttons.join());
 return {start:to.get(host.start),goal:to.get(host.goal),buttons:keys,states:permute(shuffled,draw),
  read:(s,a)=>to.get(host.read(from.get(s),ops[keys.indexOf(a)])),point:s=>host.point(from.get(s))};
}
function complete(host,mem,draw){
 const w=mem?mem.fork():new World('prior',host.buttons);
 let at=host.start,moves=0;
 for(;moves<10000;moves++){
  const a=w.explore(at,draw);if(!a)break;
  const t=host.read(at,a);w.observe(at,a,t);at=t;
 }
 return {w,moves};
}
function challenge(seed,mem=null,extras=[],changed=false){
 const host=build(seed),draw=rng(seed^0x7227af31),{w,moves}=complete(host,mem,draw);
 const target=disguise(changed?build(seed^0x581bb):host,draw);
 const session=L.train(permute([w,...extras],draw),target,draw,Math.floor(host.n*2.1));
 const goals=target.states.flatMap(s=>target.states.filter(t=>s!==t).map(t=>[s,t]));
 const {rows,report}=L.exam(session,target,goals);
 const pick=rows.filter(x=>!x.ok[0]&&x.ok[1]).sort((a,b)=>b.plan.length-a.plan.length)[0];
 const path=[];
 if(pick){let at=pick.start;path.push(target.point(at));for(const a of pick.plan){at=target.read(at,a);path.push(target.point(at))}}
 return {report:{...report,seed,moves,changed,path},memory:w.snapshot()};
}

// Every clone chooses against the last committed board. New effects belong
// to its private world first. Only the host returns next observations.
class Team{
 constructor(host,seed,count=3,memory=null,goal=host.goal){
  if(![1,3].includes(count))throw Error('Unknown team size');
  this.host=host;this.goal=goal;this.draw=rng(seed);this.base=memory?memory.fork():new World('team',host.buttons);
  this.brain=this.base.fork();this.initial=this.brain.edges.size;
  this.agents=Array.from({length:count},()=>({at:host.start,own:this.base.fork(),moves:0,bumps:0,found:0,last:null}));
  this.moves=0;this.bumps=0;this.rounds=0;this.newEffects=0;this.done=false;this.winner=-1;this.duplicates=0;
 }
 step(){
  if(this.done)return [];
  const b=this.brain,group=this.agents;
  const jobs=b.assign(group.map(x=>x.at),this.draw);
  const orders=group.map(({at},i)=>{
   const route=b.plan(at,this.goal);
   const a=route?.[0]||jobs[i]?.via;
   if(!a)return null;
   return {i,s:at,a,why:route?'route':b.predict(at,a)===undefined?'test':'travel'};
  });
  const logs=[],claimed=new Set();
  for(const job of orders){
   if(!job)continue;
   const {i,s,a}=job,agent=group[i],t=this.host.read(s,a),novel=b.predict(s,a)===undefined;
   if(novel&&claimed.has(s+':'+a))this.duplicates++;
   if(novel)claimed.add(s+':'+a);
   agent.own.observe(s,a,t);
   agent.moves++;this.moves++;
   if(s===t){agent.bumps++;this.bumps++}
   if(novel){agent.found++;this.newEffects++}
   const entry={...job,t,novel,done:t===this.goal};logs.push(entry);agent.last=entry;agent.at=t;
   if(entry.done&&!this.done){this.done=true;this.winner=i}
  }
  for(const {s,a,t} of logs)b.observe(s,a,t);
  this.rounds++;
  if(this.done)this.brain=this.base.unite(group.map(a=>a.own));
  return logs;
 }
}
function solve(team,max=10000){while(!team.done&&team.rounds<max)if(!team.step().length)break;return team}
const api={Team,solve,build,Runner,finish,policy,dirs,disguise,complete,challenge};
if(node)module.exports=api;else globalThis.PipMaze=api;
})();
