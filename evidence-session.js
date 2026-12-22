'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const {randomUUID}=require('node:crypto');
const {restricted}=require('./private-surface');
const {currentPaymentContext}=require('./payment-handoff');
const {assertPublic}=require('./web-boundary');
const {isSearchResults}=require('./source-classification');
const {sanitizeEvidenceUrl,MAX_EXCERPT_CHARS}=require('./evidence-log');
const MiB=1024*1024;
const now=()=>new Date().toISOString();

// Never promote a link in generated prose to an observed source. Only
// authenticated host readers and the screened capture path can add rows.
function sourceURL(raw,screen){
 try{
  if(typeof raw!=='string'||raw.length>2048||restricted(raw)||currentPaymentContext(raw))return '';
  assertPublic(raw);
  const u=new URL(raw),decoded=decodeURIComponent(u.pathname);
  if(u.port||restricted(u.origin+decoded)||currentPaymentContext(u.origin+decoded)||
     /(?:^|\/)(?:account|profile|inbox|session|wallet|oauth|reset|credentials?|settings|cart|private|auth)(?:\/|$)/i.test(decoded))return '';
  u.hash='';
  const clean=new URL(sanitizeEvidenceUrl(u.href));
  if(clean.searchParams.size!==u.searchParams.size)return '';
  for(const key of [...u.searchParams.keys()]){
   if(/token|passw|secret|(?:^|[-_])(?:auth|sig|session|email|phone|nonce|credential|cookie|private|key|signature|jwt|code|sid|password|ticket|sso)(?:[-_]|$)/i.test(key))return '';
   if(/^(?:utm_|gclid$|fbclid$|mc_cid$|mc_eid$)/i.test(key))u.searchParams.delete(key);
  }
  return u.href.length<=2048&&screen(u.href)&&screen(decodeURIComponent(u.href))?u.href:'';
 }catch{return '';}
}
function metadata(row){
 const {id,chatId,entryId,turn,createdAt,sources,images}=row;
 return {id,chatId,entryId,turn,createdAt,sources:structuredClone(sources),images:images.map(({data,...rest})=>rest)};
}
function imageURI(data){
 if(typeof data!=='string'||data.length>2*MiB||!/^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)/.test(data))return false;
 const payload=data.slice(data.indexOf(',')+1);
 return payload.length%4===0&&!/[^A-Za-z0-9+/=]/.test(payload)&&!payload.slice(0,-2).includes('=')&&!/=[^=]$/.test(payload);
}
class EvidenceSession{
 constructor({screen}){
  this.screen=screen;
  this.runs=new AsyncLocalStorage();
  this.saved=new Map();
  this.bytes=0;
 }
 async collect(chatId,agent){
  // Async callbacks from a finished run cannot populate the next run, even
  // if the user has already started another question in the same chat.
  const ticket={chatId};
  this.current=ticket;
  this.pending=null;
  const row={chatId,id:randomUUID(),createdAt:now(),sources:[],images:[],bytes:0,additionalCount:0};
  this.live=row;
  try{
   const answer=await this.runs.run(ticket,agent);
   if(this.current===ticket&&row.sources.length&&typeof answer==='string'&&answer.length<=300000&&
      answer.trim()&&!answer.includes('Reply shown only on this device for this session. Ref ')){
    this.pending={...row,answer};
   }
   return answer;
  }finally{
   if(this.current===ticket){this.current=null;this.live=null;}
  }
 }
 // A timer restarted from Settings runs in a different async context.
 // Bind the original run here. A later run in the same chat is ineligible.
 progressReader(chatId){
  const ticket=this.runs.getStore();
  return ()=>ticket&&ticket===this.current?this.runs.run(ticket,()=>this.progress(chatId)):undefined;
 }
 progress(chatId){
  if(!this.active(chatId)||this.live?.chatId!==chatId)return;
  const row=this.live,latest=row.sources.at(-1);
  if(!latest)return;
  const {url,title,excerpt}=latest;
  const image=row.images.findLast(i=>i.sourceId===latest.id&&i.kind==='screenshot')||
   row.images.findLast(i=>i.sourceId===latest.id);
  return {count:row.sources.length,source:{url,title,excerpt},image:image&&{...image}};
 }
 active(chatId){
  return !!chatId&&this.current?.chatId===chatId&&this.current===this.runs.getStore();
 }
 source(chatId,{url,title,excerpt,ref}){
  if(!this.active(chatId))return;
  const safe=sourceURL(url,this.screen);
  if(!safe)return;
  const rows=this.live.sources;
  let row=rows.find(s=>s.url===safe);
  const label=(value,cap,verbatim=false)=>{
   if(typeof value!=='string'||value.length>4096)return '';
   const text=value.replace(/\s+/g,' ').trim();
   if(!text||/https?:\/\/\S+[?#]|data:image\//i.test(text)||!this.screen(text))return '';
   if(verbatim)return value.length<=cap&&(text===value||this.screen(value))?value:'';
   return text.slice(0,cap);
  };
  try{
   if(!row){
    if(rows.length>=32)return;
    row={id:String(rows.length+1),url:safe,title:new URL(safe).hostname,excerpt:'',
     kind:isSearchResults(safe)?'search_results':'source_page'};
    rows.push(row);
   }
   if(title!==url&&row.title===new URL(safe).hostname)row.title=label(title,300)||row.title;
   // The URL identifies the page. A separate evidence ID identifies each
   // clipped passage. Reserve every source's first slot even when a single
   // source uses all 32 additional slots for this answer.
   if(typeof excerpt==='string'&&excerpt.length<=MAX_EXCERPT_CHARS){
    const text=label(excerpt,MAX_EXCERPT_CHARS,true);
    const cited=typeof ref==='string'&&/^EV-\d{1,12}$/.test(ref);
    if(text&&!row.excerpt){
     row.excerpt=text;
     if(cited)row.ref=ref;
    }else if(text&&cited&&this.live.additionalCount<32&&
      ![row,...(row.additionalExcerpts||[])].some(p=>p.ref===ref&&p.excerpt===text)){
     (row.additionalExcerpts??=[]).push({ref,excerpt:text});
     this.live.additionalCount++;
    }
   }
   return row;
  }catch{return;}
 }
 canTake(chatId,url,manual=false){
  if(!this.active(chatId)||this.live.images.length>=8||this.live.bytes>=8*MiB)return false;
  const safe=sourceURL(url,this.screen);
  return !!safe&&(manual===true||!this.live.images.some(i=>i.url===safe))&&
   (this.live.sources.length<32||this.live.sources.some(s=>s.url===safe));
 }
 capture(item){
  const {chatId,url,data,manual,kind}=item;
  if(!this.canTake(chatId,url,manual)||!imageURI(data)||this.live.bytes+data.length>8*MiB||
     this.live.images.some(i=>i.data===data))return false;
  const source=this.source(chatId,item);
  if(!source)return false;
  this.live.images.push({id:randomUUID(),sourceId:source.id,title:source.title,url:source.url,
   capturedAt:now(),kind:kind==='crop'?'crop':'screenshot',data});
  this.live.bytes+=data.length;
  return true;
 }
 // Only a successful record-chat append for the exact final response can
 // release metadata. No system prompt, tool payload or user input is stored.
 attach(chatId,answer,entries){
  const row=this.pending,entry=entries.at(-1);
  if(!row||row.chatId!==chatId||entry?.kind!=='assistant'||!entry.id||row.answer!==answer||answer!==entry.text)return;
  this.pending=null;
  row.entryId=entry.id;
  row.turn=entries.reduce((n,e)=>n+(e.kind==='user'?1:0),0);
  this.saved.set(row.id,row);this.bytes+=row.bytes;
  while(this.saved.size>24||this.bytes>24*MiB)this.remove(this.saved.keys().next().value);
  return metadata(row);
 }
 list(chatId){return [...this.saved.values()].filter(r=>r.chatId===chatId).map(metadata);}
 get(chatId,id){
  const row=this.saved.get(id);
  if(row&&row.chatId===chatId)return row;
 }
 image(chatId,id,assetId){
  const image=this.get(chatId,id)?.images.find(i=>i.id===assetId);
  if(image)return {data:image.data};
 }
 remove(id){
  const row=this.saved.get(id);
  if(row){this.bytes-=row.bytes;this.saved.delete(id);}
 }
 clear(chatId){
  if(!chatId||this.current?.chatId===chatId){this.current=null;this.live=null;}
  if(!chatId||this.pending?.chatId===chatId)this.pending=null;
  for(const row of this.saved.values())if(!chatId||row.chatId===chatId)this.remove(row.id);
 }
}
module.exports={EvidenceSession};
