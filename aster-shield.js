'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {blocksTracker,isSiteAdblockPaused,TRACKER_DOMAINS}=require('./tracker-blocking');
const {minimize,limitResponse}=require('./device-privacy');
const {signalRequest}=require('./pixel-filter');
const {privacyHeaders}=require('./privacy-signals');
const LIST='https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/wildcard/light-onlydomains.txt';
const MAX=12*1024*1024;
const WEEK=7*24*3600*1000;
const checksum=s=>createHash('sha256').update(s).digest('hex');
function url(value){try{const u=new URL(value);return /^(?:https?|wss?):$/.test(u.protocol)?u:null;}catch{return null;}}
function cleanLink(d){
  if(d.resourceType!=='mainFrame'||d.method!=='GET'||!d.url.includes('?'))return null;
  const u=url(d.url);
  if(!u||u.username||u.password||!/^https?:$/.test(u.protocol))return null;
  // Edit only full query pairs. Re-encoding the other parameters breaks deep links.
  if(/\/(?:oauth2?|callback|auth|signin|login|checkout|payment|reset)(?:[/.]|$)/i.test(u.pathname))return null;
  const raw=d.url.split('#',1)[0],hash=d.url.slice(raw.length);
  const idx=raw.indexOf('?');
  if(idx<0)return null;
  const pairs=raw.slice(idx+1).split('&');
  const keep=[];
  for(const pair of pairs){
    const key=pair.split('=',1)[0];
    if(/%|(?:sig(?:nature)?|token|secret|pass|auth|credential|session|code|state|nonce|expires|policy|key-pair-id|x-amz-|x-goog-|hmac|saml)/i.test(key))return null;
    if(!/^(?:utm_(?:source|medium|campaign|term|content|id|source_platform|creative_format|marketing_tactic)|gclid|fbclid|gbraid|wbraid|msclkid|dclid|ttclid|twclid|mc_eid|mc_cid|igshid|_hsenc|_hsmi|yclid)$/i.test(key))keep.push(pair);
  }
  if(keep.length===pairs.length)return null;
  return raw.slice(0,idx)+(keep.length?'?'+keep.join('&'):'')+hash;
}
function top(d){
  let site;
  try{site=url(d.webContents?.getURL?.())||url(d.frame?.top?.url);}catch{}
  return site;
}
const header=(headers,name)=>Object.entries(headers||{}).find(([k])=>k.toLowerCase()===name)?.[1];
function thirdParty(d){
  const dest=url(d.url);
  if(!dest||d.resourceType==='mainFrame')return false;
  const page=top(d);
  if(!page)return true;
  const site=String(header(d.requestHeaders,'sec-fetch-site')||'').toLowerCase();
  if(site==='cross-site')return true;
  const caller=url(d.initiatorOrigin)||url(d.referrer);
  const scheme=u=>u.protocol.replace(/^ws/,'http');
  const same=(u,v)=>u.hostname===v.hostname&&scheme(u)===scheme(v)&&u.port===v.port;
  if(same(page,dest))return false;
  // Chromium computes schemeful sites using its own private + ICANN suffix data.
  // A nested frame's fetch metadata alone cannot prove it's first party.
  return !(site==='same-site'&&caller&&same(page,caller));
}
function parseList(body){
  if(typeof body!=='string'||body.length>MAX||body.includes('\0'))throw Error('Invalid filter file.');
  const set=new Set();
  for(let h of body.split('\n')){
    h=h.trim().toLowerCase();if(!h||h.startsWith('#')||h.startsWith('!'))continue;
    if(/^[0-9.]+$/.test(h))continue;
    if(h.length>253||!h.includes('.')||!/^[a-z0-9.-]+$/.test(h)||h.split('.').some(v=>!v||v.length>63||v.startsWith('-')||v.endsWith('-')))
      throw Error('Expected a plain domain list. No changes applied.');
    if(set.size>=350000)throw Error('Filter list too large.');
    set.add(h);
  }
  if(set.size<10000||!set.has('doubleclick.net')&&!set.has('google-analytics.com')&&!set.has('googleadservices.com'))throw Error('Filter list failed its coverage check.');
  return set;
}
function inSet(host,set){
  for(let s=host.replace(/\.+$/,'');s.includes('.');s=s.slice(s.indexOf('.')+1))if(set.has(s))return true;
  return false;
}
const {atomic}=require('./atomic-write');
class Shield{
  constructor(request=fetch){
    this.request=request;
    this.options={devices:true,pixels:true,cookies:true,links:true,subscribe:false,graduate:true};
    this.list=new Set();this.updated=0;this.error='';
    this.filtered=new Map();
    this.pixelBlocks=new WeakSet();
    this.count={hints:0,pixels:0,blocked:0,reads:0,writes:0,links:0,referrers:0};
    this.queue=Promise.resolve();
  }
  async load(folder){
    this.folder=folder;this.file=path.join(folder,'shield.json');this.cache=path.join(folder,'hosts.json');
    try{const p=JSON.parse(await fs.readFile(this.file,'utf8'));for(const k of Object.keys(this.options))if(typeof p[k]==='boolean')this.options[k]=p[k];}catch(e){if(e.code!=='ENOENT')this.error='Could not read preferences. Using privacy defaults.';}
    if(this.options.subscribe){
      try{const p=JSON.parse(await fs.readFile(this.cache,'utf8'));if(checksum(p.body)!==p.sha)throw Error();this.list=parseList(p.body);this.updated=Number(p.updated)||0;}
      catch{this.error='No valid cached list. Built-in rules remain active.';}
    }
    return this;
  }
  configure(key,value){
    if(!Object.hasOwn(this.options,key)||typeof value!=='boolean')throw Error('Unknown setting.');
    const op=this.queue.then(async()=>{
      const next={...this.options,[key]:value};await atomic(this.file,JSON.stringify(next));this.options=next;
      if(!next.subscribe){this.list=new Set();this.updated=0;this.error='';}
      if(key==='subscribe'&&value)await this.refresh(true);
    });
    this.queue=op.catch(()=>{});return op;
  }
  async refresh(force=false){
    if(!this.options.subscribe||this.busy||!force&&Date.now()-this.updated<WEEK)return;
    this.busy=true;
    try{
      const res=await this.request(LIST,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(24000)});
      if(!res.ok||Number(res.headers.get('content-length'))>MAX)throw Error();
      let size=0;const chunks=[];
      for await(const chunk of res.body){size+=chunk.length;if(size>MAX)throw Error();chunks.push(chunk);}
      const body=Buffer.concat(chunks).toString('utf8'),next=parseList(body),updated=Date.now();
      if(!this.options.subscribe)return;
      await atomic(this.cache,JSON.stringify({body,sha:checksum(body),updated}));
      if(this.options.subscribe){this.list=next;this.updated=updated;this.error='';}
    }catch{this.error='List refresh failed. Previous rules remain active.';}
    finally{this.busy=false;}
  }
  snapshot(){return {options:{...this.options},count:{...this.count},builtIn:TRACKER_DOMAINS.length,extra:this.list.size,updated:this.updated,error:this.error,busy:!!this.busy};}
  before(d,opts){
    if(!opts.enabled)return null;
    const dest=url(d.url);if(!dest)return null;
    const page=opts.pageUrl||top(d)?.href||d.referrer;
    if(isSiteAdblockPaused(d.resourceType==='mainFrame'?d.url:page,opts.sitePermissions,opts.domains))return null;
    if(d.resourceType==='mainFrame'){
      const redirectURL=this.options.links&&cleanLink(d);
      if(redirectURL){this.count.links++;return {redirectURL};}
      return null;
    }
    const foreign=thirdParty(d)&&url(page)?.hostname!==dest.hostname;
    if(this.options.pixels&&signalRequest(d,dest,foreign)){
      this.pixelBlocks.add(d);this.count.pixels++;this.count.blocked++;
      return {cancel:true};
    }
    if(blocksTracker(d,opts)||foreign&&(inSet(dest.hostname,this.list)||d.resourceType==='ping'||
      /\/(?:cookie[-_]?sync|sync[-_]?cookie|user[-_]?(?:sync|match)|matchcookie|setuid|pixel\.gif)(?:[/.]|$)/i.test(dest.pathname))){
      this.count.blocked++;return {cancel:true};
    }
    return null;
  }
  track(d,kind,count){
    const page=top(d)?.hostname,dest=url(d.url)?.hostname;
    if(!page||!dest)return;
    const key=page+'|'+dest;
    if(this.filtered.size>=256&&!this.filtered.has(key))this.filtered.delete(this.filtered.keys().next().value);
    const row=this.filtered.get(key)||{page,dest,reads:0,writes:0};
    row[kind]=(row[kind]||0)+count;
    this.filtered.set(key,row);
  }
  install(session,signals){
    const wr=session.webRequest, pending=new Map();
    const forget=d=>pending.delete(d.id);
    wr.onBeforeSendHeaders((d,cb)=>{
      const headers=privacyHeaders(d.requestHeaders,signals()&&/^https?:/i.test(d.url));
      if(this.options.devices&&/^(?:https?|wss?):/i.test(d.url)){
        const n=minimize(headers);
        if(n){this.count.hints+=n;this.track(d,'hints',n);}
      }
      const isolate=this.options.cookies&&thirdParty(d);
      if(pending.size>=4096)pending.delete(pending.keys().next().value);
      pending.set(d.id,{isolate,url:d.url});
      if(isolate){
        for(const k of Object.keys(headers)){
          if(/^cookie2?$/i.test(k)){delete headers[k];this.count.reads++;this.track(d,'reads',1);}
          if(/^referer$/i.test(k)){const u=url(headers[k]);if(u){const origin=u.origin+'/';if(headers[k]!==origin)this.count.referrers++;headers[k]=origin;}else delete headers[k];}
        }
      }
      cb({requestHeaders:headers});
    });
    wr.onHeadersReceived((d,cb)=>{
      const r=pending.get(d.id);forget(d);
      const isolate=r?.url===d.url?r.isolate:this.options.cookies&&thirdParty(d);
      const headers={...d.responseHeaders};
      const changed=this.options.devices&&/^https?:/i.test(d.url)&&limitResponse(headers,d.resourceType);
      if(!isolate&&!changed)return cb({});
      if(isolate)for(const key of Object.keys(headers))if(/^set-cookie2?$/i.test(key)){const count=Array.isArray(headers[key])?headers[key].length:1;this.count.writes+=count;this.track(d,'writes',count);delete headers[key];}
      cb({responseHeaders:headers});
    });
    wr.onCompleted(forget);wr.onErrorOccurred(forget);
  }
}
module.exports={Shield,thirdParty,cleanLink,parseList,inSet,atomic,LIST};
