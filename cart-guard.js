'use strict';
// Run-local brake only. Use the already filtered top-page snapshots and
// user's directions. Never navigate, approve input or read a form here.
const {cartSurface}=require('./browser-pursuit');
const adjust=require('./cart-adjustment');
const inputs=new Set(['click_control','click_link','fill_field','type_field','select_option','visual_pointer']);
const pages=new Set(['open_site','open_tab','switch_tab','read_page','click_link','click_control','fill_field','select_option','go_back','scroll_page']);
const add=/^(?:add|put|place)\b.{0,65}\b(?:to|in|into) (?:my |the )?(?:shopping )?(?:cart|bag|basket)\b/i;
const intent=/\b(?:add|put|place)\b[^.!?\n]{0,105}\b(?:cart|bag|basket)\b/i;
const checkout=/\b(?:check[\s-]?out|order review|review (?:my |your )?order)\b/i;
const cartChange=/^(?:delete|remove|move to|save for later)\b/i;
const quantity=/\b(?:quantity|qty|decrement|increment)\b|^(?:[+\-\u2212]|increase|decrease|minus|plus)$/i;
const editQuantity=/\b(?:decrease|increase|decrement|increment|reduce|update|set|change)\b[^.!?\n]{0,50}\b(?:quantity|qty)\b/i;
const editLine=/\b(?:remove|delete|save\s+.{0,40}for later)\b/i;
const singularExtra=/\b(?:add|put|place)\s+(?:another|one (?:extra|more|additional)|1 (?:extra|more|additional))\b/i;
const negation=/\b(?:don't|do not|never|without|avoid|not to|stop|cancel)\b/i;
const includeAll=/\b(?:include|check ?out|buy|purchase)\b.{0,36}\b(?:all|both|everything|entire cart)\b/i;
const checkCart='The cart already shows items. Open its visible cart link and check the item rows, quantities and product identities before adding. No addition was sent. Leave existing lines unchanged.';
const possibleDuplicate='This item may already be in the cart. I held the addition. Check the existing product and quantity in the cart. Leave the item there unless the user explicitly wants another.';
const unchecked='I could not distinguish the selected item from the existing cart contents. No addition was sent. Review the cart rows and compare the product identifiers before continuing.';
const uncertain='An addition may already have been sent. Check the cart before considering any further changes. I did not repeat it.';
const ambiguous='The quantity control does not identify a single direction and item. I did not change the quantity. Check the public cart row for a labeled minus or plus button.';
const preserve='I held a change to an existing cart item. Check the item and quantity before continuing. Adding a product does not authorize changing an existing line.';
const extras='The cart may include extra items or an unexpected quantity. Check all items, quantities and the total before continuing to checkout. I did not start checkout.';
const norm=v=>String(v||'').trim().replace(/\s+/g,' ').toLowerCase();
const list=x=>Array.isArray(x)?x:[];
function loc(url){
 try{
  const u=new URL(url);
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return null;
  return {origin:u.origin,path:u.pathname,href:u.href};
 }catch{return null;}
}
function badge(page){
 const labels=[...list(page.controls),...list(page.links)].map(a=>norm(a?.text||a));
 const body=norm(String(page.text||'').slice(0,3000));
 for(const label of [...labels,body]){
  const hit=/(?:^|\s)(?:\d+\s*)?(?:shopping )?(?:cart|bag|basket)(?:\s*(?:with|has|contains))?\s*[:([]?\s*([1-9]\d{0,3})\s*(?:items?\b|[)\]]|$)|(?:^|\s)([1-9]\d{0,3})\s*(?:items?\s+in\s+(?:(?:your|my|the)\s+)?(?:shopping )?)?(?:cart|basket|bag)\b/i.exec(label);
  if(hit)return Number(hit[1]||hit[2]);
 }
 return 0;
}
function identifiers(value){
 const keys=new Map();
 for(const m of String(value||'').matchAll(/\b(sku|model|item|product)\s*(?:(?:id|number|no\.?)\s*)?[:#]?\s*([a-z0-9][a-z0-9._-]{2,45})\b/gi)){
  if(!/\d/.test(m[2]))continue;
  const kind=m[1].toLowerCase();
  if(!keys.has(kind))keys.set(kind,new Set());
  keys.get(kind).add(norm(m[2]));
 }
 return keys;
}
function identity(page,url){
 const text=String(page.text||'').split(/\b(?:you may also like|recommended for you|related products)\b/i)[0];
 const title=norm(page.title).split(/\s+[|\u2013\u2014]\s+/)[0];
 return {keys:identifiers(title+' '+text.slice(0,1400)),path:url.path,title};
}
function requested(asked){
 const counts={one:1,two:2,three:3,four:4,five:5};
 for(const text of [...asked].reverse()){
  const hit=/\b(?:add|i want|quantity(?: of| to)?|put|order)\s+(one|two|three|four|five|[1-9]\d?)\b(?![.]\d|[- ](?:volt|inch|pack|oz|pound|lb|mm|cm|kg)\b)/i.exec(text);
  if(hit&&!negation.test(text))return counts[hit[1].toLowerCase()]||Number(hit[1]);
 }
 return 1;
}
function basket(page,count){
 const text=String(page.text||'').split(/\b(?:you may also like|recommended for you|saved for later|related products)\b/i)[0];
 const full=!page.offset&&!page.nextOffset&&!page.truncated&&(!page.total||page.total<=String(page.text||'').length);
 const qty=[...text.matchAll(/\b(?:qty|quantity)\s*[:x]?\s*([1-9]\d{0,3})\b/gi)].map(m=>Number(m[1]));
 const links=list(page.links).map(a=>loc(a?.url||a?.href)).filter(Boolean).filter(a=>a.origin===loc(page.url).origin);
 const complete=full&&count>0&&qty.reduce((a,b)=>a+b,0)===count&&/(?:[$\u20ac\u00a3]\s*\d|subtotal)/i.test(text);
 const row=adjust.snapshot(page,count);
 const keys=identifiers(text);
 if(row)for(const [k,v] of Object.entries(row.keys))keys.set(k,new Set([v]));
 return {row,keys,paths:new Set(links.map(a=>a.path)),summary:norm(text).slice(0,24000),
   complete:complete||!!row,count:row?.qty||count,lines:row?1:qty.length};
}
function compare(product,review){
 if(!product||!review)return 'unknown';
 let distinct=false;
 for(const [kind,ids] of product.keys){
  const seen=review.keys.get(kind);
  if(!seen)continue;
  if([...ids].some(v=>seen.has(v)))return 'same';
  if(ids.size===1&&seen.size===review.lines&&review.complete)distinct=true;
 }
 if(product.path!=='/'&&review.paths.has(product.path)||product.title.length>=12&&review.summary.includes(product.title))return 'same';
 return distinct?'different':'unknown';
}
class CartGuard{
 constructor(input=''){
  this.input=String(input);this.sites=new Map();
 }
 state(url){
  if(!this.sites.has(url.origin))this.sites.set(url.origin,{count:0,last:null,product:null,review:null,held:'',sent:null});
  return this.sites.get(url.origin);
 }
 hint(){
  return intent.test(this.input)?'When the cart shows existing items, inspect the actual basket before Add. Compare product identifiers and quantities. Do not add an existing item again or guess which quantity button is minus. Ask before including extra items in checkout.':'';
 }
 observe(name,raw,ok,address){
  if(!ok||!pages.has(name))return;
  let page;try{page=typeof raw==='string'?JSON.parse(raw):raw;}catch{return;}
  const url=loc(page?.url);
  if(!url||page.readable===false||page.error||page.failure||page.access_denied||page.verification_required||address&&loc(address)?.href!==url.href)return;
  const s=this.state(url),onCart=cartSurface(page);
  const count=badge(page);
  if(count&&count!==s.count){s.count=count;s.review=null;}
  const controls=list(page.controls);
  const references=rows=>list(rows).map(a=>({number:a?.number,text:norm(a?.text||a?.label).slice(0,160)}));
  s.last={href:url.href,onCart,controls:references(controls),links:references(page.links),fields:references(page.fields),selects:references(page.selects)};
  if(onCart){
   if(page.control_scope&&page.control_scope.kind!=='page'||page.offset)return;
   if(!count&&/\b(?:cart|bag|basket) is (?:currently )?empty\b/i.test(page.text)){
    s.count=0;s.review=null;s.held='';
   }else{
    const quantity=String(page.text||'').match(/\b(?:qty|quantity)\s*[:x]?\s*([1-9]\d{0,3})\b/i);
    if(!s.count&&quantity)s.count=Number(quantity[1]);
    s.review=basket(page,count);
    if(!count&&!s.review.row&&s.count)s.review=basket(page,s.count);
    if(s.review.row)s.count=s.review.row.qty;
    if(s.corrected&&(!s.review.row||s.review.row.qty!==s.target||!adjust.same(s.corrected,s.review.row.keys)))s.corrected=null;
    if(s.held===checkCart||s.held===unchecked){
     const relation=compare(s.product,s.review);
     s.held=relation==='same'?possibleDuplicate:relation==='different'?'':unchecked;
    }
   }
  }else if(controls.some(c=>add.test(norm(c?.text)))){
   s.product=identity(page,url);
  }
 }
 dispatched(address,label){
  const url=loc(address);if(!url||!add.test(norm(label)))return;
  const s=this.state(url);
  s.sent=s.product?.path===url.path?s.product:{path:url.path,keys:new Map(),title:''};
  s.hadItems=!!s.count;s.review=null;s.held='';
 }
 caution(address){return this.sites.get(loc(address)?.origin)?.held||'';}
 inspectingBasket(address,directions){
  const s=this.sites.get(loc(address)?.origin);
  return !!s&&(cartSurface({url:address})||s.last?.href===address&&s.last.onCart)&&this.needsReview(address,directions);
 }
 needsReview(address,directions=[]){
  const s=this.sites.get(loc(address)?.origin);
  const asked=[this.input,...directions];
  if(!s||!asked.some(v=>intent.test(v)))return false;
  if(s.corrected&&s.review?.row&&s.review.row.qty===s.target&&s.count===s.target&&adjust.same(s.corrected,s.review.row.keys))return false;
  const last=asked.findLast(v=>includeAll.test(v)||negation.test(v));
  if(last&&includeAll.test(last)&&!negation.test(last))return false;
  if(!s.held&&!s.hadItems&&(!s.count||s.sent&&s.count===1&&requested(asked)===1))return false;
  const verified=s.review?.complete&&s.review.lines===1&&s.review.count===requested(asked)&&compare(s.sent||s.product,s.review)==='same';
  return !verified;
 }
 answer(text,address,tab){
  const s=this.sites.get(loc(address)?.origin);
  if(!s?.last?.onCart||s.last.href!==address||!s.review||!intent.test(this.input)||!tab)return null;
  if(/^(?:stop|cancel)(?: here)?(?:,? (?:do not|don't) (?:check ?out|continue))?[.!]?$/i.test(text.trim()))return {stop:true};
  const change=adjust.choice(text);
  if(!change||s.locked)return null;
  s.locked=true;
  const plan=new adjust.Adjustment(address,tab,s.review,change);
  if(s.review.row&&s.review.row.qty>2||s.review.count>2||s.review.lines>1)plan.keys=null;
  return plan;
 }
 progress(step,name,raw,ok,address,tab){
  const s=this.sites.get(loc(address)?.origin);
  if(!s||!step.current(address,tab))return step.fail();
  let fresh=false;
  try{
   const p=JSON.parse(raw);
   fresh=p.url===address&&p.readable!==false&&!p.offset&&!p.error&&!p.failure&&!p.verification_required&&!p.access_denied&&
    (!p.control_scope||p.control_scope.kind==='page')&&cartSurface(p);
  }catch{}
  const warning=step.receive(name,raw,ok&&fresh,s.review);
  if(warning)s.held=warning;
  if(!warning&&step.phase==='done'){s.corrected=step.keys;s.target=step.target;s.held='';}
  return warning;
 }
 before(name,args,address,directions=[],step=null){
  if(!inputs.has(name))return '';
  const url=loc(address);if(!url)return '';
  const s=this.state(url),seen=s.last?.href===url.href?s.last:null;
  const asked=[this.input,...directions],shopping=asked.some(v=>intent.test(v)),onCart=seen?.onCart||cartSurface({url:address});
  const hold=reason=>s.held=reason;
  if(name==='visual_pointer'){
   if(!['move','scroll'].includes(args.action)&&(onCart&&shopping||s.held||s.count&&seen?.controls.some(c=>add.test(norm(c?.text)))&&shopping))
    return hold('Use a named control for cart operations. I did not send a pointer click. Check the public cart rows before continuing.');
   return '';
  }
  const rows=name==='click_link'?seen?.links:name==='select_option'?seen?.selects:name==='click_control'?seen?.controls:seen?.fields;
  const row=rows?.find(c=>c?.number===args.number);
  const label=norm(row?.text||row?.label||args.expected_label);
  const twoDirections=/\b(?:increment|increase|plus)\b/.test(label)&&/\b(?:decrement|decrease|minus)\b/.test(label);
  if(twoDirections&&(onCart||shopping&&!!s.count))return hold(ambiguous);
  if(add.test(label)||add.test(norm(args.expected_label))){
   if(s.sent?.path===url.path)return hold(uncertain);
   if(!s.count&&!s.sent)return '';
   if(!s.review)return hold(s.sent?uncertain:checkCart);
   const p=s.product?.path===url.path?s.product:null;
   const result=compare(p,s.review);
   const request=asked.findLast(v=>intent.test(v)||singularExtra.test(v)||negation.test(v))||'';
   if(result==='same'&&(s.sent||!singularExtra.test(request)||negation.test(request)))return hold(possibleDuplicate);
   if(result==='unknown')return hold(unchecked);
   s.held='';return '';
  }
  if(checkout.test(label)&&(onCart||s.count||s.sent)){
   if(this.needsReview(address,directions))return hold(extras);
   if(s.held===extras)s.held='';
  }
  if(!onCart)return '';
  const edit=pattern=>{
   const last=asked.findLast(v=>pattern.test(v)||negation.test(v));
   return last&&pattern.test(last)&&!negation.test(last);
  };
  if(s.locked&&(quantity.test(label)||cartChange.test(label)||quantity.test(norm(args.expected_label))||cartChange.test(norm(args.expected_label)))){
   if(step&&!step.attempted&&step.address===address&&step.accepts(name,args)&&s.review?.row?.qty===2&&
     adjust.same(step.keys,s.review.row.keys)&&label===norm(step.button.expected_label))return '';
   return hold('I will not repeat a quantity change or remove the entire cart line. Check the current quantity first.');
  }
  if(quantity.test(label)){
   const many=rows?.filter(c=>norm(c?.text||c?.label)===label).length>1;
   if(many||/^(?:quantity|qty|[+\-\u2212])$/.test(label)&&name==='click_control')return hold(ambiguous);
   if(!edit(editQuantity))return hold(preserve);
  }
  if(cartChange.test(label)&&!edit(editLine))return hold(preserve);
  return '';
 }
}
module.exports={CartGuard};
