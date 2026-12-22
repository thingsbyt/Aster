'use strict';
const {createHmac,randomBytes}=require('node:crypto');
const {classifyBlockedFrame}=require('./unit-trap-radar');
const {siteDomain}=require('./site-gate');
const key=randomBytes(32),lifetime=10*60*1000;
function secure(raw){
 const u=new URL(raw);
 if(u.protocol!=='https:'||u.port||u.username||u.password)throw Error('Secure page required.');
 siteDomain(u);
 return u;
}
// Bind the offer to the current document and tab without storing checkout
// paths, query values, or provider URLs in the UI, model or activity record.
function identity(item,page){
 return createHmac('sha256',key).update(JSON.stringify([
  page.href,item.tabId,item.provider,item.domain,item.at
 ])).digest('hex');
}
function eligible(gate,page,frame){
 // A separately approved provider may still be outside a site-only task.
 // If it can already load, there is nothing a frame grant could fix.
 return page.hostname!==frame.hostname&&gate.allowed(page.href)&&gate.inScope(page.href)&&
  !gate.authDenied(page.href)&&!gate.authDenied(frame.href)&&!gate.denied.has(siteDomain(frame))&&
  !gate.isSessionDemoted(page.href)&&!gate.isSessionDemoted(frame.href)&&
  !gate.isPaymentFrameAllowed(frame.href,page.href)&&!(gate.allowed(frame.href)&&gate.inScope(frame.href))&&
  !(gate.blockNewSites&&!gate.allowed(frame.href));
}
// A label on a blocked frame can help a person review it. For unattended
// loads, the provider must own the origin, not merely occur in a URL path.
function paymentOrigin(u){
 const hit=classifyBlockedFrame({resourceType:'subFrame',url:u.href});
 if(hit?.kind==='verification')return false;
 if(u.hostname==='pay.apple.com')return true;
 if(hit?.kind!=='payment')return false;
 if(hit.provider==='Apple Pay')return /^(?:applepay\.cdn-apple|apple-?pay(?:-gateway)?\.apple)\.com$/.test(u.hostname);
 if(hit.provider==='Google Pay')return u.hostname==='pay.google.com';
 return true;
}
function sessionFrame(details,gate,pageUrl){
 try{
  const wc=details.webContents;
  if(details.resourceType!=='subFrame'||details.method!=='GET'||!wc||!Number.isSafeInteger(wc.id)||wc.id<=0||
     details.webContentsId!=null&&details.webContentsId!==wc.id||wc.isDestroyed()||wc.getURL()!==pageUrl)return false;
  const top=wc.mainFrame;
  if(!top||top.url!==pageUrl||details.frame?.top&&details.frame.top!==top)return false;
  const page=secure(pageUrl),frame=secure(details.url);
  if(!paymentOrigin(frame)||gate.denied.has(siteDomain(page))||!eligible(gate,page,frame))return false;
  // A wallet can embed its processor, but an unrelated third-party
  // document on the same merchant tab cannot borrow checkout consent.
  const source=details.initiatorOrigin||details.initiator||details.referrer;
  if(!source)return true;
  const owner=secure(source);
  return owner.origin===page.origin||paymentOrigin(owner)&&!gate.authDenied(owner.href)&&
   !gate.denied.has(siteDomain(owner))&&!gate.isSessionDemoted(owner.href);
 }catch{return false;}
}
// Called only after a Sites denial. SDK scripts, iframes already rendered,
// privacy checks and tracker blocks are not requests for a frame exception.
function makeNotice({details,gate,pageUrl,tabId,at=Date.now()}){
 try{
  if(details?.resourceType!=='subFrame'||!Number.isSafeInteger(tabId)||tabId<=0||
     (details.webContentsId!=null&&details.webContentsId!==tabId))return null;
  const tab=details.webContents;
  if(tab&&(tab.id!==tabId||tab.isDestroyed?.()||tab.getURL()!==pageUrl))return null;
  const page=secure(pageUrl),frame=secure(details.url);
  if(!eligible(gate,page,frame))return null;
  const hit=classifyBlockedFrame(details);
  if(hit?.kind!=='payment')return null;
  const item={kind:'payment',resourceType:'subFrame',tabId,pageHost:page.hostname,
   provider:hit.provider,domain:frame.hostname,allowDomain:frame.hostname,at:new Date(at).toISOString()};
  return {...item,noticeId:identity(item,page)};
 }catch{return null;}
}
function currentNotice(item,{gate,pageUrl,tabId,now=Date.now()}){
 try{
  if(!Number.isSafeInteger(tabId)||tabId<=0||item?.tabId!==tabId||item.kind!=='payment'||
     item.resourceType!=='subFrame'||item.domain!==item.allowDomain)return false;
  const age=now-Date.parse(item.at);
  if(!Number.isFinite(age)||age<0||age>=lifetime)return false;
  const page=secure(pageUrl),frame=secure('https://'+item.domain+'/');
  return page.hostname===item.pageHost&&item.noticeId===identity(item,page)&&eligible(gate,page,frame);
 }catch{return false;}
}
// A renderer request identifies a notice, never a domain to grant on its own.
function verifyGrant({items,gate,pageUrl,tabId,now=Date.now()},request={}){
 const page=secure(pageUrl),host=page.hostname;
 if(!Number.isSafeInteger(tabId)||tabId<=0||request?.tabId!==tabId||request.pageHost!==host)
   throw Error('The page changed or is unavailable. Check the current tab and try again.');
 const item=items.find(i=>i.kind==='payment'&&i.tabId===tabId&&i.pageHost===host&&i.domain===request.domain&&
    i.provider===request.provider&&i.noticeId===request.noticeId);
 // The original in-process API can pass its trusted record by reference.
 // A serialized IPC request must always match the active document's ID.
 const direct=item&&item===request&&!('noticeId' in item)&&!('resourceType' in item)&&!('at' in item)&&
    makeNotice({details:{resourceType:'subFrame',url:'https://'+item.domain+'/'},gate,pageUrl,tabId,at:now});
 if(!currentNotice(item,{gate,pageUrl,tabId,now})&&
    !(direct&&direct.domain===item.domain&&direct.provider===item.provider))
   throw Error('This payment notice is no longer active. Refresh the merchant page.');
 return item;
}
function grant(env,request={}){
 // A grouped UI action contains individual checked offers for precisely
 // one provider. Verify every ID before touching the grant map. A stale
 // or forged sibling invalidates the entire set, including the first.
 const extra=request?.additional===undefined?[]:request.additional;
 if(!Array.isArray(extra)||extra.length>49)throw Error('Choose current payment notices.');
 const selected=[request,...extra].map(r=>verifyGrant(env,r));
 const [item]=selected;
 if(new Set(selected.map(x=>x.domain)).size!==selected.length||
    selected.some(x=>x.provider!==item.provider||x.pageHost!==item.pageHost||
     selected.length>1&&!x.noticeId))throw Error('Choose distinct active frames for a single provider.');
 const grants=selected.map(x=>env.gate.allowPaymentFrame(x.domain,item.pageHost,{exact:true}));
 return {...grants[0],provider:item.provider,...(grants.length>1?{domains:grants.map(x=>x.domain)}:{})};
}
function currentPaymentContext(url,top){
 try{
  const u=new URL(url);
  // Hosted payment forms often keep an opaque route on a dedicated
  // subdomain. Match complete labels, never a query or substring.
  if(/^(?:checkout|payments?|billing)\./i.test(u.hostname)||
    /(?:^|\/)(?:checkout|payments?|billing)(?:\/|$)/i.test(u.pathname))return 'checkout';
  return top?.framesInSubtree?.some(f=>f!==top&&classifyBlockedFrame({url:f.url,resourceType:'subFrame'})?.kind==='payment')?'embedded':'';
 }catch{return '';}
}
module.exports={makeNotice,currentNotice,grant,currentPaymentContext,sessionFrame};
