'use strict';

// Run-local only. A tool failure retires a method, not the assignment.
// No tool invocation, selector, authority, raw page text or model state is saved here.
const readable=new Set(['read_page','read_article','open_site','open_tab','open_collected_source','click_link','click_control','fill_field','select_option','scroll_page','audit_page']);
const gaveUp=/\b(?:unable to|could(?:n't| not)|can(?:not|'t)|failed to|haven't been able to|stuck|no further action|shall I (?:continue|try)|would you like me to (?:continue|try))\b/i;
const handoff=/\b(?:captcha|human verification|security check|permission denied|access denied|sign[ -]?in required|log[ -]?in required|need (?:your )?(?:approval|permission|credentials)|user declined|two.factor|one.time code)\b/i;
const pickup=/\b(?:pick\s*(?:it |them )?up|in.store pickup|local stock)\b/i;
const stockSignal=/\b(?:[1-9]\d* (?:units? )?(?:in stock|available)|in stock|(?:ready|available) (?:today|now|for (?:in.store )?pick\s*up|within \d+)|pick\s*up (?:today|now|within \d+)|ready (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w* \d+)\b/i;
const negative=/\b(?:out of stock|unavailable|not (?:currently )?(?:available|in stock)|0 in stock|sold out|shipping only|no pickup)\b/i;
const cartAdd=/\b(?:add|put|place)\b[^.!?\n]{0,95}\b(?:in|into|to) (?:(?:my|the|a|your) )?(?:shopping )?(?:cart|bag|basket)\b/i;
const addButton=/^add (?:item )?to (?:my |the )?(?:cart|bag|basket)\b/i;
const summaryWords=/\b(?:(?:your|my|shopping) (?:cart|bag|basket)|(?:cart|bag|basket|order) (?:summary|items?|subtotal|details)|subtotal)\b/i;
const askFirst=/\b(?:stop (?:after|when|if|before)|ask (?:me )?(?:first|before)|wait for (?:me|my)|do not (?:continue|retry)|no retries|only (?:one|1) attempt)\b/i;

// A cart is shared state. This test only removes implicit permission.
// It never turns a user request, item count or page contents into authorization.
function cartSurface(page){
 if(!page?.url)return false;
 try{
  const u=new URL(page.url);
  if(!/^https?:$/.test(u.protocol))return false;
  return /\/(?:cart|shopping-?cart|bag|basket)(?:[/.]|$)/i.test(u.pathname)||
   summaryWords.test(String(page.title||''))||
   /^(?:(?:my|your|shopping) (?:cart|basket|bag)|(?:cart|basket|bag) (?:summary|details)|order summary)\b/im.test(String(page.text||'').slice(0,50000));
 }catch{return false;}
}

class BrowserPursuit {
 constructor(input=''){
  this.attempted=new Set();
  this.allowed=!askFirst.test(input);
  // Check the existing action signal at each sentence boundary, including
  // follow-ups with a preamble. This signal never confers permission.
  this.specificAction=/(?:^|[.!?]\s+|\n)\s*(?:click|press|set|select|choose|toggle|submit|change)\b/i.test(input)&&!/\b(?:find|research|compare|investigate|look up)\b/i.test(input);
  this.pickup=pickup.test(input)&&/\b(?:store|location|buy|find|availability|available|stock|shop)\b/i.test(input);
  this.immediate=this.pickup&&/\b(?:right now|immediately|immediate pickup|this minute|asap)\b/i.test(input);
  const city=/\b(?:at|in|from|near)\s+(?:(?:their|the|my|our)\s+)?([a-z][a-z.'-]*(?:\s+[a-z][a-z.'-]*){0,2})\s+(?:location|store)\b/i.exec(input);
  this.branch=this.pickup&&city?city[1].toLowerCase():'';
  this.observed=false;this.evidence=false;this.failure=false;this.hold=false;
  this.readyNow=false;this.reviewed=false;this.stockCount=null;
  this.waitingForAction=false;
  this.product='';
  this.cart=cartAdd.test(input)&&!/\b(?:do not|don't|never|without|before|avoid|no need to|not to|how to|how do I)\b[^.!?\n]{0,40}\b(?:add|put|place)\b/i.test(input);
  this.inspectCart=this.cart&&/\b(?:inspect|verify|check (?:the |my )?(?:cart|bag|basket)|review|ready|check ?out|confirm|tell me|summary)\b/i.test(input);
  this.cartSent=false;this.cartRead=false;this.cartOrigin='';this.addPage='';
 }
 dispatched(url,label){
  if(!this.cart||!addButton.test(String(label||'').trim()))return;
  try{
   const u=new URL(url);
   this.cartSent=true;this.cartRead=false;this.addPage=u.origin+u.pathname+u.search;this.cartOrigin=u.origin;
  }catch{}
 }
 repeatedAdd(name,args,url){
  if(!this.cartSent||name!=='click_control'||!addButton.test(String(args?.expected_label||'').trim()))return false;
  try{const u=new URL(url);return u.origin+u.pathname+u.search===this.addPage;}catch{return false;}
 }
 hint(){
  const cart=this.cart?' For a requested addition, preserve existing contents. After sending Add once, read the current dialog, then check the cart itself. Confirm the exact product, quantity, price and requested store. Keep existing items unchanged. A pre-existing quantity does not tell you which units belong to this task. Saving an entire line for later changes the order. If the requested item is already there, ask the user how to handle it before making changes. Never infer success from a badge or offer, repeat an uncertain addition, or select an optional plan. If checkout was explicitly requested, verify what is in the cart first. If other items would be included, ask before continuing and leave them unchanged. Respect any requested stopping point. Never authorize payment. A blocked embedded provider is not evidence that this payment method was selected or requested.':'';
  return (this.pickup?'For store pickup, open the exact product and check its pickup or other-stores list before changing preferences. Match the requested store and the stock count in the SAME row. Check whether counts precede or follow each store. Never use a default store, shipping or another row. Check price, ratings and kit contents. Report only observed details for the matching product. Never recommend leaving now on a same-day estimate. If exact readiness is unconfirmed, explicitly say so.':'')+cart;
 }
 observe(name,result,ok){
  if(/^(?:Action failed:\s*)?(?:The user (?:declined|did not approve)|(?:Permission|Access) denied|Human verification required)/i.test(String(result).trim()))this.hold=true;
  if(!ok)this.failure=true;
  this.waitingForAction=false;
  if(!readable.has(name))return;
  let page;try{page=typeof result==='string'?JSON.parse(result):result;}catch{return;}
  if(page?.access_denied)this.hold=true;
  if(!ok||!page||page.error||page.failure||page.readable===false||page.access_denied||!/^https?:\/\//i.test(page.url))return;
  this.observed=true;
  const body=String(page.text||'').slice(0,50000).toLowerCase();
  let u;try{u=new URL(page.url);}catch{return;}
  const onCart=cartSurface(page);
  if(this.inspectCart&&(!this.cartOrigin||this.cartOrigin===u.origin)){
   // A banner can belong to an earlier run. Only a host dispatch counts.
   if(onCart){
    // Necessary conditions for review only. A cart counter, toast or
    // upsell alone cannot establish the item, quantity or price.
    this.cartRead=this.cartSent&&/\b(?:qty\.?|quantity|count)\s*[:x-]?\s*[1-9]\d*\b/i.test(body)&&
     /(?:[$£€]\s*\d|\b(?:USD|EUR|GBP) \d)/i.test(body)&&!/\b(?:cart is empty|no items in your cart)\b/i.test(body);
   }
  }
  if(!this.pickup||onCart)return;
  // Necessary signals only. Never promote text to a verified receipt. Never
  // join location, inventory and product from different pages or search results.
  if(/\/(?:search|s)(?:[/?#]|$)|[?&](?:q|query|search)=/i.test(page.url))return;
  if(!this.branch)return;
  const key=u.origin+u.pathname+u.search;
  if(this.product!==key){
   this.product=key;this.evidence=false;this.readyNow=false;this.stockCount=null;
  }
  // A count must belong to the requested row. Flattened multi-store text is
  // ambiguous. Never choose a quantity just because it is the nearest number.
  const rows=body.split(/\n+/).map(r=>r.trim()).filter(Boolean);
  const counts=s=>[...s.matchAll(/\b(\d+)\s+(?:units?\s+)?in stock\b/gi)];
  const hasBranch=s=>s.includes(this.branch)&&new RegExp('(?:^|[^a-z])'+this.branch.replace(/\./g,'\\.')+'(?:$|[^a-z])').test(s);
  if(rows.some(r=>hasBranch(r)&&negative.test(r))){
   this.evidence=false;this.readyNow=false;this.stockCount=null;return;
  }
  const candidates=rows.filter(r=>hasBranch(r)&&stockSignal.test(r));
  if(Array.isArray(page.stockRows)){
   const normalized=body.replace(/\s+/g,' ');
   for(const row of page.stockRows.slice(0,12)){
    if(typeof row==='string'&&row.length<=600&&normalized.includes(row.toLowerCase())&&
       hasBranch(row.toLowerCase())&&stockSignal.test(row))candidates.push(row);
   }
  }
  if(!candidates.length&&hasBranch(body)&&counts(body).length<=1&&!negative.test(body)){
   const pos=body.indexOf(this.branch);
   const near=body.slice(Math.max(0,pos-95),pos+this.branch.length+95);
   if(stockSignal.test(near)&&!/\b(?:other stores|other locations|nearby stores|shipping|delivery|miles away)\b/i.test(near))candidates.push(near);
  }
  for(const row of candidates){
   const numbers=counts(row);
   if(negative.test(row)||numbers.length>1||/\b(?:shipping|delivery) (?:only|available|today)\b/i.test(row))continue;
   this.evidence=true;
   this.stockCount=numbers[0]?.[1]||null;
   this.readyNow=/\b(?:ready (?:right )?now|available for (?:immediate|instant) pickup|(?:pick\s*up|ready for pickup) (?:right )?now)\b/i.test(row);
   break;
  }
 }
 // Correct an unsupported promise even if the model declares the task finished.
 checkTiming(answer){
  if(!this.pickup||this.readyNow)return false;
  const cleaned=answer.replace(/[*_`]/g,'');
  return cleaned.split(/[\n.!?]/).some(s=>
    /\b(?:(?:head|go|leave|drive|come)\b.{0,85}\b(?:now|immediately)|(?:can|may|ready to|able to|go) pick (?:it |them |this )?up.{0,50}?(?:now|immediately)|(?:ready|pick\s*up|available for pickup)(?: for pickup| is|:)?\s+(?:right )?(?:now|immediately)|immediate pick\s*up)\b/i.test(s)
    &&!/\b(?:not|no|never|cannot|can't|unable|unconfirmed|unknown|unverified|isn't|couldn't|whether|doesn't|no guarantee|confirm first|before assuming|check if)\b/i.test(s));
 }
 qualify(answer){
  if(!this.immediate||!this.evidence||this.readyNow||
    /(?:immediate|right now|exact (?:pickup )?time|ready now).{0,65}(?:uncertain|unconfirmed|unknown|not |isn't|unverified)|(?:unknown|unconfirmed|cannot|not |doesn't|can't).{0,65}(?:immediate|right now|exact (?:pickup )?time|ready now)/i.test(answer))return answer;
  return answer+'\n\nThe store listing did not confirm immediate pickup.';
 }
 conflict(answer){
  if(this.checkTiming(answer))return 'The site did not establish immediate pickup. Keep the supported facts and state the exact pickup window. Explicitly say immediate readiness is unconfirmed.';
  if(this.stockCount){
   for(const line of answer.replace(/[*_]/g,'').split(/\n/)){
    if(!line.toLowerCase().includes(this.branch)&&!/^\s*[- ]*stock:/i.test(line))continue;
    const m=[...line.matchAll(/\b(\d+)\s+(?:units?\s+)?in stock\b/gi)];
    if(m.length===1&&m[0][1]!==this.stockCount)return 'The quantity conflicts with the requested store row. Recheck the count, omit other stores and report only observed stock.';
   }
  }
  return '';
 }
 gap(answer){
  if(this.inspectCart&&!this.cartRead&&(this.observed||this.cartSent)&&!handoff.test(answer))return 'cart';
  if(this.pickup&&this.branch&&this.observed&&!this.evidence)return 'store';
  if(!this.evidence&&(this.failure||this.attempted.size||this.pickup)&&gaveUp.test(answer)&&!handoff.test(answer))return 'unfinished';
  return '';
 }
 reassess(){
  // Repeating the same instruction without a new browser action adds
  // neither a new method nor any evidence. observe() reopens this gate.
  if(!this.allowed||this.hold||this.waitingForAction||this.attempted.size>=3)return '';
  this.attempted.add(this.attempted.size);
  this.waitingForAction=true;
  return 'There is a gap between the requested outcome and the observations. Reassess the evidence and choose a safe way forward within the original permissions. Never repeat an input that may already have been sent. Report any unresolved gap honestly.';
 }
 next(reason){
  if(!this.allowed||this.hold||this.attempted.size>=3)return '';
  if(reason==='cart'||(this.cartSent&&this.inspectCart&&!this.cartRead)){
   if(this.attempted.has('cart'))return '';
   this.attempted.add('cart');this.waitingForAction=true;
   return 'Director: Cart review is still missing. '+(this.cartSent?'An addition may already have occurred. Do not add again. ':'')+
    'Read the active dialog. Use a visible View Cart or cart link and inspect item rows, quantity, price and pickup. Skip optional plans only via a clearly labeled decline. Do not change existing items, start checkout or claim an unobserved result.';
  }
  const methods={
   inspect:'Read the current page with a focused label query. Inspect the active dialog and its links. Prefer an exact named control to estimating image coordinates. Never reuse old indices or repeat an input whose outcome is unknown.',
   alternate:'Use a different allowed path now. Follow a relevant link from current results to the detail page, or use an on-site search. Avoid the failing control and do not change preferences unnecessarily.',
   independent:'Finish independent parts of the request. Try a different permitted source, detail view, or candidate within the original site constraints. Do not repeat the failed route. If no authorized path remains, report the evidence and the specific remaining blocker.'
  };
  const order=['cycle','repeat','failure','store'].includes(reason)?['alternate','independent']:['inspect','alternate','independent'];
  const method=order.find(k=>!this.attempted.has(k));
  if(!method)return '';
  this.attempted.add(method);
  this.waitingForAction=true;
  return 'Director: The original task is still open. '+methods[method]+' '+this.hint()+' Preserve verified results. Respect all user limits, permissions and human checks. Never infer success from an attempted action.';
 }
}
module.exports={BrowserPursuit,cartSurface};
