'use strict';
// Run the desktop worker and batch dispatcher against independent fake windows.
// No live sites, credentials, model calls or screenshots are involved.
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter,getEventListeners}=require('node:events');
const {readFileSync}=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const {RunControl}=require('../run-control');
const main=require.resolve('../main.js'),src=readFileSync(main,'utf8');
function section(start,end){
 const i=src.indexOf(start),j=src.indexOf(end,i+1);
 assert.ok(i>=0&&j>i,start);return src.slice(i,j);
}
const code=section('async function captureAgent(','const retailCheck =')+
 section('async function createResearchBrowser(','async function runScenarioInCopy(')+
 section('async function runTool(','async function compactMessages(')+'\nreturn {runTool,createResearchBrowser};';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t,plans){
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const no=()=>{},yes=()=>true,never=()=>new Promise(()=>{}),id=x=>x;
 const control=new RunControl(),events=[],agents=[],workers=[],recorded=[],observed=[],artifacts=[];
 const urls=plans.map((_,index)=>'https://source'+index+'.example/item');
 class BrowserWindow{
  constructor(){
   const plan=plans[workers.length];
   workers.push(this);
   this.closed=0;
   const wc=this.webContents=new EventEmitter();
   Object.assign(wc,{
    plan,images:0,isDestroyed:()=>this.closed>0,isLoading:()=>false,stop:no,
    setWindowOpenHandler:no,getURL:()=>wc.url,
    async loadURL(url){
     wc.url=url;
     if(plan.load)return plan.load();
     wc.emit('did-finish-load');
    },
    async capturePage(){wc.images++;return plan.capture?plan.capture():never();},
    async executeJavaScript(){
     if(plan.extract)return plan.extract();
     return {title:'Source',url:wc.url,text:plan.filtered?'withheld':'article text',links:[]};
    }
   });
  }
  isDestroyed(){return this.closed>0;}
  destroy(){this.closed++;}
 }
 const env={
  require:createRequire(main),__dirname:path.dirname(main),path,control,activeChatId:'local',view:null,
  event:(type,value)=>events.push([type,value]),guardInput:no,
  controlNotice:{execute:(name,args,url,run)=>run()},
  publishAgent:(label,state)=>agents.push({label,...state}),safeRecordedUrl:id,
  session:{fromPartition:()=>({setPermissionRequestHandler:no,setPermissionCheckHandler:no,on:no,
   webRequest:{onBeforeRequest:no,onErrorOccurred:no}})},
  BrowserWindow,randomUUID:()=>String(Math.random()),configurePrivacySession:no,trackResponse:no,
  syncAdCosmeticCss:no,parallelReadCheck:false,publicUrl:id,checkRoute:no,
  siteDomain:url=>new URL(url).hostname,
  siteGate:{allowed:yes,inScope:yes,authDenied:()=>false,denied:new Set()},
  assertPublicSurface:async()=>{},lastLinks:[],focusedSite:'',
  observedUrls:{add:url=>observed.push(url),addMany:xs=>observed.push(...xs)},
  resolveParallelReadBatch:({urls})=>({items:urls.map((url,index)=>({ok:true,index,target:{url,host:new URL(url).hostname}}))}),
  hydrateWebContents:async wc=>wc.plan.hydrate?.(),
  executeWithFrameRetry:fn=>fn(),blockedObservation:no,deniedObservation:no,verificationWall:no,
  isSearchResults:()=>false,recordArtifact:async item=>artifacts.push(item),
  recentParallelSources:{record:item=>recorded.push(item)},
  mcpManager:{protection:{observation:(name,raw)=>{
   if(name!=='read_article')return raw;
   const source=JSON.parse(raw);
   return source.text==='withheld'?JSON.stringify({...source,text:'',readable:false}):raw;
  }}}
 };
 const {runTool,createResearchBrowser}=Function(...Object.keys(env),code)(...Object.values(env));
 const read=()=>runTool('read_sources_together',{urls}).then(JSON.parse);
 return {read,createResearchBrowser,control,events,agents,recorded,observed,artifacts,urls,workers,
  tick:async ms=>{t.mock.timers.tick(ms);await flush();}};
}
test('a filtered page, a hung extraction and two successes finish in input order, even with stuck captures',async t=>{
 const late=Promise.withResolvers();
 const f=fixture(t,[{filtered:true},{extract:()=>late.promise},{},{}]);
 const work=f.read();
 await flush();
 assert.equal(f.workers.filter(w=>w.closed).length,3);
 assert.ok(f.workers.every(w=>w.webContents.images>0));
 await f.tick(5000);
 assert.ok(f.events.some(([kind,value])=>kind==='activity'&&/Source reader 2 is still reading page text/.test(value)));
 await f.tick(7000);
 const {pages}=await work;
 assert.deepEqual(pages.map(x=>x.url),f.urls);
 assert.deepEqual(pages.map(x=>x.readable),[false,false,true,true]);
 assert.equal(pages[1].timedOut,true);
 assert.ok(f.agents.some(x=>x.label==='Source reader 2'&&x.activity==='failed'&&x.timedOut));
 assert.deepEqual(f.events.filter(x=>x[0]==='research-batch').map(x=>x[1]),[{kind:'read',count:4},null]);
 assert.deepEqual(f.recorded.map(x=>x.url).sort(),f.urls.slice(2));
 assert.ok(!JSON.stringify([f.events,f.agents,pages]).includes('withheld'));
 assert.ok(f.workers.every(w=>w.closed===1));
 assert.equal(f.control.signal.aborted,false);assert.equal(f.control.requestController,null);
 const prior=JSON.stringify([f.events,f.agents,f.artifacts,f.observed]);
 late.resolve({url:f.urls[1],title:'late',text:'late',links:[]});
 await f.tick(100000);
 assert.equal(JSON.stringify([f.events,f.agents,f.artifacts,f.observed]),prior);
});
test('unresponsive navigation and post-load hydration have independent deadlines and cleanup',async t=>{
 const never=()=>new Promise(()=>{});
 const f=fixture(t,[{load:never},{hydrate:never},{}]);
 const work=f.read();
 await flush();
 await f.tick(5000);
 assert.deepEqual(f.workers.map(w=>w.closed),[0,1,1]);
 await f.tick(20000);
 const {pages}=await work;
 assert.match(pages[0].error,/opening the page/);
 assert.match(pages[1].error,/waiting for page content/);
 assert.equal(pages[2].text,'article text');
 assert.deepEqual(f.workers.map(w=>w.closed),[1,1,1]);
});
for(const action of ['stop','steer'])test(action+' interrupts hung page IPC immediately without waiting for a deadline',async t=>{
 const never=()=>new Promise(()=>{});
 const f=fixture(t,[{extract:never},{hydrate:never},{load:never}]);
 const work=f.read();
 await flush();
 f.control[action]('use the other sources');
 await assert.rejects(work,{name:'AbortError'});
 assert.ok(f.workers.every(w=>w.closed===1));
 assert.equal(f.control.requestController,null);
 assert.deepEqual(f.recorded,[]);
 assert.equal(f.agents.filter(x=>x.activity==='stopped').length,3);
 if(action==='steer'){
  assert.deepEqual(f.control.takeDirections(),['use the other sources']);
  assert.equal(f.control.signal.aborted,false);
 }
});
test('an optional thumbnail can settle after close without overwriting completion',async t=>{
 const image=Promise.withResolvers();
 const f=fixture(t,[{capture:()=>image.promise}]);
 const {pages}=await f.read();
 assert.equal(pages[0].readable,true);
 assert.equal(f.agents.at(-1).activity,'completed');
 const n=f.agents.length;
 image.reject(Error('stale renderer'));
 await flush();assert.equal(f.agents.length,n);
});
test('a hung search field cannot pin a parallel search or leak listeners',async t=>{
 const f=fixture(t,[{extract:()=>new Promise(()=>{})}]);
 const parent=new AbortController(),worker=await f.createResearchBrowser('Web search 1',parent.signal);
 const work=assert.rejects(worker.search('query'),{code:'RESEARCH_TIMEOUT'});
 await flush();await f.tick(25000);await work;
 await worker.close();
 assert.equal(getEventListeners(parent.signal,'abort').length,0);
 assert.equal(parent.signal.aborted,false);
 assert.equal(f.workers[0].closed,1);
});
