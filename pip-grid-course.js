'use strict';
const G=require('./pip-grid');
const budget=32,studyBudget=180,total=400;
const initial=()=>({seen:0,fresh:0,warm:0,gains:0,losses:0,memory:G.empty(),last:null});
function valid(s){
 if(!s||!G.valid(s.memory)||!Number.isInteger(s.seen)||s.seen<0||s.seen>total)return false;
 const grid=g=>g===null||Array.isArray(g)&&g.length>=1&&g.length<=30&&g.every(r=>Array.isArray(r)&&r.length===g[0].length&&r.length>=1&&r.length<=30&&r.every(v=>Number.isInteger(v)&&v>=0&&v<10));
 if(s.preview!=null&&(!grid(s.preview.warm)||!grid(s.preview.fresh)))return false;
 return ['fresh','warm','gains','losses'].every(k=>Number.isInteger(s[k])&&s[k]>=0&&s[k]<=s.seen)&&
  s.warm-s.fresh===s.gains-s.losses&&s.gains<=s.warm&&s.losses<=s.fresh&&s.gains+s.fresh<=s.seen&&
  (s.last===null||Number.isInteger(s.last)&&s.last>=0&&s.last<s.seen);
}
let course,ids;
function load(){
 if(!course){
  course=require('./scripts/arc-training.json');
  ids=Object.keys(course).sort();
  if(ids.length!==total)throw Error('Unexpected puzzle set');
 }
 return ids;
}
function run(t,memory,cap=budget){
 const inputs=t.test.map(r=>r.input);
 // The solver only sees input grids and paired demonstrations, never test answers.
 return G.solve(t.train,inputs,memory,cap);
}
function grade(t,guess){
 return !!guess.outputs&&JSON.stringify(t.test.map(r=>r.output))===JSON.stringify(guess.outputs);
}
function advance(state=initial(),count=8,record=()=>{}){
 if(!valid(state)||!Number.isInteger(count)||count<1||count>total)throw Error('Invalid visual checkpoint');
 let s=state;
 while(count-->0&&s.seen<total){
  const id=load()[s.seen],t=course[id];
  const fresh=run(t,null),warm=run(t,s.memory);
  fresh.ok=grade(t,fresh);warm.ok=grade(t,warm);
  const lesson=G.study(s.memory,t.train,studyBudget);
  record({id,fresh,warm,memory:s.memory,studyCost:lesson.cost});
  s={seen:s.seen+1,fresh:s.fresh+Number(fresh.ok),warm:s.warm+Number(warm.ok),gains:s.gains+Number(warm.ok&&!fresh.ok),
   losses:s.losses+Number(fresh.ok&&!warm.ok),memory:lesson.memory,last:warm.outputs||fresh.outputs?s.seen:s.last};
 }
 return s;
}
const cache=new WeakMap();
function summary(s=initial()){
 const {memory,last,...scores}=s;
 let example=null;
 if(s.seen){
  if(cache.has(s))example=cache.get(s);
  else{
   // The original predictions came from the pre-lesson memory.
   // Only the worker supplies the original predictions for the chosen item.
   const i=last??s.seen-1,id=load()[i],t=course[id];
   const {input,output}=t.test[0];
   example={id,input,output,prediction:s.preview?.warm||null,fresh:s.preview?.fresh||null};
   cache.set(s,example);
  }
 }
 const {preview,...counts}=scores;
 return {...counts,example,total,budget,lessons:memory.lessons.length};
}
function batch(state){
 let preview=state?.preview||null;
 const next=advance(state,8,({fresh,warm})=>{
  if(fresh.outputs||warm.outputs)preview={warm:warm.outputs?.[0]||null,fresh:fresh.outputs?.[0]||null};
 });
 return {...next,preview};
}
module.exports={budget,studyBudget,total,initial,valid,advance,summary,batch,run,grade};
