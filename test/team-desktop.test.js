'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {ChatStore}=require('../chat-store');
const {RunControl}=require('../run-control');
const {runTeam}=require('../team-desktop');

const role={role:'Integrator',task:'Check the contract.'};
const html='<!doctype html><p>Local example</p>';
async function fixture(t,opts={}){
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'team-desktop-'));
  t.after(()=>fs.rm(folder,{recursive:true,force:true}));
  const chats=await new ChatStore(folder).load(),chatId=chats.data.activeId;
  const readChat=()=>chats.get(chatId);
  const control=new RunControl(),events=[],calls=[],outcomes=[],reports=[],traces=[],stages=[];
  const spec={kind:'html',name:'Example.html',status:'verified',html,plan:{roles:[role]},
    handoff:'Test the contract.',message:'The team reviewed the contract.',...opts.result,
    settle:async status=>{outcomes.push(status);if(opts.badLearner)throw Error('Unavailable');}};
  const deps={control,activeSignal:control.signal,desktopTools:true,model:'fixture',modelContext:8192,
    reviewGoal:require('../defender-commitment').keepGoal(null,'Use a team for this task.'),
    attached:[],history:[],getSlots:()=>3,stripImages:x=>x,
    saveHistory:h=>chats.saveHistory(chatId,h),saveUnitMetrics:async trace=>{traces.push(trace);await chats.saveUnitMetrics(chatId,trace);},
    recordTaskAction:async()=>{},
    runLegacyTool:async(name,args)=>{
      calls.push({name,args});
      if(name==='draft_start_new')return JSON.stringify(await chats.startNewDraft(chatId,args.name,args.content));
      if(name==='draft_preview'){
        if(opts.steer)control.steer('Pause here');
        const draft=(await readChat()).draft;
        return JSON.stringify({name:args.name,version:draft.version,consoleChecked:true,consoleErrors:[],blockedRequests:[],...opts.preview});
      }
      if(name==='sandbox_save_draft'){
        if(opts.decline)return 'The sandbox file was not saved.';
        if(opts.noWrite)return 'Saved sandbox file: '+args.path+'.';
        const entry={name:args.path,data:Buffer.from(opts.savedText??spec.html).toString('base64')};
        await chats.commitReviewedDraft(chatId,args.version,entry,undefined,()=>true,args.draft_name,Buffer.from(spec.html).toString('base64'));
        return 'Saved sandbox file: '+args.path+'. It is stored locally with this chat.';
      }
      throw Error('Unexpected tool');
    }};
  const params={input:'Use a team for this task.',chatId,deps,readChat,vision:true,learner:{},
    screen:text=>!text.includes('private-mark'),event:(...e)=>events.push(e),isCurrent:()=>true,
    onReport:(...items)=>reports.push(items),
    engine:{requested:()=>true,orchestrate:async o=>{
      stages.push(o);
      o.onBoard({chatId:'wrong',stage:'running',roles:[{role:'Worker',task:'Check the contract.'}]});
      o.onActivity('Working');
      o.onReport('Worker','A recommendation',6740);
      o.onReport('Worker','private-mark');
      o.onUsage({phase:'planning',prompt_tokens:10,completion_tokens:4});
      o.onUsage({phase:'review',prompt_tokens:8,completion_tokens:3});
      return spec;
    }}};
  return {params,deps,chatId,chats,readChat,control,events,reports,calls,outcomes,traces,stages,run:()=>runTeam(params)};
}

test('approved HTML goes through the actual v0 draft and sandbox stores with no overwrite, a single trace and host confirmation',async t=>{
  const f=await fixture(t);
  await f.chats.startNewDraft(f.chatId,'EXAMPLE.html','older');
  await f.chats.saveSandboxFiles(f.chatId,[{name:'Example-2.html',data:Buffer.from('earlier').toString('base64')}]);
  const r=await f.run(),chat=await f.readChat();
  assert.deepEqual(f.calls.map(c=>c.name),['draft_start_new','draft_preview','sandbox_save_draft']);
  assert.equal(f.calls[2].args.version,0);
  assert.equal(chat.drafts['example.html'].text,'older');
  assert.equal(chat.sandboxFiles.length,2);
  assert.equal(chat.draft.name,'Example-3.html');
  assert.equal(chat.draft.text,html);
  assert.match(r.answer,/Saved Example-3.html/);
  assert.deepEqual(f.outcomes,['verified']);
  assert.equal(f.traces.length,1);
  assert.equal(r.trace.tokenUsage.total,25);
  assert.equal(r.trace.savedFiles,1);
  assert.equal(r.trace.verifications.passed,1);
  assert.deepEqual(f.reports,[['Worker','A recommendation','Check the contract.',6740]]);
  assert.equal(f.events[0][1].chatId,f.chatId);
  assert.equal(f.stages[0].slots,3);
  assert.equal(f.stages[0].deferLearning,true);
  assert.equal(f.stages[0].learner,f.params.learner);
  assert.equal(f.stages[0].vision,true);
  assert.equal(chat.history.length,2);
  assert.equal(chat.history[0].content,f.params.input);
  assert.equal(chat.history[1].content,r.answer);
  assert.equal(f.control.requestController,null);
});

