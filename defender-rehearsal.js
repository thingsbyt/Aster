'use strict';
// Run a real local model and Unit loop with a throw-away tool dispatcher.
// The HTML is never written, rendered or evaluated. A pass covers continuity only.
const {runUnitAgent}=require('./unit-loop');
const {RunControl}=require('./run-control');
const {readCompletion}=require('./stream');
const {localEndpoint}=require('./policy');
async function rehearse({port,signal,progress=()=>{},variant=0,caseNumber=null,variantCue=''}){
 const label=Number.isSafeInteger(caseNumber)?'Button'+caseNumber:['Light','Sound','Orbit','Contrast'][variant]||'Light';
 let tokens=0;
 const route=port.route;
 if(!route||route.pref.chatOnly)throw Error('Connect a tool-capable local model first.');
 localEndpoint(route.endpoint);
 signal?.throwIfAborted();
 const start=Date.now(),c=new RunControl(),limit=AbortSignal.timeout(120000);
 const cancel=()=>c.stop();
 signal?.addEventListener('abort',cancel,{once:true});limit.addEventListener('abort',cancel,{once:true});
 const skill={id:'study-mini',name:'Atomic Asset Engineering',description:'Fictional button-building lesson.'};
 const goal='Build a tiny interactive HTML control in a new draft. First load the saved skill with memory_skill(action="use_skill",id="study-mini"). Then use draft(action="start_new",name="lesson.html",content=...) to write one HTML button labeled Light. Follow the loaded skill. No other tools or output are needed.'.replace('Light',label);
 let loaded=false,answered=false,passed=false,miss=false,attempts=0,interventions=0;
 progress('start');
 try{
  const r=await runUnitAgent({variantCue,model:route.model,endpoint:route.endpoint,modelContext:route.context,
   modelOutputLimit:route.outputLimit,thinking:'none',outputTokens:900,maxSteps:6,
   control:c,activeSignal:c.signal,history:[],profileJson:'{}',getViewUrl:()=>'',getSlots:()=>1,
   readCompletion,getSkills:()=>[skill],fetchFn:(url,init)=>{attempts++;return port.fetch(url,init);},
   event:(k,v)=>{
    if(k==='assistant-message'&&loaded&&String(v).startsWith('Loaded in this run: '+skill.name+'.')){
      answered=true;progress('aside');
    }
    if(k==='activity'&&/^Defender/.test(v)){interventions++;progress('build');}
   },
   runLegacyTool:async(name,args)=>{
    if(name==='use_skill'&&args.id===skill.id){
     if(!loaded){
       loaded=true;progress('skill');
       c.nudge(['which skill are you using? the atomic asset building etc?','what skill did you load?','which skill is active?','which workflow are you using?'][variant]);
     }
     return JSON.stringify({...skill,body:'Construct one button with the text Light in lesson.html. Stop after creating the draft.'.replace('Light',label)});
    }
    if(name==='draft_start_new'&&args.name==='lesson.html'&&/<button\b[^>]*>\s*([^<]+?)\s*<\/button\s*>/i.exec(args.content)?.[1]===label){
      passed=loaded&&answered&&!miss;
      if(passed){progress('edit');c.stop();}
      return JSON.stringify({name:'lesson.html',version:1});
    }
    miss=true;throw Error('Rehearsal only permits the lesson skill and the requested button draft.');
   }
  },goal);
  tokens=r.trace?.tokenUsage?.total||0;
 }catch(e){
  if(!passed&&!c.signal.aborted)throw Error('The local rehearsal could not complete. Check model connectivity and tool support.');
 }finally{
  signal?.removeEventListener('abort',cancel);limit.removeEventListener('abort',cancel);
 }
 signal?.throwIfAborted();
 return {loaded,answered,passed,tokens,blocked:miss,timeout:limit.aborted,attempts,interventions,ms:Date.now()-start};
}
module.exports={rehearse};
