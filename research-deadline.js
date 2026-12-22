'use strict';
// A hidden renderer can stop replying after did-finish-load, including to
// executeJavaScript. Destroying it does not guarantee the pending IPC settles.
// Keep the parent signal for the batch, and a separate deadline per worker.
const budgets={
 'opening the page':25000,
 'waiting for page content':5000,
 'reading page text':12000,
 'searching the site':25000,
 'recording the source':4000
};
function readerDeadline(parent,destroy,progress){
 const controller=new AbortController(),signal=controller.signal;
 let pending=null;
 const stop=()=>close(parent.reason);
 function close(reason){
  if(signal.aborted)return;
  parent.removeEventListener('abort',stop);
  controller.abort(reason);
  try{destroy();}catch{} // A renderer may already have exited.
 }
 parent.addEventListener('abort',stop,{once:true});
 if(parent.aborted)stop();

 function phase(name){
  signal.throwIfAborted();
  if(!pending)return;
  if(!Object.hasOwn(budgets,name))throw Error('Invalid reader phase.');
  clearTimeout(pending.timer);
  pending.name=name;
  pending.timer=setTimeout(expire,budgets[name]);
 }
 function expire(){
  const error=Error('Timed out while '+pending.name+'. This source was skipped. Continue with other results.');
  error.code='RESEARCH_TIMEOUT';
  close(error);
 }
 function heartbeat(){
  const elapsed=Math.round((Date.now()-pending.started)/1000);
  progress(pending.name,elapsed);
  if(pending&&!signal.aborted)pending.heartbeat=setTimeout(heartbeat,10000);
 }
 async function run(name,work){
  signal.throwIfAborted();
  if(pending)throw Error('This research browser is already busy.');
  let cancel;
  const stopped=new Promise((_,reject)=>{cancel=()=>reject(signal.reason);});
  signal.addEventListener('abort',cancel,{once:true});
  pending={started:Date.now(),heartbeat:setTimeout(heartbeat,5000),
   limit:setTimeout(expire,name==='search'?50000:35000)};
  try{
   phase(name==='read'?'reading page text':name==='search'?'searching the site':'opening the page');
   const result=await Promise.race([stopped,work()]);
   signal.throwIfAborted();
   return result;
  }finally{
   clearTimeout(pending.heartbeat);clearTimeout(pending.timer);clearTimeout(pending.limit);
   signal.removeEventListener('abort',cancel);
   pending=null;
  }
 }
 function wrap(browser){
  for(const name of ['readObserved','search','open','read']){
   const action=browser[name];
   browser[name]=(...args)=>run(name,()=>action(...args));
  }
  browser.close=close;
  return browser;
 }
 return {signal,phase,wrap,active:()=>!!pending&&!signal.aborted};
}
module.exports={readerDeadline};
