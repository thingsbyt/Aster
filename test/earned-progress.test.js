'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {UnitAdapter}=require('../unit-adapter'),{BrowserPursuit}=require('../browser-pursuit');
const {compile}=require('../director-method'),{create}=require('../defender-review');
const {KERNEL_TOOLS,MCP_KERNEL_TOOL,mapKernelCall}=require('../unit-kernel-tools');
const {RunControl}=require('../run-control'),{runUnitAgent}=require('../unit-loop');
test('new live rules need independent confirmation twice on one model across restarts',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-replication-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 let a=await new UnitAdapter(folder).load();
 const r=await a.proposePatch({kind:'domain',domain:'example.com',title:'Inspect page first',trigger:'read details',
 guidance:'Inspect visible details before selecting a row.',baseline:{steps:6,controlMisses:1,loopWarnings:1}},{modelTag:'first'});
 let n=0;
 async function trial(proof,modelTag='first',excluded=false,status='completed'){
  const runId='run-'+(++n),x=await a.selectForRun({runId,modelTag,goal:'Read details',url:'https://example.com/list'});
  if(!a.stats().promoted)assert.equal(x.trialRule.id,r.rule.id);
  const request={runId,modelTag,receipt:{status,steps:3},proof,excluded};
  const result=await a.settleMeasuredTrial(request);
  assert.equal((await a.settleMeasuredTrial(request)).settled,false);
  return result;
 }
 assert.ok((await trial(null)).unscored);
 assert.ok((await trial(false)).unscored);
 assert.ok((await trial(true,'first',true)).unscored);
 assert.equal(a.data.rules[0].wins,0);
 assert.equal((await trial(true)).actions[0]?.action,'replicate');
 assert.equal(a.stats().promoted,0);
 assert.equal((await trial(true,'next')).actions[0]?.action,'replicate');
 a=await new UnitAdapter(folder).load();
 assert.equal(a.stats().promoted,0);
 assert.equal((await trial(true,'next')).actions[0]?.action,'promoted');
 assert.equal(a.stats().promoted,1);
 await trial(false,'next',false,'incomplete');await trial(null,'next',true);
 assert.equal(a.stats().promoted,1);
 await trial(false,'next',false,'incomplete');assert.equal(a.stats().promoted,0);
});
test('stock evidence belongs to the current product, variant and location',()=>{
 for(const key of ['/other','/thing?color=white','/thing?size=small','/thing']){
  const p=new BrowserPursuit('Find a lamp in Elm Park store for pickup right now.');
  const view=(url,text)=>p.observe('read_page',{url:'https://market.example'+url,text},true);
  view('/thing','Elm Park: 6 in stock. Ready now.');assert.ok(p.readyNow);
  view(key,key==='/thing'?'Elm Park: not in stock':'Westport: 13 in stock');
  assert.equal(p.gap('I found a lamp.'),'store');assert.equal(p.stockCount,null);assert.ok(!p.readyNow);
 }
});
test('an offer is not checkout evidence and a dispatched addition stays single-use',()=>{
 const p=new BrowserPursuit('Add the book to my basket and verify the quantity.');
 const url='https://market.example/item',read=text=>p.observe('read_page',{url,text},true);
 p.dispatched(url,'Add to basket');read('Added to your cart. Add a warranty for $12?');
 assert.equal(p.gap('Ready'),'cart');assert.ok(p.next('cart'));assert.equal(p.next('cart'),'');
 assert.ok(p.repeatedAdd('click_control',{expected_label:'Add to basket'},url+'#footer'));
 assert.ok(!p.repeatedAdd('click_control',{expected_label:'View basket'},url));
 read('Basket summary. Quantity 1');assert.equal(p.gap('Ready'),'cart');
 read('Basket summary. Book. Qty: 1. $25.');assert.equal(p.gap('Reviewed'),'');
 read('Basket summary. Cart is empty.');assert.equal(p.gap('Ready'),'cart');
 for(const s of ['Never add anything to the cart','How do I add it to my cart?','Find a lamp. No checkout.'])assert.equal(new BrowserPursuit(s).cart,false);
});
test('production tool catalog routes all published actions or asks for missing arguments',()=>{
 const keys=new Set();
 for(const {function:f} of [...KERNEL_TOOLS,MCP_KERNEL_TOOL])for(const action of f.parameters.properties?.action?.enum||['ask']){
  const key=f.name+'.'+action;assert.ok(!keys.has(key));keys.add(key);
  const r=mapKernelCall(f.name,{action});
  assert.ok(r.kind!=='error'||r.code==='invalid_schema',key);
 }
 assert.ok(keys.has('sandbox.infer'));
 assert.equal(keys.size,93);
});
test('visual evidence from a different surface cannot prove an interactive build',()=>{
 const d=create('Build an interactive game with controls.');
 d.action('draft_preview',{},'{}',{ok:true,consoleChecked:true});
 const click=previewSurface=>d.action('visual_pointer',{},'{}',{ok:true,verified:true,previewSurface});
 click(false);assert.ok(d.review('Verified interactions.').gaps.length);
 click(true);assert.equal(d.review('Verified interactions.').gaps.length,0);
 d.action('sandbox_write_file',{path:'game.js'},'{}',{ok:true});
 assert.ok(d.review('Verified interactions.').gaps.length);
});
test('a source rewrite retires previously passing test evidence',()=>{
 const d=create('Implement a function and run the tests.');
 d.action('sandbox_run_python',{code:'assert 1'},'{"exitCode":0}',{verified:true,ok:true});
 assert.equal(d.review('Passed').gaps.length,0);
 d.action('sandbox_write_file',{path:'function.py'},'{}',{ok:true});
 assert.ok(d.review('Passed').gaps.length);
});

