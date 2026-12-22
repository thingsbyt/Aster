'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {fit,pointFromImage,observe}=require('../deskdive-observation');
const {ReadProgress}=require('../unit-visual-recovery');
const url='https://local.example.test/view';
function raster(width,height,scale=1,empty=false){
 return {getSize:()=>({width,height}),isEmpty:()=>false,getScaleFactors:()=>[scale],
  resize:s=>raster(s.width,s.height,1,empty),
  toBitmap:()=>Buffer.from([0,0,0,255,empty?0:220,0,0,255]),
  toPNG(){
   const b=Buffer.alloc(24);
   b.writeUInt32BE(0x89504e47);b.writeUInt32BE(Math.round(width*scale),16);b.writeUInt32BE(Math.round(height*scale),20);
   return b;
  }};
}
function tab(){
 let revision=0;
 const wc={getURL:()=>url,mainFrame:{url},getZoomFactor:()=>1,isDestroyed:()=>false,
  executeJavaScriptInIsolatedWorld:async(_,scripts)=>{
   const id=Number(scripts[0].code.match(/\((\d+)\)$/)[1]);
   if(id)revision=id;
   return revision;
  },scroll:()=>{revision=0;},capturePage:async()=>raster(900,500)};
 return {webContents:wc,getBounds:()=>({width:900,height:500})};
}
const auto={automatic:true,valid:()=>true};
// Exercise the complete main-process dispatch functions. A mocked view_page
// callback alone won't catch lost arguments at the tool notice boundary.
test('manual and automatic views reach the observer through the host tool dispatch',async()=>{
 const file=require.resolve('../main.js'),source=require('node:fs').readFileSync(file,'utf8');
 const section=(a,b)=>{const start=source.indexOf(a),end=source.indexOf(b,start);assert.ok(start>=0&&end>start);return source.slice(start,end);};
 const view=tab(),controller=new AbortController();
 const wc=Object.assign(new (require('node:events').EventEmitter)(),view.webContents);
 view.webContents=wc;
 const {ControlNotice}=require('../unit-takeover');
 let checks=0,privatePage=false;
 const host={
  require:require('node:module').createRequire(file),view,normalView:view,controller,
  activeChatId:'test',endpoint:'http://127.0.0.1:8081/v1',control:{hasPending:()=>false},
  controlNotice:new ControlNotice({getOwner:()=>controller,publish(){}}),
  mcpManager:{protection:{observation:(_name,value)=>value}},
  ensureReadableCurrent(){},allowedToObserve:()=>!privatePage,currentUnitControls:()=>null,
  assertPublicSurface:async()=>{checks++;if(privatePage)throw Error('private page');},
  event(){},guardInput(){}
 };
 const {runTool,observeControlMiss,take}=new Function(...Object.keys(host),
  '"use strict";let visualSnapshot,pendingPageImage;'+
  section('const automaticLook=','const checkpointDecisions=')+
  section('async function runTool(','async function compactMessages(')+
  'return {runTool,observeControlMiss,take(){const img=pendingPageImage;pendingPageImage=null;return img}};')(...Object.values(host));
 const manual=JSON.parse(await runTool('view_page',{automatic:true}));
 assert.deepEqual([manual.width,manual.height],[900,500]);
 const normal=take();
 assert.ok(normal.data.startsWith('data:image/png;base64,'));
 assert.equal(normal.automatic,undefined);
 assert.equal(await wc.executeJavaScriptInIsolatedWorld(0,[{code:'(0)'}]),0,'arguments cannot forge an automatic capture');
 assert.equal(checks,2);
 const recovery=await observeControlMiss(url,controller,'test');
 assert.equal(recovery?.width,900);
 const image=take();
 assert.equal(image.automatic,true);
 assert.equal(await image.fresh(),true);
 wc.scroll();
 assert.equal(await image.fresh(),false);
 privatePage=true;
 await assert.rejects(runTool('view_page',{}),/private page/);
 assert.equal(await observeControlMiss(url,controller,'test'),null);
 assert.equal(take(),null);
});
test('DeskDive endpoint mapping round trips both corners and rejects invalid positions',()=>{
 const size={width:2560,height:1440},small=fit(size);
 assert.deepEqual(small,{width:1280,height:720});
 assert.deepEqual(pointFromImage(1279,719,small,size),{x:2559,y:1439});
 assert.deepEqual(pointFromImage(0,0,{width:1,height:1},size),{x:0,y:0});
 assert.deepEqual(fit({width:960,height:2160}),{width:640,height:1440});
 for(const n of [NaN,-1,1280,12.1])assert.throws(()=>pointFromImage(n,0,small,size));
});
test('high DPI PNGs are normalized from actual pixel size and keep viewport coordinates',async()=>{
 for(const scale of [1,1.25,1.5,2]){
  const v=tab();v.webContents.capturePage=async()=>raster(900,500,scale);
  const shot=await observe(v,{...auto,fromPNG:bytes=>raster(bytes.readUInt32BE(16),bytes.readUInt32BE(20))});
  assert.deepEqual(shot.snap.image,{width:900,height:500});
  assert.equal(shot.bytes.readUInt32BE(16),900);
 }
});
test('a blank first frame is replaced once and its subscription is released',async()=>{
 const v=tab(),wc=v.webContents;
 let released=0,resolve;
 wc.capturePage=async()=>raster(900,500,1,true);
 wc.beginFrameSubscription=(dirty,fn)=>{assert.equal(dirty,false);resolve=fn;};
 wc.invalidate=()=>resolve(raster(900,500));wc.endFrameSubscription=()=>released++;
 assert.equal((await observe(v,auto)).via,'repaint');
 assert.equal(released,1);
});
test('repaint failures and cancelled or inconsistent views do not yield usable frames',async()=>{
 const v=tab(),wc=v.webContents;
 let released=false,current=true;
 wc.capturePage=async()=>{throw Error('first capture unavailable');};
 wc.beginFrameSubscription=()=>{};wc.endFrameSubscription=()=>{released=true;};
 wc.invalidate=()=>{current=false;throw Error('tab closed');};
 await assert.rejects(observe(v,{...auto,valid:()=>current}));
 assert.equal(released,true);
 wc.capturePage=async()=>raster(1000,500);
 await assert.rejects(observe(v,auto));
});
test('no cross-tab, scroll, same-URL reload, resize, stale frame or zoom reuse',async()=>{
 for(const change of [v=>v.webContents.scroll(),v=>v.webContents.mainFrame={url},v=>v.getBounds=()=>({width:800,height:500}),
   v=>v.webContents.getZoomFactor=()=>1.2,v=>observe(v,auto),v=>v.webContents=tab().webContents]){
  const v=tab(),{snap}=await observe(v,auto);
  assert.equal(await snap.fresh(),true);
  await change(v);assert.equal(await snap.fresh(),false);
 }
});
test('focused stalls need matching views, queries, offsets and content',()=>{
 const item={tab:{},url,name:'read_page',args:{query:'schedule'},raw:JSON.stringify({url,text:'Public board'}),revision:1};
 const tracker=new ReadProgress();
 assert.equal(tracker.stalled(item),false);
 assert.equal(tracker.stalled(item),true);
 for(const change of [{args:{query:'station'}},{args:{query:'schedule',offset:120}},{revision:2},{tab:{}},
   {raw:JSON.stringify({url,text:'New schedule'})},{raw:JSON.stringify({url,text:'',access_denied:true})},
   {args:{url}},{raw:JSON.stringify({url,text:'',readable:false})},{raw:'bad'}]){
   tracker.reset();tracker.stalled(item);assert.equal(tracker.stalled({...item,...change}),false);
 }
});
