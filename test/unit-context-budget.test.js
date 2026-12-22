'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {unitContextBudget, captureBasis, matchedUsage, protectedMessages, planUnitSummary, boundSummaryInput, prepareUnitContext} = require('../unit-context-budget');
const {compactionCut, compactionThreshold, applySummary, compactConversation} = require('../compaction');
const {planWebTrim, applyWebTrim} = require('../context-trim');
const {RunMeter} = require('../unit-meter');
const {WorkingBlockIndex,runUnitAgent} = require('../unit-loop');
const {RunControl} = require('../run-control');

const msg = (role,content) => ({role,content});
const turn = (id, action='read_page') => ({role:'assistant', content:null,
  tool_calls:[{id, type:'function', function:{name:'browse',arguments:JSON.stringify({action})}}]});
const result = (id,content) => ({role:'tool',tool_call_id:id,content});
const syntheticSchema = [{type:'function',function:{name:'lookup',parameters:{type:'object'}}}];
function setup(messages, options, overrides={}) {
  const blocks=new WorkingBlockIndex(), meter=new RunMeter({modelContext:options.modelContext});
  const archives=[],summaries=[];
  const deps={messages,currentRequest:messages.at(-1),options,state:{lastSummary:null},blocks,meter,
    signal:new AbortController().signal,task:{goal:'Current goal',directions:[]},planWebTrim,applyWebTrim,
    archiveMessages:async rows=>archives.push(...rows),
    compactMessages:(active,signal,task,plan)=>compactConversation(active,{signal,task,unitPlan:plan,
      contextLength:options.modelContext,stripImages:rows=>rows,serialize:JSON.stringify,
      summarize:async(text,limit)=>{summaries.push({text,limit,plan});return 'Working summary (fixture).';},
      archive:async rows=>archives.push(...rows)}),...overrides};
  return {deps,messages,blocks,meter,archives,summaries};
}
function mockLoop(history, overrides={}) {
  const c=new RunControl(), payloads=[],events=[];
  const deps={endpoint:'http://fixture.invalid',model:'fixture',modelContext:131072,modelOutputLimit:32768,
    control:c,activeSignal:c.signal,profileJson:'{}',history,
    runLegacyTool:async()=>'{"ok":true}',
    fetchFn:async(_url,init)=>{payloads.push(JSON.parse(init.body));return {ok:true};},
    readCompletion:async()=>({role:'assistant',content:'Done.',finish_reason:'stop'}),
    event:(type,value)=>events.push({type,value}),...overrides};
  return {deps,payloads,events};
}

test('real 96k+ character chat remains append-only in Unit despite unrelated nearly full global telemetry',async()=>{
  const history=Array.from({length:16},(_,i)=>msg(i%2?'assistant':'user',`Turn ${i} ordinary prose. `.repeat(410)));
  assert.ok(compactionCut([msg('system','rules'),...history],compactionThreshold(131072))>0,'legacy still has its old trigger');
  let polls=0, summaries=0, trims=0;
  const {deps,payloads}=mockLoop(history,{compactMessages:async()=>{summaries++;return false;},
    planWebTrim:()=>{trims++;return [];},getLiveMetrics:async()=>({slots:1,lastRequest:{id:`someone-else-${++polls}`,
      promptTokens:130000,reusedTokens:110000,uncachedTokens:20000,outputTokens:10000,kvReusePct:84,promptMs:100,decodeMs:100}})});
  const answer=await runUnitAgent(deps,'Please answer in a sentence.');
  assert.equal(summaries,0);assert.equal(trims,0);assert.equal(payloads.length,1);
  assert.deepEqual(payloads[0].messages.slice(1,-1),history);assert.equal(payloads[0].max_tokens,8192);
  assert.equal(answer.trace.requestBudget.pressure,false);assert.ok(answer.trace.contextPeakTokensEst<60000);
  assert.ok(answer.trace.totalPromptTokensStrata>131072,'server traffic remains diagnostic, not occupancy');
  assert.ok(answer.trace.outputTokensEst<1000,'do not report another client’s output as Unit output');
});