test('method choice respects explicit instructions, negative and mixed requests',()=>{
 const request='Use browse(action="read_page") and evidence(action="record"). Return only the code.';
 const d=compile(request);
 const copy=JSON.stringify(KERNEL_TOOLS);
 assert.deepEqual(d.focus(KERNEL_TOOLS).map(t=>t.function.name),['browse','evidence','ask_user']);
 assert.deepEqual(d.missing([{name:'read_page',ok:true},{name:'record_evidence',ok:false}]),['evidence.record']);
 assert.equal(JSON.stringify(KERNEL_TOOLS),copy);
 assert.equal(d.present('**AB-7**'),'AB-7');assert.equal(d.present('x **y**'),'x **y**');
 assert.equal(compile(request+' Use markdown.').present('**X**'),'**X**');
 assert.equal(compile(request+' Then export the report.').focus(KERNEL_TOOLS),KERNEL_TOOLS);
 for(const text of ['Do not '+request,'Example: '+request,'How would I '+request,'Skip '+request,'Why '+request,'No tools. '+request,'Use browse(action="click_control")'])assert.equal(compile(text),null);
});
test('a missed mandatory calculation gets one opportunity to run and cannot silently pass',async()=>{
 for(const repair of [true,false]){
  let turn=0,count=0;const control=new RunControl();
  const r=await runUnitAgent({control,activeSignal:control.signal,history:[],getViewUrl:()=>'',model:'test',maxSteps:6,modelContext:131072,
   endpoint:'http://127.0.0.1:1234/v1',event:()=>{},readCompletion:async r=>r.json(),
   fetchFn:async()=>Response.json(++turn===2&&repair?{role:'assistant',tool_calls:[
    {type:'function',id:'call-2',function:{name:'sandbox',arguments:JSON.stringify({action:'calculate',steps:[{name:'total',unit:'1',expression:'2 3 +'}]})}}]}:{content:'5'}),
   runLegacyTool:async n=>{assert.equal(n,'calculate_quantities');count++;return JSON.stringify({ok:true,result:5});}},
   'Use sandbox(action="calculate") to check 2 + 3. Return only the result.');
  assert.equal(count,Number(repair),r.answer);assert.equal(r.trace.status,repair?'completed':'incomplete',r.answer);
  assert.ok(turn<=3);
 }
});

test('curiosity changes the next observation only when the first suggestion was actually tried',()=>{
 const {Cycle,curiosity,available}=require('../defender-adaptation');
 for(const kind of ['evidence','source','edit','preview','interaction','python']){
  const misses={},rows=[],gate=()=>({learn:true,act:true});
  const start=()=>new Cycle({misses,rows,gate,save:()=>{},draw:()=>0,fork:()=>({stepTurn:()=>({stuckActive:false}),passport:{thing_id:'ephemeral',generation:1}})});
  const failure={kind,scope:1,failed:true};
  function plan(){
   const x=start();x.observe(failure);x.observe(failure);
   assert.ok(x.snapshot().reason);return x;
  }
  const a=plan(),probe=a.open.explore;
  assert.ok(available[kind].includes(probe));a.finish(false);assert.deepEqual(misses,{});
  const b=plan();b.observe({step:probe,ok:true});b.finish(false);
  assert.equal(misses[kind+'.'+probe],1);assert.deepEqual(rows,[]);
  const c=plan();assert.notEqual(c.open.explore,probe);
  c.observe({step:c.open.explore,ok:true});c.observe({blocked:true});c.finish(false);
  assert.deepEqual(curiosity({...misses,private:'unsaved',bad:2}),{[kind+'.'+probe]:1});
 }
});