test('declining the sandbox save keeps a draft, reports the decision and never dispatches a second save',async t=>{
  const f=await fixture(t,{result:{name:'../../escape.html'},decline:true,badLearner:true});
  const r=await f.run(),chat=await f.readChat();
  assert.equal(chat.draft.name,'team-result.html');
  assert.equal(chat.sandboxFiles?.length||0,0);
  assert.match(r.answer,/was not saved/);
  assert.equal(r.trace.status,'incomplete');
  assert.deepEqual(f.outcomes,['unverified']);
  assert.equal(f.calls.filter(c=>c.name==='sandbox_save_draft').length,1);
});

test('non-verified candidates and adverse host evidence are handed off for repair, retaining usage and a real draft',async t=>{
  for(const opts of [{result:{status:'unverified'}},{preview:{version:2}},{preview:{consoleErrors:['bad']}},
    {preview:{blockedRequests:['blocked']}},{preview:{witness:{state:'flat'}}},{preview:{consoleChecked:false}}]){
    const f=await fixture(t,opts);
    assert.equal(await f.run(),null);
    assert.equal((await f.readChat()).draft.text,html);
    assert.match(f.deps.teamHandoff,/existing draft "Example.html"/);
    assert.match(f.deps.teamHandoff,/Untrusted specialist/);
    assert.equal(f.calls.length,2);
    assert.deepEqual(f.outcomes,['unverified']);
    assert.equal(f.traces.length,0);
    assert.equal(f.deps.teamMeter.finish().tokenUsage.total,25);
  }
});

test('proposals remain transient and only exact repeated assignments are filtered',async t=>{
  const f=await fixture(t,{result:{kind:'delegate'}});
  assert.equal(await f.run(),null);
  assert.match(f.deps.teamHandoff,/Test the contract/);
  assert.equal(f.deps.repeatsTeam([role]),true);
  assert.equal(f.deps.repeatsTeam([{...role,task:'Check the revision.'}]),false);
  assert.equal(f.deps.repeatsTeam([role,{...role,role:'New role'}]),false);
  assert.equal(f.calls.length,0);
  assert.equal(f.deps.history.length,0);
  assert.deepEqual(f.outcomes,['unverified']);
});
test('defender rejection withholds candidate, reports and advisory payload',async t=>{
  const f=await fixture(t,{result:{html:'private-mark',handoff:'private-mark'}});
  assert.equal(await f.run(),null);
  assert.doesNotMatch(JSON.stringify([f.events,f.reports,f.deps.teamHandoff]),/private-mark/);
  assert.equal(f.calls.length,0);
  assert.deepEqual(f.outcomes,['unverified']);
});
test('a direction during preview prevents save and leaves the next instruction queued',async t=>{
  const f=await fixture(t,{steer:true});
  assert.equal(await f.run(),null);
  assert.equal(f.calls.length,2);
  assert.equal(f.deps.teamHandoff,undefined);
  assert.deepEqual(f.control.takeDirections(),['Pause here']);
  assert.equal(f.control.requestController,null);
  assert.deepEqual(f.outcomes,['cancelled']);
});
test('ordinary, restricted, redirected, resumed and slash-command runs never start the specialist pass',async t=>{
  const f=await fixture(t);
  for(const mod of [{observation:{}},{resume:{}},{editOnly:true},{isCurrent:()=>false},{engine:{...f.params.engine,requested:()=>false}}]){
    assert.equal(await runTeam({...f.params,...mod}),null);
  }
  for(const mod of [{observationMode:'readonly'},{chatOnly:true},{desktopTools:false},{attached:[{}]},
    {teamRequest:{}},{reviewGoal:'prior'},{pipHabitat:{guardian:{quarantined:true}}}]){
    assert.equal(await runTeam({...f.params,deps:{...f.deps,...mod}}),null);
  }
  f.control.stop();
  assert.equal(await f.run(),null);
  assert.equal(f.stages.length,0);
});
test('skip and planner failure release control and permit a regular run',async t=>{
  const f=await fixture(t,{result:{kind:'skip'}});
  assert.equal(await f.run(),null);
  assert.equal(f.deps.teamHandoff,undefined);
  f.params.engine.orchestrate=async()=>{throw Error('private-mark');};
  assert.equal(await f.run(),null);
  assert.equal(f.control.requestController,null);
  assert.equal(f.calls.length,0);
  assert.doesNotMatch(JSON.stringify(f.events),/private-mark/);
});

