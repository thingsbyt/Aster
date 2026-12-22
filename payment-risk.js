'use strict';

// Serialized with the DOM inspections. Both findings require human takeover.
// An empty result is not a grant. The host still enforces document and site policy.
// Never read account data, form contents, provider frame bodies or query strings.
function financialAction(el,label='',raw=el,setup=false){
 const attr=(node,key)=>node?.getAttribute?.(key)||'';
 const normalize=s=>String(s||'').normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/gu,'')
   .replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/[-_:./\s]+/g,' ').trim();
 const tag=String(el.tagName||'').toLowerCase(),type=String(el.type||attr(el,'type')).toLowerCase();
 const nativeChoice=tag==='input'&&/^(?:radio|checkbox)$/.test(type);
 const visible=tag==='input'&&/^(?:button|submit|reset)$/.test(type)?el.value:tag==='form'?'':el.innerText;
 const refs=attr(el,'aria-labelledby').trim().split(/\s+/).slice(0,16).map(id=>id?(el.ownerDocument||globalThis.document)?.getElementById?.(id)?.innerText:'').join(' ');
 const text=normalize([label,visible,refs,...Array.from(el.labels||[],n=>n.innerText),attr(el,'aria-label'),attr(el,'title'),attr(raw,'alt'),attr(raw,'aria-label')].join(' '));
 const marker=n=>[n?.localName,n?.id,attr(n,'name'),attr(n,'class'),attr(n,'data-action'),attr(n,'data-testid'),
   attr(n,'data-test'),attr(n,'data-qa'),attr(n,'aria-controls'),attr(n,'popovertarget')].join(' ');
 const meta=normalize(marker(el)+' '+(raw===el?'':marker(raw)));
 const marked=n=>['data-wallet','data-payment-method','data-payment-type','data-payment-provider','data-funding-source','data-express-checkout']
   .some(k=>n?.hasAttribute?.(k));
 const form=el.form||el.closest?.('form');
 const path=s=>{try{return s?new URL(s,globalThis.location?.href).pathname:'';}catch{return '';}};
 const submits=!!form&&(type==='submit'||tag==='button'&&!type);
 const endpoint=normalize(path(attr(el,'formaction')||(submits?attr(form,'action'):'')||attr(el,'href')||(tag==='form'?attr(el,'action'):'')));
 // Preserve existing wallet aliases for protective review only. New brands use
 // semantic controls, payment metadata and surrounding transaction context.
 const financial=/\b(?:pay|payment|payments|wallet|funding source|express checkout|checkout|check out|billing|donate|donation|purchase|credit card|debit card|credit debit|debit credit|paypal|venmo|stripe|[a-z0-9]+pay)\b/;
 const context=financial.test(normalize(marker(form)+' '+path(attr(form,'action'))+' '+path(globalThis.location?.href)));
 const choice=nativeChoice||(!submits&&/^(?:radio|checkbox|option|switch)$/.test(attr(el,'role')));
 const commit=/\b(?:(?:place|confirm|authorize|authorise|approve|commit|submit|complete|send|finalize|finalise|process|capture|execute)\s+(?:(?:your|my|the|this|a|one time|recurring|and)\s+){0,3}(?:order|purchase|payment|donation|transfer|money|charge|subscription|pay)|(?:buy|pay|donate|subscribe|order|purchase|checkout)\s+now|(?:confirm|agree|accept|order|subscribe|review)\s+(?:&|and)\s+pay|(?:one click|instant)\s+(?:buy|purchase|pay|checkout)|charge\s+(?:my|the|card|now|account))\b/u;
 const direct=/^(?:pay|purchase|send money|place order|pay in full)[.! ]*$/;
 const money=/\b(?:pay|charge|send|donate|buy)\s*(?:\p{Sc}\s*\d|\d+(?:[.,]\d+)?\s*(?:\p{Sc}|[a-z]{3}\b))/u;
 if(commit.test(text)||commit.test(meta)||commit.test(endpoint)||money.test(text)||
    direct.test(normalize(visible))||direct.test(normalize(attr(el,'aria-label')))||direct.test(normalize(label))||direct.test(normalize(refs))||
    (context||submits)&&!choice&&/^(?:buy|donate)$/.test(normalize(visible||label))||
    context&&!choice&&/^(?:approve|authorize|authorise|confirm|submit|complete|finish|finalize|finalise)$/.test(normalize(visible||label)))return 'commit';
 // Native choices and ARIA roles can have scripted handlers too. Examine
 // their own payment signals even when they will not submit a form.
 for(let n=el.parentElement,i=0;n&&n!==form&&i<5;n=n.parentElement,i++)if(marked(n))return 'review';
 // A public, optional fee checkbox can be prepared without executing any
 // merchant handler. Only the guarded control reader requests this distinction.
 // Wallet markers, compound actions and sensitive fields remain ineligible.
 if(setup&&nativeChoice&&type==='checkbox'&&!marked(el)&&!marked(raw)&&!endpoint&&
    !financial.test(meta)&&!financial.test(text.replace(/\bdonation\b/g,''))&&
    !/\b(?:agree|terms|accept|charge|pay|subscribe|subscription|monthly|recurring|annual|submit|order|consent|debit|renew|send|authorize|confirm|approve|billing|membership|commit)\b/.test(text+' '+meta)&&
    /\b(?:add|cover|include|absorb|offset)\b.{0,92}\b(?:fees?|(?:processing|transaction) (?:charges?|costs?))\b/.test(normalize(label)))
   return 'fee';
 // On a host-bound numeric edit, "donation amount" describes the value.
 // Keep all other payment signals, endpoints and commit checks intact.
 const amountField=setup==='amount'&&el===raw&&tag==='input'&&/^(?:number|text)$/.test(type)&&
   !endpoint&&!['role','data-action','aria-haspopup','aria-controls','popovertarget','onclick','formaction'].some(k=>el.hasAttribute?.(k));
 const review=s=>financial.test(amountField?s.replace(/\bdonation amount\b/g,'amount'):s);
 if(marked(el)||marked(raw)||/^(?:buy|donate)$/.test(normalize(visible||label))||review(text)||review(meta)||financial.test(endpoint)||
    context&&!choice&&(submits||attr(el,'aria-haspopup')==='dialog'||!!attr(el,'popovertarget')||
    /^(?:continue|open|proceed|use|express|launch)\s+(?:to|via|using|with)\b/.test(text)))return 'review';
 return '';
}
module.exports={financialAction};
