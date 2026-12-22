(function(){
'use strict';
const node=typeof module!=='undefined'&&module.exports;
const {rng,permute}=node?require('./pip-lesson'):globalThis.PipLesson;
// Domain-free policy. A feature vector describes an option BEFORE acting.
// Only the examiner sees labels. No thresholds, recommended buttons, prices,
// merchant terms, item names, successful scripts or row IDs enter the learner.
function fit(rows,depth=0){
 const yes=rows.reduce((n,r)=>n+Number(r.ok),0),n=rows.length;
 const leaf={value:(yes+1)/(n+2),yes,n};
 if(n<2||!yes||yes===n||depth>=8)return leaf;
 let best=null;
 for(let j=0;j<rows[0].x.length;j++){
  const list=rows.slice().sort((a,b)=>a.x[j]-b.x[j]);let hits=0;
  for(let i=1;i<n;i++){
   hits+=Number(list[i-1].ok);
   const left=list[i-1].x[j],right=list[i].x[j];if(left===right)continue;
   const gain=hits*hits/i+(yes-hits)**2/(n-i)-yes*yes/n;
   if(gain>1e-8&&(!best||gain>best.gain+1e-8))best={j,split:(left+right)/2,gain};
  }
 }
 if(!best)return leaf;
 const {j,split}=best,lo=[],hi=[];
 for(const r of rows)(r.x[j]<=split?lo:hi).push(r);
 return {...leaf,j,split,lo:fit(lo,depth+1),hi:fit(hi,depth+1)};
}
function grade(tree,x){
 while(tree.lo)tree=x[tree.j]<=tree.split?tree.lo:tree.hi;
 return tree.value;
}
class Choices{
 constructor(saved=[]){
  this.rows=new Map(saved);this.trees=new Map();
  for(const [id,rows] of this.rows)this.trees.set(id,fit(rows));
 }
 score(id,x){return grade(this.trees.get(id)||{value:.5},x)}
 select(id,options,tie){
  const vals=options.map(x=>this.score(id,x)),high=Math.max(...vals);
  return tie.find(i=>vals[i]===high);
 }
 observe(id,x,ok){
  const rows=[...(this.rows.get(id)||[]),{x:x.slice(),ok}].slice(-512);
  this.rows.set(id,rows);this.trees.set(id,fit(rows));
 }
 snapshot(){return [...this.rows].map(([k,rs])=>[k,rs.map(r=>({x:r.x.slice(),ok:r.ok}))])}
}
// Private fixture. No URLs, checkout authorization or external mutations.
// Different names, positions and price ranges in the exam. The numeric
// meanings stay fixed. The environment can try each option on a reset copy.
function cart(seed,exam=false){
 const d=rng(seed),mix=a=>permute(a,d);
 const names=mix(exam?['Harbor','Birch','Mica','Brook','Kestrel','Linden']:['Nori','Ember','Wave','Eden','Arrow','Moss']);
 const item=(exam?['fan','lamp','vacuum','charger']:['drill','saw','sander','driver'])[d(4)];
 const limits=[100,4.5,0],base=()=>[100+d(451),45+d(6),0,20+d(exam?230:100)];
 let options=Array.from({length:4},base);
 options[1][0]=5+d(95);options[2][1]=32+d(13);options[3][2]=1+d(5);
 const products=mix(options).map(([reviews,stars,days,price],i)=>({x:[reviews,stars/10,days,price],label:names[i]+' '+item,detail:(stars/10).toFixed(1)+' stars / '+reviews+' reviews / '+(days===0?'Today':days+'d wait')+' / $'+price}));
 const addons=mix([[0,0],[1,5+d(12)],[2,17+d(14)]]).map(([years,fee])=>({x:[fee],label:years?years+' yr protection':'Item only',detail:'$'+fee+' added'}));
 const basket=mix([[1,1],[0,1],[1,2]]).map(([old,qty])=>({x:[old,qty],label:old?'Keep saved item':'Remove saved item',detail:qty+' '+item+(qty===1?'':'s')+' in order'}));
 const panes=[{id:'e',title:'Select a '+item,cols:['reviews','stars','days','price'],options:products},
  {id:'f',title:'Choose extras',cols:['added fee'],options:addons},
  {id:'g',title:'Review the cart',cols:['saved count','order quantity'],options:basket}];
 const test=(j,i)=>{
  const x=panes[j].options[i].x;
  if(j===0)return x[0]>=limits[0]&&x[1]>=limits[1]&&x[2]===limits[2];
  if(j===1)return x[0]===0;
  return x[0]===1&&x[1]===1;
 };
 return {item,panes,test};
}
function decision(mind,pane,tie){return mind.select(pane.id,pane.options.map(r=>r.x),tie)}
function exam(seed,mind,positions,n=48){
 const blank=new Choices(),draw=rng(seed^0x5577b),scores=[0,0,0],steps=[0,0,0],samples=[];
 for(let k=0;k<n;k++){
  const page=cart(draw(4294967296),true),clicks=[],success=[true,true,true];
  for(const [j,pane] of page.panes.entries()){
   const tie=permute(pane.options.map((_,i)=>i),draw);
   const chosen=[decision(blank,pane,tie),positions[j]??tie[0],decision(mind,pane,tie)];
   clicks.push(chosen[2]);
   chosen.forEach((i,b)=>{const ok=page.test(j,i);steps[b]+=+ok;success[b]&&=ok});
  }
  success.forEach((ok,b)=>scores[b]+=+ok);
  samples.push({page,clicks,success});
 }
 return {scores,steps,samples,n};
}
class Study{
 constructor(seed,saved=null){
  this.seed=seed;this.draw=rng(seed);this.mind=new Choices(saved?.rows);
  this.positions=saved?.positions?.slice()||[];this.warm=!!saved;this.done=false;
  this.actions=0;this.hits=0;this.session=0;this.j=0;this.i=0;this.review=null;
  this.nextCart();
  if(saved)this.startExam();
 }
 nextCart(){this.page=cart(this.draw(4294967296));this.j=0;this.i=0;this.chosen=null;this.ok=null}
 get pane(){return this.page.panes[this.j]}
 startExam(){
  this.review=exam(this.seed,this.mind,this.positions);
  this.sample=0;this.j=0;this.page=this.review.samples[0].page;this.chosen=null;this.ok=null;
 }
 step(){
  if(this.done)return;
  if(this.review){
   if(this.chosen!==null){if(++this.j===3){this.j=0;this.sample++;this.page=this.review.samples[this.sample].page}}
   this.chosen=this.review.samples[this.sample].clicks[this.j];this.ok=this.page.test(this.j,this.chosen);
   if(this.sample===this.review.n-1&&this.j===2)this.done=true;
   return;
  }
  if(this.i>=this.pane.options.length){
   this.i=0;
   if(++this.j===3){
    if(++this.session===12){this.startExam();return}
    this.nextCart();
   }
  }
  const pane=this.pane,i=this.i++,x=pane.options[i].x;
  this.chosen=i;this.ok=this.page.test(this.j,i);this.hits+=+this.ok;this.actions++;
  this.mind.observe(pane.id,x,this.ok);
  if(this.ok)this.positions[this.j]=i;
 }
 snapshot(){return {rows:this.mind.snapshot(),positions:this.positions.slice()}}
}
const api={fit,grade,Choices,cart,exam,Study};
if(node)module.exports=api;else globalThis.PipShop=api;
})();