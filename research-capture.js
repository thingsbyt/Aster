'use strict';
const {assertPublicSurface,restricted}=require('./private-surface');
const {allowedToObserve,declinesVision}=require('./unit-visual-recovery');
const {isSearchResults}=require('./source-classification');
const {currentPaymentContext}=require('./payment-handoff');
const {isWebResearchGoal}=require('./unit-strategy-adapters');

// Limit automatic collection to the public sources being read. No requests,
// scrolling, tab selection, external downloads or changes to the page.
function eligible(url,goal,mode){
 if(!url||restricted(url)||isSearchResults(url)||declinesVision(goal))return false;
 if(/\b(?:no|without|avoid|skip|never|don't|do not)\s+(?:saving|save|store|storing|retain|keeping|keep)\s+(?:any |the )?(?:screen ?shots?|images?|pictures?|captures?|visuals?)\b/i.test(goal))return false;
 try{
  const u=new URL(url);
  if(!/^https?:$/.test(u.protocol)||u.port||u.username||u.password||u.hash&&!/^#[\w.-]{1,64}$/.test(u.hash))return false;
  if(/(?:^|[./_-])(?:account|dashboard|inbox|orders?|profile|cart|pay|payments?|checkout|billing|private|login|signin|settings|messages?|banking|wallet|auth|claims|patient|search|oauth|challenge|captcha|webmail|receipt)(?:[./_-]|$)/i.test(u.hostname+decodeURIComponent(u.pathname)))return false;
  for(const [k,v] of u.searchParams)if(/token|session|auth|email|passw|nonce|credential|signature|secret|oauth|key|^code$|^sid$|phone|address/i.test(k)||v.includes('@')||v.length>150)return false;
  return ['article','parallel','manual'].includes(mode)||mode==='page'&&(isWebResearchGoal(goal,url)||/\b(?:research|sources?|citations?|cite|reference|report|evidence|screenshot|look up|fact.check)\b/i.test(goal));
 }catch{return false;}
}

// Runs in a separate world on the approved document. Never return field values,
// URLs, pixels from another frame or image source URLs. Text goes to a transient
// local privacy check. Only bounds for a fully visible illustration can be used.
function viewport(){
 if(window!==window.top||document.readyState==='loading'||!document.body||!innerWidth||!innerHeight)return null;
 const visible=e=>{
  const r=e.getBoundingClientRect();
  return r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight&&r.width>0&&r.height>0&&getComputedStyle(e).visibility==='visible';
 };
 const roots=[document];let checked=0;
 for(let i=0;i<roots.length;i++){
  if(i>=30)return null;
  for(const e of roots[i].querySelectorAll('*')){
   if(++checked>16000)return null;
   if(e.shadowRoot)roots.push(e.shadowRoot);
   if(!e.matches('input:not([type=hidden]),textarea,select,iframe,frame,object,embed,video,canvas,[contenteditable],[role=textbox],[role=combobox],dialog[open],[aria-modal=true]'))continue;
   if(!visible(e))continue;
   if(e.matches('input:autofill'))return null;
   if(e.matches('input[type=submit],input[type=button],input[type=checkbox],input[type=radio]'))continue;
   if(e.matches('input,textarea')&&!e.value&&!e.matches('input[type=file],input[type=password],input[type=email],input[type=tel]'))continue;
   return null;
  }
 }
 const text=document.body.innerText;
 if(text.length>128000||/\b(?:sign out|log out|my account|your account|personal details|billing information|sign in to continue|verify your identity)\b|[^\s@]+@[^\s@]+\.[^\s@]+|\b\d{3}-\d{2}-\d{4}\b|(?:\d[ -]?){13,19}/i.test(text))return null;
 let rect=null,area=0;
 for(const el of document.querySelectorAll('article img,main img,figure img,[role=main] img')){
  if(!el.complete||el.naturalWidth<260||el.naturalHeight<165||!visible(el)||
    !/^https?:\/\//i.test(el.currentSrc)||el.closest('nav,form,header,aside,footer,button')||
    /(?:avatar|profile|captcha|tracking|qr.?code|sponsor|advertisement)/i.test([el.alt,el.id,el.className].join(' ')))continue;
  const r=el.getBoundingClientRect();
  if(r.width<260||r.height<165||r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight||r.width*r.height<=area)continue;
  if(![.1,.5,.9].every(x=>[.1,.5,.9].every(y=>document.elementFromPoint(r.x+x*r.width,r.y+y*r.height)===el)))continue;
  rect=[r.x,r.y,r.width,r.height];area=r.width*r.height;
 }
 return {text,w:innerWidth,h:innerHeight,x:scrollX,y:scrollY,rect};
}
const script='('+viewport.toString()+')()';
function jpeg(image){
 if(!image||image.isEmpty())return '';
 const {width,height}=image.getSize();
 if(width<80||height<48||width*height>18000000)return '';
 const sample=image.resize({width:64,height:48}).toBitmap();
 let hi=0,lo=255,diff=0;
 for(let i=0;i<sample.length;i+=4){
  if(sample[i+3]<72)continue;
  const lum=(sample[i]+sample[i+1]*2+sample[i+2])/4;
  hi=Math.max(hi,lum);lo=Math.min(lo,lum);
  if(i>=4&&Math.abs(lum-(sample[i-4]+sample[i-3]*2+sample[i-2])/4)>7)diff++;
 }
 if(hi-lo<14||diff<12)return '';
 if(width>1400)image=image.resize({width:1400});
 const bytes=image.toJPEG(86);
 if(!bytes?.length||bytes.length>1500000)return '';
 return 'data:image/jpeg;base64,'+bytes.toString('base64');
}
async function begin({wc,chatId,url,title='',mode='page',goal='',current,allowed,screen,save,canTake}){
 const manual=mode==='manual';
 if(!wc||!chatId||!eligible(url,goal,mode))return;
 let timer,ended=false,issued=false,cancel;
 const stop=()=>{ended=true;cancel?.();clearTimeout(timer);for(const name of events)wc.removeListener?.(name,stop);};
 const events=['did-start-navigation','render-process-gone','destroyed'];
 try{
  const top=wc.mainFrame;
  const live=()=>!ended&&current()&&!wc.isDestroyed()&&!wc.isLoadingMainFrame()&&wc.mainFrame===top&&
   wc.getURL()===url&&top.url===url&&allowed(url)&&!currentPaymentContext(url,top)&&canTake(chatId,url,manual);
  if(!live())return;
  for(const name of events)wc.on?.(name,stop);
  const inspect=async()=>{
   if(!live())return;
   await assertPublicSurface(wc);
   if(!live()||!await allowedToObserve(wc)||!live())return;
   const v=await wc.executeJavaScriptInIsolatedWorld(1092,[{code:script}],false);
   if(!v||!live()||!screen(v.text)||!screen(title)||!screen(url))return;
   return v;
  };
  // Move or timeout cancels the capture even if an IPC never resolves.
  const deadline=new Promise(resolve=>{cancel=resolve;timer=setTimeout(stop,600);});
  const first=await Promise.race([inspect(),deadline]);
  if(!first||!live())return;
  issued=true;
  let used=false;
  return async(existingImage)=>{
   if(used)return false;
   used=true;
   try{
    if(!live())return false;
    const image=existingImage||await Promise.race([wc.capturePage(),deadline]);
    if(!image||!live())return false;
    const next=await Promise.race([inspect(),deadline]);
    if(!next||!live()||first.text!==next.text||first.w!==next.w||first.h!==next.h||first.x!==next.x||first.y!==next.y)return false;
    const data=jpeg(image);
    if(!data||!live())return false;
    const info={chatId,url,title,manual};
    const ok=save({...info,data});
    if(ok===false)return false;
    if(first.rect&&JSON.stringify(next.rect)===JSON.stringify(first.rect)&&canTake(chatId,url,true))try{
     const [x,y,w,h]=first.rect;
     const size=image.getSize(),sx=size.width/first.w,sy=size.height/first.h;
     const crop=jpeg(image.crop({x:Math.floor(x*sx),y:Math.floor(y*sy),width:Math.floor(w*sx),height:Math.floor(h*sy)}));
     if(crop)save({...info,data:crop,manual:true,kind:'crop'});
    }catch{} // An unavailable crop does not invalidate a saved screenshot.
    return true;
   }catch{return false;}finally{stop();}
  };
 }catch{return;}finally{if(!issued)stop();}
}
module.exports={begin,eligible};
