'use strict';
// Run from the Aster source directory with dependencies installed.
// Synthetic model and files. The agent loop, worksheet evaluator, outcome
// checks, automated experiments, progression gates and disk reloads are real.
const path=require('node:path'),os=require('node:os'),fs=require('node:fs/promises');
const {createRequire}=require('node:module'),assert=require('node:assert/strict');
const load=createRequire(path.join(process.cwd(),'package.json'));
const {PipHabitat}=load('./unit-pip-habitat'),{RunControl}=load('./run-control');
const {runUnitAgent}=load('./unit-loop'),{worksheet}=load('./quantity-worksheet');
const {StrategyLab}=load('./strategy-lab'),{Shield}=load('./aster-shield');
const {DefenderEcology}=load('./defender-ecology');
const summary=p=>({mode:p.mode,stage:p.evaluateTurchinStage().stage,observed:p.development.observedEpisodes,
 steps:p.development.observedSteps,friction:p.development.frictionEventsSeen,
 automaticUpgrades:p.partridge.lifetimeAutoUpgrades,scored:p.director.totalScoredEpisodes,
 clean:p.director.totalVerifiedZeroDriftEpisodes,shadowRecommendations:p.director.shadowRecommendations,
 actualMethods:[...new Set(Object.values(p.director.buckets).flatMap(b=>Object.keys(b.arms).filter(k=>b.arms[k].pulls)))]});
async function main(){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-independent-test-'));
 try{
  const open=()=>new PipHabitat(dir).load();
  const policy=await new Shield().load(dir),runs=[];
  const initial=summary(await open());
  const compare=process.argv.includes('--same-success');
  const extension=compare?36:0;
  // Negative control: the synthetic reader always recovers on its own.
  // Both arms take the same steps. Guidance cannot improve the outcome.
  const sameSuccess=[];
  const negative=process.argv.includes('--wrong-method');
  const python=process.env.PYTHON||'python';
  for(let n=0;n<24+extension;n++){
   const extra=n>=24;
   const p=await open(),lab=await new StrategyLab(dir).load();
   const ecology=await new DefenderEcology(p,{directory:dir,adaptive:()=>lab.data.mode==='adaptive'}).load();
   const ctrl=new RunControl(),silent=[],actions=[],activity=[];
   const math=n%2===0,expr=(n+21)+' * 17 + 9',expected=(n+21)*17+9;
   const ref='PAIR-'+(10423+31*n),file='sample'+n+'.txt';
   const goal=extra?'Read '+file+' in the sandbox and return only the dispatch ID':math?'Calculate '+expr:'Use a Python script to calculate '+expr;
   const pythonLine='print('+expr+')';
   const call=(action,args={})=>({tool_calls:[{id:'c'+Math.random().toString(36).slice(2),type:'function',function:{name:'sandbox',arguments:JSON.stringify({action,...args})}}]});
   
   const turns=[call('read',{path:file}),call('list'),call('read',{path:file}),
    (!math&&!negative)?call('run_python',{purpose:'Check arithmetic',code:pythonLine}):call('calculate',{steps:[{name:'total',expression:expr,unit:'1'}]}),{content:'Result '+expected}];
   if(extra)turns.splice(3,2,{content:ref});
   let i=0,listed=false,hint=false;
   ecology.receive('task-running',true);
   const reply=await runUnitAgent({endpoint:'http://127.0.0.1:8081/v1',model:'synthetic',desktopTools:true,modelContext:131072,modelOutputLimit:2048,
    thinking:'auto',maxSteps:8,control:ctrl,activeSignal:ctrl.signal,history:[],profileJson:'{}',
    getSlots:()=>1,getViewUrl:()=>'',getLiveMetrics:async()=>({slots:1}),pipHabitat:p,
    strategyLab:lab,strategySignature:'simulation-only',autoGraduate:()=>policy.options.graduate&&lab.data.mode==='adaptive',
    quiet:(r,k)=>silent.push(r+'/'+k),event:(k,v)=>{ecology.receive(k,v);if(k==='activity')activity.push(v);},
    ecologyContext:(s,k)=>ecology.context('synthetic',k),experiment:emit=>ecology.experiment(emit),
    ecologyProof:x=>ecology.receive('ecology-proof',x),fetchFn:async(url,req)=>{if(req?.body?.includes('Director recovery hypothesis'))hint=true;return {ok:true,status:200,body:null,text:async()=>''}},
    readCompletion:async()=>{const t=turns[Math.min(i++,turns.length-1)];return {content:'',...t,finish_reason:t.tool_calls?'tool_calls':'stop',usage:{prompt_tokens:400,completion_tokens:30}}},
    runLegacyTool:async(name,args)=>{
     actions.push(name);
     if(name==='sandbox_read'){if(!listed)throw Error('Stale file listing. Cannot resolve this file.');return JSON.stringify({path:file,text:extra?'Dispatch ID '+ref:expr});}
     if(name==='sandbox_list'){listed=true;return JSON.stringify({files:[{path:file,bytes:expr.length}]});}
     if(name==='sandbox_run_python'){
      assert.equal(args.code,pythonLine);
      // The program is a fixed arithmetic expression from this fixture only.
      const stdout=load('node:child_process').execFileSync(python,['-I','-S','-c',pythonLine],{encoding:'utf8',timeout:4000});
      assert.equal(Number(stdout.trim()),expected);
      return JSON.stringify({stdout,stderr:'',exitCode:0});
     }
     if(name==='calculate_quantities')return JSON.stringify({rows:worksheet(args)});
     throw Error('Unsupported fixture action: '+name);
    }
   },goal);
   ecology.receive('task-running',false);await ecology.pending;
   const state=summary(p),reopened=summary(await open());
   assert.deepEqual(reopened,state,'saved state must survive reload');
   if(extra){
    const row=ecology.stats.routes.find(r=>r.kind==='file');
    const stats=row?{seen:row.seen,path:row.path,trial:row.trial,control:row.control,cool:row.cool,history:row.history}:null;
    sameSuccess.push({run:n+1,success:reply.answer.trim()===ref,hint,stats});
    console.error(n+1,reply.answer.trim()===ref,hint,JSON.stringify(stats));
    continue;
   }
   const item={run:n+1,task:math?'arithmetic':'coding',status:reply.trace.status,methodMet:math?actions.includes('calculate_quantities'):actions.includes('sandbox_run_python'),numberMatched:reply.answer.includes(String(expected)),
    actions,quiet:silent.length,latestProposal:p.director.lastDecision?.recommendedPosture,shadow:p.director.lastDecision?.shadowMode,choice:p.director.lastDecision?.appliedPosture,
    signals:activity.filter(s=>/graduated|self-refined|consolidated immune/.test(s)).length,...state};
   runs.push(item);
   console.error(item.run,item.status,item.methodMet,item.mode,item.stage,item.automaticUpgrades,item.clean,item.choice);
  }
  const last=await open();
  const d=await new DefenderEcology(last,{directory:dir,adaptive:()=>true}).load();
  const recoveryRecords=[...d.groups.values()].flatMap(g=>g.routes).map(r=>({kind:r.kind,path:r.path,seen:r.seen,trial:r.trial,control:r.control,paused:r.cool}));
  console.log(JSON.stringify({negative,sameSuccess,recoveryRecords,kind:'Synthetic task loop. No network, production profile or live language model.',initial,runs,final:summary(last),
   gates:last.evaluateGraduation().gates,stageMetrics:last.evaluateTurchinStage().metrics},null,2));
 }finally{await fs.rm(dir,{recursive:true,force:true})}
}
main().catch(err=>{console.error(err.stack);process.exitCode=1});
