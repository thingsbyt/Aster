'use strict';
// Only thrown by the host's pre-action lookup, never inferred from page text or model output.
class ControlLookupMiss extends Error { constructor(message) { super(message); this.name='ControlLookupMiss'; } }
class SnapshotRequired extends Error { constructor(message){super(message);this.name='SnapshotRequired';} }
const eligible=new Set(['click_control','select_option','preview_test_click']);
// Repeated focused reads are normally excluded from page-diff tracking.
// Compare only consecutive host reads of the same view. Keep no page text.
class ReadProgress {
 reset(){this.last=null;}
 stalled({tab,url,name,args,raw,revision}){
  const prior=this.last;
  this.reset();
  if(!tab||!/^https?:\/\//i.test(url)||!['read_page','read_article'].includes(name)||args.url||!raw)return false;
  let page;
  try{page=JSON.parse(raw);}catch{return false;}
  if(!page||page.url!==url||page.access_denied||page.readable===false||page.error||page.blocked||
     typeof page.text!=='string'||require('./unit-followthrough').barrier(page.notice||''))return false;
  const digest=require('node:crypto').createHash('sha256').update(JSON.stringify([
   name,args.query||'',args.offset||0,page.text,page.title,page.links,page.controls,page.fields,page.selects,
   page.control_scope,revision
  ])).digest('hex');
  this.last={tab,url,digest};
  return prior?.tab===tab&&prior.url===url&&prior.digest===digest;
 }
}
// Evaluate user instructions only. Pages and model output cannot opt in.
function declinesVision(text){
 const s=String(text||'').replace(/\u2019/g,"'").replace(/\s+/g,' ');
 return /\b(?:text[- ]only|(?:no|skip|avoid|disable|without|never|don't|do not)(?:\s+(?:more|a|an|any|use|using|take|taking|capture|capturing|send|sending|share|sharing|automatic|automatically|further|the|screen|model|computer|your)){0,5}\s+(?:screen ?shots?|screens?|images?|vision|visual (?:checks?|inspection|review)|captures?|look at|inspect visually))\b/i.test(s);
}
class VisualRecoveryBudget {
 constructor(){this.seen=new Set();this.previews=new Set();this.disabled=false;}
 reservePreview(key){
   if(this.disabled||!key||this.previews.size>=2||this.previews.has(key))return false;
   this.previews.add(key);return true;
 }
 // An incomplete browser job gets a final read-only look. It shares the
 // existing limit with immediate lookup recovery and never authorizes input.
 reserveView(url,retry=false){
   const key=retry?'retry:'+url:url;
   if(this.disabled||this.seen.size>=2||this.seen.has(key)||retry&&!this.seen.has(url)||!/^https?:\/\//i.test(url))return false;
   this.seen.add(key);return true;
 }
 take({name,error,url,single,current}){
   if(this.disabled||!single||!current||typeof url!=='string'||!url||this.seen.size>=2)return false;
   const stale=name==='visual_pointer'&&error instanceof SnapshotRequired;
   const ambiguous=name==='click_control'&&error?.unitControlKind==='intent-conflict'&&error?.unitAmbiguous===true;
   if(!stale&&!ambiguous&&!(eligible.has(name)&&error instanceof ControlLookupMiss))return false;
   const key=stale?'stale:'+url:url;
   if(this.seen.has(key))return false;
   this.seen.add(key);return true;
 }
}
function unsupportedImage(status,detail){return [400,415,422].includes(status)&&/(?:vision|image|multimodal|multi-modal|mmproj|projector)/i.test(detail)&&/(?:unsupported|not support|doesn.t support|cannot|not available|not loaded|missing|required|only text|text.only|not enabled)/i.test(detail);}
// Conservative auto-observation only. Explicit screenshots continue to use their own ordinary path.
// Inspect a non-page JS world; return only a boolean, never form values, labels, URLs or page text.
function safeToAutoObserve(confirmedAmount){
 const visible=e=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0&&b.bottom>0&&b.right>0&&b.top<innerHeight&&b.left<innerWidth&&getComputedStyle(e).visibility!=='hidden';};
 const labelText=e=>Array.from(e.labels||[]).map(l=>l.textContent||'').join(' ');
 const fieldMeta=e=>[e.type,e.name,e.id,e.autocomplete,e.getAttribute('aria-label'),e.placeholder,e.getAttribute('role'),labelText(e)].join(' ');
 // The only additional visible value permitted on a setup read is the
 // exact decimal the user requested and the host just verified entering.
 let amountSeen=false;
 const setup=typeof confirmedAmount==='string'&&/^\d{1,6}(?:\.\d{1,2})?$/.test(confirmedAmount);
 if(setup&&/\b(?:scan (?:to pay|with|code)|qr[ -]?code|passcode|security code|card number|bank account)\b/i.test(document.body?.innerText||''))return false;
 const sensitiveRe=/password|secret|token|api[ -]?key|credit|card[ -]?(?:number|details|security)|cvv|cvc|cc-|social[ -]?security|\bssn\b|one[ -]?time|verification[ -]?code|\botp\b|\bpin\b|bank|routing|iban|passport/i;
 const piiRe=/\b(?:e-?mail|phone|mobile|tel(?:ephone)?|address|street|apt|zip|postal|birth|dob|user.?name|login|account|first.?name|last.?name|full.?name|patient|member.?id|policy|notes?|message|comment|bio)\b/i;
 const searchFieldRe=/\b(?:search|query|keyword|keywords|filter|filters|term|terms|condition|intervention|location|city|state|artist|event|venue|topic|title|author|catalog|find|lookup|subject|category|study|trial|grant|opportunity)\b/i;
 const looksSensitiveValue=v=>{const s=String(v||'').trim();if(!s)return false;if(s.length>200)return true;if(/[^\s@]+@[^\s@]+\.[^\s@]+/.test(s))return true;if(/\b\d{3}-\d{2}-\d{4}\b/.test(s))return true;if(/(?:\d[ -]?){13,19}/.test(s))return true;if(/\b(?:sk-[a-z0-9]{12,}|gh[pou]_[a-z0-9]{12,}|xox[bpas]-[a-z0-9-]{10,}|bearer\s+[a-z0-9._-]{12,})\b/i.test(s))return true;return false;};
 const isPublicSearchInput=(e,meta)=>{
   if(e.tagName!=='INPUT')return false;
   const t=String(e.type||'text').toLowerCase();
   if(t!=='search'&&t!=='text')return false;
   if(piiRe.test(meta)||looksSensitiveValue(e.value))return false;
   if(t==='search')return true;
   const r=String(e.getAttribute('role')||'').toLowerCase();
   if(r==='searchbox'||r==='combobox')return true;
   if(e.closest&&e.closest('[role="search" i],search'))return true;
   if(searchFieldRe.test(meta))return true;
   const form=e.form||(e.closest&&e.closest('form'));
   if(form&&(!form.method||String(form.method).toLowerCase()==='get')){
     const elems=Array.from(form.elements||[]);
     if(!elems.some(x=>sensitiveRe.test(fieldMeta(x))||piiRe.test(fieldMeta(x))||/^(?:password|email|tel|file)$/i.test(String(x.type||'')))){
       if(elems.some(x=>visible(x)&&/^(?:BUTTON|INPUT)$/i.test(x.tagName)&&/\b(?:search|filter|find|apply|go)\b/i.test([x.textContent,x.value,x.getAttribute('aria-label')].join(' '))))return true;
     }
   }
   return false;
 };
 if(/(?:^|\/)(?:login|signin|sign-in|auth|checkout|payment|captcha|challenge)(?:\/|$)/i.test(location.pathname))return false;
 if(/verify (?:that )?you(?:'re| are) human|waiting room|security checkpoint|verify your identity/i.test((document.body?.innerText||'').slice(0,8000)))return false;
 for(const e of document.querySelectorAll('iframe,frame,input,textarea,[contenteditable],select')){if(!visible(e))continue;if(/^(?:IFRAME|FRAME)$/.test(e.tagName)||e.isContentEditable)return false;
   const meta=fieldMeta(e);
   // A frequency radio often reads "One time". It cannot contain a
   // typed credential. Keep the OTP protection on text and code fields.
   const securityHint=e.type==='radio'||e.type==='checkbox'
     ?meta.replace(/\bone[ -]?time\b(?![ -]?(?:code|pass|token|pin|key|auth|verification))/gi,''):meta;
   if(sensitiveRe.test(securityHint))return false;
   if((e.tagName==='TEXTAREA'||(e.tagName==='INPUT'&&!/^(?:button|submit|reset|range|checkbox|radio|color|hidden)$/i.test(e.type)))&&e.value){
     if(setup&&!amountSeen&&e.tagName==='INPUT'&&/^(number|text)$/i.test(e.type)&&
        !piiRe.test(meta)&&!piiRe.test(meta.replace(/[_-]/g,' '))&&
        !/password|code|secret|credential|login|contact|auth|customer|member|mobile|e-?mail|phone|account|address/i.test(meta)&&
        /amount|contribut|donat|pledge|gift|other/i.test(meta)&&e.value===confirmedAmount){
       amountSeen=true;continue;
     }
     if(setup||!isPublicSearchInput(e,meta))return false;
   }
 }return !setup||amountSeen;
}
async function allowedToObserve(contents,confirmedAmount){
 try{
  const arg=typeof confirmedAmount==='string'&&/^\d{1,6}(?:\.\d{1,2})?$/.test(confirmedAmount)?JSON.stringify(confirmedAmount):'';
  return await contents.executeJavaScriptInIsolatedWorld(923,[{code:`(${safeToAutoObserve.toString()})(${arg})`}],false)===true;
 }catch{return false;}
}
module.exports={declinesVision,ControlLookupMiss,SnapshotRequired,VisualRecoveryBudget,ReadProgress,unsupportedImage,allowedToObserve,safeToAutoObserve};
