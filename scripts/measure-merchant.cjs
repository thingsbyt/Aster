'use strict';
// Offline browser integration replay. Extract the installed dispatcher functions,
// replacing the Electron surface with local Playwright fixtures. No live domains.
const path=require('node:path'),fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const req=require('node:module').createRequire(path.resolve('main.js'));
const pw=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const site='https://store.example',cart=site+'/cart',item=site+'/products/lamp';
const src=fs.readFileSync('main.js','utf8');
function section(start,stop){const i=src.indexOf(start),j=src.indexOf(stop,i+1);assert.ok(i>=0&&j>i,start);return src.slice(i,j)}
const {UnitControlSession,currentUnitControls}=req('./unit-control-surface');
const {assertPublicSurface}=req('./private-surface');
const {SiteGate,siteDomain}=req('./site-gate');
const {webUrl:publicUrl}=req('./policy');
const urls=req('./open-site-target'),verification=req('./verification-help');
const gate=new SiteGate({list:()=>['store.example','duckduckgo.com'],ask:async()=>false});
const version=req('./package.json').version;
(async()=>{
 const b=await pw.chromium.launch({headless:true,executablePath:process.env.CHROMIUM_BINARY||undefined});
 try{
 const p=await b.newPage(),dev=await p.context().newCDPSession(p);
 await dev.send('Page.enable');
 const cartPage='<title>My cart</title><main><h1>Shopping cart</h1>Qty 2 $20 <a href="/products/lamp">Lamp</a><button onclick="document.body.dataset.changed=1">Save item for later</button><iframe src="https://checkout.paypal.com/pay"></iframe></main>';
 await p.route('**/*',r=>{
   const u=r.request().url();
   const body=u===cart?cartPage:u===item?'<title>Lamp</title><main><button onclick="this.textContent=123">More details</button><iframe src="https://checkout.paypal.com/pay"></iframe></main>':u===site+'/blocked'?'<title>Access Denied</title>The requested URL was rejected.':u==='https://checkout.paypal.com/pay'?'<input type=password value=fixture>':'<title>Home</title>';
   return r.fulfill({contentType:'text/html',body});
 });
 const summary={version,childQueries:0,approvals:0,changes:0},worlds=new Map(),sourceLog=[];
 let top,priorAbort=false,homeLoads=0,submissions=0;
 const wc=Object.assign(new (require('node:events').EventEmitter)(),{
   getURL:()=>p.url(),isDestroyed:()=>false,isLoadingMainFrame:()=>false,
   mainFrame:null,
   executeJavaScriptInIsolatedWorld:async(id,[spec])=>{
     if(!worlds.has(id)){
       const frameId=(await dev.send('Page.getFrameTree')).frameTree.frame.id;
       const r=await dev.send('Page.createIsolatedWorld',{frameId,worldName:'test'+id});
       worlds.set(id,r.executionContextId);
     }
     const r=await dev.send('Runtime.evaluate',{contextId:worlds.get(id),expression:spec.code,returnByValue:true,awaitPromise:true});
     if(r.exceptionDetails)throw Error(r.exceptionDetails.exception.description);
     return r.result.value;
   }
 });
 verification.trackResponse?.(wc);
 const view={webContents:wc};
 async function loadPage(u){
   assert.equal(gate.inScope(u)&&gate.allowed(u),true);
   const response=await p.goto(u);worlds.clear();wc.emit('did-navigate',{},u,response.status());
   top={url:p.url()};wc.mainFrame=top;top.framesInSubtree=[top,...p.frames().slice(1).map(f=>({url:f.url(),parent:top,executeJavaScript:()=>{summary.childQueries++;throw Error('Unexpected frame read')}}))];
   if(u==='https://duckduckgo.com/'){
    homeLoads++;
    if(priorAbort)throw Object.assign(Error(" (-3) loading 'https://store.example/'"),{errno:-3});
   }
 }
 const session=new UnitControlSession({inspectSurface:assertPublicSurface,current:()=>true,
  location:()=>({url:p.url(),wc,view,preview:false}),domains:()=>['store.example'],destinations:(_p,targets)=>targets.forEach(x=>assert.ok(gate.allowed(x))),
  review:async()=>{summary.approvals++;return false},wait:async()=>{}});
 const sandbox={view,normalView:view,currentUnitControls,require:req,siteDomain,siteGate:gate,assertPublicSurface,publicUrl,loadPage,URL,console,
  ...req('./link-display'),...req('./search-links'),...req('./site-intent'),...urls,...verification,...req('./browser-pursuit'),...req('./evidence-log'),
  activeChatId:'fixture',lastLinks:[],lastFields:[],lastSelects:[],lastControls:[],lastPage:'',cartViews:new WeakMap(),controller:new AbortController(),
  control:{hasPending:()=>false,beginRequest:()=>new AbortController().signal,endRequest:()=>{}},
  publishAgent:()=>{},safeRecordedUrl:t=>t,mcpManager:{protection:{observation:(_,raw)=>raw}},
  createResearchBrowser:async()=>({readObserved:async url=>url===item?{url,title:'Catalog',text:'A desk lamp',links:[]}:{url,title:'Access Denied',text:'You do not have permission to access this page.',links:[]},close:async()=>{}}),
  visualSnapshot:null,pendingPageImage:null,focusedSite:'store.example',observedUrls:new urls.ObservedUrlLedger(publicUrl),
  recentParallelSources:{record:p=>sourceLog.push(p)},verificationNoticesForUrl:()=>[],isSearchResults:()=>false,ensureReadableCurrent:()=>{},
  controlNotice:{execute:(_n,_a,_u,fn)=>fn()},event:()=>{},submitSearch:async q=>{submissions++;return JSON.stringify({route:p.url(),q});},
  submitSiteSearch:async q=>JSON.stringify({route:p.url(),q})};
 const program=(src.includes('function cartNeedsReview(')?src.split('\n').find(l=>l.startsWith('function cartNeedsReview(')):'')+'\n'+
  section('async function pageSnapshot(','async function enterSearch(')+section('async function dispatchTool(','async function compactMessages(');
 const app=vm.createContext(sandbox);vm.runInContext(program,app);
 const run=(name,args={})=>session.invoke(()=>app.dispatchTool(name,args));
 await loadPage(site+'/blocked');
 const denial=JSON.parse(await run('read_page'));
 summary.denialExcluded=denial.readable===false&&!sourceLog.length;
 sandbox.observedUrls.addMany([site+'/blocked',item]);
 const batch=JSON.parse(await run('read_sources_together',{urls:[site+'/blocked',item]}));
 summary.parallel=batch.pages.map(q=>q.readable);
 assert.equal(batch.pages[1].readable,true);
 summary.webRoute=JSON.parse(await run('search_web',{query:'independent reviews'})).route;
 if(src.includes('openSearchHome(')){
  await loadPage(site+'/');priorAbort=true;
  summary.lateAbortRoute=JSON.parse(await run('search_web',{query:'independent reviews'})).route;
  priorAbort=false;
  assert.equal(summary.lateAbortRoute,'https://duckduckgo.com/');
  assert.equal(homeLoads,2,'Each search must load exactly once');
  assert.equal(submissions,2,'Each search must submit exactly once');
 }
 gate.setTaskScope(['store.example']);summary.exclusiveRoute=JSON.parse(await run('search_web',{query:'lamp'})).route;gate.setTaskScope(null);
 // Controls and links have independent numbers on a busy product page.
 // A guessed cart URL, then a bare link retry, must never open history.
 const collision=site+'/catalog';
 await loadPage(collision);
 await p.setContent('<title>Catalog</title><main>'+
  Array.from({length:7},(_,i)=>'<a href="/visited/'+i+'">Viewed product '+i+'</a>').join('')+
  Array.from({length:5},(_,i)=>'<button>Setting '+i+'</button>').join('')+
  '<button onclick="document.body.dataset.cart=1">2Cart with 2 items</button></main>');
 const mixed=JSON.parse(await run('read_page'));
 assert.equal(mixed.links[5].number,6);assert.equal(mixed.controls[5].number,6);
 assert.notEqual(mixed.links[5].text,mixed.controls[5].text);
 for(const args of [{number:7,expected_url:cart},{number:6}]){
  await assert.rejects(run('click_link',args),e=>e.linkTargetMiss===true&&
    /click_control", number=6, expected_label="2Cart with 2 items"/.test(e.message)&&!/Viewed product/.test(e.message));
  assert.equal(p.url(),collision);assert.equal(await p.evaluate(()=>document.body.dataset.cart),undefined);
  await run('read_page');
 }
 await run('click_control',{number:6,expected_label:mixed.controls[5].text});
 assert.equal(await p.evaluate(()=>document.body.dataset.cart),'1');
 assert.equal(summary.approvals,0);summary.collisionRecovered=true;
 await loadPage(cart);
 const initial=JSON.parse(await run('read_page'));
 const act=async(name,args)=>{try{return await run(name,args)}catch(e){if(e.code==='SURFACE_WITHHELD')return 'WITHHELD';throw e}};
 summary.cart=await act('click_control',{number:initial.controls[0].number,expected_label:initial.controls[0].text});
 summary.changes=await p.evaluate(()=>Number(document.body.dataset.changed||0));
 const target=await act('click_link',{number:1,expected_url:item});
 summary.link=target==='WITHHELD'?target:JSON.parse(target).url;
 await loadPage(item);await run('read_page');
 const action=await act('click_control',{expected_label:'More details'});
 summary.detail=action==='WITHHELD'?action:JSON.parse(action).unit_action.status;
 summary.detailChanged=await p.locator('button').textContent()==='123';
 summary.visual=await act('visual_pointer',{action:'click',x:5,y:5});
 console.log(JSON.stringify(summary));
 assert.equal(summary.childQueries,0);assert.equal(summary.changes,0);assert.equal(summary.visual,'WITHHELD');
 if(version==='0.21.1'||src.includes('openSearchHome(')){
   assert.deepEqual(summary.parallel,[false,true]);
   assert.equal(summary.denialExcluded,true);assert.equal(summary.webRoute,'https://duckduckgo.com/');
   assert.equal(summary.exclusiveRoute,site+'/');assert.equal(summary.approvals,1);assert.match(summary.cart,/did not approve/);
   assert.equal(summary.link,item);assert.equal(summary.detailChanged,true);
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
