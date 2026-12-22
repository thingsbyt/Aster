'use strict';
// Run with node scripts/build-experiment-replay.cjs after measure-designer.cjs --live N --save.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const run=JSON.parse(fs.readFileSync(path.join(__dirname,'results','designer.json'),'utf8'));
const tests=run.results.filter(r=>!r.rejection);
assert.equal(run.attempts,run.results.length);
assert.equal(run.completed,tests.length);
assert.equal(run.kept,tests.filter(r=>r.kept).length);
assert.ok(tests.every(r=>r.tests===16&&[r.before,r.predicted,r.after].every(v=>Number.isInteger(v)&&v>=0&&v<=16)));

function replay(run){
 const find=id=>document.getElementById(id);
 function add(p,tag,text,cls){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text!==undefined)el.textContent=text;
  p.append(el);return el;
 }
 const rows=run.results,controls=rows.reduce((n,r)=>n+(r.controls?.length||0),0);
 const id=i=>String(i+1).padStart(2,'0');
 const name=r=>r.question?.split(' / ')[1]||'Unscored';
 const verdict=r=>r.rejection?'Unscored':r.fullKept?'Kept':r.kept?'Isolated rule kept':'Rejected';
 const reasons={invalid:'The model response failed validation.',repeat:'The model repeated a recent experiment.',busy:'The model was busy.',interrupted:'The attempt was interrupted.',unavailable:'The local model did not finish.'};
 const counts=[[run.attempts,'Attempts'],[run.completed,'Tested'],[run.kept,'Rules kept'],[run.completed-run.kept,'Rejected'],[run.attempts-run.completed,'Unscored']];
 for(const [n,title] of counts){
  const cell=add(find('counts'),'div');
  add(cell,'strong',n);add(cell,'span',title);
 }
 find('notes').textContent='Local model '+run.model+' · '+run.variety+' distinct setups · '+run.clock+'. The lesson record matched after restarting the test station.';
 find('isolated').textContent=controls?controls+' isolated tests are listed separately under their parent attempts.':'All tested proposals used one operation. No isolated tests were needed.';
 const buttons=rows.map((r,i)=>{
  const b=add(find('chart'),'button',undefined,r.rejection?'skip':r.kept?'kept':'miss');
  b.type='button';b.setAttribute('aria-controls','detail');
  b.setAttribute('aria-label','Attempt '+(i+1)+'. '+name(r)+'. '+verdict(r)+'. '+(r.rejection?'No score.':'Predicted '+r.predicted+', measured '+r.after+' out of '+r.tests+'.'));
  const plot=add(b,'span',undefined,'plot');
  if(!r.rejection){
   add(plot,'span',undefined,'bar').style.height=100*r.after/r.tests+'%';
   add(plot,'span',undefined,'estimate').style.bottom=100*r.predicted/r.tests+'%';
   add(plot,'strong',r.after,'number');
  }else add(plot,'strong','×','number');
  add(b,'span',id(i),'index');
  add(b,'span',name(r),'word');
  b.addEventListener('click',()=>select(i));
  b.addEventListener('keydown',event=>{
   const k=({ArrowRight:(i+1)%rows.length,ArrowLeft:(i+rows.length-1)%rows.length,Home:0,End:rows.length-1})[event.key];
   if(k===undefined)return;
   event.preventDefault();select(k);buttons[k].focus();
  });
  return b;
 });
 let selected=0;
 function select(i){
  selected=i;
  buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
  const r=rows[i],body=find('body');
  find('attempt').textContent='Attempt '+id(i)+' / '+rows.length;
  find('title').textContent=r.title||'Proposal stopped before testing';
  const badge=find('verdict');badge.textContent=verdict(r);badge.className=r.kept?'yes':'no';
  body.replaceChildren();
  const left=add(body,'section'),right=add(body,'section');
  if(r.rejection){
   add(left,'h3','What happened');add(left,'p',reasons[r.rejection]||'No valid experiment was recorded.');
   add(right,'h3','No score');add(right,'p','This attempt counts toward the model budget. No test ran and no specialist was saved.');
   return;
  }
  for(const [key,value] of [['Model reflection',r.reflection],['Model hypothesis',r.hypothesis],['Synthetic challenge',r.question]]){
   add(left,'h3',key);add(left,'p',value);
  }
  add(right,'h3','Original proposal · correct out of '+r.tests);
  for(const [label,n,cls] of [['Previous',r.before,'prior'],['Predicted',r.predicted,'forecast'],['Measured',r.after,'actual']]){
   const line=add(right,'div',undefined,'score '+cls);
   add(line,'span',label);
   const track=add(line,'span',undefined,'track');
   add(track,'span').style.width=(100*n/r.tests)+'%';
   add(line,'strong',n+' / '+r.tests);
  }
  const delta=r.after-r.before;
  add(right,'p',(delta>0?'+':'')+delta+' correct · '+r.losses+' lost on this test · '+r.cost+' lost on familiar tasks','fine');
  if(r.controls?.length){
   add(right,'h3','Isolated tests');
   for(const c of r.controls)add(right,'p',c.question+' · '+c.before+' to '+c.after+' of '+c.tests+' · '+(c.kept?'Kept':'Rejected'));
  }
  add(right,'p',r.reason,'decision');
 }
 find('prev').onclick=()=>select((selected+rows.length-1)%rows.length);
 find('next').onclick=()=>select((selected+1)%rows.length);
 select(Math.max(0,rows.findIndex(r=>r.kept)));
}

