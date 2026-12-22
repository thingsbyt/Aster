'use strict';
const {randomUUID}=require('node:crypto');
const {classifyBlockedFrame}=require('./unit-trap-radar');
const {canonicalProvider,providerKey,walletDefaults,isProcessor,phoneWallets}=require('./wallet-intent');

// This world has no page reader, pointer, recording or form API. The only
// output is a closed status. A reveal is a fresh, identity-checked second
// pass. The isolated world retains the node for at most one short lease.
const WORLD=1068;
const canFind=name=>typeof name==='string'&&!!canonicalProvider(name)&&!!providerKey(name);
const defaults=walletDefaults.map(name=>providerKey(name));
const results=new Set(['scan','scan-below','visible','below','disabled','multiple','missing','unavailable','changed','frame','frame-below','review','review-below']);
function frameOrigins(top,provider){
 // Only direct children with committed, secure origins can be matched to
 // an unlabelled box. No frame URL, path, token or child context is used.
 const origins=new Set(),processors=new Set();
 try{
  for(const frame of (top.frames||[]).slice(0,128)){
   try{
    const origin=frame.origin,u=new URL(origin);
    if(u.protocol!=='https:'||u.port||origin!==u.origin)continue;
    const p=classifyBlockedFrame({url:origin,resourceType:'subFrame'});
    if(p?.kind!=='payment')continue;
    if(p.provider===provider&&!isProcessor(provider))origins.add(origin);
    // A processor can host several payment methods. Never treat its
    // presence as evidence of a particular wallet without a merchant label.
    else if(isProcessor(p.provider)||p.provider==='PayPal'&&provider==='Venmo')processors.add(origin);
   }catch{} // A child can disappear while the top document stays loaded.
  }
 }catch{}
 return [[...origins].sort(),[...processors].sort()];
}
function probe(wanted,provider,defaults,origin,lease,deadline,origins,processors,phone,reviewSubmits,phase,discover=false){
 const key=Symbol.for('aster.wallet.marker');
 const fresh=()=>Date.now()<deadline&&location.origin===origin&&location.protocol==='https:'&&
   window===window.top&&document.readyState!=='loading';
 if(!fresh())return 'unavailable';
 // A fast change of wallet must not leave the old option outlined. Keep
 // the existing ring during a same-wallet probe for a late scan screen.
 // Only cancel animations created by this isolated world.
 const highlight=Symbol.for('aster.wallet.highlight');
 const clearHighlight=()=>{
  const active=globalThis[highlight];
  if(!active)return;
  delete globalThis[highlight];
  active.animation.cancel();
 };
 if(phase==='prepare'&&globalThis[highlight]?.wanted!==wanted)clearHighlight();
 const prior=globalThis[key];
 if(phase==='reveal'){
  if(!prior||prior.lease!==lease||prior.doc!==document||prior.url!==location.href)return 'changed';
  delete globalThis[key];
 }
 const excluded=new Set(['input','select','textarea','option','iframe','frame','embed','object','script','noscript','style','template']);
 // An image submitter may supply a public alt label. Never read a field
 // value, including the caption stored as the value of a submit input.
 const submitInput=e=>reviewSubmits&&e.localName==='input'&&e.matches('[type="image" i],[type="submit" i]');
 const skip=e=>excluded.has(e.localName)&&!submitInput(e)||e.isContentEditable||e.matches('[role="textbox" i],[role="combobox" i],[role="searchbox" i]');
 const parent=e=>e.assignedSlot||e.parentElement||(e.getRootNode() instanceof ShadowRoot?e.getRootNode().host:null);
 // Only validated alphanumeric tokens can form a pattern. A name may be
 // rendered as a phrase, a custom element, a CSS identifier or a logo.
 const keys=[...new Set([wanted,...defaults])].sort((a,b)=>b.length-a.length);
 if(keys.some(k=>!/^[\p{L}\p{M}]{2,64}$/u.test(k)))return 'unavailable';
 const start='(?<![\\p{L}\\p{M}\\p{N}])',end='(?![\\p{L}\\p{M}\\p{N}])';
 const brand='(?:'+keys.join('|')+')';
 const brands=new RegExp(start+brand+end,'gu');
 const short=wanted.endsWith('wallet')?wanted.slice(0,-6):'';
 const aliases=short.length>=3?[...keys,short]:keys;
 const splitBrands=new RegExp(start+'(?:'+aliases.map(k=>[...k].join(' ?')).join('|')+')'+end,'gu');
 const normalize=s=>s.replace(/[\u00ae\u2122]/g,'').replace(/\uf8ff/g,' Apple ').normalize('NFKC').replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase()
   .replace(/[-_\s]+/g,' ').replace(/\bg ?pay\b/g,'googlepay').replace(splitBrands,s=>{
    const key=s.replaceAll(' ','');return key===short?wanted:key;
   }).trim();
 const buttonMarker=new RegExp(start+brand+' (?:button|btn)\\b','u');
 const donationLabel=new RegExp('\\bdonate (?:with|via|using) '+brand+end,'u');
 const linkLabel=new RegExp('\\b(?:(?:pay|continue|checkout|donate) (?:with|via|using)|continue to|open|launch) '+brand+end,'u');
 const forbidden=/\b(?:submit|confirm|confirmation|authorize|authorise|authorization|approve|order|purchase|subscribe|donate|donation|book|place|complete|finish|charge|transfer|send|refund|cancel|now|finalize|unavailable|disabled|remove|help|faq|learn)\b|\p{Sc}/u;
 const controls='button,[role="button" i],[role="link" i],apple-pay-button,google-pay-button,paypal-button,venmo-button';
 const brandHints=value=>normalize(value).match(brands)||[];
 function attrMarker(e,venmoArtwork=false){
  const funding=e.getAttribute('data-funding-source');
  let classes=e.getAttribute('class')||'';
  // The PayPal SDK styles multiple brands with the same CSS namespace.
  // Ignore only that prefix when a funding attribute explicitly names
  // Venmo. Keep accessible labels and any other brand evidence intact.
  if(venmoArtwork||normalize(funding||'')==='venmo')classes=classes.replace(/\bpaypal-(?=buttons?\b|logo\b)/gi,'');
  return normalize([e.localName,e.id,classes,e.getAttribute('data-testid'),
   e.getAttribute('data-test'),e.getAttribute('data-qa'),e.getAttribute('data-payment-method'),
   e.getAttribute('data-wallet'),e.getAttribute('data-payment-type'),funding].join(' ').slice(0,1024));
 }
 // Inspect only a graphic file's basename or SVG symbol. In particular,
 // a wallet name in a hostname, query, tracking tag or data URI proves nothing.
 function graphic(value,symbol=false){
  if(!value||value.length>2048||/^(?:blob|data|javascript):/i.test(value.trim()))return '';
  const file=value.split(/[?#]/,1)[0].split('/').pop();
  const ref=symbol?value.match(/#([a-z0-9_.:-]{1,128})$/i)?.[1]:'';
  const marker=normalize(file+' '+(ref||''));
  if(forbidden.test(marker)||/\b(?:info|about|not|unsupported|error)\b/.test(marker))return '';
  return (marker.match(brands)||[]).join(' ');
 }
 function artwork(e,part=null){
  const style=getComputedStyle(e,part);
  if(style.display==='none'||style.visibility!=='visible'||Number(style.opacity)<.1)return '';
  const names=[];
  for(const val of [style.backgroundImage,style.maskImage,style.content]){
   if(!val||val.length>4096)continue;
   for(const m of val.matchAll(/url\("([^"]*)"\)/g))names.push(graphic(m[1]));
  }
  if(/^"[^"]{1,80}"$/.test(style.content))names.push(style.content.slice(1,-1));
  if(!part){
   if(e.localName==='img'||submitInput(e)&&e.type==='image')names.push(graphic(e.currentSrc||e.getAttribute('src')));
   if(e.matches('use,image'))names.push(graphic(e.getAttribute('href')||e.getAttribute('xlink:href'),e.localName==='use'));
  }
  return names.filter(Boolean).join(' ');
 }
 // Only read short labels on control candidates and their inline icons.
 // Never collect body text, field values, links, frame contents or pixels.
 function label(el,radio,rendered=false){
  let out='',count=0,art=0;
  const venmoArtwork=normalize(el.getAttribute('data-funding-source')||'')==='venmo';
  function visit(e,referenced=false){
   if(e===radio)return true;
   // A rendered wordmark can contain many individual curves. CSS rules
   // aren't labels. Keep checking actual text, titles, links and controls.
   if(e.localName==='style'&&(rendered||e instanceof SVGElement))return true;
   const shape=e instanceof SVGElement&&e.matches('g,path,rect,line,polyline,polygon,circle,ellipse,defs,clipPath');
   if((shape?++art>512:++count>36)||skip(e))return false;
   if(e!==el&&e.matches(controls+',a,form,input'))return false;
   if(e!==el&&!referenced){
    const style=getComputedStyle(e);
    if(e.hidden||style.visibility!=='visible'||style.display==='none'||Number(style.opacity)<.1)return true;
   }
   if(e!==el&&e.matches('img,svg,i,span,use,image')){
    const icon=attrMarker(e,venmoArtwork);
    if(forbidden.test(icon))return false;
    out+=' '+(icon.match(brands)||[]).join(' ');
   }
   if(e===el||e.matches('img,svg,i,span,use,image,div'))out+=' '+artwork(e);
   if(e===el||e.matches('span,i,div'))out+=' '+artwork(e,'::before')+' '+artwork(e,'::after');
   for(const attr of ['aria-label','title','alt']){
    const s=e.getAttribute(attr);
    if(s)out+=' '+s;
   }
   for(const part of e.childNodes){
    if(part.nodeType===3)out+=' '+(rendered?part.data.trim().replace(/\s+/g,' '):part.data);
    if(out.length>512||part.nodeType===1&&!visit(part,referenced))return false;
   }
   return out.length<=512;
  }
  if(!visit(el))return null;
  const ids=el.getAttribute('aria-labelledby');
  if(ids){
   if(ids.length>256)return null;
   for(const id of ids.trim().split(/\s+/)){
    const ref=el.getRootNode().getElementById(id);
    // Explicit ARIA references can be visually hidden while naming the button.
    if(!ref||!ref.matches('span,div,p,label,strong,b,small,em,i,abbr,title')||!visit(ref,true))return null;
   }
  }
  return normalize(out);
 }
 function namedCandidate(e){
  const tag=e.localName;
  const radio=reviewSubmits&&tag==='label'&&e.control?.matches('input[type="radio" i]')?e.control:null;
  const semantic=radio||submitInput(e)||e.matches(controls)||tag.includes('-')&&buttonMarker.test(normalize(tag));
  if(!semantic&&!['div','span','a'].includes(tag))return false;
  const marker=attrMarker(e);
  const link=tag==='a'&&e.matches(':any-link:not([download])');
  const buttonHint=buttonMarker.test(marker);
  if(!semantic&&!link&&buttonHint&&/\b(?:container|wrapper|placeholder|mount)\b/.test(marker)&&e.tabIndex<0)return false;
  if(!semantic&&!link&&!buttonHint){
   const named=brandHints(marker+' '+(e.getAttribute('aria-label')||'').slice(0,120)).length;
   if(!named||!e.matches('[tabindex="0"],[data-payment-method],[data-payment-type],[data-wallet],[data-funding-source]')||
     !(e.tabIndex>=0||getComputedStyle(e).cursor==='pointer'))return false;
  }
  // A logo inside a submit control, or an outer wallet wrapper with its
  // own interactive shadow content, must not be treated as another entry.
  if(e.parentElement?.closest(controls+',a,label')||e.shadowRoot?.querySelector(controls+',iframe,input'))return false;
  if(e.hasAttribute('formaction')||e.matches('[type="reset" i],[download]'))return false;
  const submit=submitInput(e)||e.matches('[type="submit" i]')||tag==='button'&&e.form&&e.type!=='button';
  let text=label(e,radio);
  if(text===null)return false;
  if(radio){
   // Inspect only the associated choice's public name. A conflicting
   // accessible name, or a second label, makes this option ambiguous.
   const name=normalize(radio.getAttribute('aria-label')||'');
   if(radio.labels?.length!==1||radio.hasAttribute('aria-labelledby')&&
      (!e.id||radio.getAttribute('aria-labelledby')!==e.id)||name&&name!==wanted&&name!==text)return false;
  }
  const root=e.getRootNode(),host=root instanceof ShadowRoot?root.host:null;
  // A wallet web component can express its label through the type
  // attribute alone. Review one host or its single open-shadow button.
  const widget=tag==='apple-pay-button'?e:host;
  const component=widget?.matches('apple-pay-button[type="donate" i]')?widget:null;
  if(component){
   const tree=component.shadowRoot;
   if(wanted!=='applepay'||submit||radio||component.closest('a,label,button,[role="button" i]:not(apple-pay-button)')||
      component.matches('[formaction],[formtarget]')||tree?.querySelector('input,select,textarea,a,iframe,form,object,embed')||
      tree?.querySelectorAll(controls).length>1)return false;
   if(component!==e){
    const outer=label(component);
    if(outer===null||!e.matches('button,[role="button" i]'))return false;
    text+=' '+outer;
   }
  }
  const meta=host?.matches(controls)?normalize([component?attrMarker(host):host.localName,host.getAttribute('aria-label'),host.getAttribute('type')].join(' ')):'';
  // A branded donation control might commit a payment. Show the user
  // where to review it without describing it as a wallet launcher.
  const donation=!!component||donationLabel.test(text)||
   /\b(?:donate|donation)\b/.test(marker)&&brandHints(text).includes(wanted);
  // A branded submitter or method selector is a review target only.
  // Require the brand on its label or artwork, never just a CSS class.
  const review=reviewSubmits&&(submit||radio)&&brandHints(text).includes(wanted);
  if((submit||radio)&&!donation&&!review)return false;
  const all=(donation||review?marker.replace(/\bsubmit\b/g,''):marker)+' '+text+' '+(submit?'':normalize(e.getAttribute('type')||''))+' '+meta;
  if(/\b(?:unsupported|not|placeholder|loading|error)\b/.test(all))return false;
  if(forbidden.test(donation?all.replace(/\b(?:donate|donation)\b/g,''):all))return false;
  const methods=new Set(all.match(brands));
  if(methods.size!==1||!methods.has(wanted))return false;
  for(const node of component&&component!==e?[e,component]:[e])for(const key of ['data-wallet','data-funding-source','data-payment-method','data-payment-type']){
   const value=normalize(node.getAttribute(key)||'');
   if(value&&!/^(?:true|wallet|express|express checkout|payment)$/.test(value)&&
      !brandHints(value).includes(wanted))return false;
  }
  // A brand attribute must never overrule conflicting action text.
  if(link&&!semantic&&!buttonHint&&!/\b(?:button|btn)\b/.test(marker)&&
     !linkLabel.test(text))return false;
  const wording=donation?text.replace(/\bdonate\b/g,''):text;
  if(wording.replace(brands,'').replace(/\b(?:open|launch|use|continue|select|choose|pay|with|via|using|express|checkout|check out|wallet|button|logo|icon|buy|proceed|to|the)\b/g,'').replace(/[\s:,.()]/g,''))return false;
  return donation||review?'review':'entry';
 }
 // A rendered control can have no complete text equivalent. Find its
 // surface independently. Text here can veto a crop, never identify the
 // brand for a click. The isolated reviewer requires a fresh image match.
 function visualCandidate(e){
  if(!e.matches('button,[role="button" i],apple-pay-button,google-pay-button,venmo-button')||
     e.matches('a,input,[type="submit" i],[type="reset" i],[formaction],[formtarget],[contenteditable]')||
     e.localName==='button'&&e.form&&e.type!=='button'||e.parentElement?.closest(controls+',a,label')||
     e.querySelector(controls+',input,select,textarea,iframe,a,canvas,[contenteditable]')||
     e.shadowRoot?.querySelector(controls+',input,select,textarea,iframe,a,canvas,[contenteditable]'))return false;
  const host=e.getRootNode().host;
  const outer=host?.matches(controls)?host:e;
  if(outer!==e&&(outer.closest('a,label,[formtarget],[formaction]')||
     outer.shadowRoot.querySelectorAll(controls).length!==1||
     outer.shadowRoot.querySelector('a,form,input,select,textarea,iframe,object,embed')))return false;
  const meta=[],words=[];
  for(const el of new Set([e,outer])){
   const text=label(el,null,true);
   if(text===null)return false;
   words.push(text);
   meta.push(attrMarker(el),normalize(el.getAttribute('type')||''));
   for(const k of ['data-wallet','data-payment-method','data-payment-type','data-funding-source']){
    const value=normalize(el.getAttribute(k)||'');
    if(value&&!/^(?:true|wallet|express|express checkout|payment)$/.test(value)&&!brandHints(value).includes(wanted))return false;
   }
  }
  const text=words.join(' ').trim(),all=meta.join(' ')+' '+text;
  if(forbidden.test(all.replace(/\bdonate\b/g,''))||/\b(?:unsupported|not|placeholder|loading|error)\b/.test(all))return false;
  const methods=new Set(all.match(brands));
  if(methods.size&&!methods.has(wanted)||methods.size>1)return false;
  // A single wide image can be the whole caption. Require a wallet slot
  // on the control or its direct container before sampling unnamed art.
  if(!methods.size){
   const art=e.querySelectorAll('img,svg');
   if(!text&&art.length!==1)return false;
   if(!/\b(?:wallet|express checkout|payment method)\b/.test(all)&&
      !(/\b(?:with|via|using)\b/.test(text)&&art.length)){
    if(text||!e.matches('button[type="button" i]')||e.hasAttribute('aria-labelledby'))return false;
    const slot=e.parentElement;
    if(!slot||!slot.matches('div,section,span,[role="group" i]'))return false;
    const context=attrMarker(slot);
    if(!/\b(?:wallet|express checkout|payment method)\b/.test(context)||forbidden.test(context)||
       brandHints(context).some(method=>method!==wanted))return false;
    const box=e.getBoundingClientRect(),image=art[0].getBoundingClientRect();
    if(image.width<box.width*.6||image.height<box.height*.4||image.width<2*image.height)return false;
   }
  }
  const fragments=new Set(provider.toLowerCase().split(/\s+/));
  const extra=text.replace(brands,' ').replace(/\b(?:donate|open|launch|use|continue|select|choose|pay|with|via|using|express|checkout|check out|wallet|button|logo|icon|buy|proceed|to|the)\b/g,' ');
  if(extra.split(/[\s:,.()]+/).some(word=>word&&!fragments.has(word)))return false;
  return 'visual';
 }
 function candidate(e){
  return namedCandidate(e)||(discover&&reviewSubmits&&visualCandidate(e));
 }
 function frameOrigin(e){
  // A box is not a button. Match the outer element only. Neither matching
  // metadata nor a committed origin proves the contents of a wallet.
  if(e.hasAttribute('srcdoc')||e.parentElement?.closest(controls+',a,label'))return '';
  const raw=e.getAttribute('src');
  if(!raw)return '';
  let u;
  try{u=new URL(raw.split(/[?#]/,1)[0],document.baseURI);}catch{return '';}
  if(u.protocol!=='https:'||u.port||u.username||u.password)return '';
  let tag=attrMarker(e)+' '+normalize([e.getAttribute('title'),e.getAttribute('aria-label')].join(' ').slice(0,300));
  // Some merchant SDKs label just the wrapper. Only consider a direct
  // single-frame container and retain any conflicting labels on the box.
  const processor=processors.includes(u.origin),wrapper=e.parentElement;
  if(processor&&wrapper?.matches('div,span,section')&&wrapper.childElementCount===1)
   tag+=' '+attrMarker(wrapper)+' '+normalize((wrapper.getAttribute('aria-label')||'').slice(0,120));
  const methods=new Set(tag.match(brands));
  if(/\b(?:unsupported|not|placeholder|loading|error|tracking|about|advertisement)\b/.test(tag))return '';
  if(forbidden.test(tag)||methods.size>1||methods.size&&!methods.has(wanted))return '';
  if(!origins.includes(u.origin)&&!((u.origin===origin||processor)&&methods.has(wanted)))return '';
  const r=e.getBoundingClientRect();
  return r.width>=40&&r.height>=20?u.origin:'';
 }
 function visibility(e){
  const r=e.getBoundingClientRect();
  if(!e.isConnected||r.width<8||r.height<8||!e.getClientRects().length)return '';
  let disabled=e.localName==='label'&&e.control?.matches(':disabled,[aria-disabled="true" i]'),depth=0;
  for(let p=e;p;p=parent(p)){
   if(++depth>128)return 'unavailable';
   if(p.matches('[hidden],[aria-hidden="true" i]'))return '';
   const style=getComputedStyle(p);
   if(style.visibility!=='visible'||style.display==='none'||style.contentVisibility==='hidden'||Number(style.opacity)<.1)return '';
   if(p.matches(':disabled,[disabled],[inert],[aria-disabled="true" i],[aria-busy="true" i]'))disabled=true;
   if(p===e&&style.pointerEvents==='none')disabled=true;
  }
  if(disabled)return 'disabled';
  const x=r.left+r.width/2,y=r.top+r.height/2;
  if(x<0||y<0||x>=innerWidth||y>=innerHeight)return 'below';
  return hits(e,x,y)?'visible':'unavailable';
 }
 function hits(e,x,y){
  let hit=document.elementFromPoint(x,y);
  for(let i=0;hit?.shadowRoot&&hit!==e&&i<16;i++){
   const deep=hit.shadowRoot.elementFromPoint(x,y);
   if(!deep||hit===deep)break;
   hit=deep;
  }
  let depth=0;
  for(let p=hit;p&&depth++<128;p=parent(p))if(p===e)return true;
  return false;
 }
 // An accessible name is only a hint for finding a displayed graphic.
 // Do not access pixels, QR payloads, links, image sources or child documents.
 function scanGraphic(e){
  if(!e.matches('img,canvas,svg'))return false;
  let depth=0;
  for(let p=e;p;p=parent(p)){
   if(++depth>128||p.matches('a,button,[role="button" i],[role="link" i],[contenteditable]'))return false;
  }
  // Only gather short captions explicitly bound to this graphic. Never
  // search the surrounding form, read values or follow indirect references.
  let title='',budget=24;
  const add=s=>s.length<=240&&(title+=' '+s).length<=240;
  const names=node=>['aria-label','alt','title'].every(k=>add(node.getAttribute(k)||''));
  function caption(node){
   if(!node||!node.matches('figcaption,span,strong,em,b,i,small,p,div,h1,h2,h3,h4,h5,h6')||
      node.matches('[role]:not([role="heading" i]),[aria-labelledby]')||node.isContentEditable||!names(node))return false;
   for(const part of node.childNodes){
    if(--budget<0||part.nodeType===3&&!add(part.data)||part.nodeType===1&&!caption(part))return false;
   }
   return true;
  }
  function readName(node){
   if(!names(node))return false;
   if(!node.hasAttribute('aria-labelledby'))return true;
   const ids=node.getAttribute('aria-labelledby').trim();
   if(!ids||ids.length>160)return false;
   const refs=ids.split(/\s+/);
   return refs.length<=3&&new Set(refs).size===refs.length&&refs.every(id=>{
    const matches=node.getRootNode().querySelectorAll('#'+CSS.escape(id));
    return matches.length===1&&caption(matches[0]);
   });
  }
  let owner=e;
  if(!readName(e))return false;
  if(parent(e)?.matches('[role="img" i]')){
   owner=parent(e);
   if(owner.childElementCount!==1||e.parentElement!==owner||!readName(owner))return false;
  }
  const figure=owner.parentElement;
  if(figure?.matches('figure')){
   const caps=figure.querySelectorAll(':scope > figcaption');
   if(!readName(figure)||caps.length>1||caps.length&&(figure.childElementCount!==2||!caption(caps[0])))return false;
  }
  title=normalize(title);
  const methods=new Set(title.match(brands));
  if(methods.size!==1||!methods.has(wanted)||!/\b(?:qr(?: ?code)?|scan (?:to pay|with|code))\b/.test(title)||
     /\b(?:log ?in|sign ?in|sign ?up|set ?up|recover(?:y)?|link (?:your )?account|download|install|enroll|subscription|demo|expired)\b/.test(title))return false;
  const r=e.getBoundingClientRect();
  if(e.localName==='img'&&(!e.complete||!e.naturalWidth))return false;
  return r.width>=96&&r.height>=96&&Math.abs(r.width-r.height)<.12*r.width;
 }
 function fullyShown(e){
  const r=e.getBoundingClientRect();
  if(r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight)return false;
  for(const x of [r.left+2,r.right-2])for(const y of [r.top+2,r.bottom-2]){
   if(!hits(e,x,y))return false;
  }
  return true;
 }
 function scan(current){
  const roots=[document],found=[],boxes=[];
  let count=0;
  for(let i=0;i<roots.length;i++){
   const walk=document.createTreeWalker(roots[i],NodeFilter.SHOW_ELEMENT,{
    acceptNode:e=>{
     if(++count>30000||roots.length>300||(count%256===0&&!current()))throw Error('Scan expired');
     if(e.localName==='iframe'&&boxes.length<128)boxes.push(e);
     return skip(e)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT;
    }
   });
   for(let e=walk.nextNode();e;e=walk.nextNode()){
    if(e.shadowRoot)roots.push(e.shadowRoot);
    const kind=phone?(scanGraphic(e)?'scan':false):candidate(e);
    if(!kind)continue;
    const status=visibility(e);
    if(status)found.push({e,status,kind});
    if(found.length>1)return 'multiple';
   }
  }
  // A full-size provider overlay can cover the original launch button.
  // Only inspect its outside bounds, never the cross-origin document.
  if(!phone&&(!found.length||found[0].status==='unavailable'))for(const e of boxes){
   const box=frameOrigin(e);
   if(!box)continue;
   const status=visibility(e);
   if(found[0]?.status==='unavailable'&&!found[0].box){
    if(status!=='visible'||!hits(e,innerWidth/2,innerHeight/2))continue;
    found.pop();
   }
   if(status)found.push({e,status,box});
   if(found.length>1)return 'unavailable';
  }
  return found.length?found[0]:'missing';
 }
 const found=scan(fresh);
 if(typeof found==='string')return found;
 const {e,status,box,kind}=found;
 if(!fresh())return 'changed';
 if(phase==='reveal'&&(prior.e!==e||prior.box!==box||prior.kind!==kind))return 'changed';
 if(!['visible','below'].includes(status))return box?'unavailable':status;
 if(phase==='prepare'){
  globalThis[key]={lease,doc:document,url:location.href,e,box,kind};
  setTimeout(()=>{if(globalThis[key]?.lease===lease)delete globalThis[key];},Math.max(0,deadline-Date.now()));
 }else if(phase==='reveal'){
  if(status==='below'||(phone||reviewSubmits)&&!fullyShown(e))e.scrollIntoView({behavior:'instant',block:'center',inline:'center'});
  if(!fresh()||!e.isConnected||location.href!==prior.url)return 'changed';
  if(phone&&!fullyShown(e))return 'unavailable';
  if(phone?!scanGraphic(e):box?frameOrigin(e)!==box:candidate(e)!==kind)return 'changed';
  const after=visibility(e);
  if(after!=='visible')return box?'unavailable':after||'unavailable';
  // Web Animations keeps the merchant's inline styles and handlers intact.
  const ring={outline:'4px solid #00b9a9',outlineOffset:'4px'};
  clearHighlight();
  const animation=e.animate([ring,ring],{duration:5200,fill:'none'});
  if(animation){
   globalThis[highlight]={wanted,animation};
   animation.onfinish=animation.oncancel=()=>{
    if(globalThis[highlight]?.animation===animation)delete globalThis[highlight];
   };
  }
  if(phone)return 'scan';
  return box?'frame':kind==='review'||kind==='visual'?'review':'visible';
 }
 if(phone)return status==='below'||!fullyShown(e)?'scan-below':'scan';
 if(kind==='review'||kind==='visual')return status==='below'?'review-below':'review';
 return box?(status==='below'?'frame-below':'frame'):status;
}

async function locate(wc,provider,{reveal=false,namedWallet=false,phone=false,reviewSubmits=false,preferScan=false,discover=false}={}){
 if(!canFind(provider)||typeof reveal!=='boolean'||typeof namedWallet!=='boolean'||typeof reviewSubmits!=='boolean')return 'unavailable';
 provider=canonicalProvider(provider);
 if(typeof phone!=='boolean'||phone&&!phoneWallets.includes(provider))return 'unavailable';
 if(isProcessor(provider)&&!namedWallet)return 'unavailable';
 const wanted=providerKey(provider);
 let timer,changed=false;
 const navigating=(_event,details,_inPlace,main)=>{
  if((typeof details==='object'?details?.isMainFrame:main)!==false)changed=true;
 };
 try{
  if(!wc||wc.isDestroyed()||wc.isLoadingMainFrame?.())return 'unavailable';
  const url=wc.getURL(),page=new URL(url),top=wc.mainFrame;
  if(!top||page.protocol!=='https:'||page.username||page.password)return 'unavailable';
  wc.on?.('did-start-navigation',navigating);
  const deadline=Date.now()+1800;
  const limit=new Promise(resolve=>{timer=setTimeout(()=>resolve('unavailable'),1800);});
  async function inspect(phase,scan=phone){
   const origins=frameOrigins(top,provider);
   const params=[wanted,provider,defaults,page.origin,lease,deadline,...origins,scan,!scan&&reviewSubmits,phase];
   if(discover===true&&!scan&&reviewSubmits&&phoneWallets.includes(provider))params.push(true);
   const args=params.map(v=>JSON.stringify(v)).join(',');
   const code='('+probe.toString()+')('+args+')';
   const status=await Promise.race([wc.executeJavaScriptInIsolatedWorld(WORLD,[{code}],false),limit]);
   if(changed||wc.isDestroyed()||wc.mainFrame!==top||wc.getURL()!==url||wc.isLoadingMainFrame?.())return 'changed';
   if((status==='frame'||status==='frame-below')&&JSON.stringify(origins)!==JSON.stringify(frameOrigins(top,provider)))return 'changed';
   if(!results.has(status)||Date.now()>=deadline)return 'unavailable';
   if(['scan','scan-below'].includes(status)&&!scan)return 'unavailable';
   return status;
  }
  const lease=randomUUID();
  // A direct click request can arrive without a prior phone task. Prefer
  // a ready code over the button, even if both are still on the screen.
  if(preferScan===true&&reveal&&!phone&&phoneWallets.includes(provider)){
   const ready=await inspect('prepare',true);
   if(ready==='multiple')return 'scan-multiple';
   if(ready==='scan'||ready==='scan-below')return await inspect('reveal',true);
   if(ready==='changed'||Date.now()>=deadline)return 'changed';
  }
  const first=await inspect(reveal?'prepare':'probe');
  if(reveal&&['scan','scan-below','below','visible','frame','frame-below','review','review-below'].includes(first))return await inspect('reveal');
  return first;
 }catch{return changed?'changed':'unavailable';}
 finally{clearTimeout(timer);wc?.removeListener?.('did-start-navigation',navigating);}
}
// A checkout-shaped address alone cannot establish arrival. For generic
// navigation, return one boolean from the visible top-level page. No field
// values, child frames, labels or screenshots leave this isolated world.
function checkoutCue(){
 if(window!==top||document.readyState==='loading'||location.protocol!=='https:')return false;
 const cues=document.querySelectorAll('main h1,main h2,h1,[role=heading],button,[role=button]');
 for(const el of Array.from(cues).slice(0,160)){
  const r=el.getBoundingClientRect(),s=getComputedStyle(el);
  if(r.width<8||r.height<6||s.visibility!=='visible'||Number(s.opacity)<.1)continue;
  const x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
  if(!el.contains(document.elementFromPoint(x,y)))continue;
  const label=(el.innerText||'').trim().replace(/\s+/g,' ');
  if(el.matches('button,[role=button]')){
   if(/^(?:place order|pay now|confirm payment|submit payment|pay with .{1,35})$/i.test(label))return true;
  }else if(/^(?:(?:secure|your) )?(?:check ?out|payment(?: methods?| options| details)?|review (?:your )?order|order review|billing details)$/i.test(label))return true;
 }
 return false;
}
async function checkoutVisible(wc){
 let timer;
 try{
  if(!wc||wc.isDestroyed()||wc.isLoadingMainFrame?.())return false;
  const url=wc.getURL(),frame=wc.mainFrame;
  const found=await Promise.race([
   wc.executeJavaScriptInIsolatedWorld(WORLD,[{code:'('+checkoutCue.toString()+')()'}],false),
   new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1200)})]);
  return found===true&&!wc.isDestroyed()&&!wc.isLoadingMainFrame?.()&&wc.getURL()===url&&wc.mainFrame===frame;
 }catch{return false}finally{clearTimeout(timer)}
}
// Ordinary navigation only. Resolve the displayed checkout anchor itself,
// never a wallet button, form submission, payment URL or script callback.
function checkoutAnchor(){
 if(window!==top||document.readyState==='loading'||document.visibilityState!=='visible')return '';
 const matches=new Set();
 for(const link of Array.from(document.links).slice(0,400)){
  if(!link.matches('a[href]')||link.closest('form,[hidden],[inert],[onclick],[aria-hidden=true],[aria-disabled=true]')||
     link.matches('[download],[ping],[target]:not([target="_self"]),[role=button]'))continue;
  const name=(link.innerText||'').trim().replace(/\s+/g,' ');
  if(!/^(?:(?:go|continue|proceed) to )?(?:secure )?check ?out$/i.test(name))continue;
  if(link.hasAttribute('aria-label')&&link.getAttribute('aria-label').trim().toLowerCase()!==name.toLowerCase())return '';
  const r=link.getBoundingClientRect(),s=getComputedStyle(link);
  if(r.width<12||r.height<8||s.visibility!=='visible'||Number(s.opacity)<0.6||
     !link.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))continue;
  matches.add(link.href);
 }
 return matches.size===1?[...matches][0]:'';
}
async function cartDestination(wc,valid){
 let timer;
 try{
  const from=new URL(wc.getURL()),frame=wc.mainFrame;
  const current=()=>valid()&&wc.mainFrame===frame&&frame.url===from.href&&!wc.isLoadingMainFrame?.();
  if(!current()||from.protocol!=='https:'||from.port||from.username||from.password)return '';
  const read=()=>wc.executeJavaScriptInIsolatedWorld(WORLD,[{code:'('+checkoutAnchor.toString()+')()'}],false);
  const expires=new Promise(done=>{timer=setTimeout(()=>done(''),1200);});
  const href=await Promise.race([read(),expires]);
  if(!href||!current())return '';
  const u=new URL(href);
  if(u.origin!==from.origin||u.username||u.password||u.href!==u.origin+u.pathname||
     !/^[a-z/_-]+$/i.test(u.pathname)||require('./payment-handoff').currentPaymentContext(href)!=='checkout'||
     /(?:submit|authorize|charge|capture|pay|token|action|confirm|execute|order|complete|purchase|cancel|remove|delete|finish|redirect|approve|instant)/i.test(u.pathname))return '';
  return await Promise.race([read(),expires])===href&&current()?href:'';
 }catch{return '';}finally{clearTimeout(timer);}
}
module.exports={WORLD,locate,checkoutVisible,cartDestination,canFind,findable:phoneWallets,reviewProbe:probe};
