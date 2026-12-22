'use strict';
// A preference model for the order of replay highlights. It has no tool, prompt,
// permissions or policy interface. Training stores only choices of two class IDs.
(function(root){
 const labels=['Obstacle','Verified change','Tool result','Intervention','Strategy','Discovery'];
 const actors=['Defender','Director','Curiosity','Tools'];
 const descriptions=[
  'A step needs attention.', 'Aster saw the requested change.', 'A tool returned a result without a separate check.',
  'A controller took action.', 'A way to proceed was considered.', 'Aster evaluated a possible lesson.'
 ];
 // Use structured observations from Habitat. Never inspect a message to infer a class.
 function kind(f){
  if(f.alert)return 0;
  if(f.tag==='Verified')return 1;
  if(f.tag==='Returned')return 2;
  if(f.tag==='Executed'||f.tag==='Applied')return 3;
  if(f.who===2)return 5;
  if(f.who===1||f.tag==='Observed')return 4;
  return -1;
 }
 const all=labels.map((_,i)=>i);
 const permutations=a=>a.length?a.flatMap(i=>permutations(a.filter(j=>i!==j)).map(p=>[i,...p])):[[]];
 const orders=permutations(all);
 const pairs=all.flatMap(i=>all.slice(i+1).map(j=>[i,j]));
 const TRAIN=7,TEST=5;
 const key=([a,b])=>Math.min(a,b)*10+Math.max(a,b);
 const prefers=(o,a,b)=>o.indexOf(a)<o.indexOf(b);
 const validPair=p=>Array.isArray(p)&&p.length===2&&p[0]!==p[1]&&p.every(i=>all.includes(i));
 function clean(v){
  if(!Array.isArray(v)||v.length>TRAIN||!v.every(validPair)||new Set(v.map(key)).size!==v.length)return [];
  return v.map(p=>p.slice());
 }
 // Retain all minimum-disagreement rankings, including ties and cycles.
 function fit(v){
  let errors=Infinity,pool=[];
  for(const o of orders){
   const loss=v.reduce((n,[a,b])=>n+Number(!prefers(o,a,b)),0);
   if(loss<errors){errors=loss;pool=[];}
   if(loss===errors)pool.push(o);
  }
  const ranks=all.map(i=>pool.reduce((n,o)=>n+o.indexOf(i),0)/pool.length);
  const vote=([a,b])=>{
   const yes=pool.reduce((n,o)=>n+Number(prefers(o,a,b)),0);
   return {yes,total:pool.length,pick:2*yes===pool.length?null:2*yes>pool.length?a:b};
  };
  return {errors,count:pool.length,ranks,vote};
 }
 function random(a,rng){return a[Math.floor(rng()*a.length)];}
 function next(v,tests=[],seen=[],rng=Math.random){
  if(tests.length>=TEST)return null;
  const used=new Set([...v,...tests].map(key)),pool=pairs.filter(p=>!used.has(key(p)));
  let options=pool;
  if(v.length<TRAIN){
   const m=fit(v),scores=pool.map(p=>Math.abs(m.count-2*m.vote(p).yes));
   const min=Math.min(...scores);
   options=pool.filter((_,i)=>scores[i]===min);
   const count=p=>p.reduce((n,i)=>n+Number(seen.includes(i)),0);
   const most=Math.max(...options.map(count));
   options=options.filter(p=>count(p)===most);
  }
  if(!options.length)return null;
  const p=random(options,rng);
  return rng()<.5?p.slice():p.slice().reverse();
 }
 function report(v,tests){
  const m=fit(v);
  const rows=tests.map(([a,b])=>({choice:a,other:b,prediction:m.vote([a,b]).pick}));
  return {rows,hits:rows.filter(r=>r.choice===r.prediction).length,ties:rows.filter(r=>r.prediction===null).length};
 }
 // At most one representative per class. Keep every other event accessible in time order.
 function highlights(frames,v){
  const {ranks}=fit(v),latest=new Map();
  frames.forEach((f,i)=>{const k=kind(f);if(k>=0)latest.set(k,i);});
  return Array.from(latest.values()).sort((a,b)=>ranks[kind(frames[a])]-ranks[kind(frames[b])]||b-a);
 }
 function remember(storage,v){
  try{
   if(!v.length)storage.removeItem('aster.arena.v1');
   else if(clean(v).length===v.length)storage.setItem('aster.arena.v1',JSON.stringify(v));
   else return false;
   return true;
  }catch{return false;}
 }
 function restore(storage){
  try{return clean(JSON.parse(storage.getItem('aster.arena.v1')));}catch{return [];}
 }
 // Each entry is a projection of a real comparison, without inventing wall times.
 function trials(rows){
  const frames=[];
  const push=(who,tag,title,why,alert=false)=>frames.push({who,tag,title,why,alert,ms:null,seq:frames.length+1});
  for(const r of rows){
   push(2,'Proposed','A method was proposed',r.advice);
   for(const arm of r.first==='baseline'?['base','alt']:['alt','base']){
    const t=r[arm],label=arm==='base'?'Original':'Coached';
    push(3,t.pass?'Verified':'Failed',label+(t.pass?' passed':' missed a check'),
     t.steps+' steps in '+(t.ms/1000).toFixed(1)+'s. '+(t.pass?'The task scorer verified both the answer and the required evidence.':'Missed check / '+t.miss),!t.pass);
   }
   push(1,'Compared',r.base.pass===r.alt.pass?'Tie on accuracy':r.alt.pass?'Coached won one case':'Original won one case',
    'Scores can inform the next coaching request for this subject. Live guidance is unchanged.');
  }
  return frames;
 }
 const api={TRAIN,TEST,labels,actors,descriptions,kind,fit,next,report,highlights,clean,restore,remember,trials};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ArenaModel=api;
})(globalThis);
