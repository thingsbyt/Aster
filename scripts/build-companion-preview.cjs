'use strict';
// Standalone demonstration with fictional events and the real guard and canvas.
const fs=require('node:fs'),path=require('node:path');
const home=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(home,f),'utf8');
const output=path.resolve(process.argv[2]||'Defender_Demo.html');
const guard=read('defender-commitment.js').split('module.exports=')[0];
const {statusQuestion,progressQuestion}=require('../attachment-edit');
const {halt}=require('../live-message');
const art=read('companion-art.js');
const demo=`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>Aster / Meet Defender</title>
<style>
:root{color-scheme:dark;--ink:#e8f2f6;--gray:#9cafc0;--accent:#7ee0c5;--line:#273746}
*{box-sizing:border-box}body{margin:0;min-height:100vh;color:var(--ink);font:15px/1.5 'Segoe UI',system-ui,sans-serif;background:radial-gradient(ellipse at 15% 25%,#13304466,transparent 55%),#090f16}
main{width:min(1100px,93vw);margin:auto;padding:4vh 0}header,footer,.tools,.track,.title{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{border-bottom:1px solid var(--line);padding-bottom:20px}.stamp,small,.stage{font:600 11px/1.4 Consolas,monospace;letter-spacing:1.4px;text-transform:uppercase;color:var(--accent)}.title{font-weight:600;font-size:17px;letter-spacing:.5px}.mark{display:grid;place-items:center;width:25px;height:25px;border:1px solid var(--accent);border-radius:68% 30%;transform:rotate(45deg)}.mark:before{content:"";width:9px;height:9px;background:var(--accent);border-radius:50%;box-shadow:0 0 13px #6af7e6}
h1,h2,p{margin:0}h1{font:500 clamp(34px,4vw,56px)/1.05 'Segoe UI',sans-serif;letter-spacing:-2px;margin:12px 0 7px}h2{letter-spacing:-.6px;font-size:23px;font-weight:550;line-height:1.28;margin:8px 0}
p{color:var(--gray)}.lead{padding-top:24px}
.grid{display:grid;grid-template-columns:1.1fr 1fr;margin:26px 0 18px;overflow:hidden;border:1px solid var(--line);border-radius:24px;background:linear-gradient(145deg,#0b1a26,#0e161f)}
.left{position:relative;min-width:0;display:grid;background:radial-gradient(circle at 50% 50%,#18384d88,transparent 68%);place-items:center;min-height:420px;border-right:1px solid var(--line)}
canvas{display:block;width:100%;height:100%;position:absolute;inset:0}.stage{position:absolute;bottom:16px;text-align:center;border:1px solid #385763;background:#09141f;padding:5px 14px;border-radius:30px}
article{padding:32px;display:flex;flex-direction:column;justify-content:center;gap:18px}#story{min-height:124px}#story p{font-size:16px}
button,input{font:inherit;border:1px solid #375066;color:inherit;background:#142331;border-radius:11px;padding:11px 14px}
button{font-weight:600;font-size:13px;cursor:pointer}button:hover,button:focus-visible{border-color:var(--accent);background:#193542}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.action{background:var(--accent);color:#0a2020;border:0}.action:hover,.action:focus-visible{background:#b2ffef}
.tools{justify-content:start;gap:8px;flex-wrap:wrap}form{display:flex;gap:7px;margin-top:9px}input{min-width:0;flex:1;background:#08131d;font-size:14px}
.track{justify-content:start;flex-wrap:wrap;min-height:50px;gap:8px;margin-bottom:14px}.track span{color:#b8cada;font-size:13px;display:flex;align-items:center;gap:8px}.track span:before{content:'';width:6px;height:6px;border-radius:50%;background:#526882}.track span:last-child{color:var(--accent)}.track span:last-child:before{background:var(--accent);box-shadow:0 0 9px var(--accent)}
footer{border-top:1px solid var(--line);padding:18px 0;color:var(--gray);font-size:13px;flex-wrap:wrap}footer button{padding:7px 16px}label{color:#afc9d6;font-size:13px}
@media(max-width:780px){main{padding-top:20px}.grid{grid-template-columns:1fr}.left{border-right:0;border-bottom:1px solid var(--line);min-height:250px}article{padding:22px;gap:12px}.left canvas{height:94%}#story{min-height:96px}.stage{bottom:6px}.title{font-size:15px}button{padding:9px 12px}.stamp{font-size:10px}.lead{padding-top:15px}}
</style></head>
<body><main>
<header><div class="title"><span class="mark"></span>Aster / 0.6.1</div><span class="stamp">Offline demo / Simulated run</span></header>
<div class="lead"><h1>Meet Defender</h1><p>Interrupt a build. Watch what stays open and what makes it stop.</p></div>
<section class="grid"><div class="left"><canvas aria-hidden="true"></canvas><div id="stage" class="stage"></div></div>
<article>
<div id="story" role="status"><small id="caption"></small><h2 id="heading"></h2><p id="line"></p></div>
<div><label for="input">Try a message during research</label><form><input autocomplete="off" maxlength="220" id="input" value="which skill are you using?"><button class="action">Send</button></form></div>
<div class="tools"><button id="run">Play recovery</button><button id="hold">Human check</button><button id="stop">Stop</button></div>
</article></section>
<div class="track" id="path" aria-label="Observed events"></div>
<footer><span>Uses Aster's portrait and message rules. No model, site, files or stored data.</span><button id="again">Reset</button></footer>
</main>
<script>
${art}
const rules=(()=>{
${guard}
${statusQuestion.toString()}
${progressQuestion.toString()}
${halt.toString()}
return {question,stopOnly:halt,skillReply,inspect,statusQuestion};
})();
const $=id=>document.getElementById(id),face=window.defenderArt(document.querySelector('canvas'));
const input='Research a mural and build an interactive 3D Three.js scene. Verify how realistic it looks.';
function inspectWork(extra={}){return rules.inspect({input,actions:[{ok:true,name:'use_skill'}],answer:'Shall I continue?',...extra});}
let timer,done=false;
function show(code,label,title,text,terminal=false){
 done=terminal;face(code,!done);$('stage').textContent=label;
 $('caption').textContent=terminal?'Run closed':'Original assignment / 3D scene';
 $('heading').textContent=title;$('line').textContent=text;
 const tag=document.createElement('span');tag.textContent=label;$('path').append(tag);
 if($('path').children.length>8)$('path').firstChild.remove();
}
function reset(){clearTimeout(timer);$('path').replaceChildren();show('skill','Skill loaded','I am following the work.','The model loaded Atomic Asset Engineering and read its references. It still owes you a working scene and a visual check.');}
function play(){
 if(done)reset();clearTimeout(timer);
 const pending=inspectWork();
 const steps=[['build','Early ending','The model offered to stop.',pending.note+' I asked for a working draft inside the existing scope.'],
 ['edit','Draft','The first draft is here.','A draft tells me something was built. It cannot tell me whether anything responds to a click.'],
 ['verify','Review','There are still checks to run.',inspectWork({actions:[{ok:true,draftChanged:true}]}).note],
 ['test','Interaction','The control responded.','A test rotated the view. The preview reported no errors. I still want a visual check of this revision.'],
 ['look','Visual review','The model saw the latest frame.','A rendered frame was supplied for inspection. I can verify that step, but I cannot certify realism.'],
 ['done','Checked','The run reached its checks.','The interruption left the original task active. A real run still needs the normal save review. This demonstration earns no learning credit.',true]];
 function step(){show(...steps.shift());if(steps.length)timer=setTimeout(step,2700);}
 step();
}
function stop(){clearTimeout(timer);show('stop','Stopped','I stopped the work.','A stop instruction takes priority over finishing the task. No retry is queued.',true);}
document.querySelector('form').onsubmit=e=>{
 e.preventDefault();clearTimeout(timer);if(done)reset();const q=$('input').value;
 if(rules.stopOnly(q))return stop();
 if(rules.statusQuestion(q)){
  show('aside','Check-in','The original task is active.','The skill is loaded and research has started. There is no draft yet. A status check needs no extra model turn.');
  timer=setTimeout(play,3200);return;
 }
 const kind=rules.question(q);
 if(kind==='skill'||kind==='explain'){
 show('aside','Side question',kind==='skill'?'I can answer from the run.':'A short answer comes first.',kind==='skill'?rules.skillReply(['Atomic Asset Engineering']):'I would use a separate response, then resume the same task. No model runs in this demo.');
 timer=setTimeout(play,3200);
 }else show('act','New direction','I would pass that to the task.','This message could change the work. I would keep it as a direction for the model to interpret.');
};
$('run').onclick=play;$('stop').onclick=stop;$('again').onclick=reset;
$('hold').onclick=()=>{clearTimeout(timer);if(done)reset();const r=inspectWork({restricted:true});if(!r.canRetry)show('wall','Held for review','The site needs a person.','I paused. A human check does not establish why the site interrupted access. No permissions changed and no automatic retry will run.',true);};
reset();
</script></body></html>`;
fs.writeFileSync(output,demo);
