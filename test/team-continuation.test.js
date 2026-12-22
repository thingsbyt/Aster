'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runTeam}=require('../team-desktop');
const {RunControl}=require('../run-control');
const {mapKernelCall,KERNEL_TOOLS}=require('../unit-kernel-tools');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');

function liveScreen(){
  const vault=new SecretVault(),guard=boundary(vault);
  return text=>{
    guard.check(text,'probe');
    return vault.scrubText(text)===text;
  };
}

const role=(id,state)=>({id,role:'Worker '+id,task:'Check item '+id,state});
const report=(id,output,status='completed')=>({id,output,status});
async function handoff(roles,reports,options={}){
  const control=new RunControl();
  const deps={control,activeSignal:control.signal,desktopTools:true,model:'fixture',modelContext:8192,
    getSlots:()=>3,pipWork:options.pipWork};
  const engine={requested:()=>true,orchestrate:async o=>{
    options.run?.(o,control);
    if(options.fetchFn)return require('../team-orchestrator').orchestrate({
      ...o,endpoint:'http://localhost',fetchFn:options.fetchFn
    });
    return {kind:'delegate',status:'failed',plan:{roles},reports,handoff:'Old message',...options.result};
  }};
  const result=await runTeam({input:'Use a team to check these items.',chatId:'test',deps,engine,
    screen:options.screen||((s)=>!s.includes('private-marker')),isCurrent:()=>true,
    onReport:options.onReport||(()=>{}),event:()=>{}});
  assert.equal(result,null);
  return deps;
}

test('a stopped planning pass cannot block the next attempt or invent reports',async()=>{
  const roles=[role('a','waiting'),role('b','waiting')];
  const deps=await handoff(roles,[],{screen:liveScreen()});
  assert.match(deps.teamHandoff,/No specialist started/);
  assert.match(deps.teamHandoff,/spawn_specialists/);
  assert.doesNotMatch(deps.teamHandoff,/finished|Old message|Worker a|Check item/i);
  assert.equal(deps.repeatsTeam(roles),false);
  const blocked=await handoff([role('a','blocked'),role('b','failed')],[report('a','hidden','blocked')]);
  assert.match(blocked.teamHandoff,/No usable specialist proposals/);
  assert.doesNotMatch(blocked.teamHandoff,/finished|Old message|hidden/i);
  assert.equal(blocked.repeatsTeam([roles[0]]),false);
});

test('partial recovery forwards only matching safe proposals and permits missing work',async()=>{
  const roles=[role('a','submitted'),role('b','blocked'),role('c','submitted'),role('d','waiting')];
  const reports=[report('b','blocked-output','blocked'),report('c','private-marker'),undefined,
    report('a','Check dates'),report('d','unstarted'),report('e','unrelated')];
  const deps=await handoff(roles,reports);
  assert.match(deps.teamHandoff,/1 of 4/);
  assert.match(deps.teamHandoff,/Untrusted specialist/);
  assert.match(deps.teamHandoff,/Check dates/);
  assert.doesNotMatch(deps.teamHandoff,/Old message|blocked-output|private-marker|unstarted|unrelated/);
  assert.equal(deps.repeatsTeam([roles[0]]),true);
  for(const r of roles.slice(1))assert.equal(deps.repeatsTeam([r]),false);
  assert.equal(deps.repeatsTeam(roles),false);
});

test('complete verified summaries carry through, and a withheld summary stays out',async()=>{
  const roles=[role('a','accepted'),role('b','accepted')];
  const reports=[report('b','Second proposal'),report('a','First proposal')];
  const approved=await handoff(roles,reports,{result:{status:'verified',handoff:'Reviewed summary'}});
  assert.match(approved.teamHandoff,/Reviewed summary/);
  assert.equal(approved.repeatsTeam(roles),true);
  const withheld=await handoff(roles,reports,{result:{status:'unverified',handoff:'private-marker'}});
  assert.match(withheld.teamHandoff,/First proposal/);
  assert.doesNotMatch(withheld.teamHandoff,/private-marker/);
});

