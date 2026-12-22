'use strict';
const {DefenderEcology}=require('../defender-ecology');
const {PipHabitat}=require('../unit-pip-habitat');
const {ServiceHealth}=require('../service-health');
const {createHash}=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const base=path.resolve(__dirname,'..');
function rehearsal(label,play){
 let now=0;
 const clock=()=>now;
 const engine=new DefenderEcology(new PipHabitat(null,{mode:'protector'}),{clock,draw:()=>0,adaptive:()=>true});
 const emit=(code,v)=>{now+=1100;engine.receive(code,v);};
 const step=(ok=false,verified=false)=>emit('habitat-step',{action:'read_page',ok,verified});
 const service=new ServiceHealth(()=>{},clock,(code,key)=>engine.serviceEvent(code,key));
 emit('task-running',true);
 play({emit,step,service,engine,advance:n=>{now+=n;}});
 emit('task-running',false);
 return {label,frames:engine.history,initial:Math.max(0,engine.history.findIndex(f=>f.code==='echo'))};
}
function examples(){
 return [
  rehearsal('Blocked reply',({emit,step,engine})=>{
    step();emit('defender-signal','echo');engine.isolated();emit('ecology-proof',null);
  }),
  rehearsal('Page recovery',({emit,step,engine})=>{
    step();step();engine.takeHint();step(true);step(true,true);emit('ecology-proof',true);
  }),
  rehearsal('Slow service',({service,advance})=>{
    service.begin('fixture')('timeout');advance(1800);service.begin('fixture')('timeout');
    advance(1000);try{service.begin('fixture');}catch{}
    advance(15001);service.begin('fixture')('timeout');advance(45001);service.begin('fixture')('ok');
  }),
  require('./inquiry-demo.cjs').experiment()
 ];
}
const read=f=>fs.readFileSync(path.join(base,f),'utf8').replace(/\r\n/g,'\n');
function build(){
 const css=read('ecology.css');
 const js=['ecology-art.js','ecology-copy.js','inquiry-view.js','ecology-view.js'].map(read).join('\n')+
   '\nEcologyView.mount(document.querySelector("main"),{examples:'+JSON.stringify(examples()).replace(/</g,'\\u003c')+'}).show();';
 const hash=s=>"'sha256-"+createHash('sha256').update(s).digest('base64')+"'";
 const policy="default-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; style-src "+hash(css)+"; script-src "+hash(js);
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
 '<meta http-equiv="Content-Security-Policy" content="'+policy+'"><title>Aster / Defender Ecology</title><style>'+css+'</style></head>'+
 '<body class="ec-offline"><main aria-label="Defender Ecology rehearsal"></main><script>'+js+'</script></body></html>';
}
if(require.main===module)fs.writeFileSync(path.join(base,'Aster_Ecology.html'),build(),'utf8');
module.exports={build,examples};
