const {findMatchingSitePolicy}=require('./site-permissions');
function siteDomain(url){const u=new URL(url);let host=u.hostname.toLowerCase();if(host.startsWith('www.'))host=host.slice(4);if(!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))throw new Error('Only public domain names can be approved.');return host;}
function paymentHost(value){
 const url=new URL(value);
 if(url.protocol!=='https:'||url.port||url.username||url.password)throw Error('A secure payment site is required.');
 siteDomain(url);
 // Preserve www. A session exception is narrower than a normal Sites rule.
 return url.hostname;
}
class SiteGate{
 constructor({list,add,ask,permissions,verificationFrame,paymentSession}){
  this.paymentSession=typeof paymentSession==='function'?paymentSession:null;
  this.verificationFrame=verificationFrame;this.list=list;this.add=add;this.ask=ask;this.permissions=typeof permissions==='function'?permissions:null;this.denied=new Set();this.outcomes=new Map();this.pending=new Map();this.paymentFrames=new Map();this.sessionDemotions=new Map();this.queue=Promise.resolve();this.blockNewSites=false;this.taskScope=null;this.blockAuth=false;
 }
 demoteDomainForSession(urlOrHost,reason='hostile_payload'){
  const raw=String(urlOrHost||'').trim();
  if(!raw)return null;
  let domain;
  try{domain=siteDomain(/^https?:\/\//i.test(raw)?raw:`https://${raw}/`);}catch{return null;}
  const record={domain,mode:'browse',reason:String(reason||'hostile_payload').slice(0,80),at:new Date().toISOString()};
  this.sessionDemotions.set(domain,record);
  return {...record};
 }
 getSessionDemotion(urlOrHost){
  try{
   const raw=String(urlOrHost||'').trim();
   if(!raw)return null;
   const host=siteDomain(/^https?:\/\//i.test(raw)?raw:`https://${raw}/`);
   if(this.sessionDemotions.has(host))return {...this.sessionDemotions.get(host)};
   for(const [dom,rec] of this.sessionDemotions.entries()){
    if(host===dom||host.endsWith('.'+dom))return {...rec};
   }
   return null;
  }catch{return null;}
 }
 isSessionDemoted(urlOrHost){return !!this.getSessionDemotion(urlOrHost);}
 clearSessionDemotion(domain){try{const d=siteDomain(/^https?:\/\//i.test(String(domain||''))?String(domain):`https://${String(domain||'').trim()}/`);return this.sessionDemotions.delete(d);}catch{return false;}}
 clearSessionDemotions(){this.sessionDemotions.clear();}
 listSessionDemotions(){return [...this.sessionDemotions.values()].map(x=>({...x}));}
 allowed(url){try{const host=siteDomain(url);const domains=this.list();if(!this.permissions)return domains.includes(host);return !!findMatchingSitePolicy(host,domains,this.permissions()||{});}catch{return false;}}
 allowPaymentFrame(frameDomain,pageHost,{exact=false}={}){
  const parse=x=>paymentHost(/^https?:\/\//i.test(x)?x:'https://'+x+'/');
  const domain=parse(frameDomain),parent=parse(pageHost);
  // Explicit provider roots remain supported by the low-level API. A desktop
  // grant from a payment notice selects one exact host, never an entire family.
  const key=exact?'='+domain:domain;
  if(!this.paymentFrames.has(key))this.paymentFrames.set(key,new Set());
  this.paymentFrames.get(key).add(parent);
  return {domain,pageHost:parent};
 }
 clearPaymentFrames(){this.paymentFrames.clear();}
 isPaymentFrameAllowed(url,pageUrl=''){
  try{
   if(!this.paymentFrames.size||!pageUrl)return false;
   const host=paymentHost(url),parentHost=paymentHost(pageUrl);
   if(!this.allowed(pageUrl)||!this.inScope(pageUrl)||this.authDenied(pageUrl)||this.authDenied(url)||
      this.denied.has(siteDomain(url))||this.isSessionDemoted(pageUrl)||this.isSessionDemoted(url))return false;
   for(const [dom,parents] of this.paymentFrames.entries()){
    if(!parents.has(parentHost))continue;
    if(dom==='='+host||host===dom||host.endsWith('.'+dom))return true;
   }
   return false;
  }catch{return false;}
 }
 setBlockNewSites(value){if(typeof value!=='boolean')throw new Error('Invalid site request setting.');this.blockNewSites=value;}
 setBlockAuth(value){this.blockAuth=!!value;}
 authDenied(url){if(!this.blockAuth)return false;try{return /(?:^|\/)(?:login|log-in|signin|sign-in|signup|sign-up|register)(?:\/|$)/i.test(new URL(url).pathname);}catch{return true;}}
 setTaskScope(domains){this.taskScope=domains?new Set(domains):null;}
 inScope(url){if(!this.taskScope)return true;try{const host=siteDomain(url);return [...this.taskScope].some(domain=>host===domain||host.endsWith('.'+domain));}catch{return false;}}
 clearDenial(domain){this.denied.delete(domain);this.outcomes.delete(domain);}
 clearDenied(){this.denied.clear();this.outcomes.clear();}
 recordDenial(domain,outcome={}){this.denied.add(domain);this.outcomes.set(domain,{denied:true,timedOut:!!outcome.timedOut,timeoutSec:Number(outcome.timeoutSec||0),blockedSession:!!outcome.blockedSession});}
 reasonFor(url){try{const domain=siteDomain(url);if(this.outcomes.has(domain))return {...this.outcomes.get(domain),domain};if(this.blockNewSites&&!this.allowed(url))return {denied:false,timedOut:false,timeoutSec:0,blockedSession:true,domain};if(this.denied.has(domain))return {denied:true,timedOut:false,timeoutSec:0,blockedSession:false,domain};return null;}catch{return null;}}
 async authorize(url,signal){const domain=siteDomain(url);if(signal?.aborted||!this.inScope(url)||this.authDenied(url))return false;if(this.allowed(url))return true;if(this.blockNewSites||this.denied.has(domain))return false;if(this.pending.has(domain)){const result=await this.pending.get(domain);return !!result&&!signal?.aborted&&this.inScope(url)&&!this.authDenied(url)&&this.allowed(url);}
  const operation=this.queue.then(async()=>{if(signal?.aborted||!this.inScope(url)||this.authDenied(url))return false;if(this.allowed(url))return true;if(this.blockNewSites||this.denied.has(domain))return false;const raw=await this.ask(domain,url);const accepted=typeof raw==='object'&&raw!==null?!!raw.approved:!!raw;const timedOut=typeof raw==='object'&&raw!==null&&!!raw.timedOut;const timeoutSec=typeof raw==='object'&&raw!==null?Number(raw.timeoutSec||0):0;const blockedSession=typeof raw==='object'&&raw!==null&&!!raw.blockedSession;if(blockedSession)this.setBlockNewSites(true);if(signal?.aborted||!this.inScope(url)||this.authDenied(url)||this.blockNewSites){if(!accepted||blockedSession)this.recordDenial(domain,{timedOut,timeoutSec,blockedSession:blockedSession||this.blockNewSites});return false;}if(!accepted){this.recordDenial(domain,{timedOut,timeoutSec,blockedSession});return false;}this.outcomes.delete(domain);await this.add(domain);return this.allowed(url);});
  this.queue=operation.catch(()=>{});this.pending.set(domain,operation);try{return await operation;}finally{if(this.pending.get(domain)===operation)this.pending.delete(domain);}
 }
 async decide(details,signal){if(signal?.aborted)return false;if(details.resourceType==='mainFrame')return this.authorize(details.url,signal);
  // Chromium supplies this context. Third-party supporting requests do not add sites.
  let page='';try{page=details.webContents?.getURL?.()||'';}catch{}if(!/^https?:/i.test(page))page=details.initiatorOrigin||'';
  // Embedding a document is the page's decision. Only an already-approved document, or a
  // human-approved provider frame hosted on an already-approved page, may load.
  if(details.resourceType==='subFrame'){
   if(this.inScope(details.url)&&!this.authDenied(details.url)&&this.allowed(details.url))return true;
   if(this.verificationFrame&&page&&this.allowed(page)&&this.inScope(page)&&this.inScope(details.url)&&!this.authDenied(details.url)&&!this.blockNewSites&&!this.denied.has(siteDomain(details.url))&&this.verificationFrame(details))return true;
   if(this.isPaymentFrameAllowed(details.url,page))return true;
   // Session consent is checked per request. Never persist a provider or
   // expand its permission to another tab by adding it to paymentFrames.
   if(!this.paymentSession||!require('./payment-handoff').sessionFrame(details,this,page))return false;
   try{return this.paymentSession(details)===true&&!signal?.aborted;}catch{return false;}
  }
  try{if(this.denied.has(siteDomain(details.url)))return false;}catch{return false;}
  if(this.taskScope){if(page&&!this.inScope(page))return false;if(!page&&!this.inScope(details.url))return false;}
  if(this.allowed(details.url))return true;return !!page&&this.allowed(page);
 }
}
function tabWindowOpenTarget(url,siteGate,publicUrl){
 try{
  const targetUrl=publicUrl(url);
  if(siteGate&&siteGate.allowed(targetUrl)&&siteGate.inScope(targetUrl)&&!siteGate.authDenied(targetUrl)){
   return {action:'deny',navigateUrl:targetUrl};
  }
 }catch{}
 return {action:'deny',navigateUrl:null};
}
module.exports={SiteGate,siteDomain,tabWindowOpenTarget};
