'use strict';
// A post-navigation request from the user, scoped to a single visible label.
// A matching button can still charge immediately. Only native review can arm it.
const {randomUUID}=require('node:crypto');
const {WORLD}=require('./wallet-locator');
const {phoneWallets,canonicalProvider,clickCommand}=require('./wallet-intent');
const busy=new WeakSet();
function allowed(label){
 return typeof label==='string'&&label.length<=44&&/^[a-z]+(?:[ -][a-z]+){0,4}(?: \$\d{1,6}(?:\.\d{1,2})?)?$/i.test(label)&&
  !/\b(?:different|another|other|instead|unless|without|never|avoid|skip|cancel|twice|repeat|press)\b/i.test(label)&&
  !/\b(?:approve|approval|accept|agree|authori[sz]e|allow|submit|order|pay|payment|purchase|buy|complete|finish|finali[sz]e|confirm|confirmation|send|charge|transfer|subscribe|recurring|monthly|annual|yearly|weekly|renew|sign|log|login|signin|authenticate|verify|password|passcode|pin|code|unlock|venmo|paypal|gpay|apple|google|card|it|that|this|any|all|and|then|or|not|if|click|tap|button|link|screen|again)\b/i.test(label);
}
function namedAction(text,active){
 if(typeof text!=='string'||text.length>220||/[\p{C}\p{Zl}\p{Zp}]/u.test(text))return null;
 const s=text.trim().replace(/ +/g,' ');
 // Keep the wallet qualifier even when the merchant shows a plain
 // same-named button. A missing branded control is not a match for it.
 const cmd=clickCommand(s);
 const pair=cmd&&/^(.+?)(?: button)? (?:with|via|using|for) (.+)$/i.exec(cmd.target);
 if(pair){
  const label=pair[1].replace(/^(["'])([^"']+)\1$/,'$2');
  if(!phoneWallets.includes(active)||canonicalProvider(pair[2])!==active||!allowed(label))return null;
  return {label,visual:cmd.visual,branded:true};
 }
 const m=/^i authori[sz]e you to (?:click|press|tap)(?: on)? (?:the )?(?:"([^"]+)"|'([^']+)'|(.+?)) button(?: on (?:the |this )?screen)?(?: once)?[.!]?$/i.exec(s);
 const label=m&&(m[1]||m[2]||m[3]);
 return allowed(label)?{label,visual:false,branded:false}:null;
}
const namedRequest=(text,active)=>namedAction(text,active)?.label||'';

// Nothing from a document, including field values, leaves this isolated world.
function inspect(step,url,lease,until,label,cents,press){
 const key=Symbol.for('aster.wallet.named'),old=globalThis[key],commit=step==='commit';
 if(step==='cancel'){if(old?.lease===lease)old.close();return 'blocked';}
 if(commit){
  if(!old||old.lease!==lease)return 'blocked';
  old.close();
  if(old.doc!==document||old.url!==url||!document.hasFocus())return 'blocked';
 }
 if(top!==window||location.href!==url||document.visibilityState!=='visible'||document.readyState==='loading'||Date.now()>=until)return 'blocked';
 const norm=s=>s.toLowerCase().replace(/\s+/g,' ').trim();
 const visible=e=>e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&!!e.getClientRects().length;
 const controls='button,[role="button" i],a';
 const nodes=document.querySelectorAll(controls);
 if(nodes.length>600)return 'blocked';
 const hits=[...nodes].filter(e=>e instanceof HTMLElement&&visible(e)&&
  (norm(e.innerText)===norm(label)||norm(e.getAttribute('aria-label')||'')===norm(label)));
 if(hits.length!==1)return 'blocked';
 const e=hits[0],form=e.form||e.closest('form');
 if(!e.matches('button,div[role="button" i],span[role="button" i]')||
    e.closest('[disabled],:disabled,[inert],[hidden],[aria-hidden=true i],[aria-disabled=true i],[aria-busy=true i],[contenteditable],a,label')||
    e.parentElement?.closest(controls)||e.matches('[formaction],[formtarget],[target],[download],[aria-labelledby],[type]:not([type=button i])')||
    e.querySelector(controls+',input,select,textarea,label,iframe,object,embed,img,svg,[title],[aria-label],[aria-labelledby],[contenteditable]')||
    norm(e.innerText)!==norm(label)||norm(e.textContent)!==norm(label)||['title','aria-label'].some(k=>e.hasAttribute(k)&&norm(e.getAttribute(k))!==norm(label))||
    form&&(e.type!=='button'||form.target||new URL(form.action).origin!==location.origin||
      form.querySelector('input:not([type=hidden i]),textarea,select,[contenteditable]')))return 'blocked';
 const r=e.getBoundingClientRect();
 if(r.width<10||r.height<10||r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight)return 'blocked';
 for(const x of [.2,.5,.8])for(const y of [.25,.5,.75])
  if(!e.contains(document.elementFromPoint(r.x+r.width*x,r.y+r.height*y)))return 'blocked';
 const binding=[e,form,form?.action,form?.method,e.id,e.type,e.getAttribute('role'),e.innerText,label,cents];
 // A visible disagreement vetoes a review. Matching text cannot verify server behavior.
 const quotes=document.querySelectorAll('h1,h2,h3,[role=heading],output,dt,th,p,strong,b,[class*=total i],div:not(:has(*)),span:not(:has(*))');
 if(quotes.length>600)return 'blocked';
 for(const node of [e,...quotes]){
  if(!visible(node))continue;
  let s=norm(node.innerText||'');
  if(/^(?:dt|th)$/.test(node.localName)&&node.nextElementSibling&&visible(node.nextElementSibling))s+=' '+norm(node.nextElementSibling.innerText);
  if(!/\b(?:total|amount|due|gift|donation|contribution|payment|usd)\b|[$€£]/.test(s))continue;
  if(/\b(?:recurring|monthly|weekly|yearly|annual|annually|every|per month|eur|gbp|cad|aud)\b|[€£]|\/(?:mo|month|yr|year)\b/.test(s))return 'blocked';
  for(const m of s.matchAll(/(?:\$|usd\s*)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*usd\b/g)){
   if(Math.round(Number((m[1]||m[2]).replaceAll(',',''))*100)!==cents)return 'blocked';
  }
  binding.push(node,s);
 }
 if(Date.now()>=until)return 'blocked';
 if(commit){
  if(binding.length!==old.binding.length||binding.some((x,i)=>x!==old.binding[i]))return 'blocked';
  press(e);
  return 'sent';
 }
 old?.close();
 const events=['input','change','click','submit'];
 const close=()=>{
  clearTimeout(timer);
  for(const event of events)document.removeEventListener(event,close,true);
  if(globalThis[key]?.lease===lease)delete globalThis[key];
 };
 const timer=setTimeout(close,until-Date.now());
 globalThis[key]={doc:document,url,lease,binding,close};
 for(const event of events)document.addEventListener(event,close,true);
 return 'ready';
}
function click(e){HTMLElement.prototype.click.call(e);}
async function named(wc,{label,cents,once,current,confirm,provider,host,arm}){
 const blocked={status:'blocked',message:'I could not verify the named button and terms on the same checkout. I sent no additional click.'};
 if(!wc||busy.has(wc)||!allowed(label)||!phoneWallets.includes(provider)||once!==true||!Number.isSafeInteger(cents)||cents<=0)return blocked;
 busy.add(wc);
 let attempted=false,sent=false,cleanup,cancel;
 try{
  const frame=wc.mainFrame,url=wc.getURL(),u=new URL(url),lease=randomUUID(),until=Date.now()+60000;
  const valid=()=>current()&&!wc.isDestroyed()&&!wc.isLoadingMainFrame?.()&&wc.mainFrame===frame&&
   frame.url===url&&wc.getURL()===url&&Date.now()<until;
  if(u.hostname!==host||u.protocol!=='https:'||u.username||u.password||u.port||!valid())return blocked;
  const run=async step=>{
   const commit=step==='commit';
   const args=[step,url,lease,commit?Math.min(until,Date.now()+1800):until,label,cents].map(x=>JSON.stringify(x)).join(',');
   const code='('+inspect.toString()+')('+args+','+(commit?click.toString():'null')+')';
   let timer;
   try{return await Promise.race([wc.executeJavaScriptInIsolatedWorld(WORLD,[{code}],commit),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Expired')),2200);})]);}
   finally{clearTimeout(timer);}
  };
  cancel=()=>{if(!wc.isDestroyed()&&wc.mainFrame===frame&&wc.getURL()===url)void run('cancel').catch(()=>{});};
  if(await run('prepare')!=='ready'||!valid())return blocked;
  if(await confirm({kind:'named',host,provider,label,cents})!==true)return {status:'cancelled',message:'Cancelled. I did not click the named button.'};
  if(!valid())return blocked;
  wc.focus();
  for(let i=0;i<6&&valid()&&!wc.isFocused();i++)await new Promise(done=>setTimeout(done,30));
  if(!valid()||!wc.isFocused())return blocked;
  cleanup=arm?.(wc,valid);
  if(!valid()||!wc.isFocused())return blocked;
  attempted=true;
  const result=await run('commit');
  if(result==='blocked')return blocked;
  if(result==='sent'){sent=true;return {status:'sent'};}
 }catch{if(!attempted)return blocked;}
 finally{
  busy.delete(wc);
  try{cleanup?.(sent);}catch{}
  if(!attempted)try{cancel?.();}catch{}
 }
 return {status:'unknown',message:'I lost contact during the action. Check the wallet before continuing. I will not repeat it.'};
}
module.exports={namedRequest,namedAction,named};
