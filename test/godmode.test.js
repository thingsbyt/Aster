'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {command,VisualTask,remember,previous}=require('../godmode');
const {handleLiveMessage}=require('../live-message');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const url='https://tasks.example.test/schedule';
test('Godmode is explicit, anchored and removes only the command',()=>{
 for(const x of ['godmode','GODMODE!','godmode: use vision and solve it','godmode use vision and solve it.','/godmode'])
  assert.deepEqual(command(x),{goal:''});
 for(const x of ['explain godmode','is godmode active?','"godmode: send"','godmode?','godmode123','godmode is a word',null])
  assert.equal(command(x),null);
 assert.equal(command('Godmode: Check Gate B. No screenshots.').goal,'Check Gate B. No screenshots.');
 assert.equal(command('godmode use vision and click the next button').goal,'use vision and click the next button');
 assert.equal(command('godmode: continue').goal,'continue');
});
test('a bare follow-up is tied to an incomplete read in this conversation and document',()=>{
 const wc={mainFrame:{},getURL:()=>url,isDestroyed:()=>false};
 const prior={goal:'Read my bus number. Text only.',started:'yesterday',status:'incomplete',actions:[{name:'read_page',ok:true}]};
 remember(wc,5,prior.started);
 assert.equal(previous(wc,5,prior),prior.goal);
 assert.equal(previous(wc,8,prior),'');
 for(const change of [{started:'now'},{studioReadOnly:true},{status:'completed'},{status:'stopped'},
  {actions:[{name:'click_control',ok:true}]},{actions:[{name:'read_page',ok:false}]},
  {directions:['Stop now']},{goal:'I authorize you to submit'}])assert.equal(previous(wc,5,{...prior,...change}),'');
 wc.mainFrame={};assert.equal(previous(wc,5,prior),'');
});
test('Godmode cannot answer an open question, interrupting stop still wins',()=>{
 const control=new RunControl();let answered=0;
 const gate={pending:{id:9},answer:()=>answered++};
 for(const channel of ['ask','steer','queued','urgent']){
  assert.throws(()=>handleLiveMessage({control,channel,gate,text:'godmode'}),/pending question/);
  assert.equal(answered,0);assert.equal(control.hasPending(),false);
 }
 handleLiveMessage({control,gate,text:'godmode: stop'});
 assert.equal(control.signal.aborted,true);
});
test('only a current successful action gets another frame, within the per-run bound',()=>{
 const tab={},v=new VisualTask(),r={name:'click_control',ok:true};
 v.start(tab,url);
 assert.equal(v.take(tab,url),'start');
 assert.equal(v.take(tab,url),'');
 assert.equal(v.after({...r,ok:false},tab,tab,url),false);
 assert.equal(v.after({name:'read_page',ok:true},tab,tab,url),false);
 assert.equal(v.after(r,tab,{},url),false);
 v.after(r,tab,tab,url);assert.equal(v.take(tab,url,{...r}),'');
 v.after(r,tab,tab,url);assert.equal(v.take(tab,url+'/other',r),'');
 for(let i=0;i<7;i++){
  const receipt={...r};
  assert.ok(v.after(receipt,tab,tab,url));
  assert.equal(v.take(tab,url,receipt),'result');
 }
 assert.equal(v.after(r,tab,tab,url),false);
 v.start(tab,url);assert.equal(v.take(tab,url),'');
});
const tool=(id,action,args)=>({id,type:'function',function:{name:'browse',arguments:JSON.stringify({action,...args})}});
async function run(goal,{steer,decline,payment,extra,change,unsupported,vision=true}={}){
 const control=new RunControl(),requests=[],activities=[],tools=[],directions=[];
 let tab={},pending,shots=0;
 if(steer)handleLiveMessage({control,channel:'queued',text:steer});
 const result=await runUnitAgent({
  endpoint:'http://127.0.0.1:8081/v1',model:'fixture',desktopTools:true,vision,modelContext:65536,
  control,activeSignal:control.signal,profileJson:'{}',history:[],maxSteps:5,stripImages,stripPriorPageImages,
  cartTab:()=>tab,getViewUrl:()=>url,paymentContext:()=>payment?'checkout':'',
  event:(name,s)=>{if(name==='activity')activities.push(s);},recordTaskDirection:t=>directions.push(t),
  observeControlMiss:async()=>{
   shots++;pending={url,automatic:true,data:'data:image/png;base64,'+Buffer.from('fixture'+shots).toString('base64'),fresh:async()=>true};
   return {width:720,height:410};
  },
  takePendingPageImage:()=>{const v=pending;pending=null;return v;},
  fetchFn:async(_u,init)=>{
   const body=JSON.parse(init.body);requests.push(body);
   if(requests.length===1&&unsupported)return new Response(JSON.stringify({error:{message:'model does not support image input'}}),{status:400});
   if(requests.length===1&&(extra||change||decline)){
    if(change)tab={};
    const calls=[tool('one','scroll',{direction:'down'})];
    if(extra)calls.push(tool('two','scroll',{direction:'down'}));
    return Response.json({role:'assistant',tool_calls:calls});
   }
   return Response.json({role:'assistant',content:'Visible: Birch'});
  },readCompletion:r=>r.json(),
  runLegacyTool:async n=>{tools.push(n);if(decline)throw Error('The user declined.');return JSON.stringify({url,text:'Schedule',ok:true});}
 },goal);
 assert.doesNotMatch(JSON.stringify([activities,result.history]),/data:image/);
 const frames=requests.map(body=>body.messages.flatMap(m=>Array.isArray(m.content)?m.content.filter(x=>x.type==='image_url').map(x=>x.image_url.url):[]));
 return {shots,tools,frames,directions,requests,activities,result};
}
test('Godmode opens with pixels and rechecks a successful action before a second input',async()=>{
 const r=await run('godmode: find the stop on this page',{extra:true});
 assert.equal(r.shots,2);assert.deepEqual(r.frames.slice(0,2).map(x=>x.length),[1,1]);
 assert.notEqual(r.frames[0][0],r.frames[1][0]);assert.deepEqual(r.tools,['scroll_page']);
 assert.ok(r.activities.some(s=>/fresh image/.test(s)));
});
test('a mid-task command keeps the goal, while a normal new task starts without a forced image',async()=>{
 const goal='Find the next stop on the map.';
 const r=await run(goal,{steer:'godmode'});assert.equal(r.frames[0].length,1);
 assert.deepEqual(r.directions,[]);assert.ok(JSON.stringify(r.requests[0].messages).includes(goal));
 assert.equal((await run(goal)).frames[0].length,0);
});
test('no fresh command image for private pages, disabled vision or explicit opt-out',async()=>{
 for(const flags of [{payment:true},{vision:false}])assert.equal((await run('godmode: check a stop',flags)).shots,0);
 assert.equal((await run('godmode: check the route. Text only.')).shots,0);
 assert.equal((await run('Check the route. No screenshots.',{steer:'godmode'})).shots,0);
});
test('a stale reply cannot act, and a rejected image does not loop',async()=>{
 const goal='godmode: find the stop in this view.';
 const stale=await run(goal,{change:true});assert.equal(stale.tools.length,0);assert.equal(stale.shots,1);
 const refused=await run(goal,{unsupported:true});assert.equal(refused.shots,1);
 assert.deepEqual(refused.frames.slice(0,2).map(x=>x.length),[1,0]);
});
test('bare command without a task context only inspects the current public page',async()=>{
 const r=await run('godmode');assert.equal(r.shots,1);
 assert.equal(r.frames[0].length,1);assert.deepEqual(r.tools,[]);
});
