// Runs inside the page: descend only through inspectable same-origin frames.
function inspectVisual(points,financialAction){
 const origin=location.origin;
 function inspect(point){
  let doc=document,x=point.x,y=point.y,chain=[];
  for(let depth=0;depth<6;depth++){
   const e=doc.elementFromPoint(x,y);if(!e)return {blocked:true,reason:'No inspectable target'};
   if(e.tagName==='IFRAME'){
    try{const r=e.getBoundingClientRect(),style=doc.defaultView.getComputedStyle(e),child=e.contentDocument;if(!child||!e.contentWindow||e.contentWindow.location.origin!==origin||style.transform!=='none'||Math.abs(r.width-e.offsetWidth)>1||Math.abs(r.height-e.offsetHeight)>1)return {blocked:true,reason:'Embedded frame cannot be inspected safely'};chain.push(e.contentWindow.location.href);x-=r.left+e.clientLeft;y-=r.top+e.clientTop;doc=child;continue;}catch{return {blocked:true,reason:'Embedded frame cannot be inspected safely'};}
   }
   const hit=e.closest('input,textarea,select,button,a,label,[role=button],[role=checkbox],[role=radio],[role=option],[role=switch],[contenteditable],form')||e,a=hit.tagName==='LABEL'&&hit.control?hit.control:hit,form=a.form||a.closest('form'),meta=[a.getAttribute('type'),a.getAttribute('name'),a.id,a.getAttribute('autocomplete'),a.getAttribute('aria-label'),a.getAttribute('placeholder'),a.labels?.[0]?.innerText].join(' ');
   const isValueInput=a.tagName==='TEXTAREA'||a.tagName==='SELECT'||(a.tagName==='INPUT'&&!/^(button|submit|reset|radio|checkbox)$/i.test(a.getAttribute('type')||''))||a.isContentEditable;
   const sensitiveInputRe=/password|secret|credit|card|cvv|cvc|cc-|social.?security|\bssn\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\botp\b/i;
   const sensitiveControlRe=/password|secret|card[ -]?(?:number|num|details|security)|\bcvv\b|\bcvc\b|\bcc-|social.?security|\bssn\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\botp\b/i;
   const risk=financialAction(a,meta,e);
   const blocked=!!risk||(isValueInput?(a.getAttribute('type')==='password'||a.getAttribute('type')==='file'||sensitiveInputRe.test(meta)):sensitiveControlRe.test(meta));
   const label=(a.innerText||a.getAttribute('aria-label')||a.tagName||'page').trim().slice(0,120);
   return {blocked,label,formTarget:form?.action||null,tag:a.tagName,id:a.id||'',name:a.getAttribute('name')||'',frames:chain};
  }
  return {blocked:true,reason:'Too many nested frames'};
 }
 return points.map(inspect);
}
function inspectionScript(points){return `(${inspectVisual.toString()})(${JSON.stringify(points)},${require('./payment-risk').financialAction.toString()})`;}
module.exports={inspectionScript};