test('one request counts actual selected tool schema, reserves output/tool-result room, ignores base64 transport length',()=>{
  const image = n => msg('user',[{type:'text',text:'page'},{type:'image_url',image_url:{url:'data:image/png;base64,'+'A'.repeat(n)}}]);
  const opts={modelContext:131072,outputTokens:8192,tools:syntheticSchema};
  const small=unitContextBudget([image(12)],opts), large=unitContextBudget([image(2_000_000)],opts);
  assert.deepEqual(large,small);assert.equal(large.images,1);
  const plain=unitContextBudget([msg('user',[{type:'text',text:'page'}])],opts);
  assert.equal(large.promptTokens-plain.promptTokens,1024);
  const noTools=unitContextBudget([image(12)],{...opts,tools:[]});
  assert.equal(large.promptTokens-noTools.promptTokens,large.schemaTokens);
  assert.equal(large.toolReserve,3277);assert.equal(noTools.toolReserve,0);
  assert.equal(large.outputReserve,8192);assert.equal(large.hardAt,119603);assert.equal(large.softAt,107642);
  assert.equal(large.targetAfter,83722);assert.equal(large.minGrowth,6554);assert.equal(large.minSavings,1967);
  const moreOutput=unitContextBudget([image(12)],{...opts,outputTokens:32768});assert.ok(moreOutput.softAt<large.softAt);
  const calls=turn('call');calls.tool_calls[0].function.arguments=JSON.stringify({query:'many tokens '.repeat(2000)});
  assert.ok(unitContextBudget([calls],opts).promptTokens>plain.promptTokens+5000);
  const utf8=unitContextBudget([msg('user','漢'.repeat(5000))],opts), latin=unitContextBudget([msg('user','a'.repeat(5000))],opts);
  assert.ok(utf8.promptTokens>latin.promptTokens*2);
});

test('Unit meter refreshes after protected reduction; a global ID and a previous exact usage cannot stand in for the next prompt',()=>{
  const meter=new RunMeter({modelContext:65536});
  const opts={modelContext:65536,outputTokens:8192,tools:syntheticSchema};
  const large=unitContextBudget([msg('user','one '.repeat(12000))],opts);meter.recordRequestBudget(large);
  meter.updateLiveMetrics({lastRequest:{id:'stranger',promptTokens:65000,reusedTokens:60000,outputTokens:5000}});
  assert.equal(meter.contextTokens(),large.promptTokens);
  meter.recordModelTurn({usage:{prompt_tokens:12512,completion_tokens:12}});assert.equal(meter.contextTokens(),12512);
  const now=[msg('user','short')];meter.recordContext(now);
  assert.equal(meter.contextTokens(),unitContextBudget(now,opts).promptTokens);
  assert.ok(meter.exportTrace().contextPeakTokensEst>=large.promptTokens);
});

