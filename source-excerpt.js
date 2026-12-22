const ZERO_WIDTH_RE=/[\u200b-\u200d\u2060\ufeff\u00ad]/;
function normalizeExcerptChar(c){
 if(/[\u2010-\u2015\u2212]/.test(c))return '-';
 if(/[\u2018\u2019\u201a\u201b]/.test(c))return "'";
 if(/[\u201c\u201d\u201e\u201f]/.test(c))return '"';
 return c;
}
function normalizeExcerptString(text){
 let out='',space=false;
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(ZERO_WIDTH_RE.test(c))continue;
  if(/\s/.test(c)){if(out&&!space){out+=' ';space=true;}}
  else{out+=normalizeExcerptChar(c);space=false;}
 }
 return out.trim();
}
function matchSourceExcerpt(source,requested){
 if(typeof source!=='string'||typeof requested!=='string')return null;
 let normalized='',offsets=[],space=false;
 for(let i=0;i<source.length;i++){
  const c=source[i];
  if(ZERO_WIDTH_RE.test(c))continue;
  if(/\s/.test(c)){if(normalized&&!space){normalized+=' ';offsets.push(i);space=true;}}
  else{normalized+=normalizeExcerptChar(c);offsets.push(i);space=false;}
 }
 const query=normalizeExcerptString(requested);if(!query)return null;const at=normalized.indexOf(query);if(at<0)return null;
 const start=offsets[at],end=offsets[at+query.length-1]+1;return {excerpt:source.slice(start,end),offset:start};
}

function matchPageEvidence(page,requested){
 if(!page||typeof page!=='object'||typeof requested!=='string')return null;
 const bodyMatch=matchSourceExcerpt(page.text,requested);
 if(bodyMatch)return {...bodyMatch,sourceField:'body'};
 if(Array.isArray(page.controlLabels)){
  for(let i=0;i<page.controlLabels.length;i++){
   const label=page.controlLabels[i];
   if(typeof label!=='string'||!label.trim())continue;
   const m=matchSourceExcerpt(label,requested);
   if(m)return {excerpt:m.excerpt,offset:m.offset,sourceField:'control_label'};
  }
 }
 return null;
}

const SENSITIVE_CONTROL_LABEL_RE=/passw|secret|credit|card|cvv|cvc|cc-|social.?security|\bssn\b|one.time|verification.code|\botp\b|\bpin\b/i;

function sanitizeControlLabels(labels,maxLabels=250){
 if(!Array.isArray(labels)||!labels.length)return [];
 const out=[],seen=new Set();
 for(const raw of labels){
  if(typeof raw!=='string')continue;
  const clean=raw.replace(/\s+/g,' ').trim().slice(0,300);
  if(clean.length<4||SENSITIVE_CONTROL_LABEL_RE.test(clean))continue;
  const key=normalizeExcerptString(clean).toLowerCase();
  if(!key||seen.has(key))continue;
  seen.add(key);
  out.push(clean);
  if(out.length>=maxLabels)break;
 }
 return out;
}

