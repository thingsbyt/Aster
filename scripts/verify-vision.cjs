'use strict';
// Optional local fixture, never loaded by the app. Run from the source root.
const {randomInt}=require('node:crypto');
const path=require('path'),req=s=>require(path.resolve(s)),{EventEmitter}=require('events');
const {runUnitAgent}=req('unit-loop'),{RunControl}=req('run-control'),{readCompletion}=req('stream'),{UnitControlSession}=req('unit-control-surface');
const {controlDocument}=req('unit-control-dom');
const pw=require('playwright');
const port=Number(process.env.ASTER_TEST_PORT||8081);
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid local port');
const api='http://127.0.0.1:'+port;
const cases=[['Reading room','Dune surveys','Explore','Examine record','archive code'],['Marine observatory','Tide charts','Open details','View station','station identifier'],['Museum collection','Bronze sculpture','Show details','Open provenance','catalog ID']];
async function check([title,subject,first,second,found]){
 const slots=await (await fetch(api+'/slots',{redirect:'error',signal:AbortSignal.timeout(3000)})).json();
 if(!slots.length||slots.some(s=>s.is_processing))throw Error('Busy');
 const model=(await (await fetch(api+'/v1/models',{redirect:'error',signal:AbortSignal.timeout(3500)})).json()).data[0].id;
 const ref=String.fromCharCode(randomInt(65,91),randomInt(65,91))+'-'+randomInt(1000,100000);
 const width=randomInt(680,1150),height=randomInt(640,910),side=['left','center','right'][randomInt(3)];
 const b=await pw.chromium.launch({executablePath:process.env.ASTER_TEST_CHROMIUM||undefined,headless:true});
 try{
 const p=await b.newPage({viewport:{width:width,height:height}});p.setDefaultTimeout(2000);
 const origin='https://fixture.example/';
 const home='<title>'+title+'</title><style>body{font:18px sans-serif;padding:6vw;text-align:'+side+'}button{padding:20px;font:inherit}section{margin-top:1800px}</style><main><h1>'+subject+'</h1><p>'+title+'</p><button onclick="info.showModal();this.disabled=true">'+first+'</button><section>Archived item<button onclick="document.title=123">'+first+'</button></section><dialog id="info"><h2>'+subject+'</h2><button onclick="info.close();document.querySelector(&quot;main&quot;).innerText=&quot;'+found+' '+ref+'&quot;">'+second+'</button></dialog></main>';
 await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.origin+'/'!==origin)return r.abort();
   return r.fulfill({contentType:'text/html',body:u.pathname==='/'?home:'Not found'});
 });
 const view={},wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false});
 const control=new RunControl(),actions=[];let failed=0,proof=false,count=0;
 let img=null;const session=new UnitControlSession({current:()=>true,location:()=>({url:p.url(),wc,view,preview:false}),domains:()=>[],destinations:()=>{},
   renderer:(_,op,args)=>p.evaluate('('+controlDocument.toString()+')('+JSON.stringify(op)+','+JSON.stringify(args)+')'),
   review:async label=>{console.log('review',label);return true;},wait:async()=>{}});
 let images=0,auto=0;
 const capture=async automatic=>{const size=p.viewportSize();img={url:p.url(),data:'data:image/png;base64,'+(await p.screenshot()).toString('base64'),automatic};const visibleControls=await session.landmarks(wc,p.url(),size);if(automatic)auto++;console.log('image',automatic,visibleControls?.choice);return {...size,visibleControls};};
 const snap=async(q)=>JSON.stringify(await session.read(0,q));
 const fetchFn=async(url,request)=>{
   if(url!==api+'/v1/chat/completions'||++count>15)throw Error('budget');
   const body=JSON.parse(request.body);if(JSON.stringify(body.messages).includes('data:image/png'))images++;body.reasoning_effort='none';body.chat_template_kwargs={enable_thinking:false};body.max_tokens=Math.min(850,body.max_tokens||850);
   return fetch(url,{...request,redirect:"error",body:JSON.stringify(body),signal:AbortSignal.any([control.signal,AbortSignal.timeout(75000)])});
 };
 const goal='At fixture.example find the '+found+' for '+subject+'. Report the value only.';
 const result=await runUnitAgent({endpoint:api+'/v1',model,modelContext:131072,modelOutputLimit:850,thinking:'none',maxSteps:14,control,activeSignal:control.signal,history:[],
 observeControlMiss:async()=>capture(true),takePendingPageImage:()=>{const r=img;img=null;return r;},getSlots:()=>1,profileJson:'{}',getViewUrl:()=>p.url(),readCompletion,fetchFn,event:(k,v)=>{if(k==='activity')console.log(k,String(v).slice(0,140));},
 runLegacyTool:async(n,a)=>{
   actions.push(n);console.log('tool',n,JSON.stringify(a).slice(0,120));
   if(n==='open_site'&&(!a.url||a.url===origin||a.url===origin.slice(0,-1))){await p.goto(origin);return snap();}
   if(n==='view_page')return JSON.stringify(await capture(false));
   if(n==='read_page'||n==='read_article')return snap(a.query);
   if(n==='click_control'){try{const r=await session.click(a,()=>snap());proof=proof||r.includes(ref);return r;}catch(e){if(e.unitAmbiguous)failed++;throw e;}}
   throw Error('Only the fixture site and its observed controls are available.');
 }},goal);
 const ok=failed===1&&proof&&auto>0&&images>0&&result.trace.status==='completed'&&result.answer.trim()===ref&&await p.title()!=='123';
 console.log(JSON.stringify({title,width,height,side,ambiguous:failed,proof,images,auto,status:result.trace.status,ok,count,actions}));
 if(!ok)process.exitCode=1;
 }finally{await b.close()}
}
(async()=>{for(const task of cases)await check(task)})().catch(e=>{console.log(String(e.stack).slice(0,460));process.exitCode=1});

