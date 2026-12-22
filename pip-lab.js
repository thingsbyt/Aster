(function(){
'use strict';
const M=globalThis.PipMaze,R=globalThis.PipRelations,P=globalThis.PipMotor;
const C=['#7df3d5','#baa2ff','#ffcc70'],pink='#ff8caa';
function mount(root,options={}){
 root.classList.add('pip-lab');
 root.innerHTML="<main>\n<div class=\"pl-head\"><div class=\"pl-brand\"><span class=\"pl-icon\"></span> Pip / Playground</div>\n<div class=\"pl-tabs\"><button data-tab=\"gate\">The locked door</button><button data-tab=\"race\">Three explorers</button><button data-tab=\"motor\">Cursor</button><button data-tab=\"shop\">Shop</button></div>\n<small id=\"pl-local\">Local simulation</small><button id=\"pl-close\" hidden>Close</button></div>\n<div class=\"pl-intro pl-row\"><div><h1 id=\"pl-title\"></h1><p id=\"pl-intro\"></p></div><div class=\"pl-flex\"><select id=\"pl-option\" aria-label=\"Choose an experiment\"></select><button id=\"pl-new\">New maze</button></div></div>\n<div class=\"pl-grid\"><div>\n<div class=\"pl-stage\">\n<div class=\"pl-row pl-top\"><span class=\"pl-pill\" id=\"pl-state\">Learning</span><div class=\"pl-flex\"><button id=\"pl-zoomout\" aria-label=\"Zoom out\" hidden>-</button><button id=\"pl-zoomin\" aria-label=\"Zoom in\" hidden>+</button><button id=\"pl-fit\" hidden>Fit</button><button id=\"pl-brain\">See brain</button></div></div>\n<canvas width=\"1600\" height=\"1096\" id=\"pl-canvas\" aria-label=\"Pip's live environment\"></canvas>\n<div class=\"pl-controls\"><button id=\"pl-play\" class=\"pl-primary\">Pause</button><button id=\"pl-step\">Step</button><button id=\"pl-retry\">Try with memory</button><button id=\"pl-cold\">Start fresh</button>\n<div class=\"pl-speed\">Speed <select id=\"pl-rate\" aria-label=\"Actions per second\"><option value=\"2\">2/s</option><option value=\"6\">6/s</option><option value=\"14\">14/s</option><option value=\"28\">28/s</option><option value=\"80\">80/s</option></select></div></div></div>\n<div id=\"pl-hint\" class=\"pl-note\"></div>\n<div id=\"pl-proof\" class=\"pl-card\" hidden></div>\n<details><summary>What does Pip actually know?</summary><p id=\"pl-method\"></p>\n<p>The game supplies the mechanics. The planner, the way Pip stores experience and the types of relationships it can learn were designed by a human. Routes and the observed effects are learned at runtime. No language model, external service or access to your mouse is involved.</p></details>\n</div>\n<div class=\"pl-side\">\n<div class=\"pl-card\"><div class=\"pl-row\"><span class=\"pl-caption\" id=\"pl-phase\">Live observations</span><small id=\"pl-round\"></small></div>\n<div id=\"pl-counts\" class=\"pl-counts\"></div><div id=\"pl-agents\"></div><div id=\"pl-events\" class=\"pl-note\"></div></div>\n<div id=\"pl-change\" class=\"pl-card\"><span class=\"pl-caption\">Experiment</span><h2 id=\"pl-question\"></h2><p id=\"pl-explain\"></p>\n<div class=\"pl-flex pl-mt\"><button id=\"pl-challenge\"></button></div><div id=\"pl-extra\" class=\"pl-record\" hidden></div></div>\n<div class=\"pl-card\"><div class=\"pl-row\"><span class=\"pl-caption\">Run history</span><small id=\"pl-seed\"></small></div><div id=\"pl-log\"></div><p id=\"pl-status\" aria-live=\"polite\"></p></div>\n</div></div></main>";
 const $=id=>root.querySelector('#pl-'+id),canvas=$('canvas'),g=canvas.getContext('2d');
 const make=(p,tag,s,cls)=>{const x=document.createElement(tag);if(s!=null)x.textContent=s;if(cls)x.className=cls;p.append(x);return x};
 const text=(id,s)=>$(id).textContent=s;
 const random=()=>crypto.getRandomValues(new Uint32Array(1))[0];
 let mode='gate',seed=options.seed??random(),h,x,pace=14,playing=true,next=0,last=0,frame=0,closed=false,brain=false;
 let trails=[],arr=[],prior=null,round=0,history=[],focus=null,help='',message='',won=false,clicked=null,solo=false,store=null;
 let graph=[],zoom=1,pan=[0,0],drag=null,simTime=0;
 const meta={
  shop:['Can Pip protect the cart?','Find one item for pickup today. Skip the add-on. Leave the saved item untouched.','Transfer test','Pip tries choices on reset copies of 12 carts. It then faces 48 unseen carts with the learning frozen. A miss anywhere fails the cart.','Another exam','The simulator provides numeric attributes visible on each page and scores the outcome of each practice action. Pip fits a small decision tree for each screen. It learns splits from examples. Product names, row numbers, site rules and the grading logic are excluded from its input. The test changes names, prices, quantities and positions. The meanings of fields are shared. It is a simulated handoff with no payment action.','Select See brain to inspect the actual decision tree. Green follows the current choice. Leaves count accepted observations.'],
  gate:['Can Pip open the door?','The gold plate opens the door only while someone stays on it. Pip starts alone.','Give Pip a choice','Compare the same maze with and without the ability to clone. Both runs start with empty memory.','Try solo','Pip receives a list of unnamed actions, one opaque location per body, a shared light and a success signal. Every turn it tries an unmeasured effect or plans over effects it has seen. A bump gives the same result at a wall or a closed door. A change in the light gives evidence about the location that caused it. The final intervention is repeated with and without the other body.','Watch for the light between the plate and the door. Open the brain to inspect new links.'],
  race:['Three copies, one way out','Each Pip claims a different experiment when possible. They share results after each round.','Does the map travel?','Finish mapping in a separate simulation, hide every cell name and shuffle the controls. Compare equal observations with and without the old map.','Disguise the maze','Each copy receives an opaque location and four anonymous controls. The shared board assigns untested effects. On arrival the maps merge. The solo comparison uses the same planner on the same maze. The transfer challenge completes the original map, then tries all consistent assignments of states and controls. Four unseen predictions must pass before a guess can be used. A contradiction ends the trial.','Click any cell other than the start to move the goal. Pip keeps its observations.'],
  motor:['Can Pip learn a new mouse?','Pick up the highlighted file and drop it in the highlighted folder. The cursor responds in unfamiliar directions.','Change its senses','Change how the cursor responds mid-task. Watch Pip check the mismatch and measure the new controls.','Remap cursor','This is a separate motor skill. The highlighted target coordinates are supplied. Pip learns a two-dimensional linear mapping using small paired movements and checks it on new directions. It then chooses motor commands by inverting that estimate. A mismatch withdraws the estimate. A separate simulator checks the actual pickup and drop locations.','Only the simulated pointer moves. The documents and folders here are fictional.']
 };
 function init(reset=true,memory=null,start=true){
  if(reset){round=0;history=[];prior=null;store=null;clicked=null;showProof();$('extra').hidden=true}
  const [title,intro,q,ex,b,method,hint]=meta[mode];
  for(const [k,v] of Object.entries({title,intro,question:q,explain:ex,method,hint,new:mode==='shop'?'New shops':mode==='motor'?'New task':'New maze',challenge:mode==='gate'&&solo?'Allow cloning':b}))text(k,v);
  $('option').hidden=mode!=='race';$('brain').hidden=mode==='motor';$('challenge').disabled=false;
  if(brain)toggleGraph(false);
  if(mode==='gate'){h=R.environment(seed,!solo);x=new R.Session(h,seed^0xf45a,memory)}
  if(mode==='race'){
   const sizes=[[7,5],[10,7],[14,10]],size=+$('option').value;
   h=M.build(seed,...sizes[size]);x=new M.Team(h,seed^0xf45a,3,memory,clicked||h.goal);
   $('challenge').disabled=size!==0;
   if(size)text('explain','The transfer search is bounded to small maps. Select the 7 x 5 maze for this test.');
  }
  if(mode==='shop'){x=new PipShop.Study(seed,memory);h=null}
  if(mode==='motor'){h=P.desk(seed);x=new P.Task(h,memory)}
  prior=memory;trails=mode==='shop'?[]:mode==='motor'?[[h.at]]:Array.from({length:mode==='race'?3:1},()=>[h.start]);
  arr=[];round++;won=false;playing=start;next=performance.now()+500;last=0;help='';focus=null;
  $('proof').hidden=true;message=memory?'Reusing the last run.':'Starting without a map.';
  if(mode==='shop')message=memory?'Frozen exam on new products.':'Learning from practice copies.';
  if(mode==='motor')message=memory?'Checking the saved response.':'Testing small movements.';
  text('seed','#'+seed.toString(36).toUpperCase());text('status','');setStats();renderHistory();buttons();
 }
 function tab(t,first=false){
  if(!first)seed=random();
  mode=t;solo=false;
  for(const el of root.querySelectorAll('[data-tab]'))el.setAttribute('aria-pressed',String(el.dataset.tab===mode));
  pace=t==='gate'?14:t==='race'?6:6;$('rate').value=pace;
  init();
 }
 function buttons(){
  text('play',won?'Run again':playing?'Pause':'Play');
  $('step').disabled=won;$('retry').disabled=!store;
  $('challenge').disabled=mode==='shop'?!store:(mode==='race'&&+$('option').value!==0);
  text('state',mode==='shop'?(won?'Exam complete':playing?(x.review?'Testing':'Learning'):'Paused'):won?(success()?'Solved':'Stopped'):playing?prior?'Using memory':mode==='motor'?'Calibrating':'Exploring':'Paused');
 }
 const success=()=>mode==='motor'?h.done:x.done;
 function stats(pairs){
  const box=$('counts');box.replaceChildren();for(const [s,v] of pairs){const d=make(box,'div');make(d,'b',String(v));make(d,'span',s)}
 }
 function agent(s,d){const el=make($('agents'),'div',null,'pl-agent');make(el,'i',null,'pl-dot');make(el,'b',s);make(el,'span',d)}
 function setStats(){
  $('agents').replaceChildren();text('round','Run '+round);text('phase',prior?'With memory':'Fresh start');
  if(mode==='shop'){
   const rev=x.review,done=rev?x.sample+Number(x.j===2&&x.chosen!==null):0;
   const score=rev?rev.samples.slice(0,done).filter(r=>r.success[2]).length:0;
   text('phase',rev?'Frozen exam':'Trying choices');
   stats(rev?[['Carts',done],['Passed',score],['Missed',done-score]]:[['Actions',x.actions],['Accepted',x.hits],['Carts',x.session]]);
   agent('Store',rev?'Unseen products':'Practice');agent('Learning',rev?'Frozen':'On');agent('Screen',x.pane.title);
  }else if(mode==='gate'){
   stats([['Actions',x.moves],['Effects',x.brain.facts.size],['Bodies',x.state.pos.length]]);
   x.state.pos.forEach((s,i)=>agent(i?'Copy':'Pip',s===h.goal?'Escaped':h.site===s?'On the plate':h.point(s)===0?'Start':'Cell '+(h.point(s)+1)));
   agent('Door',x.state.on?'Open':'Closed');
  }else if(mode==='race'){
   stats([['Rounds',x.rounds],['Actions',x.moves],['Effects',x.brain.edges.size]]);
   x.agents.forEach((a,i)=>agent(i?'Copy '+i:'Pip',a.found+' new / '+a.moves+' actions'));
  }else{
   stats([['Actions',x.moves],['Probes',x.probes],['Resets',x.motor.withdrawals]]);
   agent('Model',x.motor.trusted?'Verified':x.motor.candidate?'Testing':'Measuring');agent('File',h.done?'Delivered':h.held?'Dragging':'Waiting');
  }
  text('events',help||message);
 }
 function showProof(title,detail){
  const p=$('proof');p.replaceChildren();p.hidden=!title;
  if(title){make(p,'div','What the check showed','pl-caption');make(p,'h2',title);make(p,'p',detail)}
 }
 function renderHistory(){
  $('log').replaceChildren();
  if(!history.length)make($('log'),'p','Results appear here after each attempt.');
  for(const row of history.slice(-4).reverse())make($('log'),'div',row,'pl-record');
 }
 function end(){
  won=true;playing=false;const ok=success();let label=prior?'Memory':'Fresh',detail='',title='';
  if(mode==='shop'){
   store=x.snapshot();const [cold,repeat,learned]=x.review.scores;
   title=learned+' of 48 entire carts passed';detail='With no training, '+cold+' passed. Repeating the last successful button positions passed '+repeat+'. The trained method passed '+learned+' with all three decisions correct. No actual payments or website requests.';message='Final scores include every exam cart.';text('extra',detail);$('extra').hidden=false;
  }else if(mode==='gate'){
   label=solo?'Solo':label;store=ok?x.brain.snapshot():null;
   if(ok){
    title=x.evidence?.required?'The same move failed alone.':'Exit reached';
    detail='The examiner repeated the final move from the same cell. With the other body present, Pip entered the exit. Removing the helper or moving it back to the start both blocked the exit. '+(prior?'This run used the saved effects.':'Select Try with memory to see the route Pip learned.');
    message='Verified the last step with and without the other body.';
   }else{
    title='No new path found';detail='Pip tried '+x.moves+' actions. '+(solo?'Cloning was unavailable. Select Allow cloning for the same maze.':'The search ran out of new effects or reached its limit.');message='Exploration stopped.';
   }
  }else if(mode==='race'){
   store=x.brain.fork();title=ok?'Maps combined':'Exploration stopped';
   const one=M.solve(new M.Team(h,seed^0xf45a,1,prior,clicked||h.goal));
   detail='Three Pips used '+x.moves+' actions across '+x.rounds+' rounds. A single Pip with the same initial knowledge used '+one.moves+' actions. '+x.duplicates+' duplicate new inspections within a round. Parallel rounds and total actions measure different costs.';
   message='Kept '+x.brain.edges.size+' observed effects.';
  }else{
   store=ok?x.motor.trusted.slice():null;title=ok?'Drop verified':'Control was unreliable';
   detail=x.probes+' calibration moves. '+x.motor.withdrawals+' discarded estimate(s). '+h.errors+' wrong clicks. The target coordinates were supplied by the test.';message=ok?'The file reached the selected folder.':'Stopped without a verified drop.';
  }
  history.push(mode==='shop'?('Exam / '+x.review.scores[2]+' of 48 passed'):label+' / '+(ok?'Solved':'Stopped')+' / '+x.moves+' actions');renderHistory();
  showProof(title,detail);text('status',title);buttons();
  if(mode==='gate'&&ok&&!solo&&!prior&&options.onSolve){
   const original=x;
   options.onSolve(seed).then(saved=>{if(original===x&&!closed)text('status',saved?'Verified checkpoint saved in Pip’s growth.':'Session only. No new checkpoint saved.')}).catch(()=>{if(original===x&&!closed)text('status','Session only. Could not save the checkpoint.')});
  }
 }
 function advance(){
  if(won)return;
  last=performance.now();arr=[];
  if(mode==='shop'){
   x.step();if(x.review&&x.chosen===null)buttons();message=x.review?'Testing with no updates to the tree.':'Learning which actions pass the check.';
   if(x.done)end();
  }else if(mode==='gate'){
   const r=x.step();if(r){
    arr=[r];trails[r.i].push(r.t);
    if(r.fork)trails.push([r.s]);
    message=r.fork?'An unfamiliar action produced a second body.':r.prev.on!==r.next.on?r.next.on?'The light came on. Testing what changes.':'The light switched off again.':r.why==='route'?'Following a route through observed effects.':r.s===r.t?'No movement. Recorded that result.':r.why==='travel'?'Returning to an untested choice.':'Trying a new action.';
   }
   if(x.done||x.stuck)end();
  }else if(mode==='race'){
   arr=x.step();
   for(const r of arr)trails[r.i].push(r.t);
   message=arr.filter(r=>r.novel).length+' new effects this round. '+x.duplicates+' double bookings.';
   if(x.done||!arr.length||x.rounds>=10000)end();
  }else{
   const op=x.step();trails[0].push(h.at);
   message=({probe:'Measuring a change of direction.',check:'Checking an unused movement.',withdraw:'Motion changed. Withdrawing the old estimate.',pick:'File picked up.',drag:'Dragging toward the target.',approach:'Moving to the highlighted file.',drop:'Verifying the drop.'})[op]||'';
   if(h.done||x.failed)end();
  }
  if(!focus)help='';setStats();
 }
 function box(x,y,w,h,r,fill,stroke){
  g.beginPath();g.roundRect(x,y,w,h,r);if(fill){g.fillStyle=fill;g.fill()}if(stroke){g.strokeStyle=stroke;g.lineWidth=1.5;g.stroke()}
 }
 function line(a,b,color,w=2){g.beginPath();g.moveTo(...a);g.lineTo(...b);g.strokeStyle=color;g.lineWidth=w;g.stroke()}
 function dot(x,y,r,col){g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fillStyle=col;g.fill()}
 function halo(x,y,r,col){const a=g.createRadialGradient(x,y,0,x,y,r);a.addColorStop(0,col+'66');a.addColorStop(1,col+'00');dot(x,y,r,a)}
 function caption(s,x,y,size,col='#f4f7ff',align='center',weight=620){g.font=weight+' '+size+'px "Segoe UI",system-ui,sans-serif';g.fillStyle=col;g.textAlign=align;g.textBaseline='middle';g.fillText(s,x,y)}
 function bot(x,y,r,c,i){
  g.save();g.translate(x,y);g.scale(r/20,r/20);
  halo(0,0,37,c);dot(0,6,20,'#070c1bc9');
  const b=g.createLinearGradient(0,-22,0,22);b.addColorStop(0,'white');b.addColorStop(.35,c);b.addColorStop(1,c+'bb');
  line([0,-16],[4,-24],c,3);dot(4,-24,3,c);
  box(-20,-18,40,36,15,b);box(-16,-12,32,23,11,'#08142b','#ffffff70');
  const blink=(simTime+600*i)%4100<115;
  for(const a of [-6,6]){box(a-2.8,blink?0:-6,5.6,blink?2:11,2.7,c);if(!blink)dot(a-1,-4,1.5,'white')}
  g.restore();
 }
 function dims(){
  const k=Math.min(740/h.width,482/h.height),l=(800-h.width*k)/2,t=(548-h.height*k)/2;
  const pos=i=>[l+(i%h.width+.5)*k,t+(Math.floor(i/h.width)+.5)*k];
  return {k,l,t,pos};
 }
 function mix(a,b,t){return a.map((v,i)=>v+(b[i]-v)*t)}
 function maze(interp){
  const {k,l,t,pos}=dims(),isGate=mode==='gate',opened=!isGate||x.state.on;
  const goal=h.point(isGate?h.goal:x.goal),w=h.width*k,f=h.height*k;
  const visited=new Set(trails.flat().map(h.point));
  box(l-14,t-13,w+28,f+32,18,'#050918','#2b4062');box(l-8,t-8,w+16,f+16,12,'#0c162c');
  for(let i=0;i<h.n;i++){
   const [a,b]=pos(i);
   box(a-k/2+3,b-k/2+3,k-6,k-6,6,visited.has(i)?'#172f45':i%2?'#101d37':'#111f39');
   dot(a,b,1.9,visited.has(i)?'#8bd9d995':'#445680');
   if(i===0&&!((isGate?x.state.pos:x.agents.map(a=>a.at)).includes(h.start)))caption('START',a,b+k*.29,Math.min(11,k*.17),'#9ab5d3');
  }
  const at=isGate?x.state.pos:x.agents.map(a=>a.at);
  for(const [i,path] of trails.entries()){
   const points=path.filter((s,j)=>!j||path[j-1]!==s);
   g.beginPath();
   points.forEach((s,j)=>{const [a,b]=pos(h.point(s)),off=i===0?-2:i===1?2:5;if(!j)g.moveTo(a+off,b+off);else g.lineTo(a+off,b+off)});
   g.lineWidth=Math.max(2,k*.052);g.strokeStyle=C[i]+'66';g.stroke();
  }
  const segments=[];
  for(let i=0;i<h.n;i++){
   const [a,b]=pos(i),m=k/2;
   if(h.walls[i]&1)segments.push([[a-m,b-m],[a+m,b-m]]);
   if(h.walls[i]&8)segments.push([[a-m,b-m],[a-m,b+m]]);
   if(i%h.width===h.width-1)segments.push([[a+m,b-m],[a+m,b+m]]);
   if(i>=h.n-h.width)segments.push([[a-m,b+m],[a+m,b+m]]);
  }
  const width=Math.max(5,k*.105);
  for(const [a,b] of segments)line([a[0],a[1]+3],[b[0],b[1]+3],'#070e23',width+4);
  for(const [a,b] of segments)line(a,b,'#395280',width);
  for(const [a,b] of segments)line([a[0],a[1]-width*.25],[b[0],b[1]-width*.25],'#7893c6',Math.max(2,width*.35));
  const [gx,gy]=pos(goal);
  if(isGate){
   const [sx,sy]=pos(h.point(h.site));
   halo(sx,sy,k*.65,C[2]);
   box(sx-26,sy-21,52,45,12,'#5b4021','#ffcc70');
   box(sx-22,sy-(opened?13:20),44,32,8,opened?'#ffdc7b':'#c08436','#fff4ba');
   caption('II',sx,sy-2,18,'#522c10');
   if(opened){
    g.save();g.setLineDash([4,10]);g.lineDashOffset=-simTime/45;line([sx,sy],[gx,gy],C[2]+'af',2);g.restore();
   }else caption('PLATE',sx,sy+34,10,C[2]);
   const dx=gx-k/2;for(let i=0;i<2;i++)dot(dx,gy+(i?1:-1)*k*.34,7,opened?C[0]:pink);
   if(!opened){line([dx,gy-k*.34],[dx,gy+k*.34],'#572843',10);line([dx,gy-k*.34],[dx,gy+k*.34],pink,4)}
  }
  const c=opened?C[0]:pink,sz=k*.25;halo(gx,gy,k*.65,c);
  g.save();g.translate(gx,gy);g.rotate(Math.PI/4);const p=sz*(1+.1*Math.sin(simTime/400));box(-p,-p,p*2,p*2,6,c+'33',c);box(-p*.52,-p*.52,p*1.04,p*1.04,3,c);g.restore();
  if(k>60)caption(opened?'EXIT':'LOCKED',gx,gy+k*.33,10,c);
  at.forEach((s,i)=>{
   const r=arr.find(r=>r.i===i),a=pos(h.point(s)),b=r?pos(h.point(r.s)):a;
   let [cx,cy]=mix(b,a,interp);
   if(r&&r.s===r.t&&interp<1&&!r.fork){
    const j=isGate?h.dir(r.a):h.order[h.buttons.indexOf(r.a)];
    if(j<4){const u=Math.sin(Math.PI*interp)*k*.21;cx+=M.dirs[j][0]*u;cy+=M.dirs[j][1]*u}
   }
   const same=at.map((t,i)=>t===s?i:-1).filter(j=>j>=0),n=same.length;
   if(n>1)cx+=k*.29*(same.indexOf(i)-(n-1)/2);
   bot(cx,cy+Math.sin(simTime/220+i)*1.4,k*(n>1?.15:.231),C[i],i);
  });
 }
 function desk(interp){
  for(const side of [0,1]){
   const cx=side?632:168;
   caption(side?'FOLDERS':'INBOX',cx,70,14,'#a5b5d7');
   const names=side?['Operations','Receipts','Archive']:['Survey.csv','Notes.txt','Report.pdf'];
   for(let j=0;j<3;j++){
    const cy=[159,278,397][j],hot=side?h.y===j:h.x===j,c=side?C[1]:C[0];
    box(cx-119,cy-43,238,86,13,hot?c+'20':'#142440',hot?c:'#2e4568');
    if(!side&&hot&&(h.held||h.done)){caption('Moved',cx,cy,15,'#9eb0d5');continue}
    if(side){
     box(cx-95,cy-17,17,9,3,c);box(cx-95,cy-12,34,26,5,c);
    }else{box(cx-89,cy-17,24,34,4,c);for(let k=0;k<3;k++)line([cx-84,cy-6+k*6],[cx-70,cy-6+k*6],'#204060',1.8)}
    caption(names[j],cx-43,cy,17,hot?'#fff':'#a4b2cd','left');
    if(hot&&side&&h.done)caption('Saved',cx+69,cy,12,C[0]);
   }
  }
  const a=trails[0],p=mix(a.at(-2)||a[0],a.at(-1),interp);
  for(let i=1;i<a.length;i++)line(a[i-1],a[i],C[0]+'5f',2);
  const [cx,cy]=p;
  halo(cx,cy,35,C[0]);if(h.held){box(cx-20,cy+13,80,32,6,'#c7ffed');caption('File',cx+20,cy+29,14,'#10203d')}
  g.save();g.translate(cx,cy);g.beginPath();g.moveTo(0,0);g.lineTo(4,34);g.lineTo(12,23);g.lineTo(20,37);g.lineTo(26,33);g.lineTo(18,20);g.lineTo(32,20);g.closePath();g.fillStyle='#fff';g.fill();g.lineWidth=2.5;g.strokeStyle='#142346';g.stroke();g.restore();
  caption(h.done?'File delivered':h.held?'Holding the file':'Move the selected file',400,485,16,C[0]);
 }
 function storeView(){
  const p=x.pane,testing=!!x.review;
  box(38,17,724,510,20,'#0d152a','#365072');
  box(38,17,724,64,20,'#1c2b4c');
  caption(testing?'Orchard Supply':'Eastside Hardware',63,49,22,'#f1f4fc','left');
  caption(testing?'EXAM  /  '+(x.sample+1)+' OF 48':'PRACTICE  /  '+(x.session+1)+' OF 12',734,49,14,testing?C[1]:C[0],'right');
  caption('Today  /  4.5+ stars  /  100+ reviews  /  No extras  /  Keep saved item',400,107,16,'#bccbe7');
  const end=x.done&&x.review.samples[x.sample].success[2];
  if(end){
   halo(400,238,129,C[0]);dot(400,228,53,C[0]);line([377,226],[394,245],'#0a3342',8);line([394,245],[425,210],'#0a3342',8);
   caption('Ready for your review',400,322,27);
   caption('1 item for pickup today. No extras. Saved item unchanged.',400,366,18,'#b6c9e2');
   caption('Simulated payment handoff. No purchase.',400,424,15,C[0]);return;
  }
  caption(p.title,70,151,21,'white','left');caption((x.j+1)+' / 3',731,151,17,'#839ac0','right');
  const gap=x.j===0?78:96;
  for(const [i,v] of p.options.entries()){
   const y=213+i*gap,sel=x.chosen===i,b=sel?(x.ok?C[0]:pink):'#41567c';
   box(64,y-32,672,65,13,sel?b+'19':'#16233e',sel?b:'#273e61');
   dot(96,y,15,sel?b:'#243c60');caption(String(i+1),96,y,14,sel?'#092137':'#b6cceb');
   caption(v.label,124,y,17,sel?b:'#f3f6ff','left');
   caption(v.detail,694,y,15,'#becde9','right',530);
   if(sel){g.save();g.translate(702,y);g.fillStyle='#fff';g.beginPath();g.moveTo(0,0);g.lineTo(19,-8);g.lineTo(13,0);g.lineTo(19,9);g.fill();g.restore()}
  }
  caption(x.chosen==null?'Inspecting options':testing?(x.ok?'Choice verified':'Choice missed'):(x.ok?'Accepted on a test copy':'Rejected on a test copy'),400,490,15,x.ok==null?'#91a6cf':x.ok?C[0]:pink);
 }
 function decisionView(){
  graph=[];const tree=x.mind.trees.get(x.pane.id);
  if(!tree){caption('Waiting for an observation',400,275,18);return}
  const leaves=n=>n.lo?leaves(n.lo)+leaves(n.hi):1;
  const levels=n=>n.lo?1+Math.max(levels(n.lo),levels(n.hi)):0;
  const notes=[],h=Math.min(108,400/Math.max(1,levels(tree))),cols=x.pane.cols;
  function lay(n,u,v,d,parent,chosen,condition){
   const cx=(u+v)/2,cy=63+h*d;
   if(parent)line(parent,[cx,cy],chosen?C[0]:'#4e6386',chosen?4:2);
   const name=n.lo?cols[n.j]+' <= '+Number(n.split.toFixed(2)):n.yes+' / '+n.n;
   if(n.lo){
    const t=u+(v-u)*leaves(n.lo)/leaves(n);
    const left=x.chosen!==null&&x.pane.options[x.chosen].x[n.j]<=n.split;
    lay(n.lo,u,t,d+1,[cx,cy],chosen&&left,'Yes');lay(n.hi,t,v,d+1,[cx,cy],chosen&&!left,'No');
   }
   notes.push({name,cx,cy,chosen,condition,tip:name+'. '+n.yes+' accepted out of '+n.n+' observed.'});
  }
g.save();g.translate(400+pan[0],274+pan[1]);g.scale(zoom,zoom);g.translate(-400,-274);
  lay(tree,5,795,0,null,x.chosen!==null,'');
  for(const {cx,cy,name,chosen,condition,tip} of notes){
   const w=Math.min(143,Math.max(64,name.length*7.6+20));box(cx-w/2,cy-17,w,34,9,chosen?'#164438':'#1c2b4b',chosen?C[0]:'#6379a2');
   caption(name,cx,cy,13);caption(condition,cx,cy-28,12,chosen?C[0]:'#c5d7ed');
   graph.push({x:cx,y:cy,r:23,id:tip});
  }
  g.restore();
  if(focus)text('events',focus);
 }
 function links(){
  if(mode==='shop'){decisionView();return}
  const nodes=new Map(),edges=[],gate=mode==='gate',b=x.brain;
  const node=(id,name,col,desc,concept=false)=>{
   if(!nodes.has(id))nodes.set(id,{id,name,col,desc,concept,seen:0,stays:0,neighbors:new Set()});
   return nodes.get(id);
  };
  const connect=(s,t,type,c)=>{
   const a=nodes.get(s),b=nodes.get(t);
   if(!a||!b)return;
   a.seen++;if(s===t){a.stays++;return}
   if(a.neighbors.has(t))return;
   edges.push({s,t,type,c});a.neighbors.add(t);b.neighbors.add(s);
  };
  const place=s=>node(s,String(h.point(s)+1),C[0],'Cell '+(h.point(s)+1));
  place(h.start);
  const rows=gate?[...b.facts].map(([k,t])=>[k.split(':')[0],k.split(':')[1],t,k.split(':')[2]]):b.snapshot().rows;
  for(const [s,a,t] of rows){place(s);place(t);connect(s,t,a,gate&&h.goal===t?C[0]:null)}
  if(gate){
   for(const [k] of b.growth){
    const site=k.split(':')[0];node('copy','Clone',C[1],'An action at cell '+(h.point(site)+1)+' created a second body.',true);
    connect(site,'copy','grew',C[1]);
   }
   for(const [s,n] of b.triggers){
    node('lamp','Signal',C[2],'Observed '+n+' changes linked to cell '+(h.point(s)+1)+'.',true);
    connect(s,'lamp','changes',C[2]);
   }
   const fact=b.traces.at(-1);
   if(fact?.required){
    node('need','Together',pink,'From cell '+(h.point(fact.s)+1)+', the same action failed alone and succeeded together.',true);
    node('exit','Escape',C[0],'The verified move reached cell '+(h.point(fact.t)+1)+'.',true);
    connect('copy','need','requires',C[1]);connect('lamp','need','with',C[2]);connect(fact.s,'need','test',pink);connect('need','exit','enables',C[0]);connect('exit',fact.t,'goal',C[0]);
   }
  }else for(let i=0;i<x.agents.length;i++){
   const a=x.agents[i];node('copy'+i,i?'Copy '+i:'Pip',C[i],a.found+' new effects in '+a.moves+' actions.',true);connect('copy'+i,a.at,'here',C[i]);
  }
  // Layout positions are for display only. Draw links exclusively from
  // observed transitions and checked trials, never unvisited maze paths.
  const special=[...nodes.values()].filter(n=>n.concept),tiny=h.n>50;
  for(const v of nodes.values()){
   if(v.concept){v.x=683;v.y=274+108*(special.indexOf(v)-(special.length-1)/2);v.r=31}
   else{const p=h.point(v.id),u=p%h.width,j=Math.floor(p/h.width);v.x=58+u*490/(h.width-1)+Math.sin(p*42)*10;v.y=62+j*417/(h.height-1)+Math.cos(p*14)*12;v.r=tiny?10:18}
  }
  graph=[...nodes.values()];
  const hot=new Set(gate?x.state.pos:x.agents.map(a=>a.at));
  g.save();g.translate(400+pan[0],274+pan[1]);g.scale(zoom,zoom);g.translate(-400,-274);
  for(const {s,t,c} of edges){
   const a=nodes.get(s),b=nodes.get(t),on=focus===s||focus===t;
   const p=[a.x,a.y],q=[b.x,b.y];
   line(p,q,on?'#fff':c||'#4b6b98',on?3.6:c?2.5:1.7);
   if(c||on){const [i,j]=mix(p,q,(simTime%2000)/2000);dot(i,j,3.6,c||'white')}
  }
  for(const v of graph){
   const {id,x:cx,y:cy,r,col}=v,on=hot.has(id)||focus===id;
   if(on||v.concept)halo(cx,cy,r*2.1,col);
   dot(cx,cy,r+1.8,focus===id?'white':on?C[2]:v.concept?col:'#51789e');dot(cx,cy,r,on?col:'#101c37');
   caption(v.name,cx,cy,v.concept?12:tiny?9:13,on?'#08172f':v.concept?col:'#d8e7ff');
  }
  g.restore();
  if(focus&&nodes.has(focus)){
   const a=nodes.get(focus);
   const commands=rows.filter(([s])=>s===a.id).map(([,a,t,c])=>a.toUpperCase()+(gate&&c==='1'?' (on)':'')+' to '+(h.point(t)+1));
   help=a.desc+(a.concept?'':' / '+a.seen+' recorded effects. '+commands.join(', '));text('events',help);
  }
 }
 
 function toggleGraph(v){
  brain=v;focus=null;help='';pan=[0,0];zoom=1;drag=null;
  for(const n of ['zoomin','zoomout','fit'])$(n).hidden=!v;
  text('brain',v?(mode==='shop'?'See shop':'See maze'):'See brain');canvas.classList.toggle('pl-graph',v);
  text('hint',mode==='shop'?meta.shop[6]:v?'Scroll to zoom, drag to pan, tap a node to inspect it. Numbers identify observed cells. Lines show discovered connections. Named nodes summarize observations.':meta[mode][6]);
  setStats();
 }
 function scale(k,at=[400,274]){
  const n=Math.max(.62,Math.min(5,zoom*k));
  pan=pan.map((p,i)=>p+(1-n/zoom)*(at[i]-[400,274][i]-p));zoom=n;
 }
 function point(e){
  const r=canvas.getBoundingClientRect(),z=Math.min(r.width/800,r.height/548);
  return [400+(e.clientX-r.left-r.width/2)/z,274+(e.clientY-r.top-r.height/2)/z];
 }
 canvas.addEventListener('wheel',e=>{if(brain){e.preventDefault();scale(Math.exp(-.0014*e.deltaY),point(e))}},{passive:false});
 canvas.onpointerdown=e=>{if(brain){canvas.setPointerCapture(e.pointerId);drag={start:point(e),pan:pan.slice()}}};
 canvas.onpointermove=e=>{if(brain&&drag){pan=point(e).map((a,i)=>a-drag.start[i]+drag.pan[i])}};
 canvas.onpointercancel=()=>{drag=null};
 canvas.onpointerup=e=>{
  const p=point(e);
  if(brain){
   if(!drag||Math.hypot(...p.map((a,i)=>a-drag.start[i]))>6){drag=null;return}
   drag=null;
   const [u,v]=p.map((a,i)=>(a-pan[i]-[400,274][i])/zoom+[400,274][i]);
   focus=graph.find(a=>Math.hypot(a.x-u,a.y-v)<a.r+6)?.id||null;
   help='';setStats();
  }else if(mode==='race'){
   const {k,l,t}=dims(),i=Math.floor((p[0]-l)/k),j=Math.floor((p[1]-t)/k);
   if(i>=0&&i<h.width&&j>=0&&j<h.height&&i+j>0){clicked=h.tags[i+j*h.width];const memory=x.brain.fork();history=[];round=0;store=null;$('extra').hidden=true;init(false,memory)}
  }
 };
 $('zoomin').onclick=()=>scale(1.25);$('zoomout').onclick=()=>scale(.8);$('fit').onclick=()=>{zoom=1;pan=[0,0]};$('brain').onclick=()=>toggleGraph(!brain);
 $('play').onclick=()=>{if(won){init(false,store);return}playing=!playing;next=performance.now()+120;buttons()};
 $('step').onclick=()=>{playing=false;advance();buttons()};
 $('retry').onclick=()=>{if(store){if(mode==='shop')seed=random();init(false,store)}};
 $('cold').onclick=()=>{store=null;init(false)};
 $('new').onclick=()=>{seed=random();init()};
 for(const [i,name] of ['7 x 5','10 x 7','14 x 10'].entries())make($('option'),'option',name).value=String(i);
 $('option').onchange=()=>{seed=random();init()};
 $('rate').onchange=()=>{pace=+$('rate').value;next=performance.now()+100};
 for(const el of root.querySelectorAll('[data-tab]'))el.onclick=()=>tab(el.dataset.tab);
 $('challenge').onclick=()=>{
  if(mode==='shop'){if(store){seed=random();init(false,store)}return}
  if(mode==='gate'){solo=!solo;store=null;init(false);return}
  if(mode==='motor'){
   if(won&&store)init(false,store);
   if(won)return;
   h.swap();text('extra','Controls changed. Pip receives no warning. Watch the next movement.');$('extra').hidden=false;
   return;
  }
  const r=M.challenge(seed,x.brain).report;
  $('extra').hidden=false;
  text('extra','The simulator spent '+r.moves+' extra actions finishing a copy of the original map. Both versions saw '+r.observations+' disguised actions. '+r.checks+' checks passed. Routes solved with fresh memory '+r.base+'/'+r.total+', with transfer '+r.withMap+'/'+r.total+'. '+r.lost+' lost.');
 };
 function paint(time){
  if(closed||!root.isConnected)return;
  simTime=time;
  if(playing&&!document.hidden&&time>=next){
   const dt=1000/pace;if(time-next>320)next=time;
   for(let k=0;k<5&&playing&&time>=next;k++){advance();next+=dt}
  }
  g.setTransform(2,0,0,2,0,0);g.clearRect(0,0,800,548);
  g.lineCap='round';g.lineJoin='round';
  const interp=Math.min(1,Math.max(0,(time-last)/Math.min(210,850/pace)));
  if(brain)links();else if(mode==='shop')storeView();else if(mode==='motor')desk(interp);else maze(interp);
  if(won&&!brain&&mode!=='shop'){const ok=success(),s=ok?'SOLVED  /  '+x.moves+' ACTIONS':'NO ROUTE  /  '+x.moves+' ACTIONS';
   box(258,503,284,38,19,'#081125f5',ok?C[0]:pink);caption(s,400,522,14,ok?C[0]:pink)}
  frame=requestAnimationFrame(paint);
 }
 function close(){closed=true;cancelAnimationFrame(frame);if(root.tagName==='DIALOG'){root.close();root.remove()}}
 if(root.tagName==='DIALOG'){$('close').hidden=false;$('close').onclick=close;root.oncancel=e=>{e.preventDefault();close()}}
 tab(options.mode||'gate',true);
 if(options.memory){
  store=options.memory;history=['Recorded first attempt / '+options.initial+' actions'];init(false,store);
 }
 frame=requestAnimationFrame(paint);
 return {close};
}
function openLab(options){const d=document.createElement('dialog');document.body.append(d);mount(d,options);d.showModal()}
globalThis.PipLab={open:openLab,mount};
if(document.getElementById('pip-standalone'))mount(document.getElementById('pip-standalone'));
})();
