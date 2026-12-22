'use strict';
// Manual, opt-in live test. Only the built-in isolated Electron fixture is launched.
// node test/measure-unit-pair.cjs <existing output directory> [game:unit game:legacy arxiv:legacy]
const fs=require('node:fs'), path=require('node:path'), {spawn}=require('node:child_process');
const electron=require('electron'), cwd=path.resolve(__dirname,'..');
const out=path.resolve(process.argv[2]||'.'), cases=process.argv.slice(3);
if(!fs.statSync(out).isDirectory()||!cases.length||cases.length>4||new Set(cases).size!==cases.length||cases.some(c=>!/^(game|arxiv):(legacy|unit)$/.test(c)))throw Error('Specify an existing output directory and distinct game/arxiv:legacy/unit cases.');
const receipt=path.join(out,'benchmark.json');if(fs.existsSync(receipt))throw Error('Use a fresh receipt directory.');
const state={pid:process.pid,started:new Date().toISOString(),cases,results:[],running:null,status:'running'};
const save=()=>{fs.writeFileSync(receipt+'.tmp',JSON.stringify(state,null,2));fs.renameSync(receipt+'.tmp',receipt);};
const sample=async()=>{const r=await fetch('http://127.0.0.1:8080/v1/telemetry',{redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error(`Strata telemetry HTTP ${r.status}`);return r.json();};
let child=null,stop=false;
const halt=()=>{stop=true;if(child&&!child.killed)child.kill();};process.once('SIGINT',halt);process.once('SIGTERM',halt);
async function one(key){
  const [task,harness]=key.split(':');const b=await sample();
  if(b.work?.active!==0||b.work?.queued!==0||b.work?.slots_effective!==1||!b.model?.loaded)throw Error('Strata is busy or not in single-slot configuration; no run started.');
  if(state.model&&state.model!==b.model.id)throw Error('Model changed; no run started.');state.model=b.model.id;
  const row={key,started:new Date().toISOString(),phase:'launch',progress:[],product:null,runtime:null};state.results.push(row);state.running=key;save();
  const p=child=spawn(electron,['.',`--basic-live=${task}`,`--harness=${harness}`],{cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});row.electronPid=p.pid;save();
  const lines=(stream,cb)=>{let buf='';stream.setEncoding('utf8');stream.on('data',s=>{buf+=s;let i;while((i=buf.indexOf('\n'))>=0){const line=buf.slice(0,i).trimEnd();buf=buf.slice(i+1);cb(line);}if(buf.length>1e6)buf=buf.slice(-32768);});};
  lines(p.stdout,line=>{if(line.startsWith('Activity: ')){row.phase=line.slice(10,170);row.progress.push({at:new Date().toISOString(),activity:row.phase});if(row.progress.length>90)row.progress.shift();}
    else if(line.startsWith('BASIC TEST RESULT: ')){try{const j=JSON.parse(line.slice('BASIC TEST RESULT: '.length));row.product={seconds:j.seconds,timedOut:j.timedOut,files:j.files,draft:j.draft,actions:j.recordedActions,errors:j.failures?.map(s=>s.slice(0,180)),sources:j.artifacts?.filter(a=>a.kind==='source').map(a=>a.value),steps:j.unitMetrics?.steps,status:j.unitMetrics?.status,kvReusePct:j.unitMetrics?.kvReusePct,tokPerSec:j.unitMetrics?.tokPerSec};}catch(e){row.parseError=e.message;}}
    else if(line.startsWith('GAME RUNTIME: ')){try{const j=JSON.parse(line.slice('GAME RUNTIME: '.length));row.runtime={title:j.runtime?.title,canvasCount:j.runtime?.canvasCount,frames:j.frames,consoleErrors:j.consoleErrors?.length,screenshot:null};if(j.screenshot&&path.basename(j.screenshot)==='game-preview.png'&&path.basename(path.dirname(j.screenshot)).startsWith('aster-smoke-workspace-'+p.pid+'-')){const name=`${task}-${harness}.png`;fs.copyFileSync(j.screenshot,path.join(out,name));row.runtime.screenshot=name;}}catch(e){row.runtimeError=e.message;}}
    else return;save();});
  lines(p.stderr,line=>{if(/Basic live check failed:|FATAL:/.test(line)){row.diagnostic=line.slice(0,600);save();}});
  const watchdog=setTimeout(()=>{row.watchdog=true;save();p.kill();},task==='game'?515000:210000);
  try{row.exitCode=await new Promise((resolve,reject)=>{p.once('error',reject);p.once('close',resolve);});}finally{clearTimeout(watchdog);child=null;}
  row.ended=new Date().toISOString();const a=await sample();row.sameServer=b.instance?.id===a.instance?.id;row.serverDelta={};for(const f of ['requests','prompt_tokens','output_tokens'])row.serverDelta[f]=a.totals[f]-b.totals[f];row.phase='ended';state.running=null;save();
  if(!row.product&&!row.serverDelta.requests)throw Error(`Electron desktop startup failed: ${row.exitCode}; no model request. No more cases started.`);
  if(!row.sameServer)throw Error('Strata changed during the benchmark.');
}
(async()=>{try{save();for(const key of cases){if(stop)break;await one(key);}state.status=stop?'stopped':'complete';}catch(e){state.status='blocked';state.error=e.message;process.exitCode=1;}finally{state.ended=new Date().toISOString();state.running=null;save();console.log(JSON.stringify({status:state.status,receipt,error:state.error}));}})();