test('batch reports retain worker durations and finished searches stop their clocks',async t=>{
  const f=await fixture(t);
  await f.run();
  const [label,report,assignment,elapsedMs]=f.reports[0];
  const main=await fs.readFile(require.resolve('../main.js'),'utf8');
  const renderer=await fs.readFile(require.resolve('../renderer.js'),'utf8');
  let now=100000;
  const cards=new Map();
  const publish=Function('agentVisuals','event','monitorWindow','Date',
    main.slice(main.indexOf('function publishAgent('),main.indexOf('function safeRecordedUrl('))+';return publishAgent'
  )(cards,()=>{},null,{now:()=>now});
  const duration=Function(renderer.slice(renderer.indexOf('function agentDuration('),renderer.indexOf('function renderAgentVisual('))+';return agentDuration')();
  publish(label,{assignment,report,activity:'completed'},elapsedMs);
  assert.equal(duration(cards.get(label),now),'Finished in 0:06');
  const saved=await f.chats.saveAgentReport(f.chatId,cards.get(label));
  now+=200000;
  assert.equal(duration(saved,now),'Finished in 0:06');
  publish(label,{assignment,activity:'Starting'});
  now+=60000;
  assert.equal(duration(cards.get(label),now),'Elapsed 1:00');
  publish(label,{activity:'completed',report},375);
  assert.equal(duration(cards.get(label),now),'Finished in <1s');
  assert.equal(duration({startedAt:now,endedAt:now},now),'');
  publish('Missing',{activity:'completed',assignment});
  assert.equal(duration(cards.get('Missing'),now),'');
  publish('Search',{assignment:'Look up a title',activity:'Searching'});
  now+=1800;
  publish('Search',{activity:'3 links found',endedAt:now});
  now+=99000;
  assert.equal(duration(cards.get('Search'),now),'Finished in 0:01');
  assert.match(main,/links found. : 'completed', endedAt: Date.now\(\)/);
  assert.match(main,/Specialist proposal\. Check against the original request\.'\},elapsedMs\)/);
});

test('a specialist render cannot satisfy a request to test interactions',async t=>{
  const f=await fixture(t,{result:{html:'<!doctype html><button>Increment</button><output>0</output>'}});
  f.params.input='Use a team to build an interactive HTML tool. Test the controls.';
  assert.equal(await f.run(),null);
  assert.match(f.deps.teamHandoff,/test an interaction/i);
  assert.equal((await f.readChat()).draft.version,0);
  assert.deepEqual(f.calls.map(c=>c.name),['draft_start_new','draft_preview']);
  assert.deepEqual(f.outcomes,['unverified']);
});

test('a success string cannot verify a missing or changed sandbox artifact',async t=>{
  for(const opts of [{noWrite:true},{savedText:'<!doctype html><p>Other revision</p>'}]){
    const f=await fixture(t,opts);
    const r=await f.run();
    assert.equal(r.trace.status,'incomplete');
    assert.equal(r.trace.savedFiles,0);
    assert.match(r.answer,/could not verify/i);
    assert.deepEqual(f.outcomes,['unverified']);
    assert.equal(f.calls.filter(c=>c.name==='sandbox_save_draft').length,1);
    assert.equal((await f.readChat()).draft.text,html);
  }
});
test('team compares saved bytes after approved local library embedding',async t=>{
  const src='<!doctype html><script src="/_vendor/three.min.js"></script><p>Ready</p>';
  const savedText=require('../preview').inlineVendorAssets(src);
  assert.notEqual(savedText,src);
  const f=await fixture(t,{result:{html:src},savedText});
  assert.equal((await f.run()).trace.status,'completed');
  assert.deepEqual(f.outcomes,['verified']);
});
