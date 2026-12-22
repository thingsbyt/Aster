'use strict';
// A single ephemeral document with no app preload, IPC bridge or browser history.
// Candidate JavaScript is never compiled or evaluated in the host process.
const {randomUUID}=require('node:crypto');
const {setTimeout:wait}=require('node:timers/promises');
const {inlineVendorAssets}=require('./preview');
const MAX=4*1024*1024, WIDTH=960, HEIGHT=720;
const headers=Object.freeze({
  'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
  'Content-Security-Policy':"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; child-src 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-DNS-Prefetch-Control':'off',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), serial=(), bluetooth=(), clipboard-read=(), clipboard-write=()'
});
function runtimeError(raw,line){
  const s=String(raw||'').slice(0,600);
  const type=s.match(/\b(ReferenceError|SyntaxError|RangeError|TypeError|SecurityError|EvalError|URIError)\b/)?.[0]||
    (/Content Security Policy|Content-Security-Policy|blocked by|Refused to|Not allowed to load local resource/i.test(s)?'Blocked offline resource or operation':
     /shader|WebGL/i.test(s)?'Graphics error':'Runtime error');
  const at=Number.isInteger(line)&&line>0&&line<500000?' at line '+line:'';
  return type+at;
}
// Do not forward text, CSS, URLs, console content or page-defined messages.
// These are supporting counts. Actual raster checks happen outside the document.
function countDOM(){
  return [document.body?.innerText?.trim().length||0,
    document.querySelectorAll('canvas').length,document.querySelectorAll('svg').length,
    document.images.length,Array.from(document.images).some(i=>i.complete&&!i.naturalWidth&&i.hasAttribute('src'))?1:0];
}
function pixels(data,width,height){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||data.length!==width*height*4)throw Error('Invalid frame');
  const step=Math.max(1,Math.floor(width/320)),small=[];
  let edges=0;
  // Absolute differences also work on native BGRA pixels.
  for(let y=0;y<height;y+=step){
    for(let x=0;x<width;x+=step){
      const i=4*(width*y+x);
      const jump=j=>Math.max(Math.abs(data[i]-data[j]),Math.abs(data[i+1]-data[j+1]),Math.abs(data[i+2]-data[j+2]))>20;
      if((x&&jump(i-step*4))||(y&&jump(i-step*width*4)))edges++;
      small.push(data[i],data[i+1],data[i+2]);
    }
  }
  return {edges,sample:Uint8Array.from(small)};
}
function change(a,b){
  if(a.length!==b.length||!a.length)return null;
  let changed=0;
  for(let i=0;i<a.length;i+=3)if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>18)changed++;
  return Math.round(30000*changed/a.length)/100;
}
function output(frame1,frame2,counts,issues,expectMotion){
  const [textChars,canvases,vectors,images,broken]=Array.from({length:5},(_,i)=>Number.isSafeInteger(counts?.[i])&&counts[i]>0?Math.min(counts[i],1e7):0);
  const changedPercent=change(frame1.sample,frame2.sample);
  if(frame2.edges<4)issues.add('No visible detail in the rendered frame');
  if(broken)issues.add('At least one image did not load');
  if(expectMotion&&!(changedPercent>0))issues.add('Expected motion was not observed between frames');
  const diagnostics={textChars,canvases,vectors,images,edges:frame2.edges,changedPercent};
  const detail='Two renders. Visible text characters '+textChars+', canvases '+canvases+', SVGs '+vectors+', images '+images+'. Frame change '+(changedPercent===null?'unknown':changedPercent+'%')+'.';
  const problems=[...issues].slice(0,6);
  const selected=changedPercent>.02?[frame1,frame2]:[frame2];
  return {ok:!problems.length,issues:problems,summary:[detail,...problems].join(' '),diagnostics,
    images:selected.map(f=>'data:image/jpeg;base64,'+f.jpeg.toString('base64'))};
}
async function inspect(surface,{signal,issues,expectMotion}){
  await surface.load();signal.throwIfAborted();
  await wait(450,undefined,{signal});
  const a=await surface.capture();signal.throwIfAborted();
  await wait(300,undefined,{signal});
  const counts=await surface.counts();signal.throwIfAborted();
  const b=await surface.capture();signal.throwIfAborted();
  return output(a,b,counts,issues,expectMotion);
}
async function electronSurface(html,opts){
  const {BrowserWindow,session}=require('electron');
  const {signal,issues}=opts,part=session.fromPartition('team-preview-'+randomUUID(),{cache:false});
  const url='fieldwork-preview://project/'+randomUUID()+'/index.html';
  let navigation=false,win,closed=false;
  const close=()=>{
    if(closed)return;closed=true;
    try{if(win&&!win.isDestroyed())win.destroy()}catch{}
    try{part.protocol.unhandle('fieldwork-preview')}catch{}
    try{part.webRequest.onBeforeRequest(null)}catch{}
  };
  part.setPermissionCheckHandler(()=>false);
  part.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  part.setDevicePermissionHandler(()=>false);
  part.setDisplayMediaRequestHandler((_req,cb)=>cb({}));
  part.on('will-download',e=>e.preventDefault());
  part.webRequest.onBeforeRequest((d,cb)=>{
    const allowed=!navigation&&d.resourceType==='mainFrame'&&d.url===url&&d.method==='GET';
    const local=/^(?:data|blob):/.test(d.url)&&['image','media','font'].includes(d.resourceType);
    if(allowed)navigation=true;
    if(!allowed&&!local)issues.add('Network or navigation attempt blocked');
    cb({cancel:!allowed&&!local});
  });
  try{
    await part.protocol.handle('fieldwork-preview',r=>r.url===url&&r.method==='GET'?new Response(html,{headers}):new Response(null,{status:404}));
    signal.throwIfAborted();
    win=new BrowserWindow({show:false,skipTaskbar:true,width:WIDTH,height:HEIGHT,useContentSize:true,
      webPreferences:{session:part,offscreen:true,webSecurity:true,nodeIntegration:false,nodeIntegrationInWorker:false,
        nodeIntegrationInSubFrames:false,contextIsolation:true,webviewTag:false,sandbox:true,
        disableDialogs:true,devTools:false,backgroundThrottling:false,spellcheck:false}});
    signal.addEventListener('abort',close,{once:true});
    const wc=win.webContents;
    wc.setAudioMuted(true);
    wc.setWindowOpenHandler(()=>({action:'deny'}));
    for(const name of ['will-navigate','will-frame-navigate','will-attach-webview','will-prevent-unload'])wc.on(name,e=>e.preventDefault());
    wc.on('console-message',(e,...rest)=>{
      const details=typeof rest[0]==='object'?rest[0]:e;
      if([3,'error'].includes(details.level??rest[0])&&issues.size<6)issues.add(runtimeError(details.message??rest[1],details.lineNumber??rest[2]));
    });
    return await inspect({
      load:()=>wc.loadURL(url),
      counts:()=>wc.executeJavaScriptInIsolatedWorld(1005,[{code:'('+countDOM.toString()+')()'}]),
      capture:async()=>{
        const img=await wc.capturePage();if(img.isEmpty())throw Error('No frame');
        const small=img.resize({width:WIDTH,height:HEIGHT}),size=small.getSize();
        return {...pixels(small.toBitmap(),size.width,size.height),jpeg:small.toJPEG(84)};
      }
    },opts);
  }finally{
    signal.removeEventListener('abort',close);close();
  }
}
// The replay harness supplies its own Playwright Chromium. A new offline
// context gets one in-memory response. Never attach to an existing profile.
async function chromiumSurface(html,opts){
  const {browser,signal,issues}=opts;
  const ctx=await browser.newContext({viewport:{width:WIDTH,height:HEIGHT},deviceScaleFactor:1,
    // An opaque CSP sandbox forbids ServiceWorker access outright. Avoid
    // Playwright's block shim, which itself throws by reading that property.
    javaScriptEnabled:true,offline:true,permissions:[],acceptDownloads:false});
  const url='https://'+randomUUID()+'.invalid/index.html';
  let closePromise;
  const close=()=>closePromise??=ctx.close().catch(()=>{});
  try{
    signal.throwIfAborted();signal.addEventListener('abort',close,{once:true});
    const page=await ctx.newPage();let served=false;
    await ctx.route('**/*',async route=>{
      const r=route.request();
      try{
        if(!served&&r.method()==='GET'&&r.url()===url&&r.isNavigationRequest()&&r.frame()===page.mainFrame()){
          served=true;await route.fulfill({status:200,headers,body:html});return;
        }
        issues.add('Network or navigation attempt blocked');await route.abort();
      }catch{if(!signal.aborted)issues.add('Offline request failed')}
    });
    page.on('pageerror',e=>{
      if(issues.size>=6)return;
      const trace=String(e.stack||'').slice(0,1500);
      const line=Number(trace.match(/index\.html:(\d+):/)?.[1]);
      issues.add(runtimeError(e.name,line));
    });
    page.on('console',m=>{
      if(m.type()==='error'&&issues.size<6)issues.add(runtimeError(m.text(),m.location().lineNumber+1));
    });
    const jpeg=require('jpeg-js');
    return await inspect({
      load:()=>page.goto(url,{waitUntil:'load'}),
      counts:()=>page.evaluate(countDOM),
      capture:async()=>{
        const bytes=await page.screenshot({type:'jpeg',quality:84});
        const pic=jpeg.decode(bytes,{maxResolutionInMP:2,maxMemoryUsageInMB:64});
        return {...pixels(pic.data,pic.width,pic.height),jpeg:bytes};
      }
    },opts);
  }finally{signal.removeEventListener('abort',close);await close()}
}
function failed(reason){return {ok:false,issues:[reason],summary:reason,images:[],diagnostics:{}}}
async function verifyHtml(html,{browser,signal,expectMotion=false,timeoutMs=45000}={}){
  signal?.throwIfAborted();
  if(typeof html!=='string'||!html.trim()||Buffer.byteLength(html)>MAX)return failed('Missing or oversized HTML preview');
  const doc=inlineVendorAssets(html);
  if(Buffer.byteLength(doc)>MAX)return failed('Oversized HTML preview after bundling');
  const time=Math.max(100,Math.min(60000,Math.floor(Number(timeoutMs)||45000)));
  const stop=new AbortController();
  const cancel=()=>stop.abort(),expiry=setTimeout(cancel,time);
  signal?.addEventListener('abort',cancel,{once:true});
  let fail;
  const interrupted=new Promise((_,reject)=>{fail=()=>reject(Error('Interrupted'));stop.signal.addEventListener('abort',fail,{once:true})});
  try{
    const inspectDocument=browser?chromiumSurface:electronSurface;
    const task=inspectDocument(doc,{signal:stop.signal,browser,issues:new Set(),expectMotion});
    return await Promise.race([task,interrupted]);
  }catch{
    signal?.throwIfAborted();
    return failed(stop.signal.aborted?'Rendering timed out':'Rendering failed or renderer unavailable');
  }finally{
    clearTimeout(expiry);signal?.removeEventListener('abort',cancel);stop.signal.removeEventListener('abort',fail);
  }
}
module.exports={verifyHtml};
