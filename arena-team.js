'use strict';
// Trusted local retrieval only. A worker gets one query and public-to-this-search text.
// No model, permissions, filesystem handles, source identities or persistent indexes.
const {Worker,workerData,isMainThread,parentPort}=require('node:worker_threads');
const {availableParallelism}=require('node:os');
const {lexical}=require('./knowledge-search');
function evaluate(docs,q){
 const begin=performance.now();
 const hits=lexical(docs,q).map(({index,literal})=>({index,literal:!!literal}));
 return {hits,ms:performance.now()-begin};
}
if(!isMainThread&&workerData?.asterLocalRank===true){
 const docs=workerData.rows.map(([head,passage])=>({head,passage,text:head+' '+passage}));
 parentPort.postMessage(evaluate(docs,workerData.query));
}
const spawn=job=>new Worker(__filename,{workerData:job,env:{},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:96,stackSizeMb:3}});
function clone(rows,query,signal,factory){
 const worker=factory({asterLocalRank:true,rows,query});
 const promise=new Promise((resolve,reject)=>{
  function abort(){reject(Error('Search stopped'));}
  signal.addEventListener('abort',abort,{once:true});
  worker.once('error',reject);
  worker.once('exit',()=>reject(Error('Ended without results')));
  worker.once('message',r=>{
   const keys=new Set();
   if(!Number.isFinite(r?.ms)||r.ms<0||!Array.isArray(r.hits)||r.hits.length>rows.length||
    r.hits.some(h=>!Number.isInteger(h?.index)||h.index<0||h.index>=rows.length||typeof h.literal!=='boolean'||keys.has(h.index)||!keys.add(h.index))){
    reject(Error('Invalid search results'));return;
   }
   resolve(r);
  });
 });
 return {promise,close:()=>worker.terminate()};
}
class Team{
 constructor({notify=()=>{},enabled=()=>true,factory=spawn,cores=availableParallelism()}={}){
  Object.assign(this,{notify,enabled,factory,cores});this.history=new Map();this.active=null;this.epoch=0;
 }
 clear(){this.epoch++;this.history.clear();this.active?.abort();}
 async rank(docs,qs,signal){
  signal?.throwIfAborted();
  const serial=()=>qs.map(q=>evaluate(docs,q).hits);
  const n=qs.length-1;
  if(!this.enabled()||this.active||n<1||n>3||this.cores<2)return serial();
  const bytes=docs.reduce((s,d)=>s+d.head.length+d.passage.length,0);
  if(bytes<800000||bytes>6500000||docs.length>14000)return serial();
  const bucket=n+'/'+Math.floor(Math.log2(bytes)),old=this.history.get(bucket);
  if(old?.rest>0){old.rest--;return serial();}
  const count=Math.min(n,this.cores-1,3);
  const controller=this.active=new AbortController(),epoch=this.epoch;
  const live=AbortSignal.any([controller.signal,AbortSignal.timeout(15000),...(signal?[signal]:[])]);
  const emit=v=>{try{if(epoch===this.epoch&&this.enabled())this.notify(v);}catch{}};
  const children=[],start=performance.now();
  let results,failed=false;
  try{
   const rows=docs.map(d=>[d.head,d.passage]);
   for(const q of qs.slice(1,count+1))children.push(clone(rows,q,live,this.factory));
   emit({running:true,count,queries:qs.length});
   const first=evaluate(docs,qs[0]);
   results=[first,...await Promise.all(children.map(c=>c.promise))];
   live.throwIfAborted();
   for(const q of qs.slice(count+1))results.push(evaluate(docs,q));
  }catch{failed=true;}
  finally{
   controller.abort();
   await Promise.allSettled(children.flatMap(c=>[c.promise,c.close()]));
   this.active=null;
  }
  const ms=Math.round(performance.now()-start);
  const work=failed?0:Math.round(results.reduce((sum,r)=>sum+r.ms,0));
  // This estimate only governs backoff. The benchmark separately times actual serial work.
  if(epoch===this.epoch&&this.enabled()){
   const loss=failed||ms>=work;
   const misses=loss?Math.min((old?.misses||0)+1,4):0;
   this.history.set(bucket,{rest:misses?2**misses:0,misses});
  }
  emit({running:false,count,queries:qs.length,ms,failed:failed||signal?.aborted===true});
  signal?.throwIfAborted();
  return failed?serial():results.map(r=>r.hits);
 }
}
module.exports={Team};
