'use strict';
// Synthetic tasks through the local agent, with a temporary training profile.
// The measurement bridge only permits the local numerical tool.
const {station,loopback}=require('./measure-center.cjs');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {boundary}=require('../defender-boundary'),{SecretVault}=require('../secret-vault');
const {readCompletion}=require('../stream');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
async function main(){
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'pip-prediction-'));
 const {port,probe}=await loopback(),{endpoint,model}=port.route;
 const options={folder,port,probe};
 const old=await station(options);
 await old.c.worksheet(require('../quantity-worksheet').worksheet({steps:[{name:'r1',unit:'1',expression:'12 * 6 + 18'}]}));
 const {c}=await station(options);
 assert.equal(c.d.transfer?.memory.rules.length,1);
 const before=JSON.stringify(c.d.transfer);
 const rows=[[3,4,2,1,13],[3,4,5,1,16],[7,4,2,1,29],[3,6,2,1,19],[3,4,2,9,5],[7,8,3,2,57],[9,6,8,5,57],[13,6,2,4,76]];
 const harder=[[3,4,2,2,1],[3,4,5,2,1],[7,4,2,2,1],[3,6,2,2,1],[3,4,2,2,2],[3,4,2,6,1],[7,8,3,11,2],[9,6,8,12,5],[13,6,2,8,4],[8,11,4,12,8]]
  .map(([a,b,c,d,e])=>[a,b,c,d,e,(a*b+c-d)/e]);
 for(const mode of ['open','directed','contradiction','transfer']){
  const examples=structuredClone(mode==='transfer'?harder:rows);
  const inputs=mode==='transfer'?[14,9,7,84,2]:[14,9,7,2];
  if(mode==='contradiction')examples.at(-1)[4]+=19;
  const input=(mode==='open'?'Use a local tool to check the pattern. ':'Use sandbox infer. ')+
   'Here are observed data rows, with the measured output last. '+JSON.stringify(examples)+
   ' Predict for inputs '+JSON.stringify(inputs)+'. Use the exact observations, no fabricated rows. Give a conditional result or say UNKNOWN if checks fail.';
  const calls=[],reports=[],control=new RunControl(),guard=boundary(new SecretVault());
  const r=await runUnitAgent({event:(ev,data)=>{if(process.argv.includes('--events')&&ev==='activity'&&typeof data==='string')console.log(data.slice(0,190));},endpoint,model,desktopTools:true,profileJson:'{}',modelContext:131072,modelOutputLimit:2400,control,
   activeSignal:control.signal,readCompletion,history:[],getSlots:()=>1,getViewUrl:()=>'',stripImages,stripPriorPageImages,
   maxSteps:6,thinking:'none',guardGenerated:guard.check,saveHistory:async h=>guard.check(h,'history'),
   fetchFn:(u,o)=>{
    const body=JSON.parse(o.body);
    if(process.argv.includes('--events')){
     const msgs=body.messages;
     console.log('call',JSON.stringify(msgs.filter(m=>m.tool_calls).at(-1)?.tool_calls?.map(t=>t.function)||[]).slice(0,360));
     if(msgs.at(-1).role==='user')console.log('request',msgs.at(-1).content.slice(0,230));
    }
    return port.fetch(u,{...o,body:JSON.stringify({...body,temperature:0,seed:2020})});
   },
   runLegacyTool:async(name,args)=>{
    calls.push(name);
    if(name!=='sandbox_infer')throw Error('Only local inference is available during this measurement.');
    assert.deepEqual(args.examples,examples);assert.deepEqual(args.inputs,inputs);
    const report=c.infer(args);reports.push(report);return JSON.stringify(report);
   }},input);
  assert.equal(JSON.stringify(c.d.transfer),before);
  const ok=mode==='transfer'?reports[0]?.value===24.5&&reports[0]?.source==='memory enabled a match'&&/24\.5/.test(r.answer):mode==='contradiction'?reports[0]?.status==='unknown'&&/UNKNOWN/i.test(r.answer):
   reports[0]?.value===131&&reports[0]?.reused&&/\b131\b/.test(r.answer);
  console.log(JSON.stringify({mode,model,calls,reports,answer:r.answer,ok:!!ok}));
  if(!ok)process.exitCode=1;
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
