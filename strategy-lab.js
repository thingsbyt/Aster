'use strict';
// Randomized trials over the existing Unit policy. Nothing here can execute a tool,
// change an approval, raise a budget, or modify a model. No transcript is stored.
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash,randomInt}=require('node:crypto');
const PROTOCOL=1;
const digest=s=>createHash('sha256').update(String(s)).digest('hex').slice(0,20);
const trials=Object.freeze({
  calculation:{title:'Calculation',name:'Units first',proof:'A checked worksheet or Python result agrees with a reported number.',
    cue:'Before answering a numerical question, identify the requested units. Use a short sandbox calculate worksheet or Python check if permitted. Cross-check the result against a limiting case and quote the verified value with units.'},
  web_research:{title:'Research',name:'Source first',proof:'A source was read and an exact excerpt was saved this run.',
    cue:'Start from the strongest primary source. Record the decisive passage with evidence(record) as soon as you read it. Resolve any conflict against a second independent source if available, then cite the passage.'},
  creative_build:{title:'Interactive builds',name:'Test the interaction',proof:'A clean preview and a verified interaction follow the last edit. Requested files were saved.',
    cue:'Decide on one observable acceptance check before editing. Make the smallest working build, preview it, exercise its central interaction with a real test_key or test_click where applicable, and inspect errors after the last change. Use the last working revision if it regresses.'},
  coding:{title:'Code',name:'Test first',proof:'An isolated Python run passed with a recorded result.',
    cue:'Choose one concrete expected output and one edge case. If permitted, exercise them with isolated Python before the final answer. Check the returned output rather than assuming success from a zero exit alone.'},
  interactive_web:{title:'Browser tasks',name:'Readback',proof:'The browser confirmed a requested control change.',
    cue:'Locate the exact target from a fresh page read. For a requested control change, verify the new on-page value or selection after interacting. If the page cannot confirm it, say so.'}
});
const compact={
  calculation:'Use a second calculation to check units and the most error-prone operation. Report the checked value.',
  web_research:'Clip a decisive primary source passage before summarizing. Flag anything the passage leaves unresolved.',
  creative_build:'After the final edit, test the central interaction, inspect console errors and check the saved revision.',
  coding:'Run the smallest permitted Python test that can falsify the solution. Check the output.',
  interactive_web:'Read back the changed control before reporting success. Never repeat a click to confirm it.'
};
function classify(text,kind) {
  if (/\b(?:do not|don't|no|without)\s+(?:use\s+)?(?:tools?|browsing|python|execution|running)|\b(?:just explain|prompt only|rewrite|translate|brainstorm)\b/i.test(text))return null;
  if (/\b(?:calculate|compute|convert|arithmetic|how many|worksheet)\b/i.test(text)&&!['interactive_web','web_research','creative_build'].includes(kind)) return 'calculation';
  if (kind==='creative_build'&&!/\b(?:interactive|game|playable|webgl|html|app|simulation|canvas)\b/i.test(text))return null;
  if (kind==='interactive_web'&&!/\b(?:select|set|fill|choose|change|filter|click|toggle|enter)\b/i.test(text))return null;
  if (kind==='coding'&&!/\b(?:python|pytest|\.py|run|execute|test)\b/i.test(text))return null;
  return Object.hasOwn(trials,kind)?kind:null;
}
// Bind a requested method to its own evidence. A correct number from
// another tool cannot prove the instruction was followed. No tool authority
// or permission comes from this check. It is used only for scoring.
function requestedMethod(text){
  const value=String(text||'');
  if (/\b(?:either|optional|if (?:available|possible|needed)|feel free|can use|may use)\b/i.test(value) ||
      /\b(?:python|worksheet|calculator)\b.{0,18}\bor\b.{0,18}\b(?:python|worksheet|calculator)\b/i.test(value))return null;
  const m=value.match(/\b(?:use|using|run|execute|via|through|with|in|on)\s+(?:(?:only|a|the|your|an|local|sandbox|isolated)\s+)*(python(?:3)?|worksheet|calculator)\b/i);
  if(!m||/\b(?:never|without|do not|don't|must not|cannot)\s*$/i.test(value.slice(0,m.index)))return null;
  return /^python/i.test(m[1])?'sandbox_run_python':'calculate_quantities';
}
function calculationEvidence(answer,facts){
  const methods=[];
  for(const [method,category] of [['sandbox_run_python','python_result'],['calculate_quantities','calculation']]){
    const rows=facts.filter(f=>f.category===category);
    if(rows.length&&matchesNumber(answer,rows))methods.push(method);
  }
  return {matchedMethods:methods,matchedNumber:matchesNumber(answer,facts)};
}
function score(family, data={}) {
  const {status,actions=[],gate={},facts=[],drift=0,integrity=0,steers=0,declined=false,cut=false,empty=false,unsaved=false,flagged=false}=data;
  if(data.unscored || steers || declined || ['cancelled','paused_for_review','failed'].includes(status))return null;
  if(status!=='completed'||cut||empty||drift||integrity||flagged||gate.regressed||gate.remainingPlanSteps||unsaved||gate.hasUnresolvedDefects) return false;
  const ok=n=>actions.some(a=>a.name===n&&a.ok);
  if(family==='calculation'){
    const method=data.requiredMethod;
    if(method)return ok(method)&&!!data.matchedMethods?.includes(method)&&
      !(method==='sandbox_run_python'&&data.executionFailed);
    return (ok('calculate_quantities')||ok('sandbox_run_python'))&&facts.length>0&&!!data.matchedNumber;
  }
  // A predicted task family is a hypothesis. A completed local computation
  // alone cannot establish success or failure of a search the user may never
  // have requested. Keep explicit research attempts subject to the usual gate.
  if(family==='web_research'&&!data.executionFailed&&data.matchedNumber&&actions.length&&
     actions.every(a=>a.ok&&!a.source&&!a.observedPage&&data.matchedMethods?.includes(a.name))&&
     facts.length&&facts.every(f=>['calculation','python_result'].includes(f.category)))return null;
  if(family==='web_research')return ok('record_evidence')&&actions.some(a=>a.ok&&(a.source||a.observedPage||['read_web_pdf','read_article','read_sources_together','read_page'].includes(a.name)));
  if(family==='coding')return ok('sandbox_run_python')&&facts.some(f=>f.category==='python_result')&&!data.executionFailed;
  if(family==='interactive_web')return data.readback===true||actions.some(a=>a.ok&&a.verified===true&&['click_control','select_option','fill_field','visual_pointer'].includes(a.name));
  if(family==='creative_build'){
    const last=actions.findLastIndex(a=>a.ok&&a.draftChanged);
    const tail=actions.slice(last+1);
    return !gate.previewUnverified&&tail.some(a=>a.ok&&a.name==='preview_errors'&&a.verified===true)
      &&tail.some(a=>a.ok&&a.verified===true&&['preview_test_key','preview_test_click','preview_scenario','preview_evaluate'].includes(a.name));
  }
  return null;
}
const rate=rows=>rows.length?rows.filter(r=>r.pass&&!r.veto).length/rows.length:null;
function summarize(rows) {
  const sorted=rows.map(r=>r.ms).sort((a,b)=>a-b);
  const tokens=rows.filter(r=>r.tokens>0);
  return {n:rows.length,passes:rows.filter(r=>r.pass&&!r.veto).length,rate:rate(rows),
    medianMs:sorted.length?sorted[Math.floor(sorted.length/2)]:null,
    meanTokens:tokens.length?Math.round(tokens.reduce((n,r)=>n+r.tokens,0)/tokens.length):null};
}
// One-sided Fisher tail, fixed comparisons at the end of balanced blocks.
// Sequential peeking still makes this a routing heuristic, not a research claim.
const {fisher}=require('./pip-core');
function evaluate(bucket) {
  const trialsOnly=bucket.rows.filter(r=>r.phase==='trial');
  const base=summarize(trialsOnly.filter(r=>!r.arm)),alt=summarize(trialsOnly.filter(r=>r.arm));
  const p=fisher(base,alt);
  const lift=base.n&&alt.n?alt.rate-base.rate:null;
  const costOK=(!base.medianMs||alt.medianMs<=base.medianMs*1.5)&&(!base.meanTokens||!alt.meanTokens||alt.meanTokens<=base.meanTokens*1.5);
  const ready=base.n>=8&&alt.n>=8&&base.n===alt.n&&lift>=.15&&p<=.05&&costOK;
  return {base,alt,p,lift,costOK,ready};
}
function decide(b) {
  const ev=evaluate(b);
  if(b.state==='trial'&&ev.ready){b.state='promoted';b.reason='Better verified rate within cost limits';}
  else if(b.state==='trial'&&ev.base.n>=24&&ev.alt.n>=24){b.state='retired';b.reason='No qualifying advantage in 48 trials';}
  else if(b.state==='promoted'){
    const served=b.rows.filter(r=>r.phase==='serve'&&r.arm).slice(-8);
    const held=b.rows.filter(r=>r.phase==='serve'&&!r.arm).slice(-8);
    const reference=held.length>=4?rate(held):ev.base.rate;
    if(!ev.ready || served.length>=6 && (rate(served)<reference-.10||rate(served)<ev.alt.rate-.25)){
      b.state='retired';b.reason='Rolled back after regression or corrected feedback';
    }
  }
}
function blank(){return {protocol:PROTOCOL,mode:'adaptive',buckets:{}};}
class StrategyLab{
  constructor(folder,random=n=>randomInt(n)){this.file=folder?path.join(folder,'strategy-trials.json'):null;this.random=random;this.data=blank();this.queue=Promise.resolve();this.epoch=0;}
  async load(){
    if(!this.file)return this;
    try{
      const x=JSON.parse(await fs.readFile(this.file,'utf8'));
      if(x.protocol!==PROTOCOL||!['adaptive','freeze','off'].includes(x.mode)||!x.buckets||typeof x.buckets!=='object'||Array.isArray(x.buckets))throw Error('Bad version');
      for(const [k,b] of Object.entries(x.buckets)){
        if(![undefined,0,1].includes(b.variant)||typeof b.reason!=='string'||!/^[a-f0-9]{20}$/.test(k)||!Object.hasOwn(trials,b.family)||!Array.isArray(b.rows)||b.rows.length>168||!['trial','promoted','retired'].includes(b.state))throw Error('Bad group');
        for(const r of b.rows)if(!r||typeof r.pass!=='boolean'||!Number.isFinite(r.ms)||!Number.isFinite(r.tokens))throw Error('Bad record');
      }
      this.data=x;
    }catch(e){if(e.code!=='ENOENT'){this.unavailable=true;this.data.mode='off';}}
    return this;
  }
  update(fn){
    const task=this.queue.then(async()=>{
      if(this.unavailable)throw Error('Learning is paused because the local trial ledger could not be read.');
      const next=structuredClone(this.data);
      fn(next);
      if(this.file){
        const tmp=this.file+'.'+randomUUID()+'.tmp';
        await fs.writeFile(tmp,JSON.stringify(next),{flag:'wx'});
        await fs.rename(tmp,this.file);
      }
      this.data=next;
    });this.queue=task.catch(()=>{});return task;
  }
  setMode(mode){
    if(!['adaptive','freeze','off'].includes(mode))throw Error('Unknown learning mode.');
    this.epoch++;return this.update(d=>{d.mode=mode;});
  }
  reset(key){
    if(!Object.hasOwn(this.data.buckets,key))throw Error('Unknown trial group.');
    this.epoch++;return this.update(d=>{delete d.buckets[key];});
  }
  async suggest(bundle){
    const checked=require('./unit-partridge').verifyPartridge(bundle);
    if(!checked.ok||!checked.summary.seal)throw Error('Use a signed Partridge export for strategy transfer.');
    const proposals=checked.bundle.relay.strategies;
    if(!proposals.length)return 0;
    await this.update(d=>{
      d.suggestions??={};
      for(const {family,variant} of proposals)d.suggestions[family]={variant,source:checked.summary.seal.id};
    });
    return proposals.length;
  }
  clearSuggestions(){return this.update(d=>{delete d.suggestions;});}
  start({text,kind,signature}){
    const family=classify(text,kind);
    if(!family||this.data.mode==='off'||this.unavailable)return null;
    const fingerprint=digest(signature);
    let key=digest([PROTOCOL,fingerprint,family].join('|')+(require('./ticket-check').ticketGoal(text)?'|tickets-v2':''));
    let b=this.data.buckets[key];
    const hint=this.data.suggestions?.[family];
    let variant=b?.variant??(hint?.variant===1?1:0);
    if(b?.state==='retired'){
      // After statistical futility, try the other built-in cue. A regression or
      // feedback veto stops this family instead of cycling it back into service.
      if(!b.reason.startsWith('No qualifying')||b.rows.some(r=>r.veto))return null;
      variant=1-variant;key=digest(key+'|retry|'+variant);b=this.data.buckets[key];
      if(b?.state==='retired')return null;
    }
    b??={rows:[],state:'trial'};
    const phase=b.state==='promoted'?'serve':'trial';
    const frozen=this.data.mode==='freeze';
    const last=b.rows.at(-1);
    const arm=frozen ? phase==='serve' : phase==='serve' ? this.random(5)!==0 :
      b.rows.length%2 ? !last.arm : this.random(2)===1;
    return {key,fingerprint,epoch:this.epoch,id:randomUUID(),family,phase,arm,frozen,variant,
      requiredMethod:family==='calculation'?requestedMethod(text):null,
      label:arm?trials[family].name+(variant?' / short':''):'Original policy',cue:arm?(variant?compact[family]:trials[family].cue):''};
  }
  async finish(t,data){
    if(!t||t.frozen||t.epoch!==this.epoch||this.data.mode!=='adaptive')return;
    const pass=score(t.family,t.requiredMethod?{...data,requiredMethod:t.requiredMethod}:data);if(pass===null)return;
    const row={id:t.id,at:Date.now(),arm:t.arm,phase:t.phase,pass,review:!!data.review,ms:Math.max(0,Math.round(data.ms||0)),tokens:Math.max(0,Math.round(data.tokens||0))};
    await this.update(d=>{
      if(t.epoch!==this.epoch||d.mode!=='adaptive')return;
      if(!d.buckets[t.key]&&Object.keys(d.buckets).length>=128)delete d.buckets[Object.keys(d.buckets)[0]];
      const b=d.buckets[t.key]??={family:t.family,variant:t.variant||0,fingerprint:t.fingerprint,rows:[],state:'trial',reason:'Gathering paired observations'};
      if(b.rows.some(r=>r.id===row.id)||b.state==='retired')return;
      b.rows.push(row);
      if(b.rows.length>168)b.rows.splice(b.rows.findIndex(r=>r.phase==='serve'),1);
      decide(b);
    });
    return row;
  }
  feedback(id,rating){
    if(!id||this.data.mode!=='adaptive')return;
    return this.update(d=>{for(const b of Object.values(d.buckets)){
      const r=b.rows.find(x=>x.id===id);
      if(r){r.veto=rating==='dislike';decide(b);break;}
    }});
  }
  snapshot(){
    return {protocol:PROTOCOL,mode:this.data.mode,unavailable:!!this.unavailable,
      groups:Object.entries(this.data.buckets).map(([key,b])=>({key,fingerprint:b.fingerprint,family:b.family,...trials[b.family],variant:b.variant||0,name:trials[b.family].name+(b.variant?' / short':''),cue:b.variant?compact[b.family]:trials[b.family].cue,state:b.state,reason:b.reason,...evaluate(b),
        served:summarize(b.rows.filter(r=>r.phase==='serve'&&r.arm)),holdout:summarize(b.rows.filter(r=>r.phase==='serve'&&!r.arm)),
        recent:b.rows.slice(-20).map(r=>({at:r.at,arm:r.arm,pass:r.pass&&!r.veto,review:!!r.review,phase:r.phase,ms:r.ms,tokens:r.tokens}))})).sort((a,b)=>b.recent.at(-1)?.at-a.recent.at(-1)?.at)};
  }
}
// A challenger gets at most one extra check. It can request evidence but has
// no direct tool authority. A failed/declined action must never cause a retry here.
function reviewGap(t,{actions=[],facts=[],answer='',steers=0,declined=false,readback=false}={}){
  if(!t?.arm||steers||declined||!answer||actions.some(a=>!a.ok)||/\b(?:declined|blocked|cannot|unable|unavailable|no permission|not authorized)\b/i.test(answer))return '';
  const ok=name=>actions.some(a=>a.ok&&a.name===name);
  if(t.family==='calculation'){
    if(t.requiredMethod){
      if(!ok(t.requiredMethod))return 'The requested calculation method is unconfirmed. Respect all permissions and report any limitation.';
      if(!calculationEvidence(answer,facts).matchedMethods.includes(t.requiredMethod))return 'Compare your answer to the output of the requested method. Report any uncertainty without repeating the action.';
      return '';
    }
    if(ok('calculate_quantities')||ok('sandbox_run_python')){
      if(facts.some(f=>f.metrics?.length)&&!matchesNumber(answer,facts))return 'Compare your answer with the checked result. Correct the reported quantity if needed, without rerunning a completed action.';
    }else return 'The calculation has no worksheet result. If allowed, use sandbox calculate to check the requested quantity before reporting it.';
  }
  if(t.family==='web_research'&&!ok('record_evidence')&&actions.some(a=>a.source||a.observedPage))
    return 'If a key claim relies on a page you read, clip its decisive passage into the evidence log from the current materials. Do not open more sites just to satisfy this check.';
  if(t.family==='creative_build'){
    const last=actions.findLastIndex(a=>a.draftChanged);
    if(last>=0&&actions.slice(last+1).some(a=>a.name==='draft_preview')&&!actions.slice(last+1).some(a=>a.name==='preview_errors'&&a.verified))
      return 'The edited preview has no final console check. Inspect its errors if it is still available before reporting completion.';
  }
  if(t.family==='coding'&&ok('sandbox_run_python')&&!facts.some(f=>f.category==='python_result'))
    return 'Execution produced no inspectable result. Report that limitation and avoid claiming the output is verified.';
  if(t.family==='interactive_web'&&!readback&&ok('click_control'))
    return 'An interaction was dispatched without a verified readout. Inspect current page state if allowed. Do not repeat the click. Report what remains unconfirmed.';
  return '';
}
function matchesNumber(answer,facts) {
  const numbers=(String(answer).replace(/(\d),(?=\d{3}\b)/g,'$1').match(/(?<![\w.])(?<!\d,)[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?!\w|[,.]\d)/gi)||[]).map(Number);
  const f=facts.filter(x=>['calculation','python_result'].includes(x.category)).at(-1);
  const target=f?.metrics?.at(-1)?.value;
  return Number.isFinite(target)&&numbers.some(n=>Math.abs(n-target)<=1e-6*Math.max(1,Math.abs(target)));
}
module.exports={reviewGap,matchesNumber,requestedMethod,calculationEvidence,StrategyLab,score,trials,evaluate,classify,digest,fisher};
