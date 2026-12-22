'use strict';
const {setTimeout:wait}=require('node:timers/promises');
const home='https://duckduckgo.com/';
const cancelled=err=>err?.errno===-3||err?.code==='ERR_ABORTED'||
  /^(?:ERR_ABORTED\s*)?\(-3\) loading /i.test(String(err?.message||'').trim());

// A load promise can report the previous document's cancellation while the
// requested homepage is arriving. Only accept a new, successful main-frame
// commit. Never retry the load, type a query or submit a form here.
async function openSearchHome({load,getTarget,current,gate,signal}){
 const wc=getTarget();
 const stopped=()=>signal?.aborted||!wc||wc.isDestroyed()||wc!==getTarget();
 if(stopped())throw Error('Search stopped before navigation.');
 let committed=false,invalid=false;
 const observe=(event,details,code)=>{
  const url=typeof details==='string'?details:details?.url??event?.url;
  const status=typeof details==='string'?code:details?.httpResponseCode??event?.httpResponseCode;
  if(committed||url!==home||!Number.isInteger(status)||status<200||status>=300)invalid=true;
  else committed=true;
 };
 const moving=(event,details,_same,main)=>{
  if(committed&&(details?.isMainFrame??event?.isMainFrame??main)!==false)invalid=true;
 };
 const permitted=()=>gate.allowed(home)&&gate.inScope(home)&&!gate.authDenied(home)&&
   !gate.denied?.has('duckduckgo.com')&&!gate.isSessionDemoted?.(home);
 wc.on('did-navigate',observe);
 wc.on('did-start-navigation',moving);
 try{
  let abort;
  try{await load(home);}
  catch(e){
   if(!cancelled(e))throw e;
   abort=e;
   // Observe for at most 1.5 seconds. The URL alone is insufficient, e.g.
   // when a reload was cancelled while an older search page was already open.
   for(let i=0;i<30&&!invalid&&!stopped()&&current(wc);i++){
    if(committed&&!wc.isLoadingMainFrame())break;
    await wait(50,undefined,{signal});
   }
  }
  if(stopped()||!current(wc)||!permitted())throw Error('Search stopped. The active tab or site permission changed.');
  const url=wc.getURL();
  if(abort&&(!committed||invalid||url!==home||wc.isLoadingMainFrame()))throw abort;
  // A successful load must not send a query into an unrelated redirect.
  const dest=new URL(url);
  if(dest.origin!==new URL(home).origin||dest.username||dest.password||
     !gate.inScope(url)||gate.authDenied(url))throw Error('Search destination changed. No query was sent.');
 }finally{
  wc.removeListener('did-navigate',observe);
  wc.removeListener('did-start-navigation',moving);
 }
}
module.exports={openSearchHome};
