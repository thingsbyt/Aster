'use strict';
const {spawnSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const path=require('node:path');
const electron=require('electron');
const cwd=path.resolve(__dirname,'..');
const cases=[
  ['Tested revision handoff','--handoff-check'],
  ['Concurrent source reading','--parallel-read-check'],
  ['Interrupted project recovery','--recovery-check'],
  ['Research, editing, preview and version history','--research-order-check'],
  ['Silent tracker and frame blocking','--privacy-block-check'],
  ['Periodic progress and cancellation','--checkin-check'],
  ['Planning-loop recovery','--reasoning-check'],
  ['Preview audio and timing','--preview-audio-check']
];
let failed=0;
for(const [name,flag] of cases){
  const started=performance.now();
  const result=spawnSync(electron,['.',flag],{cwd,encoding:'utf8',timeout:60000,windowsHide:true});
  const passed=!result.error && result.status===0;
  console.log((passed?'PASS ':'FAIL ')+name+' ('+((performance.now()-started)/1000).toFixed(1)+' s)');
  if(result.stdout?.trim())console.log(result.stdout.trim());
  if(!passed){
    failed++;
    console.error(result.error?.message||result.stderr?.trim()||'Electron returned '+result.status);
  }
}
process.exitCode=failed?1:0;
