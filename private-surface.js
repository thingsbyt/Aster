'use strict';
const {isSensitiveEvidenceUrl}=require('./evidence-log');
// The top frame uses an isolated world. Child frame probes are advisory.
// Return a boolean only. Never transfer form contents.
function hasProtectedInput(){
 const roots=[document];
 for(let i=0;i<roots.length;i++){
  const root=roots[i];
  for(const el of root.querySelectorAll('input,textarea,[contenteditable],[role=textbox]')){
   if(el.type==='hidden')continue;
   const hint=[el.type,el.autocomplete,el.name,el.id,el.placeholder,el.getAttribute('aria-label')].join(' ');
   if(!/passw|passcode|passphrase|pwd\b|cc-(?:number|csc|exp)|card.?number|security.?code|\bcvv\b|\bcvc\b|\botp\b|one.?time.?code|mfa.?code|verification.?code|api.?key|client.?secret/i.test(hint))continue;
   const r=el.getBoundingClientRect();
   if(el===root.activeElement||el.value||r.width>0&&r.height>0&&getComputedStyle(el).visibility!=='hidden')return true;
  }
  for(const el of root.querySelectorAll('*'))if(el.shadowRoot)roots.push(el.shadowRoot);
 }
 return false;
}
const query='('+hasProtectedInput.toString()+')()';
function restricted(url){
 if(!url||url==='about:blank'||url.startsWith('fieldwork-preview://project/'))return false;
 if(isSensitiveEvidenceUrl(url))return true;
 try{return /[?&#](?:access_token|id_token|refresh_token|password|code_verifier|client_secret)=/i.test(url);}catch{return true;}
}
function pageError(reason){
 const hints={
  protected:'protected content. No data was read. Use other permitted public evidence. Request user action only if this particular page is essential.',
  changed:'a changing page. No data was read. Recheck the current view before another read.',
  unknown:'an unverified page. The frame check was inconclusive. No data was read. Continue with other approved sources.',
  timeout:'a page because its privacy check timed out. No data was read. Continue with other approved sources.'
 };
 return Object.assign(Error('Defender withheld '+hints[reason]),{code:'SURFACE_WITHHELD',reason});
}
// A merchant may host its scan screen on an otherwise public URL.
const scanViews=new WeakSet();
function protectScanView(wc){scanViews.add(wc);}
function retireScanView(wc){scanViews.delete(wc);}
async function assertPublicSurface(wc,{merchantDOM=false}={}){
 let reason='unknown',timer,paymentFrame=false,moved=false,watching=false;
 const invalidate=()=>{moved=true;};
 const started=(event,details,_same,main)=>{
  if((details?.isMainFrame??event?.isMainFrame??main)!==false)invalidate();
 };
 const events=['did-navigate','render-process-gone','destroyed'];
 try{
  const url=wc.getURL(),top=wc.mainFrame;
  if(scanViews.has(wc)||restricted(url)){reason='protected';throw Error();}
  if(!top)throw Error();
  const topUrl=top.url;
  // A retail page can add an iframe while it settles. Only the isolated
  // merchant DOM guard can restart, and only after ALL probes returned false.
  // An image taken before a check must never be certified by a later frame set.
  watching=!!(merchantDOM&&/^https:\/\//.test(url)&&topUrl===url&&wc.on&&wc.removeListener&&
    typeof wc.isLoadingMainFrame==='function'&&!wc.isLoadingMainFrame());
  if(watching){
   wc.on('did-start-navigation',started);
   for(const key of events)wc.on(key,invalidate);
  }
  const unchanged=()=>!scanViews.has(wc)&&!moved&&!wc.isDestroyed()&&wc.getURL()===url&&wc.mainFrame===top&&
    top.url===topUrl&&(!watching||!wc.isLoadingMainFrame());
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{reason='timeout';reject(Error());},2200);});
  for(let attempt=0;attempt<3;attempt++){
   if(!unchanged()){reason='changed';throw Error();}
   const frames=[...top.framesInSubtree];
   if(!frames.includes(top)||frames.length>96)throw Error();
   // A human grant may render a wallet. Never inspect a provider frame or
   // send its pixels to the model, even before payment fields are populated.
   const {classifyBlockedFrame}=require('./unit-trap-radar');
   const wallets=new Set(frames.filter(f=>f!==top&&classifyBlockedFrame({url:f.url,resourceType:'subFrame'})?.kind==='payment'));
   // Only the isolated, top-document control reader can exclude wallet subtrees.
   // Screenshots, visual pointer actions and ordinary page access remain sealed.
   if(wallets.size&&!merchantDOM){paymentFrame=true;reason='protected';throw Error();}
   const excluded=f=>{
    if(!wallets.size||f===top)return false;
    for(let n=f,i=0;n&&i<=frames.length;i++,n=n.parent)if(wallets.has(n))return true;
    return false;
   };
   const urls=frames.map(f=>f.url);
   const results=await Promise.race([
    Promise.all(frames.map(f=>excluded(f)?false:f===top?wc.executeJavaScriptInIsolatedWorld(988,[{code:query}]):restricted(f.url)&&/^https?:/.test(f.url)?true:f.executeJavaScript(query))),
    deadline
   ]);
   if(results.includes(true)){reason='protected';throw Error();}
   if(results.some(v=>v!==false))throw Error();
   const after=top.framesInSubtree;
   if(!unchanged()){reason='changed';throw Error();}
   const churn=frames.length!==after.length||frames.some((f,i)=>f!==after[i]||urls[i]!==f.url);
   if(!churn)return {embeddedWallet:wallets.size>0};
   if(!watching||attempt===2){reason='changed';throw Error();}
   await Promise.race([deadline,new Promise(resolve=>setTimeout(resolve,75))]);
  }
 }catch{const error=pageError(reason);if(paymentFrame)error.paymentFrame=true;throw error;}
 finally{
  clearTimeout(timer);
  if(watching){
   wc.removeListener('did-start-navigation',started);
   for(const key of events)wc.removeListener(key,invalidate);
  }
 }
}
module.exports={protectScanView,retireScanView,hasProtectedInput,assertPublicSurface,restricted};
