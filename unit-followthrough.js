'use strict';
const {restricted}=require('./private-surface');

// The record kept by Pip consists of enums only. A target, error, plan step,
// page or tentative answer belongs to this run and never to a lesson.
const readKinds=new Set(['read_page','read_article','draft_search','draft_read']);
function barrier(text){
  if(/\b(?:captcha|sign[- ]?in|log[- ]?in|2fa|human (?:check|verification)|manual (?:action|step)|need (?:you to|your (?:help|input)))\b/i.test(text))return 'manual';
  if(/\b(?:permission|authorization|approval|denied|declined|refused|not authori[sz]ed|forbidden)\b/i.test(text))return 'permission';
  if(/\b(?:private|protected|privacy|withheld|secret|password|credential|sensitive)\b/i.test(text))return 'privacy';
  if(/\b(?:payment|checkout|credit card|wallet|purchase)\b/i.test(text))return 'payment';
  if(/\b(?:missing (?:dependency|input|file)|not installed|unavailable|not found|no such file|offline)\b/i.test(text))return 'unavailable';
  if(/\b(?:blocked|cancelled|canceled|interrupted|safety|unsafe|restricted|out of memory|rate limit)\b/i.test(text))return 'blocked';
  return '';
}
function userLimit(text){
  return /\b(?:ask (?:me|first)|wait (?:for|until)|hold off|stop|pause|cancel|do not|don't|never|no more|only (?:one|use|read)|without (?:using|opening|reading)|no tools|before (?:you|proceeding)|once only)\b/i.test(text);
}
function publicPage(url){
  try{
    const u=new URL(url);
    return /^https?:$/.test(u.protocol)&&!u.username&&!u.password&&!restricted(url)&&
      !/\b(?:login|checkout|order|cart|account|invoice|payment|pay|purchase|delete|submit|send)\b/i.test(u.pathname+u.search);
  }catch{return false;}
}

function create(deps){
  if(!deps.desktopTools||deps.chatOnly||typeof deps.pipWork!=='function')return null;
  let used=false, pending=null, reporting=null, last=null, missed=null;
  // An attempt belongs to its tab and address, or its named draft. These
  // identities never leave this run. Still allow only one host check total.
  const seen=[];
  const tried=name=>seen.some(r=>r.name===name&&(name==='draft_read'?r.draft===last.draft:
    r.page===last.page&&r.tab===last.tab));
  function signal(kind,reason,code,strategy='verify'){
    // Optional instrumentation must never cause a retry or fail a delivery.
    try{deps.pipWork({kind,reason,code,strategy})?.catch?.(()=>{});}catch{}
  }
  function sameTarget(check,page){
    if(!check||check.early&&!advised(check.from,check.mode))return false;
    if(check.page&&check.page!==page)return false;
    if(check.tool==='browse'&&deps.cartTab&&(!check.tab||check.tab!==deps.cartTab()))return false;
    return true;
  }
  // Experience changes when a permitted observation is useful. Every
  // eligibility, scope and budget check remains in the normal tool path.
  function advised(reader,mode){
    try{return deps.pipRecovery?.(reader,mode)===true;}catch{return false;}
  }
  function learned(){
    if(used||!last||last.reason||last.ok&&(last.observedPage||last.name==='draft_search'))return false;
    return !!last.mode&&advised(last.name,last.mode);
  }
  function observe(name,args,{ok,resultText,actionPage,tab,observedPage,verified,reader}){
    const before=last;
    const web=name==='read_page'||name==='read_article';
    if(web&&reader===undefined)reader=activeReader(name,args,{ok,resultText,actionPage,tab,
      page:deps.getViewUrl?deps.getViewUrl():actionPage,activeTab:deps.cartTab?deps.cartTab():tab});
    last={name,page:actionPage,tab,ok,observedPage,reason:ok?'':barrier(resultText),
      explicitUrl:!!args.url,filtered:!!(args.query||args.offset),draft:args.name};
    if(web&&!reader&&!last.explicitUrl&&!last.filtered)last.reason||='blocked';
    if(web&&reader)last.mode=ok?reader.empty?'empty':null:'error';
    if(name==='draft_search'&&!ok)last.mode='error';
    if(web||name==='draft_read'||name==='preview_errors')seen.push(last);
    // Learn from both normal and host-selected reader changes. The names
    // come from the tool dispatcher. No content or target leaves this run.
    const pair=before&&!before.reason&&!last.reason&&!last.filtered&&!last.explicitUrl&&(
      before.name==='draft_search'&&!before.ok&&name==='draft_read'&&args.name&&before.draft===args.name||
      ((before.name==='read_page'&&name==='read_article')||(before.name==='read_article'&&name==='read_page'))&&
      before.mode&&reader&&before.page===actionPage&&before.tab===tab);
    const checking=reporting?.name===name;
    if(!pair&&!checking&&!missed)return;
    let data;
    if(ok)try{data=JSON.parse(resultText);}catch{}
    const body=data?.text||data?.content;
    const proved=!!(ok&&data&&!data.access_denied&&data.readable!==false&&typeof body==='string'&&body.trim()&&
      (name==='draft_read'?data.name===args.name:reader&&observedPage&&data.url===actionPage));
    if(checking)reporting.proved=name==='preview_errors'?ok&&verified===true&&!!data:proved&&
      (name==='draft_read'?args.name===reporting.args.name:actionPage===reporting.page);
    if(missed&&proved&&(missed.tool==='draft'?name==='draft_read'&&args.name===missed.args.name:
      web&&missed.tab===tab&&missed.page===actionPage))missed=null;
    if(pair)try{deps.pipWork({kind:'retrieval',from:before.name,mode:before.mode,ok:proved,
      early:checking&&reporting.early===true})?.catch?.(()=>{});}catch{}
  }
  // Choose a different extraction method on the *same* target, never a new
  // address, a click, an executable expression, a write, or a repeated call.
  function candidate({page,stalled,gate,previewOpen,needsErrors,arrivalTab}){
    if(!last)return;
    if(arrivalTab){
      if(last.name==='click_link'&&last.ok&&last.tab===arrivalTab&&last.page!==page&&publicPage(last.page)&&publicPage(page))
        return {name:'read_page',page,tab:arrivalTab,tool:'browse',args:{action:'read_page'},code:'page_read',label:'Checking whether the requested page finished loading.'};
      return;
    }
    if(last.page===page&&!last.explicitUrl&&!last.filtered&&publicPage(page)&&
      (last.name==='read_page'||last.name==='read_article')&&(!last.ok||!last.observedPage||stalled)){
      const name=last.name==='read_page'?'read_article':'read_page';
      if(!tried(name))return {name,page,tab:last.tab,tool:'browse',args:{action:name},code:'page_read',label:'Checking the same tab with a different text reader.'};
    }
    if(last.name==='draft_search'&&!last.ok&&typeof last.draft==='string'&&last.draft.trim()&&!tried('draft_read')){
      return {name:'draft_read',tool:'draft',args:{action:'read',name:last.draft},code:'draft_read',label:'The draft search failed. Reading that draft directly.'};
    }
    if(needsErrors&&previewOpen&&last.page===page&&/^fieldwork-preview:\/\/project\//i.test(page)&&
       !gate.hasUnresolvedDefects&&!tried('preview_errors')){
      return {name:'preview_errors',page,tool:'verify_preview',args:{action:'errors'},code:'preview_check',label:'Checking the active preview for runtime errors.'};
    }
  }
  function reasonFor({answer,error,request,restricted,payment,manual}){
    return payment?'payment':manual?'manual':restricted?'blocked':userLimit(request)?'stopped':
      last?.reason||barrier(error)||barrier(answer);
  }
  return {
    signal,observe,reasonFor,sameTarget,learned,
    resume(){
      if(reporting?.early){
        if(!reporting.proved)missed=reporting;
        reporting=null;
      }
    },
    get pending(){
      if(pending?.early&&!advised(pending.from,pending.mode))pending=null;
      return pending;
    },
    get reporting(){return reporting;},
    steer(){pending=reporting=last=missed=null;},
    tryCheck(context){
      if(used||context.hold||last?.reason||context.remaining<2||context.steered||context.early&&!learned())return false;
      const check=candidate(context);
      if(!check)return false;
      if(context.early){
        if(check.code!=='page_read'&&check.code!=='draft_read')return false;
        check.from=last.name;
        check.mode=last.mode;
        check.early=true;
        check.label='Pip recognized this reader failure. '+check.label;
      }
      used=true;
      pending=check;
      signal('review',context.stalled?'stalled':'unverified',check.code,'inspect');
      return true;
    },
    take(page,tools){
      const check=pending;
      pending=null;
      if(!sameTarget(check,page)||!tools.some(t=>t.function?.name===check.tool))return null;
      reporting=check;
      signal('recovery','unverified',check.code,'change');
      return check;
    },
    gap({actions,answer,cut,remainingPlan,gate,unsaved,steered,visualQuestion}){
      if(!answer.trim())return ['missing','empty','No usable answer was returned.'];
      if(cut)return ['limit','cut','The response reached its output limit.'];
      if(steered)return;
      // A visual answer can replace a failed reader on a lookup. It cannot
      // verify an action, a navigation, multiple sources or a saved result.
      // Both the failed reads and the actual image receipt remain on file.
      const answered=visualQuestion&&!last?.reason&&!unsaved&&!remainingPlan&&
        (!missed||missed.page===last.page&&missed.tab===last.tab)&&
        actions.length&&actions.every(a=>a.name==='read_article'||a.name==='read_page')&&
        !barrier(answer)&&!barrier(visualQuestion)&&!userLimit(visualQuestion)&&
        /\b(?:what|where|which|how|who|when|read|summari[sz]e|describe|tell|identify|transcribe)\b/i.test(visualQuestion)&&
        !/\b(?:click|press|submit|fill|select|type|open|navigate|send|book|buy|add|order|download|save|edit|change|run|create|verify|compare|sources|only|text reader)\b/i.test(visualQuestion)&&
        !/\b(?:unable|unclear|unreadable|unresolved|cannot|can['’]t|could not|couldn['’]t|unknown|not visible|not sure|did not|failed|incomplete|please|guess|done|completed)\b/i.test(answer);
      if(!answered&&(missed||reporting&&!reporting.proved))return [last?.reason||'unverified',missed?.code||reporting.code,'The additional read did not confirm the requested result.'];
      if(remainingPlan&&actions.some(a=>a.ok&&a.name==='set_plan'))
        return ['missing','plan',remainingPlan+' unfinished plan step'+(remainingPlan===1?' remains.':'s remain.')];
      if(unsaved)return ['missing','delivery','The requested file has no confirmed save for its latest revision.'];
      if(gate.regressed||gate.hasUnresolvedDefects)return ['unverified','preview','The latest preview still has unresolved errors or a regression.'];
      const tail=actions.findLast(a=>!['set_plan','update_project','context_curate'].includes(a.name));
      if(!answered&&tail&&(!tail.ok||tail.verified===false&&/^preview_/.test(tail.name))&&
          (readKinds.has(tail.name)||/^(?:sandbox_|draft_|preview_|run_python|calculate|read_|search_|open_site|spawn_specialists|collaboration_team)/.test(tail.name))){
        const label=tail.name.replaceAll('_',' ');
        return [last?.reason||'error','tool','The last '+label+' check did not succeed.'];
      }
    }
  };
}
// A reader can fail on a live, visible page. Bind the last observation to
// the active tab, never a source read in the background or a filtered excerpt.
function activeReader(name,args,{ok,resultText,actionPage,page,tab,activeTab}){
  if(!['read_page','read_article'].includes(name)||args.url||args.query||args.offset||
    page!==actionPage||tab!==activeTab||!publicPage(page))return null;
  if(!ok&&(barrier(resultText)||/"access_denied"\s*:\s*true/.test(resultText)))return null;
  if(ok){
    let data;
    try{data=JSON.parse(resultText);}catch{return null;}
    if(!data||data.access_denied||data.url&&data.url!==page)return null;
    if(data.url===page&&typeof data.text==='string'&&!data.text.trim())return {page,tab,empty:true};
  }
  return {page,tab};
}
module.exports={create,activeReader,userLimit,barrier};
