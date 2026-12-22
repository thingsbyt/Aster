'use strict';
const {randomUUID}=require('node:crypto');
const WORLD=1069;
// Only the host can bind a field to a verified public amount.
const amountInput=Symbol('public amount field');

// A generic field fill never chooses between form actions. Only a requested
// single-purpose search can be submitted, with the same field, form, action
// and submitter before approval and after insertion. No fallback keystrokes.
function checkSearch(a,url,token,commit,financialAction){
 const key=Symbol.for('aster.search.submit');
 const before=globalThis[key];
 delete globalThis[key];
 if(window!==window.top||location.href!==url||!/^https?:$/.test(location.protocol))return false;
 if(!a?.isConnected||a.disabled||a.readOnly||a.tagName!=='INPUT'||!['text','search'].includes(a.type))return false;
 const form=a.form;
 if(!form||!form.isConnected||form.method!=='get'||form.noValidate||
    form.target&&!/^_self$/i.test(form.target)||document.querySelector('base[target]'))return false;
 const action=new URL(form.action,location.href);
 if(action.origin!==location.origin||action.username||action.password)return false;
 const attr=(e,k)=>e.getAttribute(k)||'';
 const label=[a.name,a.id,attr(a,'role'),attr(a,'aria-label'),a.placeholder,a.labels?.[0]?.textContent].join(' ');
 const search=a.type==='search'||attr(a,'role')==='searchbox'||attr(form,'role')==='search'||
    /^(?:q|query|search|search_query|searchterm)$/i.test(a.name)||/\bsearch\b/i.test(label);
 if(!search)return false;
 const danger=/(?:amount|donat|billing|charge|credit|debit|purchase|check[-_ ]?out|payment|card.?num|password|passcode|one.time.code|account|address|transfer|subscribe|submit.order|(?:^|[^a-z])(?:pay|buy|send|order|delete|auth|otp|cvv|cvc)(?:[^a-z]|$))/i;
 if(danger.test([label,form.id,attr(form,'name'),action.pathname,action.search].join(' ')))return false;
 // Include associated submitters located outside the form. Image buttons are
 // excluded by the HTMLFormElement.elements API and need their own check.
 if(Array.from(a.getRootNode().querySelectorAll('input[type="image" i]')).some(el=>el.form===form))return false;
 let button=null;
 for(const el of form.elements){
  if(el===a||el.type==='hidden'||el.tagName==='FIELDSET'||el.tagName==='OUTPUT')continue;
  if(button||el.type!=='submit'||!['INPUT','BUTTON'].includes(el.tagName)||el.disabled||el.hidden||
     !el.getClientRects().length||el.matches(':disabled,[formaction],[formmethod],[formtarget],[formnovalidate],[aria-disabled="true" i]'))return false;
  const words=[attr(el,'aria-label'),attr(el,'title'),el.tagName==='INPUT'?el.value:el.innerText||el.textContent].filter(s=>s?.trim());
  if(!words.length||words.some(s=>!/^(?:search|find|go|submit search|run search|search site|search products|search this site)$/i.test(s.trim())))return false;
  button=el;
 }
 if(financialAction(a)||financialAction(form)||button&&financialAction(button))return false;
 if(!commit){
  globalThis[key]={token,a,form,button,href:action.href,until:Date.now()+120000};
  return true;
 }
 let active=document.activeElement;
 while(active?.shadowRoot?.activeElement)active=active.shadowRoot.activeElement;
 if(active!==a||!before||before.token!==token||Date.now()>before.until||
    a!==before.a||form!==before.form||button!==before.button||action.href!==before.href)return false;
 if(button)HTMLFormElement.prototype.requestSubmit.call(form,button);
 else HTMLFormElement.prototype.requestSubmit.call(form);
 return true;
}
async function prepareFieldSubmit(wc,field,url,collectFieldsExpr){
 if(!Number.isSafeInteger(field.index)||field.index<0||field.index>=30||typeof wc.executeJavaScriptInIsolatedWorld!=='function')return null;
 const token=randomUUID(),probe=async commit=>{
  if(wc.isDestroyed()||wc.getURL()!==url)return false;
  const code='(()=>{'+collectFieldsExpr+
   'const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"};'+
   'const a=collectFields().filter(visible)['+field.index+'];'+
   'return ('+checkSearch.toString()+')(a,'+JSON.stringify(url)+','+JSON.stringify(token)+','+commit+','+require('./payment-risk').financialAction.toString()+');})()';
  return (await wc.executeJavaScriptInIsolatedWorld(WORLD,[{code}],false))===true;
 };
 // Inconclusive preflight still permits the separately approved fill.
 try{if(!await probe(false))return null;}catch{return null;}
 return ()=>probe(true);
}
// This runs in Electron's isolated world. Never export the current value,
// a validation message or any neighboring form data. Retain node identity
// across native insertion so a redraw cannot silently target a replacement.
function fieldProbe(a,url,label,id,phase,expected,search,amountCents){
 const key=Symbol.for('aster.input.watch');
 const state=globalThis[key];
 if(phase==='before'||phase==='read')delete globalThis[key];
 if(window!==window.top||location.href!==url||!a?.isConnected||a.readOnly||a.disabled||
    a.matches?.(':disabled,[aria-disabled="true" i]')||
    !(a.tagName==='TEXTAREA'||a.tagName==='INPUT'&&['text','search','number','date'].includes(a.type)))return 'changed';
 const attr=name=>a.getAttribute(name)||'';
 const name=String(attr('aria-label')||a.placeholder||a.labels?.[0]?.textContent||a.name||attr('title')||'Text field').replace(/\s+/g,' ').trim().slice(0,120);
 const metadata=[name,a.id,a.name,a.autocomplete,a.placeholder].join(' ');
 if(name!==label||/passw|secret|credit[ -]?card|card[ -]?(?:number|num|details|security|expir)|\bcvv\b|\bcvc\b|\bcc-|social.?security|\bssn\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\botp\b/i.test(metadata))return 'changed';
 const active=()=>{
  let node=document.activeElement;
  while(node?.shadowRoot?.activeElement)node=node.shadowRoot.activeElement;
  return node===a;
 };
 if(phase==='before'){
  if(!active())return 'changed';
  const row=globalThis[key]={id,a,type:a.type,form:a.form};
  // A native edit normally produces input immediately and change on blur.
  // Watch both so a framework's existing events are never sent twice.
  if(typeof a.addEventListener==='function'){
   const watch=e=>{if(e.target===a)row[e.type]=true};
   row.clear=()=>{for(const type of ['input','change'])a.removeEventListener(type,watch,true)};
   for(const type of ['input','change'])a.addEventListener(type,watch,true);
   setTimeout(()=>{row.clear();if(globalThis[key]===row)delete globalThis[key]},2000);
  }
  return 'ready';
 }
 if(state?.id!==id||state.a!==a||state.type!==a.type||state.form!==a.form)return 'changed';
 if(phase==='commit'){
  // Do not close a search suggestion list or submit a form. For a regular
  // editor, leave the field normally so the site can commit and validate.
  const live=search||a.type==='search'||a.list||attr('aria-autocomplete')||
   a.closest?.('[role="combobox"],[role="searchbox"],[role="search"]')||
   /^(q|query|search|search_query|searchterm)$/i.test(a.name);
  if(!live&&active()&&a.value===expected){
   a.blur();
   if(state.input&&!state.change&&a.isConnected&&state.form===a.form&&a.type===state.type&&
      !active()&&a.value===expected&&!a.disabled&&!a.readOnly&&location.href===url){
    a.dispatchEvent(new Event('change',{bubbles:true}));
   }
  }
  state.clear?.();
  return 'ready';
 }
 if(a.validity?.valid===false||attr('aria-invalid')==='true')return 'invalid';
 if(a.value!==expected){
  // Formatting on blur (e.g. trailing decimal zeroes) is common. Only a
  // host-bound amount may compare cents. All other fields stay literal.
  const sameAmount=value=>/^\d{1,6}(?:\.\d{1,2})?$/.test(value)&&Math.round(Number(value)*100)===amountCents;
  if(search||!Number.isSafeInteger(amountCents)||amountCents<=0||!sameAmount(expected)||!sameAmount(a.value))return 'different';
 }
 // A text box can be inside a selectable custom option. Reporting that it
 // is inactive does not authorize selecting any other control on the form.
 const option=a.closest?.('[role="radio"]');
 if(option?.getAttribute('aria-checked')==='false')return 'inactive';
 const linked=a.closest?.('label')?.control;
 if(linked?.type==='radio'&&!linked.checked)return 'inactive';
 if(a.id){
  for(const choice of a.getRootNode().querySelectorAll('[role="radio"][aria-controls],input[type="radio"][aria-controls]')){
   if(choice.getAttribute('aria-controls').split(/\s+/).includes(a.id)&&
      (choice.type==='radio'?!choice.checked:choice.getAttribute('aria-checked')==='false'))return 'inactive';
  }
 }
 return 'matched';
}
async function insertField(wc,{field,url,collectFieldsExpr,text,current,search,amountCents}){
 if(!Number.isSafeInteger(field.index)||field.index<0||field.index>=30||typeof wc.executeJavaScriptInIsolatedWorld!=='function')
  throw Error('Could not verify the active field. Read the page again.');
 const token=randomUUID();
 async function probe(phase){
  if(!current())return 'changed';
  const code='(()=>{'+collectFieldsExpr+
   'const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"};'+
   'const a=collectFields().filter(visible)['+field.index+'];'+
   'return ('+fieldProbe.toString()+')(a,...'+JSON.stringify([url,field.label,token,phase,phase==='before'?'':text,search,amountCents])+');})()';
  return wc.executeJavaScriptInIsolatedWorld(WORLD,[{code}],false);
 }
 if(await probe('before')!=='ready'||!current())throw Error('The field or focus changed. Read the current page before filling.');
 await wc.insertText(text);
 try{
  if(await probe('commit')!=='ready')return 'changed';
  // A reactive rerender can synchronously echo the text and clear or
  // invalidate it on the next update. Never send an extra edit on failure.
  await new Promise(resolve=>setTimeout(resolve,180));
  const result=await probe('read');
  return current()&&['matched','invalid','inactive','different'].includes(result)?result:'changed';
 }catch{return 'changed'}
}
function fillOnly(result,readback){
 const page=JSON.parse(result);
 const feedback={
  matched:'The field retained the entered text. Check the visible selection and calculated result before continuing.',
  different:'The field did not retain the exact text. Check the current display and any formatting or validation before continuing.',
  invalid:'The field reports a validation error. Inspect the page before proceeding.',
  inactive:'The field shows the text but its associated choice is not selected. Inspect the choice and verify the result before proceeding.',
  changed:'The field changed and the value could not be verified. Inspect the current page before continuing.'
 };
 if(Object.hasOwn(feedback,readback))page.fieldReadback=readback;
 page.notice=(feedback[readback]||'Field input sent.')+' No submit action was sent by Aster. '+(page.notice||'');
 return JSON.stringify(page);
}
module.exports={prepareFieldSubmit,insertField,fillOnly,amountInput};
