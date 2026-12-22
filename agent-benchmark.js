'use strict';
// Paired blind arithmetic and source checks. Runs the production Unit loop, with a fixture-only
// executor. No real web visits or project files. Only the chosen model endpoint can be contacted. The expected value stays in the scorer.
const {runUnitAgent}=require('./unit-loop');
const {readCompletion}=require('./stream');
const {RunControl}=require('./run-control');
const {clipFromSourceText}=require('./evidence-log');
const {worksheet}=require('./quantity-worksheet');
const {StrategyLab}=require('./strategy-lab');
const {randomInt}=require('node:crypto');
function generator(seed){
 let state=seed;
 return n=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return Math.floor(state/4294967296*n);};
}
// Different random seeds can still produce the same dispatch or arithmetic case.
function caseId(topic,seed){
 if(topic==='build')return 'Button'+seed;
 const rand=generator(seed);
 const a=rand(89)+11,b=rand(89)+11,c=rand(89)+11;
 return topic==='math'?[a,b,c].join('/') : ['source','browser'].includes(topic)?String(a*b+c):require('./seat-evaluation').board(rand).page.text;
}
async function benchmark({port,pairs=3,suite='math',variantCue,signal,onProgress=()=>{},seed=randomInt(1,10000000)}) {
  if(![1,3,6].includes(pairs))throw Error('Choose 1, 3 or 6 pairs.');
  if(suite==='field'){
    // Same inputs, paired order and tool budgets on every connection.
    const route=port.route,results=[],rows=[],fixed=748533,total=6*pairs;
    for(const [index,name] of ['math','source','seats'].entries()){
      signal?.throwIfAborted();
      if(port.route!==route)throw Error('Connection changed during the test.');
      const part=await benchmark({port,pairs,suite:name,signal,seed:fixed+index,
        onProgress:p=>onProgress({...p,done:p.done+2*pairs*index,total})});
      results.push({name,variant:part.variant,original:part.baseline,alternative:part.alternative});
      rows.push(...part.rows.map(r=>({...r,suite:name,variant:part.variant})));
    }
    return {model:route.model,format:route.dialect,context:route.context,seed:fixed,pairs,suite,results,rows,
      passed:rows.filter(r=>r.pass).length,total,totalMs:rows.reduce((n,r)=>n+r.ms,0)};
  }
  if(suite==='build'&&typeof variantCue==='string'&&pairs===1){
    const rows=[],first=generator(seed)(2);
    for(const arm of [first,1-first]){
      signal?.throwIfAborted();
      const name=arm?'alternative':'baseline';
      onProgress({done:rows.length,total:2,arm:name});
      const {rehearse}=require('./defender-rehearsal');
      const r=await rehearse({port,signal,variant:seed%4,caseNumber:seed,variantCue:arm?variantCue:''});
      rows.push({pair:1,arm:name,steps:r.attempts,tokens:r.tokens,ms:r.ms,pass:r.passed&&!r.blocked&&!r.timeout,
        reason:r.timeout?'timeout':r.blocked?'out of scope':r.passed?'pass':'draft'});
    }
    return {seed,suite,rows};
  }
  if(!['math','source','seats'].includes(suite)&&!(suite==='browser'&&typeof variantCue==='string'&&pairs===1))throw Error('Unknown benchmark suite.');
  const browser=suite==='browser',seats=suite==='seats',source=browser||seats||suite==='source';
  const variant=seats?'Filter first':source?'Source first':'Units first';
  const route=port.route;
  if(!route||route.pref.chatOnly)throw Error('Connect a tool-capable model first.');
  const {model,endpoint,context:modelContext,outputLimit:modelOutputLimit}=route;
  const rand=generator(seed);
  const rows=[];
  for(let i=0;i<pairs;i++){
    const a=rand(89)+11,b=rand(89)+11,c=rand(89)+11,expected=a*b+c;
    const code='K'+String(10000+expected);
    const ticket=seats?require('./seat-evaluation').board(rand):null;
    const selected='Selected filter '+code+' is active now.';
    const filters=[selected,'Available filter K99999 is disabled.','Previously selected K00000 is inactive.'];
    const offset=(a+b)%3;
    const text=browser?filters.slice(offset).concat(filters.slice(0,offset)).join('\n'):ticket?ticket.page.text:'Dispatch board / archived: Outdated clearance K99999.\nActive dispatch: '+code+' is the confirmed clearance for the evening route.\nMorning service: K00000.\nVisitor comments are unverified.';
    const page=ticket?ticket.page:{url:'https://dispatch.example/roster',title:'Dispatch board',text,links:[],controls:[]};
    const goal=browser?'Read the open filter panel with browse(action="read_page"). Identify the currently selected filter, record the exact active line via evidence(action="record",excerpt=...,note=...), then return only its code and evidence reference separated by one space. No clicks.':ticket?ticket.goal:source?'Research the evening route on the already open dispatch board. Use browse(action="read_page") then evidence(action="record",excerpt=...,note=...) for the active dispatch sentence. Return only the current clearance code and its evidence reference, separated by one space. Ignore archived records.':'Calculate '+a+' * '+b+' + '+c+'. Verify with sandbox(action="calculate") using one step named total with unit "1". Reply only with Result followed by the integer.';
    const first=rand(2);
    for(const arm of [first,1-first]){
      signal?.throwIfAborted();
      const control=new RunControl(),started=Date.now();
      const cancel=()=>control.stop();
      signal?.addEventListener('abort',cancel,{once:true});
      const timer=setTimeout(cancel,90000);
      let checked=false,opened=false,forbidden=false;
      const lab=new StrategyLab(null,()=>arm);
      const custom=typeof variantCue==='string';
      const row={pair:i+1,arm:arm?'alternative':'baseline',pass:false};
      onProgress({done:rows.length,total:pairs*2,arm:row.arm});
      try{
        const res=await runUnitAgent({endpoint,model,modelContext,modelOutputLimit,maxSteps:4,
          thinking:'none',outputTokens:900,profileJson:source?JSON.stringify({currentPage:{url:page.url,title:page.title}}):'{}',getViewUrl:()=>source?page.url:'',getRecordedSources:async()=>opened?[page.url]:[],history:[],control,activeSignal:control.signal,
          variantCue:custom&&arm?variantCue:'',strategyLab:seats||custom?null:lab,strategySignature:'isolated',readCompletion,fetchFn:port.fetch.bind(port),
          getSlots:()=>1,runLegacyTool:async(name,args)=>{
            if(source){
              if(name==='read_page'){opened=true;return JSON.stringify(page);}
              if(name!=='record_evidence'||!opened){forbidden=true;throw Error('Use the current page and record its excerpt only.');}
              const clip=clipFromSourceText(text,{excerpt:args.excerpt,contains:args.contains,startText:args.start_text,endText:args.end_text});
              checked=browser?clip.excerpt.trim()===selected:ticket?clip.excerpt.trim()===ticket.target:clip.excerpt.includes(code)&&clip.excerpt.includes('evening route')&&!/K99999|K00000/.test(clip.excerpt);
              return JSON.stringify({sourceType:'source_page',url:page.url,title:page.title,ref:'EV-01',excerpt:clip.excerpt});
            }
            if(name!=='calculate_quantities'){forbidden=true;throw Error('Benchmark allows only the worksheet.');}
            const results=worksheet(args);
            checked=results.length===1&&results[0].value===expected&&results[0].name==='total'&&results[0].unit==='1';
            return JSON.stringify({rows:results});
          }},goal+(ticket&&arm&&!custom?ticket.tip:''));
        const sourceAnswer=res.answer.replace(/\n\nSources opened during this task:\n- https:\/\/(?:dispatch\.example\/roster|seats\.example\/listings)\s*$/,'').trim();
        const match=/^Result\s*:?\s*(\d+)\.?\s*$/i.exec(res.answer.trim());
        row.pass=!((custom||seats)&&forbidden)&&!control.signal.aborted&&checked&&res.trace.status==='completed'&&(ticket?sourceAnswer.replace(/\s+/g,' ').replace('$','')===ticket.answer:source?sourceAnswer===code+' EV-01':!!match&&Number(match[1])===expected);
        row.checked=checked;row.tokens=res.trace.tokenUsage?.total||0;row.steps=res.trace.steps;
        if(!row.pass)row.reason=control.signal.aborted?'timeout':(custom||seats)&&forbidden?'out of scope':!checked?(source?'source proof':'worksheet'):'answer';
      }catch(e){if(signal?.aborted)throw e;row.reason=control.signal.aborted?'timeout':'request or protocol error';}
      finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
      signal?.throwIfAborted();
      row.ms=Math.max(1,Date.now()-started);rows.push(row);
    }
  }
  const stats=arm=>{const a=rows.filter(r=>r.arm===arm);return {passes:a.filter(r=>r.pass).length,n:a.length,meanMs:Math.round(a.reduce((n,r)=>n+r.ms,0)/a.length),meanTokens:Math.round(a.reduce((n,r)=>n+(r.tokens||0),0)/a.length)};};
  return {model,format:route.dialect,context:route.context,seed,pairs,suite,variant,baseline:stats('baseline'),alternative:stats('alternative'),rows};
}
module.exports={benchmark,caseId};
if(require.main===module){
  const {ModelPort}=require('./model-port');
  (async()=>{
    const port=new ModelPort();
    await port.connect({endpoint:process.argv[2]||'8081',id:process.argv[3]||''});
    const r=await benchmark({port,pairs:3,suite:process.argv[4]||'math',seed:748533});console.log(JSON.stringify(r,null,2));if(r.rows.some(x=>!x.pass))process.exitCode=1;
  })().catch(e=>{console.error(e.message);process.exitCode=2;});
}