test('output-shape checks use the requested structure and cannot invent or reorder values',()=>{
 const {outputShape,preservesValues}=require('../director-method');
 const d=outputShape('Read the manifest. Return only the platform, code, and time separated by spaces.');
 assert.equal(d.bad('12 ZQ42 5pm'),false);assert.equal(d.bad('Platform 12 code ZQ42 time 5pm'),true);
 assert.equal(outputShape('Write an essay.'),null);
 assert.equal(outputShape('Return only the name or title separated by spaces.'),null);
 assert.ok(outputShape('Report the value only.').bad('Here it is.'));
 assert.ok(outputShape('Read an entry at source.example. Report the value only.'));
 assert.equal(outputShape('Example request. Report the value only.'),null);
 const source='Platform 125, tag ZX-7, fare $32.50';
 assert.ok(preservesValues(source,'125 ZX-7 32.50'));
 assert.ok(!preservesValues('Balance -25, growth 7%','25 7'));
 for(const val of ['12 ZX-7 32.50','ZX-7 125 32.50','125 ZX-7 32','125 ZX-9 32.50','125 125',''])assert.ok(!preservesValues(source,val));
});
test('a format correction gets no second action and rejects fabricated values',async()=>{
 for(const correction of ['HZ-4532','HZ-453','action']){
  let count=0,calls=0;const control=new RunControl();
  const call={type:'function',id:'read',function:{name:'browse',arguments:'{"action":"read_page"}'}};
  const original='The value is HZ-4532.';
  const x=await runUnitAgent({control,activeSignal:control.signal,getViewUrl:()=>'https://registry.example/',model:'test',
    endpoint:'http://127.0.0.1:1234/v1',event:()=>{},history:[],modelContext:131072,maxSteps:5,
    fetchFn:async(_,options)=>{
      count++;
      if(count===1)return Response.json({role:'assistant',tool_calls:[call]});
      if(count===2)return Response.json({content:original});
      assert.equal(JSON.parse(options.body).tool_choice,'none');
      return Response.json(correction==='action'?{role:'assistant',tool_calls:[call]}:{content:correction});
    },readCompletion:async r=>r.json(),runLegacyTool:async()=>{calls++;return JSON.stringify({url:'https://registry.example/',text:'Current value HZ-4532'});}},
    'Read the current registry. Report the value only.');
   assert.equal(calls,1);assert.equal(count,3);assert.ok(x.answer.startsWith(correction==='HZ-4532'?correction:original),x.answer);
 }
});

test('64 interleaved requests keep two adapter bindings and base tasks isolated on a live loopback transport',async t=>{
 const http=require('node:http'),{once}=require('node:events');
 const {AdapterRack,decorate}=require('./adapter-rack');
 let rows=[{id:34,path:'/models/author.gguf',scale:0},{id:2,path:'/models/analysis.gguf',scale:0}],writes=0,requests=0;
 const server=http.createServer((req,res)=>{
   if(req.method!=='GET'||req.url!=='/lora-adapters')writes++;
   requests++;res.setHeader('Content-Type','application/json');
   res.end(JSON.stringify(requests%2?rows:[...rows].reverse()));
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.closeAllConnections();server.close()});
 const route={model:'trial',endpoint:'http://127.0.0.1:'+server.address().port+'/v1'};
 const rack=new AdapterRack(),x=await rack.scan(route);
 const map=x.rows.map(row=>({skill:row.id===34?'creative':'code',uid:row.uid,scale:row.id===34?0.6:1}));
 await rack.save(route,x.key,map);
 await Promise.all(Array.from({length:64},(_,i)=>{
  const choice=rack.pick(route,['Create HTML','Refactor Python','Hello'][i%3]);
  return rack.run(choice,async()=>{
   await new Promise(r=>setTimeout(r,i%5));
   const {lora}=await decorate({},route,fetch);
   assert.deepEqual(Object.fromEntries(lora.map(a=>[a.id,a.scale])),{34:i%3===0?0.6:0,2:i%3===1?1:0});
  });
 }));
 const choice=rack.pick(route,'Create HTML');
 await assert.rejects(decorate({},{...route,model:'other'},fetch,choice),/changed/);
 rows[0].scale=1;await assert.rejects(decorate({},route,fetch,choice),/defaults/);
 rows[0]={...rows[0],scale:0,path:'/models/replaced.gguf'};
 await assert.rejects(decorate({},route,fetch,choice),/missing/);
 assert.equal(writes,0);assert.equal(requests,68);
});