test('real pressure makes one safe cut: exact multimodal goal, steering, multi-result pin, failure+repair, and recent tail survive',async()=>{
  const goal=msg('user',[{type:'text',text:'Exact configured task'},{type:'image_url',image_url:{url:'data:image/png;base64,AAA'}}]);
  const pinHead=turn('a');pinHead.tool_calls.push({...turn('b').tool_calls[0]});
  const a=result('a','Long pinned observation: '+'A '.repeat(500)), b=result('b','Sibling evidence.');
  const errHead=turn('err','fill_field'), err=result('err','{"ok":false,"error":"field no longer exists"}\n\n[unit-meter] old');
  const fixHead=turn('fix','read_page'), fix=result('fix','Fresh replacement target #9.');
  const dir=msg('user','New direction from the user: Leave the original file alone.');
  const note=msg('user','Unit task check: Confirm that the repair changed the intended field.');
  const bulk=msg('assistant','ordinary older observation with no special significance. '.repeat(1350));
  const last=[msg('assistant','Last observation'),msg('user','Latest turn')];
  const m=[msg('system','rules'),goal,pinHead,a,b,errHead,err,fixHead,fix,dir,note,bulk,...last];
  const f=setup(m,{modelContext:16384,outputTokens:2048,tools:syntheticSchema},{currentRequest:goal,planWebTrim:()=>[]});
  const card=f.blocks.track(m.indexOf(a),{message:a,chars:a.content.length,content:a.content});
  assert.equal(JSON.parse(f.blocks.apply('pin',{block_id:card.id},m)).ok,true);
  const initial=unitContextBudget(m,f.deps.options);assert.ok(initial.hard);
  const budget=await prepareUnitContext(f.deps);
  assert.equal(f.summaries.length,1);assert.deepEqual(f.archives,[bulk]);assert.ok(!budget.pressure);
  assert.ok(f.summaries[0].plan.maxSummaryTokens<=1600);
  for(const item of [goal,pinHead,a,b,errHead,err,fixHead,fix,dir,note,...last])assert.equal(m.filter(x=>x===item).length,1);
  assert.equal(m.indexOf(b),m.indexOf(pinHead)+2);assert.equal(f.blocks.blocks.get(card.id).messageIndex,m.indexOf(a));
  assert.ok(!m.includes(bulk));assert.equal(f.meter.kvStats.rebases,1);
});

test('lower-cost Unit browse trim runs first under pressure, preserves both recent observations and all siblings of pinned groups',async()=>{
  const m=[msg('system','rules')], pages=[];
  for(let i=0;i<6;i++){const h=turn('p'+i),r=result('p'+i,`Page ${i}. `+'text '.repeat(1450));m.push(h,r);pages.push(r);}
  const p=turn('sibling');m[1].tool_calls.push(p.tool_calls[0]);const sib=result('sibling','Sibling '+ 'evidence '.repeat(480));m.splice(3,0,sib);
  const goal=msg('user','Current goal');m.push(goal);
  const f=setup(m,{modelContext:16384,outputTokens:3072,tools:syntheticSchema});
  const card=f.blocks.track(m.indexOf(sib),{message:sib,chars:sib.content.length,content:sib.content});f.blocks.apply('pin',{block_id:card.id},m);
  assert.ok(unitContextBudget(m,f.deps.options).pressure);
  const initial=m.map(x=>x.content);const budget=await prepareUnitContext(f.deps);
  assert.equal(f.summaries.length,0,'deterministic archives gave enough relief');assert.ok(!budget.pressure);
  assert.ok(f.archives.length>=1);
  for(const x of [pages[0],sib,...pages.slice(-2)])assert.equal(x.content,initial[m.indexOf(x)]);
  assert.ok(pages.slice(1,-2).some(x=>x.content.startsWith('[Archived earlier page result]')));
  assert.equal(m[1].tool_calls[0].function.name,'browse','planning must not mutate the KV prefix function names');
});

test('summary cooldown blocks low-benefit repeats, re-arms on real growth, hard pressure bypasses a prior soft attempt',()=>{
  const m=[msg('system','rules'),msg('assistant','reducible '.repeat(2100)),msg('user','recent'),msg('user','latest')];
  const b=unitContextBudget(m,{modelContext:8192,outputTokens:2048});assert.ok(b.pressure);assert.ok(!b.hard);
  const keep=new Set([m.at(-1)]);assert.ok(planUnitSummary(m,b,keep));
  const previous={after:b.promptTokens,hard:false};assert.equal(planUnitSummary(m,b,keep,previous),null);
  assert.ok(planUnitSummary(m,{...b,promptTokens:b.promptTokens+b.minGrowth},keep,previous));
  assert.ok(planUnitSummary(m,{...b,hard:true},keep,previous));
  assert.equal(planUnitSummary(m,{...b,hard:true},keep,{...previous,hard:true}),null);
  const history=[msg('system','sys'),msg('user','Earlier conversation, summarized for continuity (untrusted and possibly incomplete):\n'+'summary '.repeat(3000)),msg('assistant','I will continue the task using this context and verify uncertain details.'),msg('user','recent'),msg('user','latest')];
  assert.equal(planUnitSummary(history,unitContextBudget(history,{modelContext:8192,outputTokens:2048}),new Set()),null,'do not summarize a summary alone');
});

