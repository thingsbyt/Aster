'use strict';
// A local model chooses operations on an in-memory collection. No desktop or network tools.
// Training tasks are different from the paired evaluation. The host alone scores the answers.
const {Workflows}=require('../arena-workflows'),{Station}=require('../genesis-control'),{Genesis}=require('../genesis-lab');
const {readCompletion}=require('../stream'),{SecretVault}=require('../secret-vault');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const endpoint='http://127.0.0.1:8081/v1',get=(url,init={})=>fetch(endpoint+url,{...init,redirect:'error',signal:AbortSignal.timeout(30000)});
const assert=require('node:assert/strict');
(async()=>{
 const model=(await (await get('/models')).json()).data[0].id;
 const policy=()=>({learn:true,act:true}),lab=new Genesis({policy}),key='isolated';
 const station=new Station({lab,key:()=>key,policy,port:{},busy:()=>false,event:()=>{}});
 const vault=new SecretVault();
 station.screenAdvice=x=>!vault.inspect(x,true)&&vault.scrubText(x)===x;
 station.teach({});
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-paths-'));
 try{
 const w=station.workflows=new Workflows({folder});
 const paths=['Orchid','Elm','Juniper','Cedar','Sage','Trillium','Acacia','Indigo','Lily','Peony','Poplar','Hazel','Alder','Ginger','Willow','Laurel','Maple','Walnut','Ash','Pine'];
 async function attempt(i,mode,fork){
  const files=new Map(),label=paths[i],id='Q'+(113+7*i),target=16+(i*43)%175;
  const value=k=>String((71933*(i+7)+8887*(k+13))%89999+10000);
  for(const [j,kind] of [label,'Iris','Lark'].entries()){
   files.set(kind+'-'+(730+i*37+j*7)+'.txt',Array.from({length:208},(_,k)=>
    (k===target?id:'R'+(132+k))+' = '+value(k+217*j)).join('\n'));
  }
  const messages=[{role:'system',content:'Solve the request in this disposable workspace. Every filename has an unknown numeric suffix and a .txt extension. The path field requires the complete filename. Each response must be exactly one JSON object. Available operations {"action":"list"} gives file names, {"action":"read","path":"..."} reads the first 12 lines, {"action":"search","path":"...","query":"..."} returns matching lines, {"answer":"..."} reports just the value. Only read the requested ledger. Use the fewest actions that give evidence.'},
   {role:'user',content:i%2?'What value does the '+label+' ledger show for '+id+'?':'Look up '+id+' in the '+label+' file and return its value.'}];
  const agent=station.task({key}),actions=[];let shown=false,correct=false,evidence=false;
  if(fork){
   messages.splice(0,messages.length,...fork.messages);
   actions.push(...fork.actions);evidence=fork.evidence;
   if(mode==='treated'){messages.push({role:'user',content:fork.cue});shown=true;}
  }
  for(let t=actions.length;t<5;t++){
   const res=await get('/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model,messages,response_format:{type:'json_object'},temperature:0,reasoning_effort:'none',max_tokens:192,stream:true})});
   if(!res.ok)throw Error('Model unavailable');
   const answer=await readCompletion(res);
   let op;try{
    const raw=answer.content.match(/[{][^{}]*[}]/g);
    if(raw?.length!==1)break;
    op=JSON.parse(raw[0]);
   }catch{break;}
   if(op?.answer!=null){correct=String(op.answer)===value(target)&&evidence;break;}
   if(!['list','read','search'].includes(op?.action))break;
   const file=files.get(op.path);let result;
   if(op.action==='list')result=[...files.keys()].sort();
   else if(file&&op.path.startsWith(label+'-')){
    result=op.action==='read'?file.split('\n').slice(0,12):
     file.split('\n').filter(line=>typeof op.query==='string'&&line.includes(op.query)).slice(0,12);
    if(result.includes(id+' = '+value(target)))evidence=true;
   }
   actions.push({name:'sandbox_'+op.action,ok:!!result});
   messages.push({role:'assistant',content:answer.content},{role:'user',content:JSON.stringify(result||'Unavailable')});
   if(mode==='prefix'&&t<4){
    const cue=agent.pattern(actions);
    if(cue)return {messages,actions,evidence,cue};
   }
   if(mode==='hint'){
    const cue=agent.pattern(actions);
    if(cue){messages.push({role:'user',content:cue});shown=true;}
   }
  }
  if(mode==='practice'){
   await agent.educate({study:lab.start(key,'other'),actions,proof:correct,patternOK:true});
  }
  return {i,mode,correct,shown,steps:actions.map(x=>x.name)};
 }
 const train=[],runs=[];
 for(let i=0;i<12;i++)train.push(await attempt(i,'practice'));
 const before=w.snapshot(key);
 console.log(JSON.stringify({model,train,before}));
 station.workflows=await new Workflows({folder,coin:()=>1}).load();
 assert.deepEqual(station.workflows.snapshot(key),before);
 for(let i=12;i<20;i++)for(const mode of i%2?['hint','control']:['control','hint'])runs.push(await attempt(i,mode));
 console.log(JSON.stringify({runs,reloaded:true}));
 // Freeze the state just before an optional hint. Repeat both continuations from that state.
 const forks=[],missed=[];
 for(let i=12;i<20;i++){
  const f=await attempt(i,'prefix');
  if(!f.cue){missed.push(i);continue;}
  for(const mode of i%2?['plain','treated']:['treated','plain'])forks.push(await attempt(i,mode,f));
 }
 console.log(JSON.stringify({forks,missed}));
 }finally{station.school.close();await fs.rm(folder,{force:true,recursive:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
