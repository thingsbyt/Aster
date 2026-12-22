'use strict';
// A reproducible stress test, not evidence of user satisfaction.
// Every stationary strict order over six types, same five random test pairs
// per teacher for both methods. Random baseline gets seven arbitrary training
// comparisons. Use a shared pool of 10 non-test pairs for both methods.
const M=require('../arena-model');
const ids=M.labels.map((_,i)=>i),pairs=ids.flatMap(i=>ids.slice(i+1).map(j=>[i,j]));
const perm=a=>a.length?a.flatMap(i=>perm(a.filter(j=>j!==i)).map(t=>[i,...t])):[[]];
let seed=170;
function rnd(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;}
function shuffle(src){
 const a=src.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;
}
const summary={};
for(const order of perm(ids)){
 const choose=([a,b])=>order.indexOf(a)<order.indexOf(b)?[a,b]:[b,a];
 const list=shuffle(pairs),reserved=list.slice(0,5),training=list.slice(5);
 const adaptive=[],standard=training.slice(0,7).map(choose);
 for(let i=0;i<7;i++){
  const m=M.fit(adaptive);
  const q=training.map(p=>Math.abs(m.vote(p).yes*2-m.count));
  const j=q.indexOf(Math.min(...q));adaptive.push(choose(training.splice(j,1)[0]));
 }
 const product=[],blind=[];
 for(let i=0;i<7;i++)product.push(choose(M.next(product,[],[],rnd)));
 for(let i=0;i<5;i++)blind.push(choose(M.next(product,blind,[],rnd)));
 for(const [k,v] of Object.entries({adaptive,standard,product})){
  const r=M.report(v,k==='product'?blind:reserved.map(choose));
  const s=summary[k]??={hits:0,wrong:0,ties:0,total:0};
  s.hits+=r.hits;s.ties+=r.ties;s.wrong+=5-r.hits-r.ties;s.total+=5;
 }
}
console.log(JSON.stringify(summary));
