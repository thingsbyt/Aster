'use strict';
// A control and a link can both have number 6, but they are not aliases.
// No inferred URL, new observation, or suggested control authorizes input.
const {matchesExpectedLink}=require('./link-display');
const disputed=new WeakMap();
const validNumber=n=>Number.isSafeInteger(n)&&n>0;
const cartName=/^(?:\d{1,3}\s*)?(?:(?:go to|open|view|show)\s+)?(?:(?:my|your|the)\s+)?(?:shopping\s+)?(cart|basket|bag)(?:\s*(?:with|,|:)?\s*(?:\(\d{1,3}\)|\d{1,3}(?:\s+items?)?))?$/i;
function cartKind(row){
 if(typeof row?.text!=='string'||row.text.length>65||!/^[A-Za-z0-9 (),:]+$/.test(row.text))return '';
 return cartName.exec(row.text)?.[1]?.toLowerCase()||'';
}
function cartIntent(url,expected){
 try{
  if(typeof expected!=='string'||expected.length>2048)return '';
  const req=new URL(expected);
  if(req.origin!==new URL(url).origin||req.protocol!=='https:'||req.username||req.password)return '';
  return /\/(?:shopping[-_]?)?(cart|basket|bag)\/?$/i.exec(req.pathname)?.[1]?.toLowerCase()||'';
 }catch{return '';}
}
function linkIssue(session,wc,lastPage,links,controls,args){
 const n=args.number,expected=args.expected_url;
 if(!validNumber(n)||lastPage!==wc.getURL())return 'stale';
 if(n>links.length)return 'missing';
 if(expected!==undefined)return matchesExpectedLink(links,n-1,expected)?'':'mismatch';
 // A repeated bare click after a mismatch cannot erase the URL check.
 const prev=session&&disputed.get(session);
 if(prev&&prev.wc===wc&&prev.url===lastPage)return 'disputed';
 if(controls?.some((r,i)=>(r.number??i+1)===n))return 'collision';
 return '';
}
function hint(page,expected,kind){
 // Never move arbitrary URLs, text, page titles, or HTML into an error.
 // An exact *observed* URL may have moved. Offer its current number only.
 if(typeof expected==='string'&&Array.isArray(page.links)){
  const hits=page.links.filter(r=>r.href===expected&&validNumber(r.number));
  if(hits.length===1)return 'The requested address appears at link '+hits[0].number+' in the new reading. Check its text and URL before choosing click_link(number, expected_url).';
 }
 if(!kind||!page.control_scope||!Array.isArray(page.controls))return '';
 const options=page.controls.filter(r=>cartKind(r)===kind);
 if(options.length===1){
  const row=options[0];
  if(validNumber(row.number)&&!row.disabled&&!row.unavailable)
   return 'The new reading shows a control, not a link. If that is the intended action, use browse(action="click_control", number='+row.number+', expected_label='+JSON.stringify(row.text)+'). Do not guess a URL or reuse this number for click_link.';
 }
 return 'For a basket button, find an enabled, unambiguous control with read_page(query="'+kind+'") and use click_control with its exact expected_label.';
}
const reasons={
 stale:'The page or link numbers changed.',
 missing:'There is no current link with this number.',
 mismatch:'The selected link does not match the expected URL.',
 collision:'This number is used by both a link and a separate control.',
 disputed:'A link mismatch on this page cannot be retried by dropping the expected URL.'
};
async function recoverLink(issue,{session,wc,lastPage,controls,args,snapshot,current}){
 const error=detail=>Object.assign(new Error(reasons[issue]+' No input was sent. '+(detail||
  'Links and controls have independent numbers. Read the current page. Use click_link with its observed number and exact expected_url, or click_control with the exact visible expected_label for a button. Never guess a URL.')),{linkTargetMiss:true});
 if(!session||issue==='stale')throw error();
 const prev=disputed.get(session);
 const kind=args.expected_url!==undefined?cartIntent(lastPage,args.expected_url):
   cartKind(controls.find(r=>r.number===args.number))||(prev?.wc===wc&&prev.url===lastPage?prev.kind:'');
 disputed.set(session,{wc,url:lastPage,kind});
 if(!current()||wc.getURL()!==lastPage)throw error();
 let fresh;
 try{fresh=JSON.parse(await snapshot(0,kind||undefined));}
 catch(e){
  // Preserve host privacy, permission, navigation and cancellation failures.
  if(e&&typeof e==='object'&&Object.isExtensible(e))e.linkTargetMiss=true;
  throw e;
 }
 const read=session.reading;
 if(!current()||wc.getURL()!==lastPage||fresh?.url!==lastPage||!fresh.control_scope||
    read?.p?.wc!==wc||read?.p?.url!==lastPage||read.watch?.epoch!==read.epoch||wc.isLoadingMainFrame?.())throw error();
 throw error(hint(fresh,args.expected_url,kind));
}
module.exports={linkIssue,recoverLink};
