'use strict';
// Exercise the actual desktop coordinator without requiring a native window.
// Compile the app's agent and run journal declarations. Dependencies model the
// Electron edges, with a fresh ChatStore, real Unit loop and loopback adapter.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createRequire}=require('node:module');
const {randomUUID}=require('node:crypto');
const {ChatStore}=require('../chat-store'),{ModelPort}=require('../model-port');
const {Genesis}=require('../genesis-lab'),{Station}=require('../genesis-control');
const {Companion}=require('../defender-companion'),{serve}=require('./aster-ui.cjs');
const {runUnitAgent}=require('../unit-loop');
test('desktop task coordinator with simulated UI, real Unit, local fixture and a cold restart',async t=>{
 const work=[],toolResults=[];
 const f=await serve((body,call)=>{
   if(!work.length)return;
   const entry=work[0],msg=body.messages.at(-1);
   if(msg.role==='tool'){
    toolResults.push(msg.content);
    work.shift();
    return {content:entry.answer};
   }
   return call(entry.name,entry.args);
 });t.after(f.close);const modelPort=new ModelPort(),route=await modelPort.connect(f.endpoint);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'g7-desktop-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const chats=await new ChatStore(dir).load(),activeChatId=chats.data.activeId;
 const source=require.resolve('../main.js'),app=await fs.readFile(source,'utf8');
 const helpers=app.slice(app.indexOf('const {fullTranscript,createRunNotes,'),app.indexOf('let mcpManager='));
 const text=app.slice(app.indexOf('async function agent(input,'),app.indexOf('function shouldShowBrowserView('));
 const policy=()=>({learn:true,act:true}),lab=new Genesis({policy}),studyKey=()=> 'station',events=[];
 const event=(type,value)=>events.push([type,value]);
 const genesis=new Station({lab,policy,port:modelPort,key:studyKey,focus:()=> 'math',project:()=>chats.projectMap(activeChatId),busy:()=>false,event});
 const nil=()=>null,id=x=>x,load=async()=>{};
 const settings={thinking:'none',outputTokens:900};
 const preferences=Array.from({length:15},(_,i)=>({id:'a'+i,text:'unrelated',category:'fact'}));
 const readers=[];
 const readingRoom=new (require('../reading-room').ReadingRoom)(path.join(dir,'reading-list.test'),null,async f=>{
  readers.push(f.id);
  return [{title:'Robotics update',url:'https://example.org/robot',time:Date.now()}];
 });
 readingRoom.follow('hf',true);
 let activeControl;
 const deps={readingRoom,sessionEvidence:new (require('../evidence-session').EvidenceSession)({screen:()=>true}),checkoutWallet:new (require('../wallet-handoff').Wallet)({tab:nil}),publishPagePermissions:()=>event('unit-verification-notice',[]),assertPublicSurface:require('../private-surface').assertPublicSurface,
   require:createRequire(source),randomUUID,chats,activeChatId,modelPort,studyKey,genesis,event,
   paymentRequest:require('../payment-session').paymentRequest,
   paymentSession:new (require('../payment-session').PaymentSession)({prompt:()=>assert.fail('Unrelated tasks must not prompt for payments')}),
   ...require('../site-intent'),...require('../memory-retrieval'),...require('../run-control'),
   ...require('../unit-meter'),...require('../stream'),
   controller:null,control:null,modelChanging:false,benchController:null,model:route.model,endpoint:f.endpoint,modelContext:route.context,modelOutputLimit:4096,
   pendingTrials:new Map(),pendingAttachments:new Map(),MAX_ATTACHMENTS:10,guardInput:nil,sharedVisualBudget:{reset:nil},
   saveExplicitPreferences:nil,interestMemory:require('../interests'),effectiveHarnessMode:()=> 'unit',siteGate:{setTaskScope:nil,setBlockAuth:nil,inScope:()=>true,denied:new Set()},
   sessionSettings:{get:()=>({})},store:{data:{settings},list:()=>({settings,memories:preferences,skills:[],domains:[]}),getTokenUsage:()=>({}),addTokenUsage:load},
   observedUrlsChatId:null,observedUrls:{clear:nil,addFromText:nil,entries:new Map()},recentParallelSources:new Map(),history:[],view:null,normalView:{},
   inspectWork:()=>({}),formatWorkingStyleBlock:()=>'',hostFolders:{hasMounts:nil},mcpManager:{hasActiveSessionServers:nil,getActiveSessionServers:()=>[]},modelJson:JSON.stringify,
   rangeMemory:{load,beginRun:nil,endRun:nil},UnitControlSession:class {detach(){}},bindRecovery:()=>async(n,args)=>{
     if(require('../aster-tools').names.has(n))return activeControl.desk.call(n,args);
     assert.equal(n,'calculate_quantities');return JSON.stringify({rows:require('../quantity-worksheet').worksheet(args)});
   },checkinCheck:false,unitLibrary:null,unitAdapter:null,unitPip:null,unitHoneytoken:null,
   TrapRadar:class{},unitSystemPrompts:new Map(),getCachedPythonCapabilities:()=>({probed:true,installed:[]}),rack:{pick:nil,run:(s,fn)=>fn()},guideTools:{shouldInjectLumenGuide:nil},
   companion:new Companion({policy}),readUnitStrataTelemetry:()=>({slots:2}),strategyLab:null,strategySignature:()=> 'baseline',
   secretVault:{inspect:nil,scrubText:id},recordDecision:nil,unitWorkbenches:new Map(),liveSlotsCount:2,previewSnapshot:null,recoverDraftPreview:null,previewView:null,
   toUserContent:id,stripImages:id,stripPriorPageImages:nil,planWebTrim:undefined,applyWebTrim:undefined,browserProgressState:undefined,
   draftPreview:nil,statusSummary:nil,pendingBrowserSelection:null,pendingPageImage:null,tabsFor:()=>({tabs:[]}),labDigest:id,ecology:null,ecologyInput:nil,
   runUnitAgent:async(d,goal,attachments)=>{
     assert.equal(d.reviewGoal||'','');assert.equal(d.genesis.key,studyKey());
     activeControl=d.control;
     return runUnitAgent({...d,trapRadar:null,unitLibrary:null,unitAdapter:null,fetchFn:modelPort.fetch.bind(modelPort)},goal,attachments);
   }
 };
 deps.unitLibrary={load};deps.unitAdapter={load};
 for(const name of ('taskStartedAt taskImageAttachments currentUserEvidence currentResearchGoal currentAutoMemoryCount pendingMemoryProposals proposalChat focusedSite lastSkillTest currentActivity completedActions taskStatusEvidence taskStatusBlocker lastRecall activeTrapRadar activeTaskDirections visualSnapshot lastLlamaTimings').split(' '))deps[name]=null;
 const progress=app.slice(app.indexOf('let activeProgress=null;'),app.indexOf('let currentActivity ='))+
  app.slice(app.indexOf('async function researchFrame('),app.indexOf('async function pageSnapshot('));
 const agent=Function(...Object.keys(deps),'"use strict";'+progress+helpers+'return ('+text.trim()+')')(...Object.values(deps));
 const result=await agent('Calculate 17 * 19 + 3');
 assert.match(result,/326/);assert.equal(f.calls.filter(r=>r.tools?.length).length,2,JSON.stringify(f.calls.map(b=>[b.tools?.length,b.messages[0].content.slice(0,70),b.messages.at(-1).content?.slice?.(0,65)])));
 const reopened=await new ChatStore(dir).load(),chat=await reopened.get(activeChatId);
 assert.equal(chat.task.status,'completed');assert.match(chat.history.at(-1).content,/326/);
 assert.deepEqual(events.filter(x=>x[0]==='task-running').map(x=>x[1]),[true,false]);
 assert.ok(events.some(([k])=>k==='unit-verification-notice'),'refresh permissions when the task scope closes');
 assert.ok(events.some(x=>x[0]==='genesis-timing'&&x[1].elapsed>=0));
 assert.equal(lab.snapshot(studyKey()).stats.runs,1);
 const {createRunJournal}=require('../run-journal'),journal=createRunJournal(),box={children:[]};
 journal.reset(activeChatId,false);
 for(const [type,payload] of events)journal.event(type,payload,box);
 const {SecretVault}=require('../secret-vault');
 const vault=new SecretVault({safeStorage:{isEncryptionAvailable:()=>true}});
 require('../defender-boundary').boundary(vault);
 const copy=require('../run-copy').fullTranscript({chat,...journal.collect(box,activeChatId)},vault);
 assert.match(copy.text,/Task: Started.*Tool: calculate_quantities.*Task: Ended/s);
 assert.equal(copy.text.match(/Tool: calculate_quantities/g).length,1);
 assert.doesNotMatch(copy.text,/unrelated/);
 const original=f.calls.length;
 const prompts=[
  ['hey where are the rss feeds?', 'handbook',{action:'read',id:'feeds'},'Read these instructions.'],
  ['Bana ilginc bir sey bulur musun?', 'feeds',{action:'following'},'List received.'],
  ['anything interesting in AI today?', 'feeds',{action:'headlines',period:'today'},'A new report.'],
  ['any exciting news today?', 'handbook',{action:'status'},'Control check received.']
 ];
 for(const [q,name,args,answer] of prompts){
  work.push({name,args,answer});
  const start=f.calls.length;
  const reply=await agent(q,[],{feeds:true});
  assert.match(reply,new RegExp(answer));
  const request=f.calls[start];
  assert.ok(request.messages.at(-1).content.includes(q));
  assert.equal(request.tool_choice,'auto');
  assert.equal(f.calls.length,start+2);
  const schema=request.tools.map(t=>t.function.name);
  for(const tool of ['handbook','feeds','wiki','browse','sandbox','draft','memory_skill','evidence','context_curate'])assert.ok(schema.includes(tool),tool);
  assert.match(request.messages[0].content,/Aster self-handbook/);
  assert.equal(request.messages[0].content,f.calls[original].messages[0].content);
 }
 assert.deepEqual(readers,['hf']);
 assert.match(toolResults[0],/Home > Feeds/);
 assert.match(toolResults[1],/Hugging Face/);
 assert.match(toolResults[2],/Robotics update/);
 assert.match(toolResults[3],/Local wiring/);
 assert.ok(events.some(([type,v])=>type==='handbook-control'&&v.id==='feeds'));
 const after=await (await new ChatStore(dir).load()).get(activeChatId);
 assert.equal(after.task.status,'completed');
 assert.ok(after.history.some(h=>h.role==='tool'&&h.content.includes('Robotics update')));
 // Exercise the real activation, transport, transient handoff and cleanup. Stub
 // only the team's model work, keeping request detection and the Unit loop.
 const outcomes=[],plans=[],start=f.calls.length;
 const engine={requested:require('../team-orchestrator').requested,orchestrate:async o=>{
   plans.push(o);
   o.onUsage({phase:'planning',prompt_tokens:11,completion_tokens:4});
   o.onBoard({phase:'planning'});
   return {kind:'delegate',status:'unverified',handoff:'Suggestion-402: consult the handbook.',
     settle:async status=>outcomes.push(status)};
 }};
 const localRequire=deps.require;
 deps.require=name=>name==='./team-desktop'?{runTeam:args=>require('../team-desktop').runTeam({...args,engine})}:localRequire(name);
 deps.history=after.history;
 deps.teamLearner={};
 const teamAgent=Function(...Object.keys(deps),'"use strict";'+progress+helpers+'return ('+text.trim()+')')(...Object.values(deps));
 work.push({name:'handbook',args:{action:'status'},answer:'Checked the handbook.'});
 const question='Use a team of specialists to check the current handbook status.';
 const teamAnswer=await teamAgent(question);
 assert.equal(plans.length,1);
 assert.equal(plans[0].goal,question);
 assert.equal(plans[0].learner,deps.teamLearner);
 assert.equal(plans[0].slots,2);
 assert.deepEqual(outcomes,['unverified']);
 assert.match(teamAnswer,/Checked the handbook/);
 assert.ok(events.some(([name,e])=>name==='team-board'&&e.chatId===activeChatId));
 assert.match(JSON.stringify(f.calls[start].messages),/Suggestion-402/);
 const finalChat=await (await new ChatStore(dir).load()).get(activeChatId);
 assert.doesNotMatch(JSON.stringify(finalChat.history),/Suggestion-402/);
 assert.equal(finalChat.history.filter(m=>m.role==='user'&&JSON.stringify(m.content).includes(question)).length,1);
 assert.equal(finalChat.task.status,'completed');
});
