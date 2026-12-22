'use strict';
const {randomUUID}=require('node:crypto');
const {inspectionScript}=require('./visual-inspection');

// Runs in a private Electron world (not the site's JS world). It never sets a page value,
// dispatches a DOM event, adds an attribute, or evaluates model/page-supplied JavaScript.
function observeNodes(points,policy,key,init) {
  const world=globalThis;
  if(init)world.__fieldworkPointerLease={key,doc:document,ids:new WeakMap(),seq:0};
  const lease=world.__fieldworkPointerLease;
  if(!lease||lease.key!==key||lease.doc!==document)throw new Error('Pointer inspection belongs to a stale document.');
  function id(node){if(!lease.ids.has(node))lease.ids.set(node,++lease.seq);return lease.ids.get(node);}
  function row(point,info){
    let doc=document,x=point.x,y=point.y,e=doc.elementFromPoint(x,y);const frameIds=[];
    while(e?.tagName==='IFRAME'&&frameIds.length<6){
      frameIds.push(id(e));if(info.blocked)break;
      const r=e.getBoundingClientRect();x-=r.left+e.clientLeft;y-=r.top+e.clientTop;
      try{doc=e.contentDocument;e=doc?.elementFromPoint(x,y);}catch{e=null;}
    }
    if(!e||info.blocked)return {...info,frameIds,blocked:true};
    const raw=e,hit=e.closest('input,textarea,select,button,a,label,[role=button],[role=checkbox],[role=radio],[role=option],[role=switch],[contenteditable],form')||e;
    const control=hit.tagName==='LABEL'&&hit.control?hit.control:hit;
    const shadowHost=e.shadowRoot||e.localName.includes('-');
    const disabled=control.matches(':disabled,[aria-disabled="true"]')||!!control.closest('[inert],fieldset:disabled,[aria-disabled="true" i]');
    const rect=e.getBoundingClientRect();
    const box=[rect.left,rect.top,rect.right,rect.bottom];
    // Keep target identity tied to the actual node, not an id/label a replacement can copy.
    // The href/formaction supplements existing form.action approval. Never put these in receipts.
    const endpoint=control.formAction&&control.hasAttribute('formaction')?control.formAction:null;
    const extraLabels=[...control.labels||[]].map(l=>l.innerText).join(' ');
    const labelled=(control.getAttribute('aria-labelledby')||'').trim().split(/\s+/).slice(0,16).map(k=>k?doc.getElementById(k)?.innerText:'').join(' ');
    const isValueInput=control.tagName==='TEXTAREA'||control.tagName==='SELECT'||(control.tagName==='INPUT'&&!/^(button|submit|reset|radio|checkbox)$/i.test(control.getAttribute('type')||''))||control.isContentEditable;
    const sensitiveInputRe=/password|secret|credit|card|cvv|cvc|cc-|social.?security|\bssn\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\botp\b/i;
    const sensitiveControlRe=/password|secret|card[ -]?(?:number|num|details|security)|\bcvv\b|\bcvc\b|\bcc-|social.?security|\bssn\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\botp\b/i;
    // The isolated visual inspection already evaluated payment markers and referenced labels.
    const extraSensitive=(isValueInput?sensitiveInputRe:sensitiveControlRe).test(extraLabels+' '+labelled);
    const form=control.form||control.closest('form');
    const protectedForm=form&&Array.from(form.elements||[]).some(f=>{
      if(!f.matches('input,select,textarea')||/^(button|submit|reset|radio|checkbox)$/i.test(f.type))return false;
      const hints=[f.type,f.name,f.id,f.autocomplete,f.placeholder,f.getAttribute('aria-label'),...Array.from(f.labels||[],l=>l.innerText)].join(' ');
      return /passw|secret|credit[ -]?card|card[ -]?(?:number|num|details|security|expir)|\bcvv\b|\bcvc\b|\bcc-|social.?security|\bssn\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\botp\b|\bpin\b|\bcaptcha\b|\bfile\b/i.test(hints);
    });
    const blocked=!!(info.blocked||extraSensitive||protectedForm);
    const requiresExplicitApproval=!blocked&&!!info.requiresExplicitApproval;
    const bound={...info,blocked,requiresExplicitApproval,formTarget:endpoint||info.formTarget,frameIds,node:id(raw),control:id(control),type:control.getAttribute('type')||'',href:control.tagName==='A'?control.href:null,disabled,shadowHost:!!shadowHost,box,range:null};
    if(frameIds.length||shadowHost||e.tagName!=='INPUT'||e.type!=='range'||disabled)return bound;
    // Only a top-level conventional horizontal rail is mapped to physical x. Unknown geometry
    // is explicitly unsupported; no guesses about an ARIA widget, custom track or nested frame.
    const style=getComputedStyle(e);
    if(style.writingMode!=='horizontal-tb'||style.appearance==='slider-vertical'||e.getAttribute('orient')==='vertical'||e.getAttribute('aria-orientation')==='vertical'||rect.width<=rect.height||rect.width<3||rect.height<1)return bound;
    for(let a=e;a;a=a.parentElement){const c=getComputedStyle(a);if(c.transform!=='none'||(c.rotate&&c.rotate!=='none')||(c.scale&&c.scale!=='none')||(c.translate&&c.translate!=='none'))return bound;}
    // Invalid HTML numeric tokens are not trustworthy constraints; never interpret hex,
    // arbitrary coercions or whitespace-only attributes as a slider's allowed step or range.
    const numberToken=/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;
    const defaultToken=e.getAttribute('value');
    if([e.min,e.max,e.step.toLowerCase()==='any'?'':e.step,defaultToken??''].some(s=>s!==''&&!numberToken.test(s)))return bound;
    const min=e.min===''?0:Number(e.min),max=e.max===''?100:Number(e.max),step=e.step===''?1:e.step.toLowerCase()==='any'?null:Number(e.step),value=e.valueAsNumber;
    const base=e.min!==''?min:e.getAttribute('value')!=null&&e.getAttribute('value').trim()!==''?Number(e.getAttribute('value')):0;
    if(![min,max,value,base,max-min].every(Number.isFinite)||max<=min||value<min||value>max||(step!==null&&(!Number.isFinite(step)||step<=0)))return bound;
    bound.range={min,max,step,base,value,rtl:style.direction==='rtl',left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom};
    return bound;
  }
  const vv=window.visualViewport;
  return {docAt:performance.timeOrigin,unmapped:!!vv&&(Math.abs(vv.scale-1)>.000001||Math.abs(vv.offsetLeft)>.000001||Math.abs(vv.offsetTop)>.000001),rows:points.map((p,i)=>row(p,policy[i]))};
}
const WORLD=1042;
function makeInspector(target,snapAt) {
  const key=randomUUID();let init=true;
  return async points=>{
    const code='('+observeNodes.toString()+')('+JSON.stringify(points)+','+inspectionScript(points)+','+JSON.stringify(key)+','+init+')';
    init=false;
    const res=await target.executeJavaScriptInIsolatedWorld(WORLD,[{code}]);
    if(!res||!Array.isArray(res.rows)||res.rows.length!==points.length||res.unmapped||!Number.isFinite(res.docAt)||res.docAt>snapAt+1)
      throw new Error('The document or viewport changed since capture; take a fresh view_page screenshot at normal zoom.');
    return res.rows;
  };
}
function binding(row,{geometry=false,live=false}={}) {
  // Live press may legitimately change the visible text on the approved node. Keep its
  // node, action/URL, field type and policy bound; pre-press reviews also bind the label.
  const {range,box,frames,frameIds,node,control,type,href,tag,id,name,formTarget,disabled,blocked,requiresExplicitApproval,shadowHost,label}=row;
  const track=range?{min:range.min,max:range.max,step:range.step,base:range.base,rtl:range.rtl}:null;
  return JSON.stringify([frames,frameIds,node,control,type,href,tag,id,name,formTarget,disabled,blocked,!!requiresExplicitApproval,shadowHost,live?null:label,geometry?box:null,track]);
}
module.exports={makeInspector,binding};
