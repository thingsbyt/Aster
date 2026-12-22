'use strict';
// No persistence, tools, page-provided instructions, or inferred success. The explicit
// comparison comes from the host's native click handler; browse prose is never proof.
const text=(v,max=150)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max):'';
const equal=(a,b)=>text(a).toLowerCase()===text(b).toLowerCase();
const splitLabelPrefix=v=>{const m=/^(.{8,150}?)\s*(?::|：|\s[–—-]\s)\s*(.{1,150})$/u.exec(text(v));return m?text(m[1]).toLowerCase():'';};
const sameDynamicLabel=(a,b,observedControls)=>{
  if(equal(a,b))return true;
  if(!observedControls||!observedControls.has(text(b).toLowerCase()))return false;
  const pa=splitLabelPrefix(a),pb=splitLabelPrefix(b);
  return Boolean(pa&&pb&&pa===pb);
};
const quote=s=>'“'+text(s).replace(/[“”]/g,'\'')+'”';
const sameCheck=(a,b)=>a&&b&&equal(a.label,b.label)&&equal(a.value,b.value);
function location(url){try{const u=new URL(url);if(!['http:','https:','fieldwork-preview:'].includes(u.protocol)||u.username||u.password)return '';u.hash='';return u.href;}catch{return '';}}
const inspect=new Set(['read_page','view_page','read_article','audit_page']);
const passiveMeta=new Set(['context_curate','record_evidence','set_plan','library_search','list_collected_sources','list_approved_domains','list_tabs','search_archived_history','read_archived_history']);
const exploreSafe=new Set(['fill_field','select_option','scroll_page']);
const pivotNav=new Set(['open_site','open_tab','switch_tab','go_back','search_site','search_web','search_web_parallel','read_sources_together','click_link','open_collected_source']);
const {visualRetry}=require('./unit-control-surface');
class ErrandRecovery{
 constructor(windowMs=240000){this.windowMs=windowMs;this.reset();}
 reset(){this.pending=null;this.lastVerified=null;this.uncertain=new Set();}
 // A previous dispatch may have reached the site, even when the reply was lost.
 // A navigation can retire the checkpoint, but cannot make that click safe to replay.
 replayBlocked(name,args,url){
  const here=location(url);
  return name==='click_control'&&here&&this.uncertain.has(new URL(here).origin+'|'+text(args?.expected_label).toLowerCase());
 }
 // A new surface can take over observation, never an approval, a control number,
 // an outstanding value check or a possibly dispatched action.
 canRefresh(url){
  const p=this.pending, here=location(url);
  return !!(p&&!p.sent&&!p.denied&&!p.verify&&!p.exhausted&&p.deadline>Date.now()&&
    /^https?:/.test(here)&&p.url&&new URL(here).origin===new URL(p.url).origin);
 }
 submitted(url,raw){
  if(!this.canRefresh(url))return false;
  let page;try{page=typeof raw==='string'?JSON.parse(raw):raw;}catch{return false;}
  if(!page||page.failure||page.error||location(page.url)!==location(url)||
     !(Array.isArray(page.controls)||typeof page.text==='string'))return false;
  this.pending.submitted=true;
  if(location(url)===this.pending.url)return false;
  this.pending=null;return true;
 }
 clearIfPivotedToSource(newUrl){
  const p=this.pending;
  if(!p||p.denied||p.sent||p.verify)return false;
  const next=location(newUrl);
  if(!next||next===p.url)return false;
  this.pending=null;
  return true;
 }
 begin(url,args,reason,{sent=false,actual=null,denied=false,postSnapshotObserved=false}={}){
  if(!this.pending)this.pending={deadline:Date.now()+this.windowMs,url:location(url),label:text(args?.expected_label),verify:args?.verify?{label:text(args.verify.label),value:text(args.verify.value,100)}:null,reason,actual:text(actual),sent,denied,attempts:0,fallbackClicks:0,overlayDismissals:0,blockingOverlay:false,overlayControls:null,observedControls:null,postSnapshotObserved:!!postSnapshotObserved,reads:0,observed:false,remaining:14,exhausted:false};
  else{const p=this.pending;if(sent){p.sent=true;p.actual=text(actual);p.reason=reason;if(postSnapshotObserved)p.postSnapshotObserved=true;}if(denied){p.denied=true;p.exhausted=true;p.reason=reason;}if(p.attempts||p.sent||p.denied)p.exhausted=true;}
  if(denied)this.pending.exhausted=true;
 }
 // A duplicate is a host classification from PREPARE, never a page claim.
 duplicate(url,args){
  const p=this.pending;
  if(!this.canRefresh(url)||p.url!==location(url)||p.attempts||!equal(p.label,args.expected_label))return;
  p.duplicate=true;p.choice=null;
 }
 visualMatch(url,shot){
  const p=this.pending;
  if(!p?.duplicate||!this.canRefresh(url)||p.url!==location(url)||p.attempts)return;
  p.choice=null;
  const v=shot?.visibleControls?.choice;
  if(!v||!equal(p.label,v.label)||!Number.isSafeInteger(v.number)||v.number<1||
     !Number.isSafeInteger(v.x)||!Number.isSafeInteger(v.y)||v.x<0||v.y<0||
     !(v.x<shot.width&&v.y<shot.height))return;
  p.choice={x:v.x,y:v.y,number:v.number};
  p.observed=true;
 }
 resolveChoice(mapped,url){
  const p=this.pending, v=p?.choice,a=mapped.toolArgs;
  if(!v||!a||!this.canRefresh(url)||p.url!==location(url)||p.attempts)return mapped;
  const pointer=mapped.toolName==='visual_pointer'&&a.action==='click'&&a.x===v.x&&a.y===v.y;
  const named=mapped.toolName==='click_control'&&!a.verify&&equal(a.expected_label,p.label)&&
    (a.number===undefined||a.number===v.number);
  if(!pointer&&!named)return mapped;
  return {...mapped,toolName:'click_control',toolArgs:{expected_label:p.label,number:v.number,[visualRetry]:{x:v.x,y:v.y}}};
 }
 restrictToNavigation(){
  const p=this.pending;
  if(p&&!p.denied&&!p.sent&&!p.verify){
   p.navigationOnly=true;p.exhausted=false;
  }
 }
 before(name,args,url){const p=this.pending;if(!p)return null;if(p.denied||p.exhausted){p.exhausted=true;return 'The bounded recovery is finished.';}
  if(passiveMeta.has(name))return null;
  if(--p.remaining<0){p.exhausted=true;return 'The bounded recovery is finished.';}
  if(!args?.[visualRetry])p.choice=null;
  if(p.navigationOnly){
   if(name==='view_page'&&this.canRefresh(url)&&!p.pivotLook){p.pivotLook=true;return null;}
   if(name==='fill_field'&&location(url)===p.url&&p.searchFields?.has(args?.number))return null;
   if(name==='read_page'&&this.canRefresh(url)&&!p.pivotRead){p.pivotRead=true;if(location(url)!==p.url)p.refreshUrl=location(url);return null;}
   if(pivotNav.has(name)){this.pending=null;return null;}
   p.exhausted=true;
   return 'That control route is exhausted. Use a different permitted page or search.';
  }
  if(location(url)!==p.url){
   if(!this.canRefresh(url)){p.exhausted=true;return 'The page or action needs a separate verification. No input was sent.';}
   if(!inspect.has(name)&&!pivotNav.has(name))return 'Page changed. Read the current controls first. Do not reuse old numbers, approvals or coordinates.';
   if(inspect.has(name)){p.refreshUrl=location(url);return null;}
  }
  if(inspect.has(name)){const readCap=p.sent?8:p.duplicate?6:4;if(p.reads>=readCap){p.exhausted=true;return 'Already inspected the same unresolved page.';}p.reads++;return null;}
  // Allow abandoning the current page/errand to search or open another candidate after a non-denied miss or unverified click.
  if(!p.denied&&pivotNav.has(name)){this.pending=null;return null;}
  // Non-denied exploration tools (filling a search/filter box, picking a native select, or scrolling to bring controls into view) stay fluid.
  if(!p.denied&&exploreSafe.has(name))return null;
  // A new, unambiguous label on a freshly observed page can start a distinct
  // action. The native control session still performs its own approval and checks.
  if(name==='click_control'&&this.canRefresh(url)&&p.missingTarget&&!p.blockingOverlay&&
     p.freshLabels?.has(text(args?.expected_label).toLowerCase())&&!this.replayBlocked(name,args,url)){
    this.pending=null;return null;
  }
  if(p.duplicate&&name==='click_control'&&equal(p.label,args?.expected_label)&&!args?.[visualRetry])
   return 'Several controls have that name. Use view_page to inspect the right item, then use the exact visible center. Do not guess an index.';
  if(name==='click_control'&&!p.sent&&p.observed&&!p.attempts&&(!p.label||sameDynamicLabel(p.label,args?.expected_label,p.observedControls))&&(!p.verify||sameCheck(p.verify,args?.verify))){if(p.label&&!equal(p.label,args?.expected_label))p.label=text(args?.expected_label);p.attempts++;return null;}
  // If an intervening dialog/popover overlay appeared and hides the intended label,
  // allow clicking a visible control inside that overlay to dismiss it before retrying.
  if(name==='click_control'&&!p.sent&&!p.denied&&p.observed&&p.blockingOverlay&&(p.overlayDismissals||0)<3&&!args?.verify&&text(args?.expected_label)&&p.overlayControls?.has(text(args.expected_label).toLowerCase())){p.overlayDismissals=(p.overlayDismissals||0)+1;p.blockingOverlay=false;p.observed=false;return null;}
  // After an unverified click (not denied) and a fresh page inspection (or fresh post-click snapshot with controls),
  // allow up to 4 distinct fallback/next clicks without ever repeating the failed control.
  if(name==='click_control'&&p.sent&&!p.denied&&(p.observed||p.postSnapshotObserved)&&(p.fallbackClicks||0)<4&&text(args?.expected_label)&&p.label&&!equal(p.label,args?.expected_label)){p.fallbackClicks=(p.fallbackClicks||0)+1;return null;}
  if(p.sent){p.exhausted=true;return 'The previous click was already sent; its effect is unconfirmed. It was not repeated.';}
  // A fresh, safely observed visual target may resolve a pre-dispatch miss normally;
  // never transfer this exemption to a scope/name conflict or a requested postcondition.
  if(name==='visual_pointer'&&p.reason==='not-found'&&!p.verify&&p.observed&&!p.attempts&&args?.action==='click'){p.attempts++;return null;}
  if(p.remaining===0||p.attempts)p.exhausted=true;return 'Inspect the active controls, then try the same intended label once. No input was sent.';
 }
 inspected(name,url,obs=null){
  if(!this.pending||!inspect.has(name))return;
  const here=location(url);
  if(this.canRefresh(url)&&obs&&!obs.failure&&!obs.error&&
     (this.pending.refreshUrl===here||(this.pending.submitted&&name==='read_page'))&&
     ((location(obs.url)===here&&(Array.isArray(obs.controls)||typeof obs.text==='string'))||
       (name==='view_page'&&obs.width>0&&obs.height>0))){
   this.pending=null;return;
  }
  if(this.pending.url!==here)return;
  if(name==='view_page'){
   this.visualMatch(url,obs);
   if(obs?.width>0&&obs?.height>0)this.pending.sawPixels=true;
  }
  const p=this.pending;
  p.observed=true;
  const scopeKind=obs?.control_scope?.kind;
  const controls=Array.isArray(obs?.controls)?obs.controls:[];
  const labels=new Set(controls.map(c=>text(c?.text).toLowerCase()).filter(Boolean));
  if(name==='read_page'){
   p.observedControls=labels;
   p.freshLabels=null;
   if(location(obs?.url)===here&&obs?.control_scope?.kind==='page'&&!obs.error&&!obs.failure){
    p.freshLabels=new Set([...labels].filter(l=>controls.filter(c=>equal(c?.text,l)).length===1));
   }
   p.missingTarget=!!p.label&&![...labels].some(l=>sameDynamicLabel(p.label,l,labels));
   p.searchFields=new Set((Array.isArray(obs?.fields)?obs.fields:[]).filter(f=>Number.isInteger(f?.number)&&
    (f?.type==='search'||/\bsearch\b/i.test(f?.label||''))).map(f=>f.number));
  }
  if(['dialog','popover','expanded'].includes(scopeKind)&&controls.length){
   const hasTarget=p.label&&(labels.has(p.label.toLowerCase())||[...labels].some(l=>sameDynamicLabel(p.label,l,labels)));
   p.blockingOverlay=!hasTarget;
   p.overlayControls=hasTarget?null:labels;
  }else{
   p.blockingOverlay=false;
   p.overlayControls=null;
  }
 }
 sameLocation(url){return !!this.pending?.url&&this.pending.url===location(url);}
 pixels(url,shot){this.inspected('view_page',url,shot);}
 click(url,args,raw){let parsed=null,a;try{parsed=typeof raw==='string'?JSON.parse(raw):raw;a=parsed?.unit_action;}catch{}const wants=args?.verify;const target=text(args?.expected_label);const matchesTarget=Boolean(target&&a&&(equal(a.target,target)||(a.alias&&equal(a.alias,target))));const matches=matchesTarget&&(!wants||sameCheck(a.expected,wants));const proved=!!(matches&&wants&&a.status==='observed'&&typeof a.actual==='string'&&a.actual.trim());
  if(proved){this.lastVerified={url:location(url),label:text(wants.label),actual:text(a.actual)};const fallbackResolved=!!(this.pending&&this.pending.sent&&(this.pending.fallbackClicks||0)>0&&this.pending.verify&&equal(a.actual,this.pending.verify.value));if(!this.pending||this.pending.url===location(url)&&(!this.pending.label||equal(this.pending.label,target)||(a.alias&&equal(this.pending.label,a.alias))||fallbackResolved))this.pending=null;return 'observed';}
  if(wants||a?.status==='unverified'){
   const here=location(url);
   if(here&&target)this.uncertain.add(new URL(here).origin+'|'+target.toLowerCase());
   const postSnapshotObserved=Array.isArray(parsed?.controls)&&parsed.controls.length>0;this.begin(url,args,'no-readback',{sent:true,actual:matches?a.actual:null,postSnapshotObserved});return 'unverified';}
  if(matches&&a.status==='dispatched'){if(this.pending&&!this.pending.verify&&!this.pending.sent&&this.pending.url===location(url)){if(!this.pending.label||equal(this.pending.label,target)||(a.alias&&equal(this.pending.label,a.alias)))this.pending=null;else if((this.pending.overlayDismissals||0)>0){const postControls=Array.isArray(parsed?.controls)?parsed.controls:[];const modalClosed=parsed?.control_scope?.kind==='page'&&postControls.length>0;const wasDismissGuess=/\b(?:dismiss|close|popup|pop-up|modal|dialog|overlay|banner)\b/i.test(this.pending.label)&&!postControls.some(c=>equal(c?.text,this.pending.label));if(modalClosed&&wasDismissGuess)this.pending=null;else this.inspected('read_page',url,parsed);}}return 'dispatched';}
  return 'unknown';
 }
 advise(){const p=this.pending;if(!p)return '';if(p.denied)return 'The action was not approved. Do not try it another way.';if(p.sent)return 'Input was sent to that control, but the expected change was not observed. Do not click that same control again or report success. Inspect the current page for any notice or alternate control, or report the confirmed information and unresolved result.';if(p.duplicate&&!p.navigationOnly&&p.choice)return 'There is one measured match at image pixel ('+p.choice.x+', '+p.choice.y+'). Inspect the image and confirm the intended item and context. Only if correct, use visual_pointer click at that exact center. Host will check the same named control again. Verify the result before continuing.';
  if(p.duplicate&&!p.navigationOnly)return 'Multiple controls share a name. Inspect the intended item visually with view_page. If needed scroll to bring its control into view, then look again. Do not guess a number or change items.';
  if(p.navigationOnly)return 'This control route is closed. Use another permitted page or the observed on-site search field.';
  if(p.missingTarget&&!p.verify&&!p.blockingOverlay)return 'The intended label is absent from the fresh read. Use another route to the original goal now. Prefer an observed on-site search field, a result link, a detail page or a distinct named control. Verify all remaining constraints.';
  if(p.blockingOverlay)return 'An intervening dialog/overlay is blocking the target control. Dismiss or resolve the visible dialog control first, then re-read the page and retry the intended control.';return 'No intended input was sent. Inspect the current active surface first. Use browse read_page with a short query from the intended label; do not guess a number. If that route fails, pursue the original goal via another permitted page, search, or source. Finish the other checks independently. Never repeat an uncertain action.';}
 partial(sources=[],fallback='I could not verify the remaining website task.'){const p=this.pending;const lead=p?(p.denied?'I did not have approval for this action.':p.sent?'I sent the click, but could not verify the requested change.':p.label?'I could not safely activate '+quote(p.label)+'.':'I could not identify the intended control safely.'):fallback;const facts=[];
  if(this.lastVerified)facts.push('Last confirmed change: '+quote(this.lastVerified.label)+' showed '+quote(this.lastVerified.actual)+'.');
  if(p?.verify)facts.push('Requested: '+quote(p.verify.label)+' = '+quote(p.verify.value)+'.'+(p.actual?' Last observed: '+quote(p.actual)+'.':' No matching state was confirmed.'));
  const seen=new Set(),links=[];for(const e of sources.slice(-4).reverse()){const safe=location(e.url);if(!/^https?:\/\//i.test(safe)||seen.has(safe))continue;seen.add(safe);const u=new URL(safe);if(u.search&&[...u.searchParams.keys()].some(k=>/token|password|signature|session|auth|secret/i.test(k)))continue;const title=(text(e.title,100)||u.hostname).replace(/[\\\[\]]/g,'');links.push('- ['+title+']('+safe.replace(/[()<> ]/g,c=>encodeURIComponent(c).replace(/\(/g,'%28').replace(/\)/g,'%29'))+')');if(e.excerpt)links[links.length-1]+=' — page excerpt: '+quote(text(e.excerpt,180).replace(/[\\*_\[\]<>`]/g,''));if(links.length===3)break;}
  if(links.length)facts.push('Pages I opened (not proof of availability):\n'+links.join('\n'));return [lead,...facts].join('\n\n');}
}
module.exports={ErrandRecovery};
