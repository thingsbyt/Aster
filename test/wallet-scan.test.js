'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {scanOrigin,bindWalletPopup,armReviewed}=require('../wallet-popup');
const {probe}=require('../wallet-scan');

test('scan recognition requires the selected wallet and its exact committed HTTPS origin',async()=>{
 for(const [host,name] of [['pay.google.com','Google Pay'],['pay.apple.com','Apple Pay'],['applepay.cdn-apple.com','Apple Pay'],['venmo.com','Venmo']]){
  assert.equal(scanOrigin('https://'+host,name),true);
  for(const url of ['http://'+host,'https://user@'+host,'https://'+host+'.example','https://'+host+':123','https://'+host+'/path'])
   assert.equal(scanOrigin(url,name),false);
  const f={origin:'https://'+host,url:'https://merchant.test/auth',frames:[]};
  let read=false;
  const wc={mainFrame:f,isDestroyed:()=>false,getZoomFactor:()=>{read=true;return 1;}};
  assert.equal(await probe(wc,name,()=>true),false);
  assert.equal(read,false);
 }
 assert.equal(scanOrigin('https://pay.apple.com','Venmo'),false);
 assert.equal(scanOrigin('https://checkoutshopper-live.adyen.com','Apple Pay'),false);
});

// Non-decodable finder pattern. No generated wallet, credential or QR payload.
function draw(style){
 const c=document.querySelector('canvas'),p=c.getContext('2d');
 p.fillStyle='white';p.fillRect(0,0,264,264);
 p.fillStyle='black';
 if(style==='blank')return;
 if(style==='ring'){
  for(let i=0;i<36;i++){
   p.beginPath();p.arc(132,132,94,i*Math.PI/18,i*Math.PI/18+.09);
   p.lineWidth=53;p.stroke();
  }
  return;
 }
 for(let y=0;y<25;y++)for(let x=0;x<25;x++){
  let on=(13*x+9*y+x*y)%17>8;
  if(style!=='noise')for(const i of [0,18])for(const j of [0,18]){
   if(i&&j)continue;
   const d=Math.max(Math.abs(x-i-3),Math.abs(y-j-3));
   if(d<=4)on=d<2||d===3;
  }
  if(on)p.fillRect(32+x*8,32+y*8,8,8);
 }
}
if(process.env.ASTER_WALLET_BROWSER==='1')test('rendered scan pattern stays local across provider page, actual child frame and approved popup',async()=>{
 const {PNG}=require('pngjs');
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
  const wallet='https://pay.google.com/fixture',merchant='https://store.example.test/checkout',provider='Google Pay';
  await ctx.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><canvas width="264" height="264" aria-label="Scan code"></canvas>'}));
  const page=await ctx.newPage();
  await page.goto(wallet);
  await page.evaluate(draw,'matrix');
  let current=true,captures=0,alter=null,cleared,scale=1;
  const snapshot=f=>({url:f.url(),origin:new URL(f.url()).origin,frames:[],
    executeJavaScript:(code,gesture)=>{assert.equal(gesture,false);return f.evaluate(code);}});
  const wc=Object.assign(new EventEmitter(),{
   id:905,mainFrame:snapshot(page),getZoomFactor:()=>1,getURL:()=>page.url(),
   isLoadingMainFrame:()=>false,isDestroyed:()=>false,
   executeJavaScriptInIsolatedWorld:(_id,[{code}],gesture)=>{assert.equal(gesture,false);return page.evaluate(code);},
   capturePage:async clip=>{
    assert.ok(clip.width<268&&clip.height<268);
    ++captures;
    const pixels=PNG.sync.read(await page.screenshot({clip}));
    if(alter)await alter();
    return {isEmpty:()=>false,getSize:()=>pixels,resize:({width,height})=>({getScaleFactors:()=>[scale],toBitmap:({scaleFactor})=>{
     assert.equal(scaleFactor,scale);width*=scale;height*=scale;
     cleared=Buffer.alloc(width*height*4);
     for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const i=4*(Math.floor(y*pixels.height/height)*pixels.width+Math.floor(x*pixels.width/width));
      cleared.writeUInt32LE(pixels.data.readUInt32LE(i),4*(y*width+x));
     }
     return cleared;
    }})};
   }
  });
  const check=async(target=wc)=>probe(target,provider,()=>current);
  assert.equal(await check(),true);
  assert.ok(cleared.every(b=>b===0));
  scale=1.25;assert.equal(await check(),true);scale=1;
  await page.evaluate(draw,'ring');assert.equal(await check(),true);
  await page.evaluate(draw,'noise');assert.equal(await check(),false);
  await page.evaluate(draw,'blank');assert.equal(await check(),false);
  await page.evaluate(draw,'matrix');
  await page.locator('canvas').evaluate(e=>e.setAttribute('aria-label','sign in via code'));
  assert.equal(await check(),false);
  await page.locator('canvas').evaluate(e=>e.removeAttribute('aria-label'));
  alter=()=>{current=false;};
  assert.equal(await check(),false);current=true;
  alter=()=>wc.emit('did-start-navigation');
  assert.equal(await check(),false);alter=null;
  const before=captures;
  assert.equal(await probe(wc,'Venmo',()=>true),false);
  assert.equal(captures,before);

  const owner=Object.assign(new EventEmitter(),{mainFrame:{url:merchant,origin:new URL(merchant).origin,frames:[]},
   getURL:()=>merchant,isDestroyed:()=>false,isLoadingMainFrame:()=>false,isFocused:()=>true});
  const p={requested:true,owner:1,thread:Symbol(),provider,reference:provider,focus:provider,id:1,frame:owner.mainFrame,url:merchant,status:'review'};
  class Win extends EventEmitter{
   constructor(){super();this.webContents=wc;}
   setMenu(){}isVisible(){return true;}isMinimized(){return false;}isDestroyed(){return false;}
   destroy(){this.emit('closed');}
  }
  wc.setWindowOpenHandler=()=>{};
  const open=bindWalletPopup({wc:owner,wallet:{page:()=>p,manualOnly:()=>true,tab:()=>owner},
   gate:{inScope:()=>true,denied:new Set(),authDenied:()=>false,isSessionDemoted:()=>false,allowed:()=>true},
   parent:{isVisible:()=>true},current:()=>true,BrowserWindow:Win});
  armReviewed(owner,()=>true);
  open({url:wallet,referrer:{url:merchant}}).createWindow({});
  assert.equal(await check(owner),true);owner.emit('destroyed');
  assert.equal(await check(owner),false);
  await page.goto(merchant);
  await page.evaluate(draw,'matrix');wc.mainFrame=snapshot(page);
  assert.equal(await check(),false);
  await page.setContent('<iframe src="'+wallet+'" width="80" height="364"></iframe><iframe src="'+wallet+'" width="380" height="364"></iframe>');
  const frame=page.frames()[2];
  await frame.evaluate(draw,'matrix');
  wc.mainFrame.frames=page.frames().slice(1).map(snapshot);
  assert.equal(await check(),true);
  await page.locator('iframe').first().evaluate(e=>e.width=300);
  assert.equal(await check(),false);
  await page.locator('iframe').first().evaluate(e=>e.width=80);
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;inset:0;background:white"></div>'));
  const n=captures;assert.equal(await check(),false);assert.equal(captures,n);
  await page.evaluate(()=>document.querySelector('div').remove());
  alter=()=>page.locator('iframe').last().evaluate(e=>e.style.marginLeft='35px');
  assert.equal(await check(),false);assert.equal(wc.listenerCount('did-start-navigation'),0);
  alter=null;

  // SDK modals can be shadow hosts. The unrelated document iframe has
  // the same dimensions and a convincing pattern but a different origin.
  const modal=async(mode='open',url=wallet)=>{
   await page.setContent('<iframe width="360" height="320" src="'+merchant+'"></iframe><shop-modal></shop-modal>');
   await page.evaluate(async({mode,url})=>{
    const shell=document.querySelector('shop-modal').attachShadow({mode:'open'});
    shell.innerHTML='<scan-panel></scan-panel>';
    const panel=shell.querySelector('scan-panel').attachShadow({mode});
    const box=document.createElement('iframe');
    box.width=360;box.height=320;box.src=url;
    await new Promise(resolve=>{box.onload=resolve;panel.append(box);});
   },{mode,url});
   assert.equal(page.frames().length,3);
   for(const child of page.frames().slice(1))await child.evaluate(draw,'matrix');
   wc.mainFrame.frames=page.frames().slice(1).map(snapshot);
  };
  const mark=captures;
  await modal();
  const reports=[];
  for(const frame of wc.mainFrame.frames){
   const run=frame.executeJavaScript;
   frame.executeJavaScript=async(...args)=>{const result=await run(...args);reports.push(result);return result;};
  }
  assert.equal(await check(),true,'open shadow frame');
  assert.deepEqual(reports,[true,true],'only pattern booleans leave the authenticated shadow frame');
  const target=page.frames().find(f=>f.url()===wallet);
  await target.evaluate(draw,'blank');
  assert.equal(await check(),false,'blank provider, merchant pattern');
  await target.evaluate(draw,'ring');
  assert.equal(await check(),true,'visible provider ring');
  await target.evaluate(async()=>{
   const c=document.querySelector('canvas'),img=new Image();
   img.alt='Scan code';img.src=c.toDataURL();
   await img.decode();c.replaceWith(img);
  });
  assert.equal(await check(),true,'origin-clean provider image');
  for(const level of ['document','shop-modal','scan-panel']){
   await page.evaluate(level=>{
    const shell=document.querySelector('shop-modal').shadowRoot;
    const root=level==='document'?document.body:level==='shop-modal'?shell:shell.querySelector('scan-panel').shadowRoot;
    const cover=document.createElement('div');
    cover.style.cssText='position:fixed;inset:0;background:white;z-index:2';
    root.append(cover);
   },level);
   assert.equal(await check(),false,'occluded at '+level);
   await page.locator('div').evaluate(el=>el.remove());
  }
  await modal('closed');
  assert.equal(await check(),true,'visible committed frame without reading the closed host');
  await page.frames().find(f=>f.url()===wallet).evaluate(()=>{window.IntersectionObserver=undefined;});
  assert.equal(await check(),false,'visibility unavailable');
  await modal('open','https://pay.google.com.example.test/fixture');
  assert.equal(await check(),false,'merchant lookalike');
  await modal();
  const child=wc.mainFrame.frames.find(f=>f.url===wallet),run=child.executeJavaScript;
  child.executeJavaScript=async(...args)=>{
   const result=await run(...args);
   await page.locator('scan-panel').evaluate(el=>el.style.marginLeft='1500px');
   return result;
  };
  assert.equal(await check(),false,'shadow host moved offscreen before second observation');
  assert.equal(captures,mark,'no host capture of a shadow frame');
  assert.equal(wc.listenerCount('did-start-navigation'),0);
 }finally{await browser.close();}
});
