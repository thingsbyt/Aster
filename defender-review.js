'use strict';
const {compile,checkpoints,aliases}=require('./director-brief');
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const cap=s=>String(s||'').slice(0,140000);
const failWord=/\b(?:access denied|permission denied|declined|could not access|unable to access|captcha|sign in required|login required|could not verify|cannot verify|unavailable|blocked by|no access|unable to verify|could not run|cannot run|could not open)\b/i;
function parse(value){try{return typeof value==='string'?JSON.parse(value):value;}catch{return null;}}
function normalizedSource(raw){
 try{
  const u=new URL(raw);
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password||/(^|\.)(?:duckduckgo\.com|bing\.com|google\.[a-z.]+|search\.yahoo\.com)$/i.test(u.hostname)&&/^\/(?:search|html|lite|$)/i.test(u.pathname))return '';
  u.hash='';for(const key of [...u.searchParams.keys()])if(/^utm_|^(?:gclid|fbclid)$/i.test(key))u.searchParams.delete(key);
  return u.href.replace(/\/$/,'');
 }catch{return '';}
}
function comparison(text){
 const cells=line=>line.trim().replace(/^\|/,'').replace(/(?<!\\)\|$/,'').split(/(?<!\\)\|/).map(x=>x.trim());
 const lines=text.split(/\r?\n/);let best={headers:[],data:[]};
 for(let i=1;i<lines.length;i++){
  if(!lines[i-1].includes('|')||!lines[i].includes('|')||!/^[:| \t-]+$/.test(lines[i])||!lines[i].includes('--'))continue;
  let j=i+1;while(j<lines.length&&lines[j].includes('|')&&lines[j].replace(/[ |:-]/g,''))j++;
  if(j-i-1>best.data.length)best={headers:cells(lines[i-1]),data:lines.slice(i+1,j).map(cells)};
  i=j-1;
 }
 return best;
}
const metricNames={
 blocks:'city blocks',blockcount:'city blocks',cityblocks:'city blocks',buildingcount:'buildings',
 calls:'draw calls',drawcalls:'draw calls',triangles:'triangles',trianglecount:'triangles',assetcount:'assets',assets:'assets'
};
function measuredClaims(answer){
 const out=[];
 for(const m of answer.replace(/\*/g,'').matchAll(/(?:^|[^\w.,~+-])(\d{1,3}(?:,\d{3})+|\d+)\s+(city blocks?|draw calls?|triangles?|buildings?|assets?)\b/gi)){
  if(/\b(?:earlier|old|before|previously|original|initial|target|from|was|goal|around|about|roughly|approximately)\s*.{0,13}$/i.test(answer.slice(Math.max(0,m.index-33),m.index)))continue;
  out.push([m[2].toLowerCase().replace(/s?$/,'s'),Number(m[1].replace(/,/g,''))]);
 }
 return out;
}
function inspectOutput(brief,answer){
 const text=cap(answer).trim(),items=[];
 const add=(name,ok,hint)=>items.push({name,state:ok?'seen':'missing',hint});
 if(brief.listCount){
  const total=(text.match(/^[ \t]{0,3}(?:[-*+•]|\d+[.)])\s+\S/gm)||[]).length;
  add('List items '+total+' / '+brief.listCount,brief.minList?total>=brief.listCount:total===brief.listCount,'Return '+(brief.minList?'at least ':'')+brief.listCount+' list items. Found '+total+'.');
 }
 if(brief.table){
  const {headers,data}=comparison(text),rows=data.length;
  add('Table rows '+rows+(brief.rows?' / '+brief.rows:''),rows>0&&rows>=(brief.rows||1),'Include the requested comparison table'+(brief.rows?' with '+brief.rows+' rows':'')+'.');
  for(const k of brief.fields){
   const index=headers.findIndex(h=>aliases[k].test(h));
   if(index===-1)continue;
   const empty=data.flatMap((r,i)=>!r[index]||/^(?:[-_.?]+|tbd|todo|\[insert .+\])$/i.test(r[index])?[i+1]:[]);
   if(empty.length)add('Empty '+k+' in row '+empty.join(', '),false,'Fill '+k+' for row '+empty.join(', ')+'. If a value is unavailable, say so. Never guess.');
  }
 }
 for(const key of brief.fields||[])add('Coverage of '+key,aliases[key].test(text),'Address '+key+' explicitly. If unavailable say so.');
 for(const section of brief.numbered||[]){
  const match=aliases[section.label];
  const found=match instanceof RegExp?match.test(text):(' '+norm(text)+' ').includes(' '+norm(section.label)+' ');
  add('Topic '+section.i+' mentioned',found,'Check numbered item '+section.i+' in the original request. Address its heading explicitly.');
 }
 if(brief.wordMax){
  const words=text?text.split(/\s+/).length:0;
  add('Words '+words+' / '+brief.wordMax,words>0&&words<=brief.wordMax,'Shorten to '+brief.wordMax+' words or fewer.');
 }
 if(brief.json){
  let valid=false;try{JSON.parse(text);valid=true;}catch{}
  add('Valid JSON',valid,'Use valid JSON without markdown fences or extra commentary.');
 }
 return items;
}
const deny=/\b(?:stop|cancel|pause|wait|hold off|instead|skip|just answer|only answer|don.t|do not|no more|never mind)\b/i;
function create(input,{event=()=>{},lessons={},enabled=true}={}){
 let goal=String(input||''),brief=compile(goal),stale=0,revision=0,checks=[],last='',attempted=false,redirected=false,priorFailure=false;
 let blocked=false,visual=null,render=false,awaiting=false,interaction=false,preview=false,failedRuntime=false,anchorMisses=0,readRecovered=false,testsRun=false,planCount=0,planOpen=0;
 const sources=new Set(),recorded=new Set(),refs=new Map(),metrics=new Map(),dropped=new Map(),issues=new Set();
 const initial=brief.kind;
 const evaluation=require('./defender-outcomes');
 let firstGaps=null,lastGaps=null,experiment=null;
 function rows(){
  const out=[];
  if(brief.sourceMin)out.push({name:'Sources read '+sources.size+' / '+brief.sourceMin,state:sources.size>=brief.sourceMin?'seen':'pending'});
  if(recorded.size||anchorMisses)out.push({name:'Sources clipped '+recorded.size,state:anchorMisses&&!readRecovered?'pending':'seen'});
  if(brief.tests)out.push({name:'Test execution',state:testsRun?'seen':'pending'});
  if(brief.items.length)out.push({name:brief.items.length+' numbered instructions tracked',state:'review'});
  if(planCount)out.push({name:'Plan steps marked done '+(planCount-planOpen)+' / '+planCount,state:planOpen?'pending':'review'});
  if(preview||revision||visual){
   out.push({name:'Current preview',state:failedRuntime?'missing':preview?'seen':'pending'});
   if(brief.kind==='build'&&/\b(?:interactive|controls?|playable|game|click|zoom)\b/i.test(goal))out.push({name:'Observed interaction change',state:interaction?'seen':'pending'});
   if(visual||render||awaiting)out.push({name:awaiting?'Visual issue needs recheck':visual==='polish'?'Visual polish suggested':visual==='pass'?'Critic passed current view':'Latest image captured',state:awaiting?'missing':visual==='pass'?'seen':'review'});
  }
  if(stale)out.push({name:'Earlier measurements retired '+stale,state:'seen'});
  if(attempted)out.push({name:'One targeted correction requested',state:'review'});
  return out.concat(checks.map(({name,state})=>({name,state}))).slice(0,26);
 }
 function snapshot(stage='working'){
  const lines=rows();
  if(experiment&&!lines.length)lines.push({name:'Recovery review',state:experiment.state});
  if(!enabled||(!lines.length&&brief.kind==='general'))return null;
  const trace=[];
  if(brief.sourceMin||sources.size)trace.push({label:'Sources',state:sources.size>=Math.max(1,brief.sourceMin||0)?'seen':'pending',detail:sources.size+' distinct pages read. '+recorded.size+' with saved evidence.'});
  if(revision)trace.push({label:'Edits',state:'seen',detail:revision+' draft changes observed. '+stale+' earlier measurements retired.'});
  if(preview||failedRuntime||visual)trace.push({label:'Preview',state:failedRuntime||visual==='broken'?'missing':preview?'seen':'review',detail:failedRuntime?'Runtime problems in the latest preview.':visual==='broken'?'Visual check found a problem.':preview?'Preview opened and console checked.':'Preview requires another check.'});
  if(interaction||testsRun)trace.push({label:'Tests',state:'seen',detail:[interaction?'Observed a change after an interaction.':'',testsRun?'Verified test output.':''].filter(Boolean).join(' ')});
  if(planCount)trace.push({label:'Plan',state:planOpen?'review':'seen',detail:(planCount-planOpen)+' of '+planCount+' plan steps marked done. Separate evidence still required.'});
  return {kind:brief.kind,stage,lines,revision,...(experiment?{experiment}:{}),...(trace.length?{trace}:{})};
 }
 function emit(stage){
  const row=snapshot(stage);if(!row)return;
  const key=JSON.stringify(row);if(last!==key){last=key;event('oversight',row);}
 }
 function instructions(){
  if(!enabled)return '';
  const cues=checkpoints(brief);
  const learned=evaluation.hint(lessons,brief.kind);if(learned)cues.push(learned);
  if(brief.kind==='build'){
   cues.push('Re-test the latest draft after edits. Check specific requested functions, failure cases and visual details. A receipt for one control does not prove others. Report counts only from the final version.');
   if(/\b(?:3d|three\.?js|city|traffic|vehicles?)\b/i.test(goal))cues.push('Check contact and scale at ground level, route continuity across both ends and throughout motion, recognizable landmarks, surface detail and functional camera controls. Inspect close and wide views. Asset totals alone cannot prove quality.');
   if(lessons.revision>0)cues.push('A prior task needed a recheck after edits. Collect measurements after your last change.');
  }
  if(brief.sourceMin&&lessons.anchors>0)cues.push('A prior evidence recovery worked. Clip one short contiguous passage from each source while it is open, using its exact URL.');
  return cues.join(' ');
 }
 function update(text){
  if(!enabled)return;
  if(deny.test(text))redirected=true;
  goal+=String('\n'+text);brief=compile(goal);checks=[];emit();
 }
 function action(name,args,raw,{ok=false,verified=false,changed=false,flat=false,consoleChecked=false,previewSurface=false}={}){
  if(!enabled)return;
  const value=parse(raw);
  if(ok&&['open_site','open_tab','switch_tab','go_back','click_link','read_page','read_article','read_web_pdf','open_collected_source','read_sources_together','record_evidence'].includes(name)){
   const pages=name==='read_sources_together'?value?.pages:[value];
   if(Array.isArray(pages))for(const page of pages){
    const url=normalizedSource(page?.url);
    if(!url||page.readable===false||page.sourceType==='search_results')continue;
    if(name==='record_evidence'){
     if(page.sourceType!=='source_page'||!page.excerpt)continue;
     recorded.add(url);if(/^EV-\d+$/i.test(page.ref))refs.set(page.ref.toUpperCase(),url);
     if(anchorMisses)readRecovered=true;
    }else if(!String(page.text||page.content||'').trim())continue;
    sources.add(url);
   }
  }
  if(name==='record_evidence'&&!ok&&/anchor|excerpt|contains|passage/i.test(String(raw))){anchorMisses++;readRecovered=false;}
  const sourceEdit=ok&&['sandbox_write','sandbox_write_file','sandbox_delete'].includes(name)&&/\.(?:py|m?[jt]sx?|cjs|html?|css|rb|rs|java|cpp)$/i.test(String(args.path||args.name||value?.name||''));
  if(ok&&(changed||sourceEdit||name==='draft_restore_version'||name==='draft_delete')){
   revision++;stale+=metrics.size;for(const [k,v] of metrics)dropped.set(k,v);
   metrics.clear();interaction=false;render=false;preview=false;failedRuntime=false;visual=null;testsRun=false;
  }
  if(['draft_preview','sandbox_preview'].includes(name)){
   preview=ok&&consoleChecked&&!flat;failedRuntime=!!(flat||value?.consoleErrors?.length||value?.blockedRequests?.length);
   if(flat)awaiting=true;else if(preview&&!priorFailure)awaiting=false;
  }
  if(ok&&name==='preview_errors'&&Array.isArray(value)){failedRuntime=!verified;}
  if(ok&&verified&&(['preview_test_key','preview_test_click'].includes(name)||(name==='visual_pointer'&&previewSurface&&preview)))interaction=true;
  if(ok&&name==='preview_scenario'&&value?.comparison==='changed')interaction=true;
  if(ok&&name==='preview_evaluate'&&preview&&value?.value!=null){
   const pairs=typeof value.value==='object'?Object.entries(value.value):[[String(args.expression||'').split('.').at(-1),value.value]];
   for(const [key,num] of pairs){
    const label=metricNames[norm(key).replace(/ /g,'')];
    if(typeof label==='string'&&Number.isFinite(num)){metrics.set(label,num);dropped.delete(label);}
   }
  }
  if(['sandbox_run_python','run_python'].includes(name)){
   const code=String(args.code||''),log=[value?.stdout,value?.stderr].filter(Boolean).join('\n');
   const edit=Array.isArray(value?.changed)&&value.changed.some(f=>/\.(?:py|m?[jt]sx?|cjs|html?|css|rb|rs|java|cpp)$/i.test(String(f?.name||f?.path||f)));
   if(edit||!ok)testsRun=false;
   const isTest=/^\s*(?:assert\s*[(\s]|(?:unittest|pytest|doctest)\.(?:main|testmod|testfile)\s*\(|(?:test_[a-z_]+|run_tests)\s*\()/im.test(code)||
     /(?:^|\s)(?:ran [1-9]\d* tests? in |[1-9]\d* passed in )/im.test(log);
   if(isTest)testsRun=!!(ok&&verified&&value?.exitCode===0&&!/\b(?:FAIL(?:ED|URE)?|[1-9]\d* failed|Traceback|ran 0 tests)\b/i.test(log.replace(/\b0 failed\b/gi,'')));
  }
  emit();
 }
 function image(){render=true;emit();}
 function verdict(v){
  if(!enabled||!['pass','polish','broken'].includes(v))return;
  visual=v;
  if(v==='broken'){awaiting=true;priorFailure=true;}
  if(v==='pass'&&render&&preview&&!failedRuntime)awaiting=false;
  emit();
 }
 function evaluate(answer){
  if(!enabled||redirected)return [];
  checks=inspectOutput(brief,answer);
  const missing=(name,hint,code)=>{checks.push({name,hint,state:'missing'});issues.add(code);};
  if(brief.sourceMin&&sources.size<brief.sourceMin)missing('Source coverage incomplete','Read '+(brief.sourceMin-sources.size)+' more distinct requested source(s) if permitted. Do not rely on search snippets.','source');
  if(brief.citeMin){
   const cited=new Set();
   for(const m of cap(answer).matchAll(/https?:\/\/[^\s<>"'\]]+|\bEV-\d+\b/gi)){
    const v=m[0].replace(/[,;.?!]+$/,'');
    const page=refs.get(v.toUpperCase())||normalizedSource(v);
    if(sources.has(page))cited.add(page);
    else if(v.endsWith(')')){
     const bare=normalizedSource(v.slice(0,-1));if(sources.has(bare))cited.add(bare);
    }
   }
   const row='Cited pages matched '+cited.size+' / '+brief.citeMin;
   if(cited.size<brief.citeMin)missing(row,'Cite '+brief.citeMin+' distinct pages actually read in this task. Use their recorded [EV-##] references or exact URLs. If blocked, state the limit.','source');
   else checks.push({name:row,state:'seen'});
  }
  if(brief.tests&&!testsRun)missing('Tests unconfirmed','Run the requested tests through an approved tool or state precisely why they could not run.','test');
  if(brief.kind==='build'||revision||preview){
   if(failedRuntime)missing('Preview error unresolved','Resolve runtime or resource errors on the current revision and check again.','revision');
   if(awaiting)missing('Broken view unresolved','Address the visual defect. Capture a fresh view and get a passing review of the latest revision.','revision');
   if((revision||preview)&&/\b(?:interactive|playable|game|controls?)\b/i.test(goal)&&/\b(?:all (?:controls|interactions)(?: were)? (?:verified|tested|work)|verified interactions|fully functional)\b/i.test(answer)&&!interaction)missing('Interaction claim lacks a changed result','Test an actual control on the current revision and confirm a state change, or withdraw the claim.','revision');
   for(const [name,value] of measuredClaims(answer)){
    if(metrics.has(name)&&metrics.get(name)!==value)missing('Count differs for '+name+' (measured '+metrics.get(name)+')','Current preview reports '+metrics.get(name)+' '+name+'. Correct the count or measure again.','revision');
    else if(dropped.has(name))missing('Outdated count for '+name,'Measure '+name+' on this revision before reporting it, or omit the old figure.','revision');
   }
  }
  return checks.filter(r=>r.state==='missing');
 }
 function review(answer,{restricted=false,remaining=true,plan=[]}={}){
  if(Array.isArray(plan)){
   planCount=plan.length;planOpen=plan.filter(s=>s?.status!=='done').length;
  }
  const gaps=evaluate(answer);
  if(enabled&&!redirected&&planOpen&&/\b(?:all (?:steps|requirements|items|tasks) (?:are )?(?:done|completed?|finished|verified)|everything (?:is )?(?:done|complete|finished|verified))\b/i.test(answer)){
   const gap={name:planOpen+' plan steps still open',state:'missing',hint:'Reconcile the plan with evidence. Do not claim every step is complete while steps remain open.'};
   checks.push(gap);gaps.push(gap);
  }
  const retry=!!(gaps.length&&!attempted&&!restricted&&!redirected&&remaining&&!failWord.test(answer)&&!blocked);
  if(attempted&&!restricted&&!redirected)lastGaps=gaps.map(g=>g.name);
  if(retry){firstGaps=gaps.map(g=>g.name);attempted=true;emit('correcting');}
  const message='One detail check before delivery. '+gaps.slice(0,8).map(g=>g.hint).join(' ')+' Stay within the original scope and existing permissions. No repeat of a declined action. Return the corrected answer, or report the remaining limits honestly.';
  return {gaps,retry,message};
 }
 function end(state){
  const summary=snapshot(state);
  if(summary)emit(state);
  const lesson=state==='completed'&&!blocked&&!redirected?{
   anchors:anchorMisses>0&&readRecovered&&recorded.size>0,
   revision:(priorFailure||issues.has('revision'))&&preview&&!failedRuntime&&!awaiting&&(!priorFailure||visual==='pass')&&!checks.some(c=>c.state==='missing')
  }:{};
  if(summary&&state==='completed'&&!blocked&&!redirected&&firstGaps&&lastGaps){
   lesson.outcome=evaluation.compare(firstGaps,lastGaps);
   summary.outcome=lesson.outcome;
   summary.trace=[...(summary.trace||[]),
    {label:'First review',detail:firstGaps.slice(0,4).join(' / '),state:'review'},
    {label:'Recheck',detail:lastGaps.length?lastGaps.slice(0,4).join(' / '):'No open checks remain in this review.',state:lastGaps.length?'missing':'seen'}
   ];
   event('oversight',summary);
  }
  return {summary,lesson};
 }
 function limit(){blocked=true;}
 return {experiment:v=>{experiment=v;emit();},instructions,review,action,verdict,image,update,emit,end,snapshot,limit,get needsVisual(){return awaiting;},get jsonOnly(){return enabled&&!!brief.json;},get kind(){return initial;}};
}
module.exports={create,inspectOutput,normalizedSource,measuredClaims};