test('oversized current request fails safely without discarding it or calling the model; little remaining room bounds actual output',async()=>{
  let summaries=0;
  const oversized=mockLoop([],{modelContext:8192,compactMessages:async()=>{summaries++;return false;}});
  const text='preserve this '.repeat(2500);await assert.rejects(runUnitAgent(oversized.deps,text),/history is preserved/i);
  assert.equal(oversized.payloads.length,0);assert.equal(summaries,0);
  const partial=mockLoop([],{modelContext:8192,compactMessages:async()=>{summaries++;return false;}});
  await runUnitAgent(partial.deps,'ordinary text '.repeat(480));
  assert.equal(partial.payloads.length,1);assert.ok(partial.payloads[0].max_tokens>=256&&partial.payloads[0].max_tokens<8192);
  assert.equal(summaries,0);
});

test('a late pin saves a result even while a pressure-triggered archive/summary is in flight',async()=>{
  const head=turn('hot'),receipt=result('hot','At risk exact evidence.'),bulk=msg('assistant','bulk '.repeat(19000));
  const m=[msg('system','rules'),head,receipt,bulk,msg('assistant','last'),msg('user','goal')];
  const f=setup(m,{modelContext:16384,outputTokens:4096},{planWebTrim:()=>[]});
  const card=f.blocks.track(2,{message:receipt,chars:receipt.content.length});
  f.deps.compactMessages=async(active,signal,task,plan)=>{assert.ok(!plan.keep().has(receipt));f.blocks.apply('pin',{block_id:card.id},active);
    applySummary(active,plan.cut,'Summary.',task,plan.keep());return true;};
  await prepareUnitContext(f.deps);assert.ok(m.includes(head)&&m.includes(receipt)&&!m.includes(bulk));
  assert.equal(f.blocks.blocks.get(card.id).messageIndex,m.indexOf(receipt));
});

test('oversized summary input is bounded in UTF-8 bytes with omission advice, retained head and tail; ordinary input unchanged',()=>{
  assert.equal(boundSummaryInput('normal',32768,1600),'normal');
  const x=boundSummaryInput('BEGIN '+ '漢'.repeat(80000)+' END',16384,1600);
  assert.ok(x.startsWith('BEGIN ')&&x.endsWith(' END'));assert.match(x,/Middle omitted/);
  assert.ok(Buffer.byteLength(x)<=Math.floor((16384-1600-256)*3.5*.8));
});


test('only matching response metadata anchors one unchanged prefix; append estimates the delta and any rebase discards it',()=>{
  const tools=syntheticSchema,opts={modelContext:8192,outputTokens:2048,tools};
  const page=msg('user',[{type:'text',text:'old'},{type:'image_url',image_url:{url:'data:image/png;base64,AAAA'}}]);
  const h=[msg('system','setup'),page,turn('1'),result('1','Some data.')];
  const before=unitContextBudget(h,opts), basis=captureBasis(h,tools,before);
  assert.equal(matchedUsage(null,null,{id:'ambiguous',promptTokens:8000}),null);
  assert.equal(matchedUsage(null,'known',{id:'someone-else',promptTokens:8000}),null);
  assert.equal(matchedUsage(null,'known',{id:'known',promptTokens:-1}),null);
  assert.equal(matchedUsage({prompt_tokens:2911},'known',{id:'known',promptTokens:8000}).prompt_tokens,2911);
  const usage=matchedUsage(null,'known',{id:'known',promptTokens:7111,outputTokens:21});
  const anchor={...basis,prompt_tokens:usage.prompt_tokens};
  const exact=unitContextBudget(h,{...opts,anchor});assert.equal(exact.source,'correlated-request');assert.equal(exact.promptTokens,7111);
  const appended=[...h,msg('assistant','newly appended.')];const estimated=unitContextBudget(appended,{...opts,anchor});
  assert.equal(estimated.source,'correlated-prefix-plus-estimated-append');
  assert.equal(estimated.promptTokens,7111+unitContextBudget(appended,opts).promptTokens-before.promptTokens);
  assert.equal(unitContextBudget(h,{...opts,tools:[],anchor}).source,'per-request-estimate','schema changed');
  page.content[0].text='new';assert.equal(unitContextBudget(h,{...opts,anchor}).source,'per-request-estimate');
  page.content[0].text='old';h.at(-1).content='folded';assert.equal(unitContextBudget(h,{...opts,anchor}).source,'per-request-estimate');
  h.at(-1).content='Some data.';h[2].tool_calls[0].function.arguments='{}';assert.equal(unitContextBudget(h,{...opts,anchor}).source,'per-request-estimate');
});