const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Pip’s experiments · Aster 0.24.1</title>
<style>
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 17% 0%,#12323c 0,transparent 53%),#07131f;color:#edfbff;font:15px/1.45 "Segoe UI",system-ui,sans-serif;min-height:100vh;font-variant-numeric:tabular-nums}
main{width:min(1090px,94%);margin:auto;padding:26px 0 34px}
h1,h2,h3,p{margin:0}h1{font-size:clamp(30px,5vw,46px);line-height:1.15;letter-spacing:-.04em;margin:14px 0 5px}
.top,.legend,.controls,.heading,.mark,.head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.top,.heading,.head{justify-content:space-between}
.mark,h3,#attempt{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#9ce8d8;font-weight:700}
.top{font-size:13px;color:#afc8da}.lead,.fine,footer{color:#b2c9da}.fine,footer,.legend{font-size:13px}
#counts{margin:23px 0;display:grid;grid-template-columns:repeat(5,1fr)}
#counts div{padding-left:clamp(8px,3vw,34px);border-left:1px solid #335065}#counts div:first-child{border:0;padding:0}
#counts strong{display:block;font-size:30px;line-height:1.12}#counts span{font-size:13px;color:#c3d4df}#counts div:nth-child(3),.yes{color:#7ceed0}
.panel{border:1px solid #2b465a;background:#0d2031;border-radius:18px;padding:20px 24px;margin:14px 0}
h2{font-size:18px;letter-spacing:-.02em}.legend{gap:14px;color:#c3d6e6}.legend span:before{content:'';display:inline-block;width:10px;height:10px;border-radius:3px;background:#5cdab7;margin-right:6px}.legend span:nth-child(2):before{background:#859eb9}.legend span:nth-child(3):before{background:#ffd38c;height:3px;vertical-align:middle;width:14px}
#chart{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:5px;margin:13px 0 10px}
button{cursor:pointer;font:inherit;color:inherit;background:#112a3e;border:1px solid #284359;border-radius:10px;padding:6px 12px}
button:hover,button[aria-pressed=true]{border-color:#87f8db;background:#194054}button:focus-visible{outline:3px solid #ffd38c;outline-offset:2px}
#chart button{display:flex;flex-direction:column;align-items:center;padding:9px 4px;min-width:0;font-size:12px}
.plot{height:86px;margin-top:26px;position:relative;width:100%;border-bottom:1px solid #496174;background:linear-gradient(transparent 49%,#44617877 50%,transparent 51%)}
.number{position:absolute;inset:-27px 0 auto;font-size:15px}.bar{position:absolute;bottom:0;left:20%;width:60%;background:linear-gradient(#74f5d2,#31a494);border-radius:5px 5px 0 0}
.miss .bar{background:linear-gradient(#a5bed6,#577992)}.estimate{position:absolute;left:8%;width:84%;height:3px;background:#ffce82;box-shadow:0 0 0 1px #182638;border-radius:3px}
.skip{color:#a5bacd}.skip .plot{background:repeating-linear-gradient(-45deg,transparent 0 5px,#39506580 6px 7px)}
.index{margin-top:7px;color:#b5ccdc;font-weight:600}.word{font-size:11px;overflow-wrap:anywhere;text-transform:capitalize}
#detail{background:linear-gradient(105deg,#102738,#102137)}.head{border-bottom:1px solid #28475b;padding-bottom:12px}
#title{font-size:21px;overflow-wrap:anywhere;margin-top:3px}.head>div:first-child{flex:1 1 320px}
.controls{font-size:14px;font-weight:600}.no{color:#ffd89e}.controls button{font-size:18px;padding:3px 12px}
#body{display:grid;grid-template-columns:1fr 1fr;gap:6%;font-size:14px;overflow-wrap:anywhere}
h3{color:#a9c8df;margin:14px 0 4px}.score{display:grid;grid-template-columns:76px 1fr 57px;gap:10px;align-items:center;margin:9px 0}.score strong{text-align:right}
.track{height:7px;border-radius:9px;background:#29435a}.track span{display:block;background:#a7bed7;height:100%;border-radius:9px}.forecast .track span{background:#ffce82}.actual .track span{background:#79efd0}
.decision{border-left:2px solid #a4d7eb;padding-left:11px;margin-top:13px;color:#e0efff}
footer{padding:3px 5px;overflow-wrap:anywhere}footer p+p{margin-top:5px}
@media(max-width:900px){#chart{grid-template-columns:repeat(6,minmax(0,1fr))}.plot{height:55px}}
@media(max-width:680px){main{padding-top:17px}.panel{padding:14px}#body{grid-template-columns:1fr;gap:0}#counts{margin:18px 0}#counts strong{font-size:23px}#counts span{font-size:11px;display:block}#chart{gap:4px}.word{display:none}.plot{height:43px}.legend{font-size:12px;gap:8px}.controls{width:100%}#prev{margin-left:auto}#title{font-size:19px}.lead{font-size:14px}.mark{font-size:10px}}
</style></head><body><main>
<div class="top"><div class="mark"><svg width="32" height="32" viewBox="-18 -18 36 36" aria-hidden="true" fill="none" stroke="#88efd5"><ellipse rx="7" ry="16"/><ellipse rx="7" ry="16" transform="rotate(60)"/><ellipse rx="7" ry="16" transform="rotate(-60)"/><circle r="3" fill="#88efd5"/></svg>Aster 0.24.1 / Pip</div><span>Offline replay · No live training</span></div>
<h1>What did Pip learn?</h1><p class="lead">A local Qwen model proposed lessons. Pip tested each valid idea on 16 fresh synthetic examples.</p>
<div id="counts"></div>
<section class="panel" aria-label="Experiment timeline"><div class="heading"><h2>Correct matches out of 16</h2><div class="legend"><span>Kept</span><span>Rejected</span><span>Prediction</span></div></div>
<div id="chart" role="group" aria-label="Select an attempt"></div><p class="fine">Choose an attempt to inspect its results. Bars show measured scores for the original proposals. Hatched columns had no test.</p></section>
<section class="panel" id="detail" aria-label="Selected lesson"><div class="head"><div aria-live="polite"><div id="attempt"></div><h2 id="title"></h2></div>
<div class="controls"><span id="verdict"></span><button id="prev" aria-label="Previous attempt">←</button><button id="next" aria-label="Next attempt">→</button></div></div><div id="body"></div></section>
<footer><p>Pip needed 16 correct, a gain of at least four, and no losses on familiar tasks to keep a new rule. <span id="isolated"></span></p><p id="notes"></p></footer>
</main><script>(${replay.toString()})(${JSON.stringify(run).replaceAll('<','\\u003c')});</script></body></html>`;
const file=path.resolve(__dirname,'../../Pip_Experiments_0.24.1.html');
fs.writeFileSync(file,html);console.log(file);
