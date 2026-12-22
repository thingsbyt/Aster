'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {begin,eligible}=require('../research-capture');
const {mapKernelCall}=require('../unit-kernel-tools');
const origin='https://reports.example.org/story';
function mock({url=origin,visible=true,password=false,color=true,rect=null,bytes=8,patch={}}={}){
 const saved=[],wc=new EventEmitter();
 const top={url};top.framesInSubtree=[top];
 const pixels=Buffer.alloc(64*48*4,255);
 if(color)for(let i=0;i<pixels.length;i+=16)pixels[i]=0;
 const image={
  isEmpty:()=>false,getSize:()=>({width:900,height:630}),resize(){return this;},toBitmap:()=>pixels,
  toJPEG:()=>Buffer.alloc(bytes,123),crop:()=>({...image,toJPEG:()=>Buffer.from([1,2,3])})
 };
 let captures=0;
 Object.assign(wc,{getURL:()=>top.url,mainFrame:top,isDestroyed:()=>false,isLoadingMainFrame:()=>false,
  async executeJavaScriptInIsolatedWorld(id,steps,gesture){
   assert.notEqual(gesture,true);
   if(id===988)return password;
   if(id===923)return visible;
   assert.equal(id,1092);
   return {text:'Public source body',rect,w:900,h:630,x:0,y:0};
  },
  async capturePage(){captures++;return image}
 });
 const opts={wc,url,goal:'Research public records',chatId:'origin',screen:()=>true,save:x=>saved.push(x),canTake:()=>true,current:()=>true,allowed:()=>true,...patch};
 return {wc,opts,saved,captures:()=>captures,image};
}
test('only actual public sources in a research task qualify for automatic storage',()=>{
 assert.equal(eligible(origin,'Click the button','page'),false);
 for(const path of ['account','checkout','challenge','auth','report?session=private','record?token=abcd','payment','inbox','private']){
  assert.equal(eligible('https://reports.example.org/'+path,'research','parallel'),false,path);
 }
 for(const goal of ['research but no screenshots','report, text only','read this but do not save images'])
  assert.equal(eligible(origin,goal,'manual'),false);
 assert.equal(eligible(origin,'Compare sources','page'),true);
 assert.equal(eligible(origin,'','parallel'),true);
 assert.equal(eligible(origin,'','article'),true);
 assert.equal(eligible('https://payments.example.org/order','research','manual'),false);
});
test('privacy checks, budget, cancellation and gate all apply before capture',async()=>{
 for(const opts of [{password:true},{visible:false},{patch:{allowed:()=>false}},{patch:{screen:()=>false}},{patch:{current:()=>false}},{patch:{canTake:()=>false}}]){
  const f=mock(opts);assert.equal(await begin(f.opts),undefined);
  assert.equal(f.captures(),0);assert.deepEqual(f.saved,[]);
 }
 const f=mock();
 f.wc.mainFrame.framesInSubtree.push({url:'https://c.paypal.com/pay'});
 assert.equal(await begin(f.opts),undefined);
 assert.equal(f.captures(),0);
});
test('a same-URL navigation or changed page after the initial check invalidates all pixels',async()=>{
 for(const move of [f=>f.wc.emit('did-start-navigation'),f=>{f.wc.mainFrame={...f.wc.mainFrame}},f=>{f.wc.mainFrame.url+='#next'},f=>{f.wc.executeJavaScriptInIsolatedWorld=async()=>true}]){
  const f=mock(),take=await begin(f.opts);
  move(f);
  assert.equal(await take(),false);assert.deepEqual(f.saved,[]);
  assert.equal(f.wc.listenerCount('did-start-navigation'),0);
 }
});
test('session-only screenshots reuse existing view_page bytes and ignore model-supplied paths',async()=>{
 const call=mapKernelCall('browse',{action:'view_page',save_evidence:true,filename:'ignored',url:'https://unrelated.example.org'});
 assert.equal(call.toolName,'view_page');assert.deepEqual(call.toolArgs,{save_evidence:true});
 const f=mock({rect:[10,20,400,250],patch:{mode:'manual'}}),take=await begin(f.opts);
 assert.equal(await take(f.image),true);assert.equal(await take(f.image),false);
 assert.equal(f.captures(),0);assert.equal(f.saved.length,2);
 assert.equal(f.saved[1].kind,'crop');assert.equal(f.saved[0].url,origin);
 assert.equal(f.saved[0].chatId,'origin');
 assert.ok(f.saved[0].data.startsWith('data:image/jpeg;base64,'));
 assert.ok(!JSON.stringify(f.saved).includes('Public source body'));
});
test('blank, oversized or stalled images leave the text path available',async t=>{
 for(const o of [{color:false},{bytes:1500001}]){
  const f=mock(o),take=await begin(f.opts);
  assert.equal(await take(),false);assert.deepEqual(f.saved,[]);
 }
 t.mock.timers.enable({apis:['setTimeout']});
 const f=mock();let late;
 f.wc.capturePage=()=>new Promise(resolve=>late=resolve);
 const take=await begin(f.opts),pending=take();
 t.mock.timers.tick(601);
 assert.equal(await pending,false);late(f.image);
 assert.equal(f.wc.listenerCount('did-start-navigation'),0);assert.deepEqual(f.saved,[]);
});
