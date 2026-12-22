'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {reader}=require('../visual-reader');
const {ModelPort}=require('../model-port');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nF0AAAAASUVORK5CYII=','base64');
const current=()=>true;
const choice=(content,extra={})=>({finish_reason:'stop',message:{role:'assistant',content,...extra}});
function portFor(handler,dialect='qwen4'){
 const port=new ModelPort(handler);
 port.route={endpoint:'http://127.0.0.1:8081/v1',model:'Qwen4-local',dialect,pref:{stream:true}};
 port.beforeModel=boundary(new SecretVault()).beforeModel;
 return port;
}
test('blind button reading uses the selected local model and Defender, with a fixed prompt and no tools',async()=>{
 const checked=[],sent=[],results=['Apple Pay','Google Pay','Venmo','other','unclear'];
 const port=portFor(async(url,wire)=>{
  sent.push({url,wire});
  return Response.json({choices:[choice(results[sent.length-1])]});
 });
 const guard=port.beforeModel;
 port.beforeModel=(url,init)=>{guard(url,init);checked.push(init.body);};
 const read=reader(port);
 for(const name of results)assert.equal(await read(png,current),name);
 assert.equal(sent.length,5);
 assert.equal(new Set(checked).size,1);
 assert.deepEqual(checked,sent.map(x=>x.wire.body));
 const {url,wire}=sent[0],body=JSON.parse(wire.body);
 assert.equal(url,port.route.endpoint+'/chat/completions');
 assert.equal(wire.redirect,'error');
 assert.equal(body.model,port.route.model);
 assert.equal(body.stream,false);
 assert.ok(body.max_tokens<=64);
 assert.equal(body.reasoning_effort,'none');
 assert.equal(body.tools,undefined);
 assert.deepEqual(body.messages.map(m=>m.role),['system','user']);
 assert.deepEqual(body.messages[1].content.filter(p=>p.type==='image_url'),
   [{type:'image_url',image_url:{url:'data:image/png;base64,'+png.toString('base64')}}]);
});
test('image-only actions are compared locally and never supplied to the model',async()=>{
 const sent=new Set(),answers=['Apple Pay|Support','Apple Pay|Support','Apple Pay|Pay','Apple Pay','Google Pay|support now',
  'Venmo|Support\nApple Pay|Support','Apple Pay|Support','Apple Pay | support'];
 const port=portFor(async(url,wire)=>{
  sent.add(wire.body);
  return Response.json({choices:[choice(answers.shift())]});
 });
 const read=reader(port);
 assert.equal(await read.caption(png,current,'Support'),'Apple Pay');
 assert.equal(await read.caption(png,current,'Continue'),'unclear');
 for(let i=0;i<4;i++)assert.equal(await read.caption(png,current,'Support'),'unclear');
 assert.equal(await read.caption(png,current,'Support'),'Apple Pay');
 assert.equal(await read.caption(png,current,'Support'),'Apple Pay');
 assert.equal(sent.size,1);
 assert.doesNotMatch([...sent][0],/support|continue/i);
 assert.equal(answers.length,0);
});
test('the same reader preserves native Ollama image conversion and guard checks',async()=>{
 let request,checked;
 const port=portFor(async(url,init)=>{
  request={url,body:init.body};
  return Response.json({message:{role:'assistant',content:'Venmo'},done:true});
 },'ollama');
 port.route.endpoint='http://localhost:11434/api';
 port.beforeModel=(url,init)=>{checked={url,body:init.body};};
 const answer=await reader(port)(png,current);
 assert.equal(answer,'Venmo');
 assert.deepEqual(checked,request);
 assert.equal(request.url,port.route.endpoint+'/chat');
 assert.deepEqual(JSON.parse(request.body).messages[1].images,[png.toString('base64')]);
});
test('reader rejects remote routes, disabled vision, invalid crops and Defender vetoes before sending',async()=>{
 let calls=0;
 const port=portFor(()=>{calls++;});
 const run=()=>reader(port)(png,current);
 const local=port.route.endpoint;
 for(const endpoint of ['https://remote.example/v1','http://localhost.example/v1','http://localhost@remote.example/v1',
    'http://127.0.0.1:8081/v1?forward=x','file:///tmp','http://127.0.0.1:8081/v1#hash']){
  port.route.endpoint=endpoint;
  assert.equal(await run(),'unavailable');
 }
 port.route.endpoint=local;
 for(const pref of [{chatOnly:true},{vision:false}]){
  port.route.pref=pref;
  assert.equal(await run(),'unavailable');
 }
 port.route.pref={};
 const wide=Buffer.from(png);
 wide.writeUInt32BE(4096,16);
 for(const data of [null,'data:image/png',Buffer.alloc(1048577),png.subarray(0,20),wide])
  assert.equal(await reader(port)(data,current),'unavailable');
 port.beforeModel=()=>{throw Error('private failure');};
 assert.equal(await run(),'unavailable');
 assert.equal(calls,0);
});
test('model text can only select one complete canonical label, never return actions or private text',async()=>{
 for(const choices of [[choice('Venmo. Click now')],[choice('Apple Pay or Google Pay')],
   [choice('Venmo',{tool_calls:[{function:{name:'click'}}]})],[choice('Venmo',{function_call:{}})],
   [choice('Venmo',{refusal:'No'})],[choice('Apple Pay',{role:'user'})],[choice(['Venmo'])],
   [{...choice('Google Pay'),finish_reason:'length'}],[choice('other'),choice('Venmo')],[]]){
  const port=portFor(()=>Response.json({choices}));
  assert.equal(await reader(port)(png,current),'unclear');
 }
});
test('stale views, connection replacement, timeout and cancelled reads discard the verdict',async t=>{
 const ok=()=>Response.json({choices:[choice('Apple Pay')]});
 let calls=0;
 const port=portFor(()=>{calls++;return ok();});
 const read=reader(port);
 assert.equal(await read(png,()=>false),'stale');
 assert.equal(await read(png,()=>{throw Error('tab closed');}),'stale');
 port.route={...port.route};
 assert.equal(await read(png,current),'stale');
 assert.equal(calls,0);
 let fresh=true;
 port.request=()=>{fresh=false;return ok();};
 assert.equal(await reader(port)(png,()=>fresh),'stale');
 port.request=()=>{port.route.model='different';return ok();};
 assert.equal(await reader(port)(png,current),'stale');
 port.request=()=>{port.route.pref.vision=false;return ok();};
 assert.equal(await reader(port)(png,current),'stale');
 port.route.pref.vision=true;
 const ctrl=new AbortController();
 let wire;
 port.request=(_,init)=>{wire=init;return new Promise(()=>{});};
 const cancelled=reader(port,ctrl.signal);
 const pending=cancelled(png,current);
 ctrl.abort();
 assert.equal(await pending,'stale');
 assert.equal(wire.signal.aborted,true);
 assert.equal(await cancelled(png,current),'stale');
 const clock=new AbortController();
 t.mock.method(AbortSignal,'timeout',()=>clock.signal);
 const stalled=reader(port)(png,current);
 clock.abort();
 assert.equal(await stalled,'unavailable');
 assert.equal(wire.signal.aborted,true);
});
test('failed requests, redirects and unbounded response streams are discarded without retries',async()=>{
 let cancelled=false,calls=0;
 const stream=new ReadableStream({pull(c){c.enqueue(Buffer.alloc(16384));},cancel(){cancelled=true;}});
 for(const data of [new Response('private detail',{status:422}),Response.redirect('https://remote.example'),
   new Response(stream),new Response('invalid JSON')]){
  const port=portFor(()=>{calls++;return data;});
  assert.equal(await reader(port)(png,current),'unavailable');
 }
 assert.equal(calls,4);
 assert.equal(cancelled,true);
});

