'use strict';
// Exercise the delivered shell against isolated IPC fixtures. No web requests,
// real profiles, file dialogs or private browser surfaces are needed.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
function install(){
 const chats=[{id:'alpha',title:'Station notices'},{id:'beta',title:'Another chat'}];
 let activeId='alpha';
 const callbacks=[],endpoint='http://127.0.0.1:8081/v1';
 const link='https://transit.example.org/notices';
 const entries=[{id:'user',kind:'user',text:'Is East Bridge open? Which stop should I use on Saturday?'},
  {id:'prior',kind:'assistant',text:'I will check transit notices.'},
  {id:'saved',kind:'assistant',text:'East Bridge is closed this weekend. Use Stop 14 at Mill Lane. See [the latest detour notice]('+link+').'}];
 const drawing=document.createElement('canvas');drawing.width=360;drawing.height=200;
 const ctx=drawing.getContext('2d');
 ctx.fillStyle='#f2f7fa';ctx.fillRect(0,0,360,200);ctx.fillStyle='#163148';ctx.fillRect(0,0,360,42);ctx.font='bold 15px Arial';ctx.fillStyle='#ffffff';
 ctx.fillText('District Transit',22,26);ctx.font='bold 22px Arial';ctx.fillStyle='#122536';ctx.fillText('Weekend detour',22,81);
 ctx.fillStyle='#ffd992';ctx.fillRect(22,100,285,33);ctx.fillStyle='#122536';ctx.font='16px Arial';ctx.fillText('Use Stop 14 on Mill Lane',28,122);
 const data=drawing.toDataURL('image/png');
 const proof={
   id:'bundle',entryId:'saved',chatId:'alpha',turn:1,
   sources:[{id:'one',ref:'EV-0137',url:link,title:'Weekend detour and temporary stops',excerpt:'East Bridge is closed from Friday to Monday. Use Stop 14 at Mill Lane.',
     additionalExcerpts:[{ref:'EV-0204',excerpt:'Night buses continue via Harbor Road.'}]},
    {id:'two',url:'https://civic.example.org/work',title:'East Bridge repair schedule',excerpt:'<img src="https://invalid.test/image">'},
    {id:'bad',url:'javascript:alert(1)',title:'Invalid'}],
   images:[{id:'photo',sourceId:'one',title:'Transit notice',url:link,kind:'screenshot',capturedAt:'2026-10-10T08:11:00Z'}]
 };
 window.fixture={proof,loads:[],reports:[],links:[],copies:[],emit:(type,value)=>callbacks.forEach(fn=>fn({type,value}))};
 fixture.changes=[];
 fixture.pulse={chatId:'alpha',runId:'active',seq:1,elapsedMs:63000,blurb:'I found the route diversion.',source:proof.sources[0],image:{title:'Current stop',data:drawing.toDataURL('image/jpeg'),url:link}};
 window.fieldwork=new Proxy({
  setProgressSeconds:async value=>{fixture.changes.push(value);return {progressSeconds:value};},
  onEvent:fn=>callbacks.push(fn),connect:async()=>({model:'fixture',endpoint}),
  listChats:async()=>({activeId,chats}),
  getChat:async id=>{activeId=id;return {...chats.find(c=>c.id===id),entries:id==='alpha'?entries:entries.slice(0,2),agentReports:[]}},
  savedItems:async()=>({settings:{harnessMode:'unit'}}),
  unitWorkbench:async()=>({chatId:activeId,harnessMode:'unit',running:false,blocks:[],stats:{}}),
  asterStatus:async()=>({route:{endpoint,slots:2,model:'fixture',displayModel:'Offline browser test',pref:{endpoint}},profiles:[],lab:{mode:'adaptive',groups:[]}}),
  sandboxSessionStatus:async()=>false,
  setOverlayOpen:async open=>{fixture.covered=open;},
  openMessageLink:async url=>fixture.links.push(url),copy:async text=>fixture.copies.push(text),
  evidenceList:async ({chatId})=>[proof,{...proof,chatId:'beta',entryId:'no-match'},{...proof,chatId:'other',entryId:'prior'}],
  evidenceImage:async request=>{
    fixture.loads.push(request);
    if(fixture.hold){fixture.hold=false;await new Promise(r=>fixture.resume=r);}
    return {data:fixture.malformed?'https://invalid.test/image':data};
  },
  evidenceReport:async request=>{fixture.reports.push(request);return {ok:true};},
  recordChat:async id=>({activeId,chats,entryId:'live',evidence:{...proof,entryId:'live',id:'bundle2'}})
 },{get:(obj,key)=>obj[key]||(()=>Promise.resolve({}))});
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const p=await browser.newPage({viewport:{width:1450,height:1010},reducedMotion:'reduce'});
  p.setDefaultTimeout(5800);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>{errors.push('remote request');return r.abort()});
  await p.addInitScript(install);
  await p.goto(pathToFileURL(path.resolve(__dirname,'..','index.html')).href);
  const disclosures=p.locator('#messages .answer-evidence'),panel=disclosures.first();
  const summary=panel.locator(':scope>summary'),thumb=panel.locator('.evidence-thumb');
  await summary.waitFor();
  assert.equal(await disclosures.count(),1);
  assert.equal(await summary.textContent(),'2 sources · 1 image');
  assert.deepEqual(await p.evaluate(()=>fixture.loads),[]);
  await p.evaluate(()=>fixture.emit('layout',{chatWidth:204,assistantWidth:570,left:774}));
  const live=p.locator('#progress-proof'),quick=p.locator('#progress-quick');
  assert.equal(await quick.inputValue(),'60');
  await p.evaluate(()=>document.getElementById('toggle-thinking').click());
  assert.equal(await p.locator('#toggle-thinking').getAttribute('aria-pressed'),'false');
  const total=await p.locator('#messages .message').count();
  await p.evaluate(()=>{
   fixture.emit('task-running',true);
   fixture.emit('progress-proof',{...fixture.pulse,chatId:'beta'});
  });
  assert.ok(await live.isHidden());
  await quick.selectOption('30');
  await p.waitForFunction(()=>document.getElementById('progress-seconds').value==='30');
  await p.locator('#prompt').focus();
  await p.evaluate(()=>fixture.emit('progress-proof',fixture.pulse));
  await live.waitFor();assert.match(await live.innerText(),/1:03/);
  assert.equal(await p.evaluate(()=>document.activeElement.id),'prompt');
  await live.locator('.progress-picture').click();
  await p.locator('#visual-lightbox img').waitFor();
  await p.keyboard.press('Escape');
  await p.evaluate(()=>{
   fixture.emit('progress-proof',{...fixture.pulse,seq:2,blurb:'Comparing the updated schedule.'});
   fixture.emit('progress-proof',fixture.pulse);
  });
  assert.match(await live.innerText(),/updated schedule/);
  assert.equal(await p.locator('#messages .message').count(),total);
  if(process.env.ASTER_TEAM_SHOTS)await p.locator('#sidebar').screenshot({path:path.join(process.env.ASTER_TEAM_SHOTS,'progress-proof.png')});
  await quick.selectOption('0');
  await live.waitFor({state:'hidden'});
  await p.evaluate(()=>fixture.emit('progress-proof',{...fixture.pulse,seq:3}));
  assert.ok(await live.isHidden());
  await quick.selectOption('15');
  await p.evaluate(()=>fixture.emit('progress-proof',{...fixture.pulse,seq:4,image:{data:'https://invalid.test/unsafe.png'}}));
  await live.waitFor();assert.equal(await live.locator('img').count(),0);
  await p.evaluate(()=>fixture.emit('task-running',false));
  assert.ok(await live.isHidden());
  await p.evaluate(()=>{fixture.emit('task-running',true);fixture.emit('progress-proof',{...fixture.pulse,seq:5});});
  assert.ok(await live.isHidden());await p.evaluate(()=>fixture.emit('task-running',false));
  assert.deepEqual(await p.evaluate(()=>fixture.changes),[30,0,15]);
  await summary.click();
  await thumb.locator('img').waitFor();
  assert.deepEqual(await p.evaluate(()=>fixture.loads),[{id:'bundle',assetId:'photo',chatId:'alpha'}]);
  await panel.locator('.evidence-excerpt summary').first().click();
  assert.match(await panel.innerText(),/Friday to Monday/);
  assert.match(await panel.innerText(),/EV-0137/);
  const second=panel.locator('.evidence-excerpt').nth(1);
  await second.locator('summary').click();
  assert.match(await second.innerText(),/EV-0204/);
  assert.match(await second.innerText(),/Night buses/);
  assert.equal(await panel.locator('blockquote img').count(),0);
  assert.doesNotMatch(await panel.textContent(),/Invalid/);
  if(process.env.ASTER_TEAM_SHOTS)await p.locator('#sidebar').screenshot({path:path.join(process.env.ASTER_TEAM_SHOTS,'research-open.png')});
  await thumb.click();
  await p.locator('#visual-lightbox img').waitFor();
  assert.equal(await p.evaluate(()=>fixture.covered),true);
  await p.locator('#visual-lightbox').getByText('Actual size',{exact:true}).click();
  await p.locator('#visual-lightbox').getByText('Fit image',{exact:true}).click();
  await p.keyboard.press('Escape');
  await p.locator('#visual-lightbox img').waitFor({state:'detached'});
  assert.equal(await p.evaluate(()=>fixture.covered),false);
  await panel.locator('.evidence-copy').first().click();
  await second.locator('.evidence-copy').click();
  assert.match((await p.evaluate(()=>fixture.copies))[1],/^\[EV-0204\] Weekend detour/);
  await panel.locator('a').first().click();
  assert.deepEqual(await p.evaluate(()=>fixture.links),['https://transit.example.org/notices']);
  assert.match((await p.evaluate(()=>fixture.copies))[0],/\[EV-0137\] Weekend detour and temporary stops\nhttps:\/\/transit/);
  await panel.locator('.evidence-save').click();
  assert.deepEqual(await p.evaluate(()=>fixture.reports),[{chatId:'alpha',id:'bundle'}]);
  assert.equal(await panel.locator('.evidence-status').innerText(),'Report saved');
  await p.evaluate(()=>fixture.emit('layout',{chatWidth:206,assistantWidth:305,left:511}));
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.closest('.message').getBoundingClientRect().right<=document.getElementById('sidebar').getBoundingClientRect().right));
  await summary.click();
  await thumb.locator('img').waitFor({state:'detached'});
  await p.evaluate(()=>{fixture.malformed=true;});
  await summary.click();
  await p.getByText('Image unavailable',{exact:true}).waitFor();
  await summary.click();
  await p.evaluate(()=>{fixture.malformed=false;fixture.emit('assistant-message','Further work completed.');});
  await disclosures.nth(1).waitFor();
  assert.equal(await disclosures.count(),2);
  await p.evaluate(()=>{fixture.hold=true});
  await disclosures.nth(1).locator(':scope>summary').click();
  await p.waitForFunction(()=>typeof fixture.resume==='function');
  await p.locator('.chat-item').filter({hasText:'Another chat'}).click();
  await disclosures.first().waitFor({state:'detached'});
  await p.evaluate(()=>fixture.resume());
  assert.equal(await p.locator('#messages .evidence-thumb').count(),0);
  await p.locator('.chat-item').filter({hasText:'Station notices'}).click();
  await summary.waitFor();
  await summary.click();
  await thumb.click();
  await p.locator('#visual-lightbox img').waitFor();
  await p.evaluate(()=>fixture.emit('evidence-cleared'));
  assert.equal(await p.locator('#visual-lightbox img').count(),0);
  assert.equal(await disclosures.count(),0);
  assert.deepEqual(errors,[]);
  console.log('Research evidence passed. Stable response IDs, narrow layout, no remote loads, local reads, lightbox, saving, clearing and tab isolation.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
