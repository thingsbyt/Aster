'use strict';
// Prequential evaluation. Make every prediction before the host verdict.
// No task descriptions, model replies or origin names enter a study.
const topics=['start','proof','steady'];
const goals=['accuracy','effort','study'];
const windowSize=12;
function count(n,cap=1e7){return Number.isSafeInteger(n)&&n>=0&&n<=cap?n:0;}
function number(x,cap=1e7){return Number.isFinite(x)&&x>=0&&x<=cap?x:0;}
const validTopic=k=>topics.includes(k)?k:null;
const newBin=o=>({yes:count(o?.yes),no:count(o?.no)});
function hydrate(raw={}){
 const state={total:newBin(raw?.total),champion:validTopic(raw?.champion),challenger:validTopic(raw?.challenger),
  generation:count(raw?.generation),rollbacks:count(raw?.rollbacks),n:count(raw?.n,windowSize-1),
  losses:[0,1,2,3].map(i=>number(raw?.losses?.[i],windowSize)),history:[],cells:{},trials:{}};
 for(const k of topics)state.cells[k]=[0,1].map(i=>newBin(raw?.cells?.[k]?.[i]));
 for(const arm of ['hint','control']){
   const a=raw?.trials?.[arm];state.trials[arm]=Array.isArray(a)?a.slice(-24).filter(n=>Number.isInteger(n)&&n!==0&&Math.abs(n)<=101):[];
 }
 for(const h of Array.isArray(raw?.history)?raw.history.slice(-8):[]){
   if(!['observe','test','adopt','keep','withdraw'].includes(h?.event)||!topics.includes(h?.topic))continue;
   state.history.push({event:h.event,topic:h.topic,base:number(h.base,1),score:number(h.score,1),batch:count(h.batch)});
 }
 return state;
}
const size=b=>b.yes+b.no;
const rate=b=>(b.yes+1)/(size(b)+2);
function predict(state,steps){
 if(steps.length!==2)return null;
 const signals={start:steps[0].ok,proof:steps.some(s=>s.ok&&s.verified),steady:steps.every(s=>s.ok)};
 const prior=rate(state.total),expected={};
 for(const k of topics){
   const bin=state.cells[k][Number(signals[k])];
   expected[k]=(bin.yes+4*prior)/(size(bin)+4);
 }
 const estimate=state.champion?expected[state.champion]:prior;
 return {signals,prior,expected,estimate,risk:!!state.champion&&estimate<prior-.18};
}
function observe(state,forecast,passed){
 if(!forecast||typeof passed!=='boolean')return;
 const y=Number(passed),key=passed?'yes':'no';
 state.losses[0]+=(forecast.prior-y)**2;
 state.total[key]++;
 for(const [i,k] of topics.entries()){
   state.losses[i+1]+=(forecast.expected[k]-y)**2;
   state.cells[k][Number(forecast.signals[k])][key]++;
 }
 if(++state.n!==windowSize)return 'sample';
 const base=state.losses[0]/windowSize;
 const candidates=topics.map((k,i)=>({k,loss:state.losses[i+1]/windowSize,support:Math.min(...state.cells[k].map(size))}));
 candidates.sort((a,b)=>a.loss-b.loss);
 const winner=candidates.find(c=>c.support>=4&&c.loss<=base-.025);
 const current=candidates.find(c=>c.k===state.champion);
 let event='observe',leader=winner||candidates[0];
 if(current&&current.loss>base+.015){
   state.champion=null;state.challenger=null;state.rollbacks++;event='withdraw';leader=current;
   // Let the new environment relearn from a smaller prior.
   for(const b of [state.total,...Object.values(state.cells).flat()]){
     b.yes=Math.floor(b.yes/4);b.no=Math.floor(b.no/4);
   }
 }else if(winner&&(!current||winner.loss<current.loss-.015)){
   if(state.challenger===winner.k){
     state.champion=winner.k;state.generation++;state.challenger=null;event='adopt';
   }else{state.challenger=winner.k;event='test';}
 }else{
   state.challenger=null;
   if(current){leader=current;event='keep';}
 }
 const batch=(state.history.at(-1)?.batch||0)+1;
 state.history.push({event,topic:leader.k,base,score:leader.loss,batch});
 if(state.history.length>8)state.history.shift();
 state.losses.fill(0);state.n=0;
 return event;
}
function recordTrial(state,arm,pass,steps){
 if(!['hint','control'].includes(arm)||typeof pass!=='boolean')return;
 const list=state.trials[arm];list.push((pass?1:-1)*(1+Math.min(100,count(steps))));
 if(list.length>24)list.shift();
}
function recommend(state,goal){
 const score=list=>({n:list.length,rate:(1+list.filter(v=>v>0).length)/(list.length+2),
  effort:list.length?list.reduce((a,x)=>a+Math.abs(x)-1,0)/list.length:0});
 const h=score(state.trials.hint),c=score(state.trials.control);
 const enough=Math.min(h.n,c.n)>=8;
 let chance=50;
 if(enough){
   if(h.rate>c.rate+.10)chance=75;
   else if(h.rate<c.rate-.10)chance=25;
   else if(goal==='effort'&&Math.abs(h.effort-c.effort)>=1&&Math.abs(h.rate-c.rate)<.04)
     chance=h.effort<c.effort?75:25;
 }
 return {chance:goal==='study'?0:chance,h,c,enough};
}
function describe(state,goal,forecast){
 const latest=state.history.at(-1);
 return {goal,total:state.n+windowSize*(latest?.batch||0),n:state.n,window:windowSize,
   champion:state.champion,challenger:state.challenger,generation:state.generation,rollbacks:state.rollbacks,
   history:state.history.map(h=>({...h})),question:state.challenger||state.champion||latest?.topic||'proof',
   estimate:forecast?Math.round(forecast.estimate*100):null,prior:forecast?Math.round(forecast.prior*100):null,
   policy:recommend(state,goal)};
}
module.exports={goals,hydrate,predict,observe,recordTrial,describe,recommend};
