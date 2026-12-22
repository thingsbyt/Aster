'use strict';
// Optional Chromium check. Load only local fixtures and use its actual screenshot.
// NativeImage is emulated with the same image library Aster ships.
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {chromium}=require('playwright');
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const {begin}=require('../research-capture');
const {EvidenceSession}=require('../evidence-session');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
function image(source,x=0,y=0,w=source.width,h=source.height,width=w,height=h){
 const c=createCanvas(width,height),ctx=c.getContext('2d');
 ctx.drawImage(source,x,y,w,h,0,0,width,height);
 return {isEmpty:()=>false,getSize:()=>({width,height}),toJPEG:q=>c.toBuffer('image/jpeg',q),
  toBitmap:()=>ctx.getImageData(0,0,width,height).data,
  resize:s=>image(c,0,0,width,height,s.width,s.height??Math.round(height*s.width/width)),
  crop:r=>image(c,r.x,r.y,r.width,r.height)};
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:850,height:620}});
  const p=await ctx.newPage(),url='https://archive.example.org/exhibits';
  const handled=[];
  await p.route('**/*',r=>{
   handled.push(r.request().url());
   if(r.request().url()===url+'/chart.svg')return r.fulfill({contentType:'image/svg+xml',body:'<svg width="540" height="260" xmlns="http://www.w3.org/2000/svg"><rect width="540" height="260" fill="#123346"/><circle cx="135" cy="120" r="85" fill="#EEAA63"/><rect x="270" y="65" width="210" height="35" fill="#A6CAA8"/><rect x="270" y="135" width="100" height="35" fill="#A6CAA8"/></svg>'});
   if(r.request().url()!==url)return r.abort();
   return r.fulfill({contentType:'text/html',body:'<!doctype html><title>City museum</title><article><h1>Annual exhibits</h1><p>Attendance increased during October.</p><img src="/exhibits/chart.svg"></article>'});
  });
  await p.goto(url);
  const mainFrame={url};mainFrame.framesInSubtree=[mainFrame];
  let images=0;
  const wc=Object.assign(new EventEmitter(),{mainFrame,isDestroyed:()=>false,isLoadingMainFrame:()=>false,getURL:()=>p.url(),
   executeJavaScriptInIsolatedWorld:(_,codes)=>p.evaluate(codes[0].code),
   capturePage:async()=>{images++;return image(await loadImage(await p.screenshot()))}});
  const vault=new SecretVault(),guard=boundary(vault);
  const screen=text=>{guard.check(text,'probe');return vault.scrubText(text)===text};
  const session=new EvidenceSession({screen}),chatId='article';
  const inspect=()=>begin({wc,url,chatId,title:'City museum',mode:'parallel',goal:'Compare public reports.',
   allowed:u=>u===url,current:()=>true,screen,canTake:(...a)=>session.canTake(...a),save:i=>session.capture(i)});
  const answer=await session.collect(chatId,async()=>{
   const take=await inspect();
   assert.equal(typeof take,'function');
   assert.equal(await take(),true);
   assert.equal(await inspect(),undefined);
   return 'The October report says attendance increased.';
  });
  const meta=session.attach(chatId,answer,[{kind:'assistant',id:'reply',text:answer}]);
  const row=session.get(chatId,meta.id);
  assert.equal(meta.images.length,2);assert.equal(row.images[1].kind,'crop');
  for(const [index,dimensions] of [[0,[850,620]],[1,[540,260]]]){
   const frame=await loadImage(Buffer.from(row.images[index].data.split(',')[1],'base64'));
   assert.deepEqual([frame.width,frame.height],dimensions);
  }
  assert.ok(!JSON.stringify(meta).includes('base64'));
  await session.collect(chatId,async()=>{
   for(const markup of ['<input type="password">','<textarea>Private note</textarea>',
    '<select><option>Private option</option></select>','<input type="search" value="Private query">',
    '<p>Contact sample@example.org</p>','<p>My password is example2026</p>','<p>Sign out</p>','<canvas></canvas>']){
    await p.evaluate(html=>document.body.innerHTML=html,markup);
    assert.equal(await inspect(),undefined,markup);
   }
   return 'ok';
  });
  assert.equal(images,1);assert.equal(handled.length,2);
  console.log('One offline browser capture saved a screenshot and a 540 x 260 illustration. Eight sensitive surfaces skipped. No additional fetches.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
