'use strict';
// Public measurements feed the live learner. Separate audited fixtures power the recordings.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const dir=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(dir,p),'utf8').replace(/\r\n/g,'\n');
const fixture=JSON.parse(read('test/arena-recording.json'));
const steps=[];
for(const [i,result] of fixture.partners.entries()){
 for(const run of fixture.runs.slice(i*3,i*3+3))steps.push({run});
 steps.push({result,round:i+1});
}
const payload={growth:JSON.parse(read('test/arena-growth-recording.json')),frames:fixture.frames,study:{partners:fixture.partners,experiments:fixture.experiments},steps};
const deck=JSON.parse(read('arena-practice.json'));
deck.recordedJobs=JSON.parse(read('test/arena-job-results.json'));
const script=['arena-evolution.js','arena-autonomous.js','arena-canopy.js','arena-live.js','arena-model.js','arena-art.js','arena-orbit.js','arena-lab.js','arena-ui.js'].map(read).join('\n')+
 '\nAsterArena.mount(document.getElementById("arena"),{deck:'+JSON.stringify(deck).replace(/</g,'\\u003c')+',recording:'+JSON.stringify(payload).replace(/</g,'\\u003c')+'}).show();';
const style='html{color-scheme:dark;background:#050c16}body{margin:0;min-height:100dvh;display:grid;align-items:center}#arena{margin:18px auto;width:min(1210px,96vw);border:1px solid #283a51;border-radius:22px;box-shadow:0 35px 140px #0009;box-sizing:border-box}@media(max-width:800px){#arena{margin:0 auto;width:100vw;border:0;border-radius:0}}\n'+read('arena.css')+'\n'+read('arena-lab.css')+'\n'+read('arena-live.css');
const hash=s=>"'sha256-"+crypto.createHash('sha256').update(s).digest('base64')+"'";
if(/<\/script/i.test(script)||/<\/style/i.test(style))throw Error('Unexpected tag');
const csp="default-src 'none'; style-src "+hash(style)+"; script-src "+hash(script)+"; base-uri 'none'; form-action 'none'";
fs.writeFileSync(path.join(dir,'Aster_Arena.html'),'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><title>Aster | Autonomous practice</title><style>'+style+'</style></head><body><main id="arena"></main><script>'+script+'</script></body></html>');