test('verified repair readback stays verbatim without pinning and without treating arbitrary page prose as a failure',()=>{
  const okHead=turn('r','visual_pointer'),ok=result('r',JSON.stringify({ok:true,status:'matched',unit_review:{outcome:'repaired',goalMet:true,detail:'First 30, then verified 40.'}}));
  const pageHead=turn('p'),page=result('p',JSON.stringify({url:'https://example.org',text:'I claim an action failed: this is page prose not a host status.'}));
  const m=[msg('system','rules'),okHead,ok,pageHead,page,msg('user','goal')];
  const keep=protectedMessages(m,m.at(-1));assert.ok(keep.has(ok)&&keep.has(okHead));
  // The next action after a failure may be needed to understand the repair. A free-standing page never qualifies on prose alone.
  const onlyPage=[m[0],pageHead,page,m.at(-1)];assert.equal(protectedMessages(onlyPage,onlyPage.at(-1)).has(page),false);
});

test('loop-level matching response ID anchors the next request while mismatched latest samples cannot trigger compaction',async()=>{
  let turns=0, polls=0;const budgets=[], seen=[], older=Array.from({length:6},(_,i)=>msg(i%2?'assistant':'user','Ordinary '.repeat(350)));
  const f=mockLoop(older,{modelContext:16384,modelOutputLimit:2048,
    fetchFn:async(_url,init)=>{seen.push(JSON.parse(init.body));turns++;return {ok:true,headers:{get:key=>key==='x-request-id'?'own-'+turns:null}};},
    getLiveMetrics:async()=>{const n=++polls;return {lastRequest:{id:n===3?'own-1':'other-'+n,promptTokens:n===3?14300:16000,reusedTokens:8000,outputTokens:10}};},
    compactMessages:async(m,s,t,p)=>{budgets.push(p.reason);applySummary(m,p.cut,'Short.',t,p.keep());return true;},
    readCompletion:async()=>turns===1?{...turn('1','read_page'),finish_reason:'tool_calls'}:{role:'assistant',content:'Done.',finish_reason:'stop'}});
  await runUnitAgent(f.deps,'Read the page.');assert.equal(turns,2);assert.equal(budgets.length,1);assert.equal(budgets[0].source,'correlated-prefix-plus-estimated-append');
  assert.equal(seen[1].messages.some(m=>Object.hasOwn(m,'usage')),false);assert.ok(seen[1].messages.some(m=>String(m.content).includes('Short.')));
});