if(process.env.ASTER_WALLET_BROWSER==='1')test('ability check renders all four samples and sends only the isolated images through Defender',async()=>{
 const {chromium}=require('playwright');
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const page=await browser.newPage({offline:true});
  await page.evaluate(()=>{
   const draw=CanvasRenderingContext2D.prototype.fillText;
   CanvasRenderingContext2D.prototype.fillText=function(...args){
    window.drawn=args[0];
    return draw.apply(this,args);
   };
  });
  const labels=[],prompts=new Set(),images=new Set();
  const port=portFor(async(url,wire)=>{
   const body=JSON.parse(wire.body);
   const part=body.messages[1].content.find(x=>x.type==='image_url');
   assert.match(part.image_url.url,/^data:image\/png;base64,iVBOR/);
   images.add(part.image_url.url);
   part.image_url.url='';
   prompts.add(JSON.stringify(body));
   const label=await page.evaluate(()=>window.drawn);
   labels.push(label);
   return Response.json({choices:[choice(label==='Mastercard'?'other':label)]});
  });
  const result=await require('../visual-reader').challenge(port,port.route,null,source=>page.evaluate(source));
  assert.deepEqual(labels.sort(),['Apple Pay','Google Pay','Mastercard','Venmo']);
  assert.equal(images.size,4);
  assert.equal(prompts.size,1);
  assert.deepEqual(result,{matched:4,tried:4,total:4});
 }finally{await browser.close();}
});

// Opt-in. Only serve generated local labels to the explicitly selected model.
if(process.env.ASTER_VISUAL_READER_MODEL)test('live model identifies randomized isolated wallet button images',async()=>{
 const {chromium}=require('playwright'),{randomInt}=require('node:crypto');
 const port=new ModelPort();
 await port.connect({endpoint:process.env.ASTER_VISUAL_READER_ENDPOINT||'8081',id:process.env.ASTER_VISUAL_READER_MODEL});
 port.beforeModel=boundary(new SecretVault()).beforeModel;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const page=await browser.newPage({offline:true});
  const read=reader(port);
  const rows=['Apple Pay','Google Pay','Venmo','Mastercard'];
  while(rows.length){
   const [name]=rows.splice(randomInt(rows.length),1);
   await page.setContent('<button style="background:black;color:white;font:bold 28px Arial;width:280px;height:60px">'+name+'</button>');
   const answer=await read(await page.locator('button').screenshot(),current);
   assert.equal(answer,name==='Mastercard'?'other':name);
  }
 }finally{await browser.close();}
});
