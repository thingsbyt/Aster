'use strict';
// Per task only. A quantity control is evidence of a filter, not inventory.
// This guard never clicks anything, stores page text on disk or calls a model.
const reads=new Set(['read_page','open_site','open_tab','switch_tab','go_back','click_link','click_control','select_option','scroll_page','audit_page']);
// Only a quoted listing with explicit seat IDs, order total and a matching group
// can earn credit. Opaque map dots or a price alone remain neutral.
function listingProof(text,qty){
  if(qty<1||qty>20)return [];
  return text.split(/\r?\n/).filter(line=>{
    if(line.length>350||!/\b(?:row)\s+[a-z0-9]+\b/i.test(line)||!/\b(?:order total|total|all-in)\s*:?\s*\$\d/i.test(line))return false;
    if(/unavailable|sold out|sold separately|not available|non-adjacent|not together/i.test(line))return false;
    const match=line.match(/\bseats?\s+#?(\d+(?:\s*[,\-]\s*\d+)+)/i);
    if(!match)return false;
    const ids=match[1].split(/[,\-]/).map(Number);
    if(ids.length===2&&match[1].includes('-'))return ids[1]-ids[0]+1===qty;
    return ids.length===qty&&ids.every((v,i)=>v===ids[0]+i);
  }).slice(0,20).map(x=>x.trim().toLowerCase());
}
const quantityPattern=/\b(?:quantity(?: filter)?(?: is| set to)?\s*[:=]?\s*)?([1-9]\d?)\s+tickets?\b/i;
const numbers={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8};
function requestedCount(goal){
  const m=String(goal).match(/\b([1-9]\d?|one|two|three|four|five|six|seven|eight)\s+(?:(?:adjacent|consecutive|standard|available|verified|contiguous)\s+)*(?:tickets?|seats?)\b/i)
    ||String(goal).match(/\b(?:ticket quantity|quantity|ticket count)(?: filter)?\s*(?:to|of|=|:)\s*([1-9]\d?)\b/i);
  if (m) return numbers[m[1].toLowerCase()]||Number(m[1]);
  const s=String(goal).toLowerCase();
  const count=s.match(/\b(?:party|group|family) of (one|two|three|four|five|six|seven|eight|[1-9]\d?)\b/);
  if(count)return numbers[count[1]]||Number(count[1]);
  // An age in parentheses is never a ticket quantity. Only unambiguous singular groups.
  if(!/\b(?:another|plus|others|guests?|friends?|parents?|children|kids|sons|daughters|excluding|without|not me|only for)\b/.test(s)&&
     /\b(?:i(?:'m| am| want to| will|'ll| would like to)? (?:to )?(?:tak(?:e|ing)|bring(?:ing)?)|me(?:,)?(?: and)?|for me(?:,)?(?: and)?) my (?:wife|husband|spouse|partner)(?:,? and|,) (?:my |our |a )?(?:kid|child|daughter|son)\b/.test(s))return 3;
  return 0;
}
function ticketGoal(goal){
  return /\b(?:tickets?|ticketmaster|seats?)\b/i.test(goal) &&
    (/\b(?:adjacent|together|consecutive|availability|available|total price|lowest price|ticket prices?|sold out|in stock|row|contiguous)\b/i.test(goal) ||
     /\b(?:good|great|best|decent|nice|cheap|find|pick|choose|recommend|locate|show me|check)\b.{0,45}\bseats?\b/i.test(goal));
}
function displayedCount(p,text){
  const act=p.unit_action;
  const controls=Array.isArray(p.controls)?p.controls:[];
  const labels=controls.map(c=>String(c?.text||c?.label||''));
  const current=labels.find(l=>/current quantity|open quantity filter/i.test(l));
  const match=current?.match(quantityPattern)||text.match(/\b(?:current quantity|quantity)\s*:?\s*([1-9]\d?)\b/i)
    ||text.match(/(?:^|\n)\s*([1-9]\d?)\s+tickets?\s*(?:\n|$)/i);
  if(match)return Number(match[1]);
  if(act?.status==='observed'&&/quantity|ticket count/i.test(act.expected?.label||'')&&String(act.actual)===String(act.expected?.value))return Number(act.actual);
  return 0;
}
function auditFor(goal){
  if(!ticketGoal(goal))return null;
  const wanted=requestedCount(goal);
  const pages=new Map();
  function observe(name,raw){
    if(!reads.has(name))return;
    let p,url;
    try{p=JSON.parse(raw);url=new URL(p.url);}catch{return;}
    if(!/^https?:$/.test(url.protocol)||!/(?:^|\.)ticketmaster\.com$/i.test(url.hostname)||!url.pathname.includes('/event/'))return;
    const key=url.origin+url.pathname;
    const text=String(p.text||'').slice(0,60000);
    const qty=displayedCount(p,text);
    const empty=/\bno seats match your filters\b/i.test(text)&&/(?:^|\s)0 results\b/i.test(text);
    const hasOffers=/\b[1-9]\d* results?\b|\brow\s+[a-z0-9]+\b.{0,95}\$\d/i.test(text);
    const loading=/\b(?:loading|updating|refreshing|checking availability|please wait)\b/i.test(text);
    // Replace stale observations, including when the current page is pending.
    if(pages.size>=12&&!pages.has(key))return;
    pages.set(key,{qty,empty:!!qty&&empty&&!loading&&!hasOffers,offers:loading||empty?[]:listingProof(text,qty)});
  }
  function review(answer){
    if(!pages.size)return /\bticketmaster\b/i.test(goal)?{unscored:true}:{};
    const rows=[...pages.values()];
    const one=rows.length===1&&rows[0];
    const uncertain={unscored:true};
    if(!one||!wanted||one.qty!==wanted)return uncertain;
    if(!one.empty){
      const clean=String(answer).toLowerCase().replace(/[*_`]/g,'').trim();
      return one.offers.some(line=>clean===line)?{quoted:true}:uncertain;
    }
    const s=String(answer).replace(/[*_`]/g,'');
    const specific=/\b(?:row|section|sec\.?|seats?)\s+#?(?:[a-z]\d{0,3}|\d+[a-z]?)\b/i;
    const money=/\$\s*\d|\b\d+(?:\.\d+)?\s*(?:USD|dollars?)\b/i;
    const positive=/\b(?:i |we )?(?:found|verified|confirmed|recommend|located)\s+(?:the |these |all |exactly )?(?:\d+|three|two|four|adjacent|seats?|tickets?)\b|\b(?:seats?|tickets?) (?:are |were )?(?:available|confirmed|verified|together)\b|\b(?:event|show|venue|it) (?:is |was |has )?(?:completely )?sold out\b|^sold out\b/i;
    const caveat=/\b(?:no (?:matching |adjacent |available )?(?:seats?|tickets?|results?|matches|listings)|0 results|zero results|cannot verify|could not verify|can't verify|unable to (?:confirm|verify)|could not confirm|couldn't confirm|couldn't verify)\b/i;
    const claims=s.replace(/\b(?:confirmed|verified)\s+(?:the\s+)?\d+ tickets?\s+(?:filter|selected|(?:was|were|is|are) selected)\b/gi,'quantity checked');
    const bad=specific.test(s)||claims.split(/[.!?\n]/).some(part=>(money.test(part)&&!/\b(?:budget|cap|ceiling|target|limit)\b/i.test(part))||(positive.test(part.trim())&&!/\b(?:not|cannot|never|no|can't|couldn't|whether|if)\b/i.test(part)));
    if(bad){
      const note='Ticketmaster showed 0 results for '+wanted+' tickets with the current filters. I could not verify adjacent seats or a total. This does not establish that the event is sold out.';
      return {conflict:true,note};
    }
    // A correct report of an empty list is a useful answer, but not a seat find.
    return caveat.test(s)?{unscored:true,empty:true}:uncertain;
  }
  return {observe,review};
}
module.exports={auditFor,ticketGoal,requestedCount};