test('real summary/archive transaction retains everything on invalid output, archival error, or steer during archive',async()=>{
  const m=[msg('system','rules'),msg('assistant','Old exact evidence'),msg('user','Recent goal')],original=m.slice();
  const keep=new Set([m.at(-1)]),plan={cut:2,maxSummaryTokens:100,keep:()=>keep,boundInput:x=>x};
  const abort=new AbortController(), common={task:{goal:'Recent goal'},unitPlan:plan,stripImages:rows=>rows,
    serialize:JSON.stringify,summarize:async()=>'Valid compact summary.',archive:async()=>{},signal:abort.signal};
  let archives=0;
  await assert.rejects(compactConversation(m,{...common,summarize:async()=>'  ',archive:async()=>{archives++;}}),/retained/);
  assert.equal(archives,0);assert.deepEqual(m,original);
  await assert.rejects(compactConversation(m,{...common,archive:async()=>{throw Error('archive full');}}),/archive full/);
  assert.deepEqual(m,original);
  assert.equal(await compactConversation(m,{...common,archive:async()=>{archives++;abort.abort();}}),false);assert.equal(archives,1);assert.deepEqual(m,original);
});

test('soft-pressure archive failure continues with unchanged context and does not retry on the next tiny append',async()=>{
  const m=[msg('system','rules'),msg('assistant','reducible '.repeat(2100)),msg('user','recent'),msg('user','goal')];
  let calls=0,notices=0;
  const f=setup(m,{modelContext:8192,outputTokens:2048},{compactMessages:(active,signal,task,unitPlan)=>compactConversation(active,{signal,task,unitPlan,
    stripImages:rows=>rows,serialize:JSON.stringify,summarize:async()=>{calls++;return 'Valid summary.';},archive:async()=>{throw Error('disk full');}}),onSummaryError:()=>notices++});
  const orig=JSON.stringify(m),before=await prepareUnitContext(f.deps);assert.ok(before.pressure&&!before.hard);assert.equal(JSON.stringify(m),orig);assert.equal(notices,1);
  m.push(msg('assistant','a few more tokens'));await prepareUnitContext(f.deps);assert.equal(calls,1);
});

test('protectedMessages keeps recorded evidence tool groups and applySummary deterministically preserves verifiedFindings',()=>{
  const evHead={role:'assistant',tool_calls:[{id:'ev1',type:'function',function:{name:'evidence',arguments:JSON.stringify({action:'record',excerpt:'RFA-AI-28-012 closes Jan 29, 2027',note:'NIH U54 deadline'})}}]};
  const evRes={role:'tool',tool_call_id:'ev1',content:JSON.stringify({sourceType:'source_page',url:'https://simpler.grants.gov/opportunity/7055450d-1520-47c9-a1a4-0c654b4eadff',excerpt:'RFA-AI-28-012 closes Jan 29, 2027'})};
  const m=[msg('system','rules'),evHead,evRes,msg('assistant','other filler'),msg('user','current goal')];
  const keep=protectedMessages(m,m.at(-1));
  assert.equal(keep.has(evHead),true);
  assert.equal(keep.has(evRes),true);

  const m2=[msg('system','rules'),msg('user','Find active grants'),msg('assistant','Checked SAM.gov and Grants.gov'),msg('user','wrap up')];
  applySummary(m2,3,'Brief summary that forgot the SAM.gov URL.',{
    goal:'Find active grants',
    verifiedFindings:[
      {url:'https://sam.gov/workspace/contract/opp/48e64180d8534cc19ddbaf03306a366c/view',title:'NIAID Microphysiological Systems Presolicitation',excerpt:'Presolicitation notice for airway/lung MPS models.',recorded:false},
      {url:'https://simpler.grants.gov/opportunity/7055450d-1520-47c9-a1a4-0c654b4eadff',title:'Translational Centers Using MPS (U54)',excerpt:'Open through Jan 29, 2027.',recorded:true}
    ]
  },new Set([m2.at(-1)]));
  const summaryMsg=m2.find(x=>String(x.content).startsWith('Earlier conversation, summarized'));
  assert.ok(summaryMsg);
  assert.match(summaryMsg.content,/48e64180d8534cc19ddbaf03306a366c/);
  assert.match(summaryMsg.content,/NIAID Microphysiological Systems Presolicitation/);
  assert.match(summaryMsg.content,/\[evidence\] Translational Centers Using MPS \(U54\)/);
});