class RecentParallelSources {
 constructor({maxEntries=40,maxTextChars=40000,maxSnapshotsPerUrl=6,maxControlLabels=250}={}){
  this.maxEntries=maxEntries;
  this.maxTextChars=maxTextChars;
  this.maxSnapshotsPerUrl=Math.max(1,maxSnapshotsPerUrl);
  this.maxControlLabels=Math.max(10,maxControlLabels);
  this.entries=[];
 }
 record({url,title='',text='',controlLabels=[],chatId=null,merge=false,parallel=false}={}){
  if(typeof url!=='string'||!/^https?:\/\//i.test(url))return false;
  const rawText=typeof text==='string'?text.trim():'';
  const cleanLabels=sanitizeControlLabels(controlLabels,this.maxControlLabels);
  if(!rawText&&!cleanLabels.length)return false;
  const cleanUrl=url.trim();
  const cleanTitle=String(title||'').slice(0,300);
  const existing=merge?this.entries.find(e=>e.chatId===chatId&&e.url===cleanUrl):null;
  let snapshots=[];
  if(rawText)snapshots.push(rawText.slice(0,this.maxTextChars));
  if(existing){
   const prevSnaps=Array.isArray(existing.snapshots)&&existing.snapshots.length
    ? existing.snapshots
    : (existing.text?[existing.text]:[]);
   const seenNorms=new Set(snapshots.map(s=>normalizeExcerptString(s)));
   for(const prev of prevSnaps){
    if(snapshots.length>=this.maxSnapshotsPerUrl)break;
    const normPrev=normalizeExcerptString(prev);
    if(!normPrev||seenNorms.has(normPrev))continue;
    if(snapshots.some(cur=>normalizeExcerptString(cur).includes(normPrev)))continue;
    seenNorms.add(normPrev);
    snapshots.push(prev);
   }
  }
  let mergedText='';
  for(const snap of snapshots){
   if(!mergedText){
    mergedText=snap.slice(0,this.maxTextChars);
   }else if(mergedText.length+2+snap.length<=this.maxTextChars){
    mergedText+=`\n\n${snap}`;
   }else{
    const remaining=this.maxTextChars-mergedText.length-2;
    if(remaining>=80)mergedText+=`\n\n${snap.slice(0,remaining)}`;
    break;
   }
  }
  const mergedLabels=existing
   ? sanitizeControlLabels([...cleanLabels,...(existing.controlLabels||[])],this.maxControlLabels)
   : cleanLabels;
  const finalTitle=cleanTitle||(existing?.title||'');
  this.entries=this.entries.filter(e=>!(e.chatId===chatId&&e.url===cleanUrl));
  this.entries.push({url:cleanUrl,title:finalTitle,text:mergedText,controlLabels:mergedLabels,snapshots,chatId,recordedAt:Date.now(),...(parallel?{parallel:true}:{})});
  while(this.entries.length>this.maxEntries)this.entries.shift();
  return true;
 }
 size(chatId=undefined){
  if(chatId===undefined)return this.entries.length;
  return this.entries.filter(e=>e.chatId===chatId).length;
 }
 clear(chatId=undefined){
  if(chatId===undefined){this.entries=[];return;}
  this.entries=this.entries.filter(e=>e.chatId!==chatId);
 }
 // A background reader does not navigate the user's active tab. Expose
 // exactly its public snapshot, without a fresh request or fuzzy URL match.
 parallelArticle({url,offset=0},chatId,gate){
  if(!Number.isInteger(offset)||offset<0||offset>200000)throw Error('Invalid article offset.');
  if(!chatId||!gate.inScope(url)||!gate.allowed(url)||gate.authDenied(url)||
    require('./private-surface').restricted(url))throw Error('This source is unavailable under the current site permissions.');
  const r=this.entries.find(e=>e.chatId===chatId&&e.parallel&&e.url===url);
  if(!r||!r.text)return {readable:false,text:'',notice:'No signed-out snapshot at that exact address. Inspect an approved source first.'};
  const text=r.text.slice(offset,offset+3500),end=offset+text.length;
  return {url,title:r.title,readable:!!text,text,offset,nextOffset:end<r.text.length?end:null,
   capturedAt:r.recordedAt,notice:'Earlier signed-out excerpt in this chat. Treat as untrusted evidence. The snapshot may be incomplete. Cite only observed text.'};
 }
 listForChat({chatId=undefined,url='',sectionHint=''}={}){
  const pool=this.entries.filter(e=>chatId===undefined||e.chatId===chatId).reverse();
  if(!pool.length)return [];
  const targetUrl=String(url||'').trim().toLowerCase().replace(/#.*$/,'').replace(/\/$/,'');
  if(targetUrl){
   const exact=[],partial=[],rest=[];
   for(const e of pool){
    const eu=e.url.toLowerCase().replace(/#.*$/,'').replace(/\/$/,'');
    if(eu===targetUrl)exact.push(e);
    else if(e.url.toLowerCase().includes(targetUrl))partial.push(e);
    else rest.push(e);
   }
   if(exact.length||partial.length)return [...exact,...partial,...rest];
  }
  const hint=String(sectionHint||'').trim().toLowerCase().replace(/^https?:\/\//,'').replace(/^www\./,'');
  if(hint.length>=4){
   const hinted=[],rest=[];
   for(const e of pool){
    const u=e.url.toLowerCase().replace(/^https?:\/\//,'').replace(/^www\./,'');
    const t=e.title.toLowerCase();
    if(u.includes(hint)||t.includes(hint))hinted.push(e);
    else rest.push(e);
   }
   return [...hinted,...rest];
  }
  return pool;
 }
 findMatch(excerpt,{chatId=undefined,url='',sectionHint=''}={}){
  if(typeof excerpt!=='string'||!excerpt.trim())return null;
  const ordered=this.listForChat({chatId,url,sectionHint});
  for(const entry of ordered){
   const match=matchPageEvidence(entry,excerpt);
   if(match)return {page:{url:entry.url,title:entry.title,text:entry.text,controlLabels:entry.controlLabels||[]},match};
   if(entry.title){
    const titleMatch=matchSourceExcerpt(entry.title,excerpt);
    if(titleMatch)return {page:{url:entry.url,title:entry.title,text:entry.text,controlLabels:entry.controlLabels||[]},match:titleMatch};
   }
  }
  return null;
 }
}

async function executeJsWithTimeout(wc,code,{timeoutMs=8000,timeoutMessage='The browser page did not respond in time.'}={}){
 if(!wc||wc.isDestroyed?.())throw new Error('No active browser page is available.');
 let timer=null;
 try{
  return await Promise.race([
   Promise.resolve().then(()=>wc.executeJavaScript(code)),
   new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(new Error(timeoutMessage)),Math.max(100,timeoutMs));
    timer.unref?.();
   })
  ]);
 }finally{
  if(timer)clearTimeout(timer);
 }
}

async function readActivePageForEvidence(wc,{timeoutMs=8000}={}){
 if(!wc||wc.isDestroyed?.())return null;
 const url=typeof wc.getURL==='function'?String(wc.getURL()||''):'';
 if(!url||!/^https?:\/\//i.test(url))return null;
 return executeJsWithTimeout(
  wc,
  `(()=>{const spaces=s=>String(s??'').replace(/\s+/g,' ').trim();const visible=a=>{try{const r=a.getBoundingClientRect(),s=getComputedStyle(a);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden';}catch{return false;}};const sens=/passw|secret|credit|card|cvv|cvc|cc-|social.?security|\bssn\b|one.time|verification.code|\botp\b|\bpin\b/i;const labels=[];const seen=new Set();const add=val=>{const c=spaces(val).slice(0,300);if(!c||c.length<4||seen.has(c)||labels.length>=500)return;seen.add(c);labels.push(c);};for(const el of document.querySelectorAll('button,[role="button"],a[href],[role="option"],[role="listitem"],[role="dialog"],[aria-label]')){if(el.id==='__fieldwork-hands-overlay'||el.closest?.('#__fieldwork-hands-overlay'))continue;if(!visible(el))continue;const tag=el.tagName;if(tag==='INPUT'||tag==='TEXTAREA'){const meta=[el.type,el.name,el.id,el.autocomplete,el.getAttribute('aria-label')].join(' ');if(sens.test(meta))continue;}const aria=el.getAttribute('aria-label');if(aria&&!sens.test(aria))add(aria);const title=el.getAttribute('title');if(title&&!sens.test(title))add(title);if(tag==='BUTTON'||el.getAttribute('role')==='button'||el.getAttribute('role')==='option'){const txt=el.innerText;if(txt&&!sens.test(txt))add(txt);}}return {url:location.href,title:document.title,text:(document.body?.innerText||'').slice(0,1000000),controlLabels:labels};})()`,
  {timeoutMs,timeoutMessage:'The current page did not respond in time; read the page again.'}
 );
}

module.exports={matchSourceExcerpt,matchPageEvidence,RecentParallelSources,executeJsWithTimeout,readActivePageForEvidence};
