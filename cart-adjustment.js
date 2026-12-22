'use strict';
// Run-scoped, single decrement only. The host re-reads the same public
// cart after a real answer. No payment frame or screenshot is consulted.
// The chosen action still goes through the ordinary numbered click review.
const {cartSurface}=require('./browser-pursuit');
const norm=x=>String(x??'').trim().replace(/\s+/g,' ').toLowerCase();
const kinds=['model','sku','item','product'];
function ids(proof){
 const out={};
 for(const k of kinds){
  const v=proof?.identifiers?.[k]??(proof?.kind===k?proof.id:null);
  if(typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{2,45}$/i.test(v))out[k]=norm(v);
 }
 return out;
}
function same(a,b){
 const keys=Object.keys(a).filter(k=>b[k]);
 return keys.length>0&&keys.every(k=>a[k]===b[k]);
}
function snapshot(page,count){
 if(!page||!cartSurface(page)||page.offset||page.readable===false||page.failure||page.error||page.access_denied||
    page.verification_required||page.control_scope&&page.control_scope.kind!=='page')return null;
 const controls=Array.isArray(page.controls)?page.controls:[];
 const rows=controls.filter(c=>c?.cartRow);
 if(!rows.length||rows.length>2)return null;
 const first=rows[0].cartRow,keys=ids(first),qty=first.quantity;
 if(!Number.isInteger(qty)||qty<1||qty>999||!Object.keys(keys).length||count&&count!==qty)return null;
 const found=new Set();
 for(const r of rows){
  const p=r.cartRow;
  if(p.quantity!==qty||!same(keys,ids(p))||!['decrease','increase'].includes(p.direction)||found.has(p.direction))return null;
  found.add(p.direction);
 }
 const minus=rows.find(c=>c.cartRow.direction==='decrease'&&!c.disabled);
 const button=minus&&Number.isSafeInteger(minus.number)&&minus.number>0&&typeof minus.text==='string'&&/^decrease quantity\b/i.test(minus.text)&&
  controls.filter(c=>c?.number===minus.number).length===1?{action:'click_control',number:minus.number,expected_label:minus.text}:null;
 const body=String(page.text||'').split(/\b(?:you may also like|recommended for you|saved for later|related products)\b/i)[0];
 const amounts=[...body.matchAll(/\$\s*([\d,]+(?:\.\d{1,2})?)/g)].map(x=>Math.round(100*Number(x[1].replace(/,/g,''))));
 return {keys,qty,button,amounts};
}
function choice(text){
 const v=norm(text).replace(/[\u2013\u2014-]/g,' ').replace(/\s+/g,' ');
 if(/^(?:keep|include) both(?: \(2 [a-z ]{1,35}\))?(?:[, ]+(?:then )?(?:go to )?check ?out)?[.!]?$/.test(v))return {cents:null,keep:true};
 if(!v||v.length>200||/\b(?:no|not|never|don't|dont|stop|instead|cancel|if|unless|or|except|different|another|all|both|two|increase|add)\b|\?/.test(v))return null;
 const prices=[...v.matchAll(/\$\s*([\d,]+(?:\.\d{1,2})?)/g)];
 if(prices.length>1)return null;
 const rest=v.replace(/\$\s*[\d,]+(?:\.\d{1,2})?/g,'').replace(/[(),.;!]/g,' ').replace(/\s+/g,' ').trim();
 if(!/^(?:please )?(?:(?:remove|drop|subtract|take off) (?:one|1)(?:\s|$)|(?:set|change|reduce|decrease|lower) (?:the )?(?:quantity|qty) to (?:one|1)(?:\s|$)|(?:keep|leave) (?:just |only )?(?:one|1)(?:\s|$))/.test(rest))return null;
 if(/\b(?:three|four|five|six|seven|eight|nine|ten|delete|plus|more|from|of)\b|(?:^|\D)(?!1\b)\d/.test(rest))return null;
 const cents=prices.length?Math.round(100*Number(prices[0][1].replace(/,/g,''))):null;
 return cents!==null&&(!Number.isSafeInteger(cents)||cents<1)?null:{cents};
}
function anchor(review){
 if(!review)return null;
 if(review.row)return review.row.keys;
 if(review.count!==2||review.lines>1)return null;
 const keys={};
 for(const [k,set] of review.keys)if(set.size===1)keys[k]=[...set][0];
 return Object.keys(keys).length?keys:null;
}
const unknown='I could not verify one matching cart row with a clearly marked decrease button. No quantity change was sent. Set the quantity to 1 in the cart, then ask me to check it again. Checkout has not started.';
const uncertain='I could not confirm that the same cart item is now at quantity 1. I did not repeat the action or start checkout. Check the cart quantity before continuing.';
class Adjustment{
 constructor(address,tab,review,answer){
  this.address=address;this.tab=tab;this.keys=anchor(review);this.cents=answer.cents;this.target=answer.keep?2:1;
  this.phase='inspect';this.reads=0;this.matches=0;this.attempted=false;
 }
 current(address,tab){return !!this.tab&&this.tab===tab&&address===this.address;}
 fail(){
  if(this.target===2)return 'I could not confirm both units of the same item. I left the cart unchanged and did not start checkout.';
  return this.attempted?uncertain:unknown;
 }
 next(){
  if(this.phase==='click')return this.button;
  return {action:'read_page'};
 }
 accepts(name,args){
  return this.phase==='click'&&name==='click_control'&&this.button?.number===args.number&&this.button?.expected_label===args.expected_label;
 }
 receive(name,raw,ok,review){
  if(this.phase==='click'){
   if(name!=='click_control')return this.fail();
   if(/^The user (?:declined|did not approve)/i.test(String(raw)))return 'The cart change was declined. I did not continue to checkout.';
   let action;try{action=JSON.parse(raw).unit_action;}catch{}
   if(!ok||!['dispatched','observed'].includes(action?.status))return this.fail();
   this.phase='verify';this.reads=0;return '';
  }
  if(name!=='read_page'||!ok)return this.fail();
  const row=review?.row;this.reads++;
  if(!this.keys||!row||!same(this.keys,row.keys)){
   if(row||!this.keys||this.reads>=3)return this.fail();
   this.matches=0;return '';
  }
  if(this.cents!==null&&!row.amounts.includes(this.cents)&&!row.amounts.includes(this.cents*row.qty))return this.fail();
  if(row.qty===this.target){
   if(++this.matches>=2)this.phase='done';
   return '';
  }
  this.matches=0;
  if(this.target!==1||row.qty!==2||this.reads>=4)return this.fail();
  if(this.phase==='inspect'&&row.button){
   this.button=row.button;this.phase='click';
  }
  return '';
 }
}
module.exports={Adjustment,choice,snapshot,anchor,same};
