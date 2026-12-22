'use strict';
// Reproducible offline walk-through. Fixed model replies and page fixtures,
// real Unit loop, controller decisions, policy checks and renderer events.
// This script neither loads nor saves user profiles.
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {PipHabitat}=require('../unit-pip-habitat');
const {readCompletion}=require('../stream');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
require('../habitat');
const url='https://seats.test/event';
const demo=[{url,title:'Local concert',text:'Section 104 Row G, 3 seats together',controls:[{number:1,text:'Show seats'}]},
 {url,title:'Local concert',text:'Section 104 Row G, 3 seats together. 3 tickets, seats 9, 10, 11. Total $216 with fees.',controls:[{number:1,text:'Show seats'}]}];
async function replay(rows=demo,blocked=false){
  const rec=[],control=new RunControl(),habitat=new PipHabitat();
  const observe=globalThis.AsterHabitat.observer(frame=>{if(frame!==rec.at(-1))rec.push(frame);});
  const event=(type,value)=>observe({type,value});
  let i=0,calls=0;
  const tools=blocked?[{action:'read_page'}]:[{action:'read_page'},{action:'click_control',expected_label:'Show seats'},{action:'read_page'}];
  const deps={control,activeSignal:control.signal,endpoint:'http://127.0.0.1:8081/v1',model:'fixture',
    modelContext:131072,modelOutputLimit:4096,profileJson:'{}',history:[],event,readCompletion,pipHabitat:habitat,
    getViewUrl:()=>rows[0].url,
    fetchFn:async()=>{
      const tool=tools[i++];
      if(i>tools.length+1)throw Error('Unexpected extra model request');
      const delta=tool?{tool_calls:[{index:0,id:'read-'+i,type:'function',function:{name:'browse',arguments:JSON.stringify(tool)}}]}:
        {content:'The local test shows section 104, row G, seats 9, 10 and 11 together for $216 including fees.'};
      return new Response('data: '+JSON.stringify({choices:[{delta,finish_reason:tool?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
    },
    runLegacyTool:async name=>{
      assert.ok(['read_page','click_control'].includes(name));
      return JSON.stringify(rows[calls++===0?0:1]);
    }
  };
  event('task-running',true);
  const result=await runUnitAgent(deps,'Read the current seat listing and report the three seats and total. Do not reserve or buy.');
  event('task-running',false);
  assert.equal(result.trace.status,blocked?'paused_for_review':'completed');
  assert.equal(calls,blocked?1:3);
  if(!blocked)assert.ok(rows[1].text.includes('$216')&&result.answer.includes('$216'));
  return rec;
}
function writePreview(frames,file){
  const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
  const css='html{color-scheme:dark}body{margin:0;background:radial-gradient(ellipse at 40% 30%,#122637,#060b12 82%);min-height:100dvh;display:grid;place-items:center}'+read('habitat.css');
  const js=read('habitat.js')+'\nconst recorded='+JSON.stringify(frames).replaceAll('<','\\u003c')+';\nconst viewer=AsterHabitat.mount(document.querySelector("main"),{preview:true,replay:recorded});viewer.show();';
  const hash=s=>"'sha256-"+require('node:crypto').createHash('sha256').update(s.replace(/\r\n/g,'\n')).digest('base64')+"'";
  const policy="default-src 'none'; style-src "+hash(css)+"; script-src "+hash(js)+"; base-uri 'none'; form-action 'none'";
  fs.writeFileSync(file,'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><title>Aster Habitat / Local test replay</title><style>'+css+'</style></head><body><main aria-label="Aster Habitat"></main><script>'+js+'</script></body></html>');
}
if(require.main===module)replay().then(frames=>{
  writePreview(frames,process.argv[2]||'Aster_Habitat.html');
  console.log('Recorded '+frames.length+' events with the local test fixture.');
}).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={replay,writePreview};
