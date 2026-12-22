'use strict';
const {randomUUID}=require('node:crypto');
const {siteDomain}=require('./site-gate');

// Site permissions, cookies and the provider's human check are independent.
// Only a renderer click can grant a temporary subframe permission. This module
// never reads or acts inside a verification frame.
const TOP_LIMIT=10*60*1000;
const FRAME_LIMIT=10*60*1000;
const httpsUrl=value=>{
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u:null;}catch{return null;}
};
const pageOf=wc=>{try{return wc&&!wc.isDestroyed()?httpsUrl(wc.getURL()):null;}catch{return null;}};
function recognized(url){
  const u=httpsUrl(url);
  if(!u||!['www.google.com','www.recaptcha.net'].includes(u.hostname))return null;
  const path=/^\/recaptcha\/(api2|enterprise)\/(?:anchor|bframe)\/?$/.exec(u.pathname);
  return path?{host:u.hostname,family:path[1]}:null;
}
function eligible(gate,top,frameUrl){
  try{return !!gate&&!!top&&gate.allowed(top.href)&&gate.inScope(top.href)&&!gate.authDenied(top.href)&&
    !gate.blockNewSites&&!gate.denied.has(siteDomain(frameUrl))&&gate.inScope(frameUrl)&&!gate.authDenied(frameUrl)&&
    !gate.isSessionDemoted(top.href)&&!gate.isSessionDemoted(frameUrl);
  }catch{return false;}
}
class FrameAccess{
  constructor(now=Date.now){this.now=now;this.recent=new WeakMap();this.active=new WeakMap();}
  observe(wc,details){
    if(!wc||details.resourceType!=='subFrame'||(details.method&&details.method!=='GET'))return;
    const frame=recognized(details.url),top=pageOf(wc);
    if(!frame||!top||frame.host===top.hostname)return;
    if(details.webContentsId!=null&&details.webContentsId!==wc.id)return;
    if(details.webContents&&details.webContents!==wc)return;
    // Reject a nested, unrelated initiator. Chromium may omit it.
    const initiator=details.initiatorOrigin||details.initiator||details.referrer;
    if(initiator&&httpsUrl(initiator)?.origin!==top.origin)return;
    this.recent.set(wc,{...frame,origin:top.origin,at:this.now()});
  }
  candidate(wc,gate){
    const top=pageOf(wc),r=this.recent.get(wc);
    if(!r||r.origin!==top?.origin||this.now()-r.at>TOP_LIMIT)return null;
    const url='https://'+r.host+'/recaptcha/'+r.family+'/anchor';
    if(!eligible(gate,top,url)||gate.allowed(url))return null;
    return r;
  }
  grant(wc,gate,observed,signal){
    const r=this.candidate(wc,gate);
    if(!signal||signal.aborted||!r||r!==observed)throw Error('This verification request changed. Check the current tab.');
    this.active.set(wc,{...r,signal,until:this.now()+FRAME_LIMIT});
    this.recent.delete(wc);
    return r.host;
  }
  allows(wc,gate,details,signal){
    const r=this.active.get(wc);
    if(!r||r.signal!==signal||r.signal.aborted||this.now()>=r.until||details.resourceType!=='subFrame'||details.method!=='GET')return false;
    const top=pageOf(wc),frame=recognized(details.url);
    if(!top||top.origin!==r.origin||!frame||frame.host!==r.host||frame.family!==r.family)return false;
    if(details.webContentsId!=null&&wc.id!==details.webContentsId)return false;
    if(details.webContents&&details.webContents!==wc)return false;
    const source=details.initiatorOrigin||details.initiator||details.referrer;
    if(source&&![top.origin,'https://'+r.host].includes(httpsUrl(source)?.origin))return false;
    return eligible(gate,top,details.url);
  }
  navigate(wc,url){
    const origin=httpsUrl(url)?.origin;
    if(this.active.get(wc)?.origin!==origin)this.active.delete(wc);
    if(this.recent.get(wc)?.origin!==origin)this.recent.delete(wc);
  }
  revoke(signal,wc){
    if(this.active.get(wc)?.signal===signal)this.active.delete(wc);
  }
}
const snapshotTools=new Set(['open_site','read_page','open_tab','click_link','switch_tab','go_back','scroll_page','search_site','click_control','open_collected_source','read_article','search_web','refresh_page','back','go_forward']);
function verificationWall(tool,raw){
  if(!snapshotTools.has(tool))return null;
  let page;
  try{page=typeof raw==='string'?JSON.parse(raw):raw;}catch{return null;}
  const u=httpsUrl(page?.url);
  if(!u||page.offset>0)return null;
  const text=String(page.text||'').trim().replace(/\s+/g,' ');
  const title=String(page.title||'').trim();
  if(text.length>1400||Number(page.total)>1800)return null;
  // A frame notice alone is common on fully functioning listings.
  const blocked=Array.isArray(page.blocked_verification_frames)&&page.blocked_verification_frames.some(x=>x.kind==='verification'&&x.pageHost===u.hostname);
  const shell=/^one moment please[.…! ]*$/i.test(text)&&!page.controls?.length&&!page.fields?.length;
  const notice=/^(?:your browsing activity has been (?:paused|stopped|suspended)|we['’]ve paused activity due to high activity on your network)(?:[.! ]|$)/i;
  const explicit=notice.test(title)||notice.test(text)||/^(your browsing activity has been paused|verify (?:that )?you(?:'re| are) (?:a )?human|human verification)[.! ]*$/i.test(title)||
    /^(?:almost there.{0,80})?could not connect to the recaptcha service\b/i.test(text);
  // Match the leading instructions of a challenge, never a vendor script or a footer.
  const lead=/^(?:(?:please|to continue,? please) )?(?:verify (?:that )?you(?:['’]re| are) (?:a )?human|confirm (?:that )?you (?:are|aren['’]t) (?:a )?(?:human|not a (?:robot|bot))|complete (?:the |this )?(?:security check|captcha|human verification)|checking (?:if |whether )?you(?:['’]re| are) (?:a )?human|prove you(?:['’]re| are) human|i['’]m not a robot)(?:$|[.!,:…\s])/i;
  const waiting=/^(?:just a moment|checking your browser|one more step)[.! …]*$/i.test(title);
  const corroborated=waiting&&(/\b(?:verify (?:that )?you are human|verifying you are human|security verification|checking your browser|enable javascript and cookies to continue)\b/i.test(text)||blocked);
  const challenge=lead.test(title)||lead.test(text)||corroborated||
    /^(?:security check|captcha|human verification)[. …!]*$/i.test(title)&&/\b(robot|verification|captcha|human)\b/i.test(text);
  if(!explicit&&!challenge&&!(shell&&blocked)&&!(page.verification_required===true&&page.title==='Verification required'))return null;
  return {host:u.hostname,url:page.url,blocked,transient:!explicit&&(!challenge||waiting)};
}

// One pending handoff per foreground task. Only a trusted renderer gets the ID.
// No model call, automatic reload or approval while the user handles the page.
class HumanCheck{
  constructor(emit,timeout=10*60*1000){this.emit=emit;this.timeout=timeout;this.pending=null;}
  wait({signal,host,frameHost,valid,allow,deadline=Date.now()+this.timeout,again=false}){
    if(signal.aborted||this.pending||!valid())return Promise.resolve('pause');
    return new Promise(resolve=>{
      const id=randomUUID();
      const finish=choice=>{
        if(this.pending?.id!==id)return;
        this.pending=null;clearTimeout(timer);signal.removeEventListener('abort',stop);
        this.emit(null);resolve(choice);
      };
      const stop=()=>finish('pause');
      const timer=setTimeout(stop,Math.max(0,Math.min(this.timeout,deadline-Date.now())));
      this.pending={id,host,frameHost,finish,valid,allow};
      signal.addEventListener('abort',stop,{once:true});
      this.emit({id,host,frameHost,again});
    });
  }
  choose({id,action}={}){
    const p=this.pending;
    if(!p||p.id!==id)throw Error('This check is no longer active.');
    if(action==='pause'){p.finish('pause');return;}
    if(!p.valid())throw Error('Return to the original tab, or save and pause this task.');
    if(action==='allow'&&p.frameHost){
      p.allow();p.frameHost='';
      this.emit({id,host:p.host,frameHost:'',granted:true});return;
    }
    if(action==='resume'){p.finish('resume');return;}
    throw Error('Unavailable verification action.');
  }
}
// Only match scripts whose sole effect is to sleep and optionally print a literal.
// Leave legitimate timing, testing and analysis programs to the ordinary sandbox.
function isWaitOnly(code){
  if(typeof code!=='string'||code.length>500)return false;
  return /^\s*(?:import\s+time\s*[;\n]\s*time\.sleep|from\s+time\s+import\s+sleep\s*[;\n]\s*sleep)\s*\(\s*\d+(?:\.\d+)?\s*\)\s*(?:[;\n]\s*print\(\s*(?:"[^"\n]*"|'[^'\n]*')\s*\))?\s*;?\s*$/.test(code);
}
// Never poll or interact with a challenge. A fresh inspection requires a
// trusted Resume. Reopening a failed check does not extend the original lease.
async function handoff({gate,options,refresh,timeout=600000}){
 const deadline=Date.now()+timeout;
 for(let attempt=0;attempt<4&&Date.now()<deadline;attempt++){
  if(!options.valid()||options.signal.aborted)return null;
  const action=await gate.wait({...options,deadline,again:attempt>0,frameHost:attempt?'':options.frameHost});
  if(action!=='resume'||!options.valid()||options.signal.aborted)return null;
  const page=await refresh();
  if(!options.valid()||options.signal.aborted||Date.now()>=deadline)return null;
  if(page&&httpsUrl(page.url)?.hostname===options.host&&!verificationWall('read_page',page)&&
     !/^(?:one moment please|just a moment|checking your browser)[.…! ]*$/i.test(String(page.text||'').trim())&&
     (page.text?.trim()||page.controls?.length))return {...page,human_check:'rechecked'};
 }
 return null;
}
// A completed HTTP navigation is stronger evidence than wording in page text.
// Track the current response only. No request history, cookies or headers.
const currentResponses=new WeakMap();
function trackResponse(wc){
  wc.on('did-navigate',(_event,url,status)=>{
    currentResponses.set(wc,{url,status});
  });
}
// Limit repeat navigations for the current run only. A denial in a fresh
// signed-out reader need not mean the user's foreground tab was refused.
// Keep only a digest of the destination. Never retain query strings here.
const denials=new WeakMap();
function routeKey(value){
 const url=new URL(value);url.hash='';
 return {id:require('node:crypto').createHash('sha256').update(url.href).digest('hex'),origin:url.origin};
}
function noteRefusal(run,page,background=false){
 if(!run||!page?.access_denied)return;
 if(!denials.has(run))denials.set(run,{foreground:new Set(),readers:new Set(),limited:new Set()});
 const state=denials.get(run),{id,origin}=routeKey(page.url);
 if(page.httpStatus===429)state.limited.add(origin);
 (background?state.readers:state.foreground).add(id);
}
function checkRoute(run,url,background=false){
 const state=run&&denials.get(run);
 if(!state)return;
 const {id,origin}=routeKey(url);
 if(state.limited.has(origin))throw Error('The site asked Aster to slow down (HTTP 429). No new page was requested. Use other approved sources or pause.');
 if(state.foreground.has(id)||background&&state.readers.has(id))
   throw Error('The site already denied this page during this task. No repeat request was sent. Use a different permitted source or report the missing evidence.');
}
function deniedObservation(page,wc){
  if(!page?.url)return null;
  const last=wc&&currentResponses.get(wc);
  const status=last?.url===page.url?last.status:page.access_denied?Number(page.httpStatus):null;
  const refused=[401,403,407,429,451].includes(status);
  const title=String(page.title||'').replace(/\s+/g,' ').trim();
  const text=String(page.text||'').replace(/\s+/g,' ').trim();
  const short=text.length<=1800&&!(page.total>2000);
  const denial=/^(?:(?:error|http)[: ]*)?(?:401|403|429|451)?[ :|-]*(?:access (?:is )?denied|request (?:blocked|rejected)|forbidden|too many requests|permission denied)[.! ]*$/i;
  const refusalText=/^(?:access denied[.:! ]+)?(?:you (?:do not|don['’]t) have permission to access\b|your request (?:was|has been) (?:blocked|rejected)\b|the requested url was rejected\b)/i;
  if(!refused&&!page.access_denied&&!(short&&(denial.test(title)||refusalText.test(text)||denial.test(text))))return null;
  return {url:page.url,title:'Access denied',text:'',controls:[],fields:[],selects:[],links:[],readable:false,access_denied:true,
    ...(refused?{httpStatus:status}:{}),
    notice:'The site denied this request. The page supplies no evidence. Missing details are unknown. Use another approved public source or explain what could not be verified. Do not repeat the same request.'};
}
function blockedObservation(page,wc){
 const wall=verificationWall('read_page',page);
 if(!wall)return deniedObservation(page,wc);
 return {url:wall.url,title:'Verification required',text:'',controls:[],fields:[],links:[],readable:false,verification_required:true,
  notice:'Human verification required. This page supplies no evidence. Do not retry it in a background reader.'};
}
module.exports={checkRoute,noteRefusal,trackResponse,deniedObservation,handoff,blockedObservation,verificationWall,FrameAccess,HumanCheck,isWaitOnly};
