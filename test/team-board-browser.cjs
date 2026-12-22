'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),path=require('node:path');
async function check(){
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await b.newPage({viewport:{width:1320,height:850},reducedMotion:'reduce'}),errors=[];
  p.setDefaultTimeout(9000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,route=>{errors.push('network');return route.abort()});
  await p.addInitScript(()=>{
    const callbacks=[],chat={id:'here',title:'My event'},endpoint='http://127.0.0.1:8081/v1';
    window.emit=(type,value)=>callbacks.forEach(cb=>cb({type,value}));
    window.fieldwork=new Proxy({
      onEvent:cb=>callbacks.push(cb),connect:async()=>({model:'fixture',endpoint}),
      listChats:async()=>({activeId:chat.id,chats:[chat]}),
      getChat:async()=>({...chat,entries:[{kind:'user',text:'Help plan an event'}],agentReports:[]}),
      savedItems:async()=>({settings:{harnessMode:'unit'}}),
      unitWorkbench:async()=>({chatId:chat.id,harnessMode:'unit',running:false,blocks:[],stats:{}}),
      asterStatus:async()=>({route:{endpoint,slots:2,model:'fixture',displayModel:'fixture',pref:{endpoint},models:[]},profiles:[],lab:{mode:'adaptive',groups:[]}}),
      sandboxSessionStatus:async()=>false
    },{get:(o,k)=>o[k]||(()=>Promise.resolve({}))});
  });
  await p.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href);
  await p.waitForFunction(()=>document.querySelector('#dot.connected')&&document.querySelector('#messages').innerText.includes('Help plan'));
  const board=p.locator('#team-board');
  const update=v=>p.evaluate(v=>window.emit('team-board',{id:'a',chatId:'here',...v}),v);
  assert.ok(await board.isHidden());
  await update({chatId:'other',brief:'wrong chat'});assert.ok(await board.isHidden());
  await p.evaluate(()=>window.emit('task-running',true));
  await update({phase:'dispatch',message:'Two assignments are ready. One depends on the budget.',
    brief:'Plan a fundraiser for 60 guests.',check:'All quotes must be dated.',roles:[
    {id:'cap',role:'Budget lead',task:'Set a per-person cap',deliverable:'A cost breakdown',check:'Include fees',state:'working'},
    {id:'room',role:'Venue scout',task:'Find an accessible hall',needs:['cap'],state:'waiting'},
    {id:'food',role:'Catering planner',state:'submitted',task:'<img src=x onerror=alert()>'}],
    advice:'Prepare the shared inputs first.',pip:{runs:7,verified:4,orderTrials:3,repairs:2}});
  await board.locator('.tb-header').click();await board.locator('.tb-role summary').first().click();
  assert.equal(await board.locator('img').count(),0);
  assert.match(await board.innerText(),/Needs Budget lead/);assert.match(await board.innerText(),/Include fees/);
  await update({phase:'revision',message:'Rechecking the total.',roles:[{id:'cap',state:'revising',revision:1}]});
  assert.match(await board.innerText(),/Revising/);assert.match(await board.innerText(),/Include fees/);
  const shot=name=>process.env.ASTER_TEAM_SHOTS?p.screenshot({path:path.join(process.env.ASTER_TEAM_SHOTS,name+'.png')}):null;
  assert.ok(await p.locator('#composer').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight));
  await shot('team-board');
  await p.setViewportSize({width:1050,height:600});
  await p.evaluate(()=>window.emit('layout',{chatWidth:210,assistantWidth:300,left:510}));
  await board.locator('.tb-role summary').first().click();
  await board.locator('.tb-brief summary').click();assert.match(await board.innerText(),/All quotes must be dated/);
  await shot('team-board-small');
  assert.ok(await board.locator('.tb-header').evaluate(e=>e.offsetHeight<40));
  assert.deepEqual(await board.evaluate(e=>[e.clientWidth>=e.scrollWidth-1,e.querySelector('.tb-body').clientWidth>=e.querySelector('.tb-body').scrollWidth-1]),[true,true]);
  await update({phase:'verified',message:'Checks passed.'});
  assert.match(await board.innerText(),/Verified/);
  assert.match(await board.innerText(),/Prepare the shared inputs first/);
  assert.match(await board.innerText(),/4 of 7 runs verified/);
  await p.evaluate(()=>{window.emit('task-running',false);window.emit('task-running',true)});
  assert.ok(await board.isHidden());assert.doesNotMatch(await board.textContent(),/Budget lead/);
  assert.deepEqual(errors,[]);
  console.log('Team board verified in Chromium, including revision preservation, untrusted strings, compact layout and chat isolation.');
 }finally{await b.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1});
