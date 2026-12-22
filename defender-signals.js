'use strict';
// Only transient same-target keys go to the supervisor. A worker gets bounded
// features, never an argument, URL, excerpt, prompt or credential.
const {createHash}=require('node:crypto');
const key=v=>v?createHash('sha256').update(String(v)).digest('hex').slice(0,24):null;
const steps={read_page:'page',read_article:'article',view_page:'view',read_web_pdf:'pdf',
 draft_read:'draft',draft_search:'find',preview_errors:'errors',preview_evaluate:'state',
 sandbox_list:'files',sandbox_read:'read',draft_preview:'inspect',sandbox_preview:'inspect'};
const safeURL=x=>{try{const u=new URL(x);u.hash='';return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}};
function signal(name,args,raw,{ok,verified,changed,flat,consoleChecked,draft,page,regressed,blocked}){
 if(blocked||!ok&&/\b(?:captcha|human verification|access denied|forbidden|unauthorized|blocked|permission|decline[ds]?|approval|not permitted|not allowed|policy|vault|credentials?|secrets?|log in|sign in|login|rate limit|429|403|401)\b/i.test(String(raw).slice(0,1400)))return {blocked:true};
 const operation=Object.hasOwn(steps,name)?steps[name]:null;
 const s={ok:!!ok,operation,step:ok?operation:null,regressed:!!regressed};
 let v;
 if(!operation&&!['record_evidence','draft_edit','preview_test_click','preview_test_key','sandbox_run_python','run_python'].includes(name))return s;
 try{v=typeof raw==='string'?JSON.parse(raw):raw;}catch{}
 const found=(kind,id,proved,failed=!ok)=>({...s,kind,scope:key(id),proved:!!proved&&!failed,failed:!!failed});
 const file=String(args.name||args.path||draft||'').toLowerCase();
 switch(name){
 case 'draft_edit':return found('edit',file,ok&&changed);
 case 'draft_preview':case 'sandbox_preview':
  return found('preview',String(v?.name||file).toLowerCase(),ok&&consoleChecked&&!flat,!ok||flat||regressed||!!v?.consoleErrors?.length||!!v?.blockedRequests?.length);
 case 'preview_test_click':case 'preview_test_key':{
  const target=args.expression&&file&&JSON.stringify([file,name,args.key||args.selector||'',args.expression]);
  return found('interaction',target,ok&&verified===true,!ok||verified===false);
 }
 case 'read_page':case 'read_web_pdf':case 'read_article':{
  if(v?.verification_required||v?.privacy||v?.withheld||v?.blocked||v?.requiresApproval||
     (v?.readable===false&&/privacy|withheld|verification|approval|declined|access denied/i.test([v.notice,v.error].join(' '))))return {blocked:true};
  const id=safeURL(args.url||page),result=safeURL(v?.url||page);
  const valid=ok&&id===result&&v?.readable!==false&&v?.sourceType!=='search_results'&&!!String(v?.text||v?.content||'').trim();
  // Explicitly empty first extraction, not pagination, a search result or a redirect.
  const empty=!!(ok&&id&&id===result&&name==='read_article'&&!args.offset&&v?.quality==='empty'&&v?.text===''&&!v?.error);
  return {...found('source',id,valid,!ok||v?.readable===false||empty),empty};
 }
 case 'record_evidence':{
  const id=safeURL(args.url||page);
  return found('evidence',id,ok&&id===safeURL(v?.url)&&v?.sourceType==='source_page'&&!!v?.excerpt&&/^EV-\d+$/i.test(v?.ref||''));
 }
 case 'sandbox_read':{
  const path=args.path||args.name;
  return found('file',path,ok&&!!path&&v?.path===path&&!v.error&&typeof v.text==='string'&&!!v.text.trim());
 }
 case 'sandbox_run_python':case 'run_python':{
  const checks=String(args.code||'').split(/\r?\n/).map(x=>x.trim()).filter(x=>/^(?:assert[(\s]|(?:unittest|pytest|doctest)\.(?:main|testmod|testfile)\s*\()/.test(x));
  const proved=ok&&verified===true&&v?.exitCode===0&&!/\b(?:failed|Traceback|Ran 0 tests)\b/i.test([v.stdout,v.stderr].join(' ').replace(/\b0 failed\b/gi,''));
  return found('python',checks.length?JSON.stringify(checks):null,proved,!ok||v?.exitCode>0);
 }
 default:return s;
 }
}
// Direct extraction is independently measurable without relying on a model's
// self-report. Only the task runner holds the bounded text until comparison.
function extract(text,answer){
 const a=String(answer||'').trim();
 if(typeof text!=='string'||a.length<6||a.length>128||!/^[\p{L}\d][\p{L}\d ._/-]*[\p{L}\d]$/u.test(a))return false;
 const i=text.indexOf(a);
 if(i<0||text.indexOf(a,i+1)>=0)return false;
 const token=/[\p{L}\d_.\/-]/u;
 return !token.test(text[i-1]||'')&&!token.test(text[i+a.length]||'');
}
function exactField(text,answer,request,file=''){
 // A short value with an optional matching label. Reject explanations,
 // conflicting alternatives, ambiguous rows or labels absent from the request.
 if(!text||typeof answer!=='string'||answer.length>240||typeof request!=='string')return '';
 let raw=answer.trim().replace(/\*\*([^*\n]+)\*\*|\x60([^\x60\n]+)\x60/g,(_,a,b)=>a||b).trim();
 if(extract(text,raw))return raw;
 if(raw.endsWith('.'))raw=raw.slice(0,-1);
 if(extract(text,raw))return raw;
 if(file&&String(request).includes(file)){
  // Ignore a source attribution only for the exact file opened this turn.
  for(const prep of ['from','in','inside','of']){
   const location=' '+prep+' '+file;
   const i=raw.indexOf(location);
   if(i>0&&/^(?:\s+is\b|\s*:)/i.test(raw.slice(i+location.length)))raw=raw.slice(0,i)+raw.slice(i+location.length);
  }
 }
 const match=raw.match(/^(?:the )?([\p{L}][\p{L} ]{0,42}?)\s+(?:is|=)\s*:?\s*([\p{L}\d][\p{L}\d_.\/-]{4,126}[\p{L}\d])$/iu)||
             raw.match(/^(?:the )?([\p{L}][\p{L} ]{0,42}?)\s*:\s*([\p{L}\d][\p{L}\d_.\/-]{4,126}[\p{L}\d])$/iu);
 if(!match||!extract(text,match[2]))return '';
 const label=match[1].trim().toLowerCase();
 if(!request.toLowerCase().includes(label))return '';
 const rows=text.split(/\r?\n/).map(t=>t.trim()).filter(t=>t.toLowerCase().startsWith(label));
 if(rows.length!==1||!/^(\s+|\s*[:=]\s*)/.test(rows[0].slice(label.length)))return '';
 return rows[0].slice(label.length).replace(/^[\s:=]+/,'')===match[2]?match[2]:'';
}
module.exports={signal,extract,exactField};