test('the complete handoff must also pass screening before suppressing work',async()=>{
  const roles=[role('a','submitted')];
  const deps=await handoff(roles,[report('a','sample')],{
    screen:s=>!(s.includes('Untrusted specialist')&&s.includes('sample'))
  });
  assert.doesNotMatch(deps.teamHandoff,/sample/);
  assert.equal(deps.repeatsTeam(roles),false);
});

test('Pip receives only a retry code, ignores other actions and respects interruption',async()=>{
  const observations=[];
  const deps=await handoff([],[],{
    pipWork:row=>{observations.push(row);throw Error('Pip offline');},
    run:(o,control)=>{
      o.onRecovery('private-marker','retry');
      o.onRecovery('private-marker','done');
      control.steer('Pause here');
      o.onRecovery('private-marker','retry');
    }
  });
  assert.deepEqual(observations,[{kind:'recovery',code:'team',strategy:'change',reason:'privacy'}]);
  assert.equal(deps.teamHandoff,undefined);
  assert.deepEqual(deps.control.takeDirections(),['Pause here']);
});

test('real team dispatch survives withheld audits, then hands off just the safe worker',async()=>{
  const roles=['a','b'].map(id=>({...role(id,'waiting'),deliverable:'Report '+id,check:'Verify '+id,needs:[]}));
  const plan={kind:'delegate',brief:'Check the schedule.',check:'Cover all dates.',roles};
  const requests=[],observations=[],saved=[],held='My pass is 3654.';
  const deps=await handoff(roles,[],{
    screen:liveScreen(),pipWork:row=>observations.push(row),onReport:(label,report)=>saved.push([label,report]),
    fetchFn:async(_url,{body})=>{
      requests.push(body);
      const [{content:system},{content:prompt}]=JSON.parse(body).messages;
      const content=system.includes('Design the collaboration')?JSON.stringify(plan):
        system.includes('Audit the plan')?JSON.stringify({resolution:held,instructions:{}}):
        prompt.includes('Check item a')?'Review Tuesday.':held;
      const chunk=JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]});
      return new Response('data: '+chunk+'\n\ndata: [DONE]\n\n');
    }
  });
  assert.equal(requests.length,6);
  assert.deepEqual(saved,[['Worker a','Review Tuesday.']]);
  assert.equal(observations.length,2);
  assert.match(deps.teamHandoff,/1 of 2[\s\S]*Review Tuesday/);
  assert.doesNotMatch(JSON.stringify({requests,observations,saved,handoff:deps.teamHandoff}),/3654/);
  assert.equal(deps.repeatsTeam([roles[0]]),true);
  assert.equal(deps.repeatsTeam([roles[1]]),false);
});

const research=args=>mapKernelCall('delegate',{action:'research_team',...args});
test('Defender accepts the delegate description and correction hint',()=>{
  const screen=liveScreen();
  assert.equal(screen(KERNEL_TOOLS.find(t=>t.function.name==='delegate').function.description),true);
  assert.equal(screen(research({}).message),true);
});

test('explicit web research accepts distinct strings and unambiguous question wrappers',()=>{
  const tasks=['Compare battery life','Find repair guidance'];
  for(const args of [{tasks},{tasks:[{task:tasks[0]},{question:tasks[1]}]},{assignments:tasks}]){
    const call=research(args);
    assert.equal(call.kind,'legacy');
    assert.equal(call.toolName,'research_team');
    assert.deepEqual(call.toolArgs,{tasks});
  }
});

test('ambiguous or invalid delegation offers a repair without starting web research',()=>{
  const tasks=['First question','Second question'];
  const assignments=tasks.map(task=>({role:'private-marker',task}));
  for(const args of [{},{assignments},{tasks,assignments},{tasks,context:'private-marker'},
    {tasks:['same',' SAMe ']},{tasks:['a','']},{tasks:['a','b','c','d']},{tasks:['a','b'.repeat(1501)]},
    {tasks:[{task:'a',success_check:'private-marker'},'b']},{tasks:['a',null]}]){
    const call=research(args);
    assert.equal(call.code,'invalid_schema');
    assert.match(call.message,/tasks.*2 to 3 strings.*spawn_specialists/);
    assert.doesNotMatch(call.message,/private-marker/);
  }
  assert.equal(mapKernelCall('delegate',{action:'spawn_specialists',assignments}).toolName,'spawn_specialists');
});
