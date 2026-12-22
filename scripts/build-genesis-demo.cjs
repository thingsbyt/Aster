'use strict';
// Build a self-contained, offline tour with the same dashboard and lab rules.
const fs=require('node:fs'),path=require('node:path');
const {Genesis}=require('../genesis-lab'),{grade}=require('../genesis-course');
const dir=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
async function build(){
 const lab=new Genesis({policy:()=>({learn:true,act:true}),rand:()=>1});
 const key='tour',port={route:{}},cases=[];
 for(let i=0;i<18;i++)lab.finish(lab.start(key,'seats'),{pass:i%5===0?null:i%4!==1,miss:'answer',ms:4100+177*i,tokens:1210,calls:3});
 cases.push(lab.snapshot(key,'seats'));
 for(let i=1;i<=12;i++){
  await lab.pair({key,port,focus:'seats',run:async({seed,suite})=>({seed,suite,rows:['baseline','alternative'].map((arm,j)=>({pair:1,arm,pass:!!j||i%2===0,ms:3000,tokens:750,steps:3}))})});
  cases.push(lab.snapshot(key,'seats'));
 }
 for(let i=0;i<2;i++){lab.finish(lab.start(key,'seats'),{pass:false,miss:'answer',ms:5000,calls:3});cases.push(lab.snapshot(key,'seats'));}
 const reports={};
 for(const n of [8,100])reports[n]=grade(Array.from({length:n},(_,i)=>({topic:i>=n-(n===8?2:4)?'build':['math','source','seats'][Math.floor(i/2)%3],arm:i>=n-(n===8?2:4)?'continuity':i%2?'alternative':'baseline',ms:2250+i*23,steps:3,pass:i%11!==3,tokens:840})));
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'"><title>Aster / Genesis</title><style>'+read('genesis.css')+
 'body{margin:0;background:radial-gradient(ellipse at 20% 0,#13333e,#070d15 60%);color:#edf6f8;min-height:100vh;font:16px/1.55 Segoe UI,Arial,sans-serif}main{width:min(90%,900px);margin:auto;padding:5vh 0}h1{font-weight:400;font-size:clamp(31px,5vw,54px);letter-spacing:-1.5px;line-height:1.1;margin:20px 0 10px}main>p{color:#b4cbd5;max-width:710px}strong{letter-spacing:2px;font:600 12px Consolas,monospace;color:#ffcf8a}aside{display:flex;flex-wrap:wrap;gap:8px;margin:22px 0 14px}aside button{border:1px solid #355465;color:#d7e9f0;background:#162636;padding:10px 15px;border-radius:23px;cursor:pointer}aside button:hover,aside button[aria-pressed=true]{color:#041c22;background:#9cebdd}small{display:block;color:#acc1ce;margin-top:10px}#note{color:#ffe4b8;min-height:40px}</style>'+
 '<main><strong>ASTER / 0.7.0 &nbsp; &nbsp; INTERACTIVE DEMO &nbsp; / &nbsp; SIMULATED DATA</strong><h1>See what Defender noticed.</h1><p>Follow a blank preview through a repair. Select a node to inspect its role. Try the last two scenes to see a strategy earn a pilot and then lose it.</p><aside id="scenes"></aside><section id="genesis"></section><p id="note" aria-live="polite"></p><small>This offline tour uses the desktop dashboard with fictional events, timings and scores. No model calls or file access. Practice advances a scripted example.</small></main>'+
 '<script>const cases='+JSON.stringify(cases)+',reports='+JSON.stringify(reports)+';\n'+tour.toString()+'\ntour();\n'+read('genesis-ui.js')+'\nwindow.genesisView.open("defender");</script></html>';
 fs.writeFileSync(path.join(dir,'..','Aster_Genesis_070.html'),html);
}
function tour(){
 const listeners=[],el=id=>document.getElementById(id);
 const flow=[{role:'director',step:1,slots:2,used:5310,load:'normal',cap:2048,elapsed:5070,first:392,output:141},
 {role:'witness',state:'flat',surfaces:1,controls:0,overflow:false},{role:'defender',phase:'verify'},
 {role:'witness',state:'painted',surfaces:1,controls:2,overflow:false}];
 const stages=['Inspect the plan','Blank canvas','Ask for repair','See the fix','Pilot earned','Rollback'];
 const notes=['This simulated request used two slots. First output took 392 ms.','A clean console can hide a blank canvas. Two samples saw the same uniform frame.',
 'Defender keeps the assignment open. It requests another preview inside the existing permissions.',
 'The frame has content. Two controls are visible. The next step is testing their behavior.',
 'This example improved three of six cases in each stage with no regressions. It can now be tested on eligible tasks.',
 'Two assisted tasks missed their checks. Defender retired the candidate and proposed a different pair of tactics.'];
 let idx=1,n=0,report=null,busy=false,run=null,cancelled=false;
 const send=(type,value)=>listeners.forEach(fn=>fn({type,value}));
 const refresh=()=>send('genesis-idle',true);
 const select=i=>{
  idx=i;n=i===4?12:i===5?14:0;el('note').textContent=notes[i];busy=i<3;
  for(const [j,b] of [...el('scenes').children].entries())b.setAttribute('aria-pressed',String(j===i));
 };
 for(const [i,name] of stages.entries()){
  const b=document.createElement('button');b.textContent=name;b.onclick=()=>{
   if(run)return;select(i);window.genesisView.open('defender');
   const tabs=document.querySelectorAll('#genesis nav button');tabs[i>=4?1:0].click();refresh();
  };el('scenes').append(b);
 }
 select(1);
 window.fieldwork={onEvent:fn=>listeners.push(fn),genesis:async(op,v)=>{
  if(op==='status')return {last:flow.slice(0,Math.min(4,idx+1)),connected:true,busy,run,report,profile:{learn:true,act:true},focus:'seats',study:cases[n],
    project:{open:1,facts:2,previous:'interrupted',advice:'Verify the camera control before exporting.',nodes:[
      {name:'gallery.html',active:true,refs:[1],version:idx<3?3:4,state:idx<3?'unchecked':'painted',saved:false},
      {name:'camera.js',version:2,refs:[],state:'checked',saved:true}]}};
  if(op==='cancel'){cancelled=true;return;}
  cancelled=false;
  const total=op==='course'?v:Math.min(v,12-n)*2;
  for(let done=0;done<total;done+=2){
   run={total,done,topic:'seats'};send('genesis-progress',run);await new Promise(r=>setTimeout(r,90));
   if(cancelled)break;
   if(op==='learn')n++;
  }
  run=null;if(!cancelled&&op==='course')report=reports[v];refresh();
  return cancelled?'Simulation stopped.':'Simulated example complete.';
 }};
}
build().catch(e=>{console.error(e);process.exitCode=1});
