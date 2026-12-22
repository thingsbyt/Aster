'use strict';
window.genesisView=(()=>{
 const root=document.getElementById('genesis'),api=window.fieldwork;
 if(!root||!api?.genesis)return {open(){}};
 const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className='gn-'+cls;if(text!=null)e.textContent=text;return e;};
 function btn(text,title,click,cls){const e=make('button',cls,text);e.type='button';e.title=title;e.onclick=click;return e;}
 const names={math:'Arithmetic',source:'Source evidence',seats:'Seat selection',build:'Interrupted builds',code:'Code',browser:'Browsing',other:'Other'};
 const seconds=ms=>ms==null?'n/a':ms<1000?ms+' ms':(ms/1000).toFixed(1)+' s';
 const roles={director:'Director',defender:'Defender',witness:'Witness'};
 const tips={director:'Chooses the tool set and adjusts the reasoning budget on routine steps under load.',
   defender:'Checks your original request against the work so far and directs a retry when proof is missing.',
   witness:'Inspects a local preview for visible pixels, controls and clipped content. A painted frame alone cannot establish quality.'};
 const nav=make('nav'),head=make('div','head'),body=make('div'),tail=make('div','footer'),status=make('span','detail'),state=make('span','state');
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 let data=null,tab='Live',active=false,serial=0,pin='',running=false,budget=1,anim=0,t0=0,visible=true;
 let selected=null,stamp=0;
 const fresh=()=>data?.run?.auto?'defender':data?.last?.at(-1)?.role||'defender';
 const picks={};
 for(const [t,tip] of Object.entries({Live:'Inspect actual decisions in this task',Evolution:'Compare a new strategy with the original',Project:'Inspect revisions and likely dependencies',Trials:'Measure performance on isolated fixtures'})){
  picks[t]=btn(t,tip,()=>{tab=t;status.textContent='';render();refresh();});nav.append(picks[t]);
 }
 nav.setAttribute('aria-label','Defender views');status.setAttribute('role','status');
 const stop=btn('Stop test','Discard the unfinished pair or course',async()=>{try{await api.genesis('cancel');status.textContent='Stopping...';}catch{status.textContent='Could not stop the test.';}},'stop');
 head.append(make('span','label','Genesis'),nav,state);tail.append(status,stop);
 root.append(head,body,tail);stop.hidden=true;
 const stats=(...items)=>{const el=make('div','stats');for(const [v,label,tip] of items){
  const cell=make('div','metric');cell.append(make('b','',v),label);cell.title=tip||label;el.append(cell);
 }return el;};
 function ticks(rows,n=24){
  const wrap=make('div','ticks');
  for(let i=0;i<n;i++){
   const e=make('i'),r=rows[i];
   if(r){const s=r.pass==null?'unknown':r.pass?'pass':'fail';e.dataset.state=s;e.title=(names[r.family||r.topic]||'Task')+' / '+s+' / '+seconds(r.ms);}
   wrap.append(e);
  }
  wrap.setAttribute('aria-label',rows.filter(r=>r.pass).length+' passed of '+rows.length+' recent observations');
  return wrap;
 }
 const row=(title,info,accent=false)=>{const e=make('div','record');e.append(make('span',accent?'mark':'',title),typeof info==='string'?make('span','detail',info):info);return e;};
 const paragraph=s=>make('p','',s);
 function progress(d){
  const p=make('progress');p.max=d.total;p.value=d.done;
  p.setAttribute('aria-label','Completed checks');
  return row(d.done+' / '+d.total+' '+(names[d.topic]||''),p,true);
 }
 const circuit=make('div','orbit'),canvas=make('canvas'),nodes={};
 canvas.setAttribute('aria-hidden','true');circuit.append(canvas);
 for(const role of Object.keys(roles)){
  nodes[role]=btn(roles[role],tips[role],()=>{pin=pin===role?'':role;render();},role);
  circuit.append(nodes[role]);
 }
 const ctx=canvas.getContext('2d');
 const resizer=new ResizeObserver(()=>draw(0));resizer.observe(circuit);
 new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;draw(0);}).observe(root);
 motion.addEventListener?.('change',()=>draw(0));
 function draw(t){
  cancelAnimationFrame(anim);
  if(!active||tab!=='Live'||document.hidden||!visible||!ctx)return;
  if(!motion.matches&&data?.busy)anim=requestAnimationFrame(draw);
  if(t&&t-t0<48)return;t0=t;
  const w=circuit.clientWidth,h=circuit.clientHeight;if(!w||!h)return;
  const scale=Math.min(devicePixelRatio||1,2),W=Math.round(w*scale),H=Math.round(h*scale);
  if(canvas.width!==W||canvas.height!==H){canvas.width=W;canvas.height=H;}
  ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,w,h);
  const cx=w*.5,cy=h*.49,R=Math.min(w,h)*.27,A=2*Math.PI,T=t/1000;
  const point=(x,y,r,color)=>{ctx.beginPath();ctx.arc(x,y,r,0,A);ctx.fillStyle=color;ctx.fill();};
  for(let i=1;i<=100;i++)point((i*13.789%1)*w,(i*i*.32871%1)*h,i%5?.56:1.04,'#b0e4ec66');
  const targets=[[w*.25,h*.25],[w*.75,h*.23],[cx,h*.80]];
  for(const [i,name] of Object.keys(roles).entries()){
   const [x,y]=targets[i],hot=(pin||fresh())===name;
   ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(x,y);ctx.strokeStyle=hot?'#efbe79':'#61869c';ctx.lineWidth=hot?1.2:.7;ctx.stroke();
   if((data?.busy||data?.run?.auto)&&fresh()===name){const p=(T*.8)%1;point(cx+p*(x-cx),cy+p*(y-cy),2.7,'#fbe4ae');}
  }
  ctx.save();ctx.translate(cx,cy);
  for(let i=0;i<72;i++){
   const u=i*A/72,d=R*(i%6?1.04:1.09);point(Math.cos(u)*d,Math.sin(u)*d,i%6?.65:1.25,'#86ded4aa');
  }
  for(let i=0;i<9;i++){
   ctx.beginPath();
   ctx.ellipse(0,0,R*(.57+i*.014),R*(.20+.07*Math.sin(i+T)),i*A/9+T*.12,0,A);
   ctx.strokeStyle=i===2?'#f7cc8c':'#92e5db88';ctx.lineWidth=.95;ctx.stroke();
  }
  point(0,0,7,'#95f4e4');point(0,0,3,'#edfefc');
  for(const [i,e] of (data?.last||[]).entries()){
   const a=i*A/10+T*.04;point(.84*R*Math.cos(a),.84*R*Math.sin(a),2.8,e.state==='flat'?'#f89b84':e.role==='defender'?'#ffcf8a':'#8aeee4');
  }
  ctx.restore();
 }
 document.addEventListener('visibilitychange',()=>draw(0));
 function live(){
  const role=pin||fresh(),r=data.last.findLast(x=>x.role===role),s=data.study.stats;
  for(const [k,e] of Object.entries(nodes))e.setAttribute('aria-pressed',String(k===role));
  const grid=make('div','live'),b=make('div','page'),box=make('div','brief');b.classList.add('gn-brief');
  let title=data.busy?'Watching this task':'Ready when you are',desc=tips[role];
  if(!pin&&data.run?.auto){
   title='Studying '+(names[data.run.topic]||'a workflow').toLowerCase();
   desc='I am comparing two approaches on a fictional task. I will stop if you start work.';
  }else if(r?.role==='director'){
   title=r.lean?'A lighter arithmetic turn':r.load==='normal'?'Working within budget':'Pressure on '+r.load;
   desc='Step '+r.step+' / '+(r.slots||'?')+' slots. '+(r.used||0).toLocaleString()+' estimated prompt tokens. '+(r.cap?'Reasoning cap '+r.cap+'. ':'')+(r.hit?r.hit.toLocaleString()+' tool description characters saved so far.':'Full tool selection available.');
  }else if(r?.role==='defender'){
   title=({build:'The build is still missing',verify:'The last check is still open',resume:'The task is still open'})[r.phase]||'Checking the next step';
   desc=({build:'I asked for the first working draft. Research and plans alone do not satisfy your request.',verify:'I requested another check of the latest draft before marking the work complete.',resume:'I asked the agent to keep working within the original instructions.'})[r.phase]||tips.defender;
  }else if(r?.role==='witness'){
   title=({flat:'Two blank frames',painted:'Pixels detected',unknown:'Capture unavailable'})[r.state];
   desc=r.state==='unknown'?'Visual verification is still open.':r.controls+' visible controls, '+r.surfaces+' graphics surfaces. '+(r.overflow?'Possible horizontal clipping. ':'')+(r.state==='flat'?'A new preview is needed.':'Behavior and appearance still need testing.');
  }else if(!pin&&data.education?.automatic){
   const e=data.education;
   title=e.next?'I want to test '+e.next.name:'I keep my own study notes';
   desc=e.status+'. '+(e.next?'I compare two approaches while the model is idle. ':'I look for missed checks and recoveries. ')+'Open Evolution to review the evidence.';
  }else if(!pin&&data.study.next){
   title='What should I test next?';desc='My next comparison is '+names[data.study.next.topic].toLowerCase()+'. Open Evolution to see the hypothesis. Select any node to inspect its work.';
  }
  box.append(make('span','kicker',roles[role]+' / '+(pin?'pinned':data.run?.auto?'self-study':r?data.busy?'current':'last observed':'standby')),make('h3','',title),paragraph(desc));
  const history=ticks(data.study.recent);history.classList.add('gn-row');
  box.append(history,stats([s.verified+' / '+s.judged,'Verified','Only independently scored outcomes'],[s.unknown,'Unscored'],[seconds(s.ms),'Median task','Duration of scored tasks on this profile']));
  if(role==='director'&&r?.elapsed!=null){
   box.append(stats([seconds(r.first),'First output','Time to the first streamed text, reasoning or tool update. Buffered servers may return everything at once.'],[seconds(r.elapsed),'Model request','Includes local network and server time'],[r.output||'n/a','Output tokens','Reported by your model server']));
  }
  if(pin)box.append(btn('Follow activity','Release the selected node',()=>{pin='';render();}));
  b.append(box);grid.append(circuit,b);return grid;
 }
 const guard=(button,blocked)=>{button.disabled=!!(running||data.busy||(data.run&&!data.run.auto)||!data.connected||blocked);return button;};
 async function start(op,n){
  if(running)return;running=true;status.textContent='Preparing local fixtures...';render();
  try{status.textContent=await api.genesis(op,n);}
  catch(e){status.textContent=/abort/i.test(e.message)?'Stopped. No partial score.':String(e.message).split('Error: ').at(-1).slice(0,180);}
  finally{running=false;refresh();}
 }
 function academy(b,e){
  const card=make('section','school'),bar=make('div','flex');
  const toggle=btn(e.automatic?'Pause auto-study':'Resume auto-study',
    'Control self-study, including new automatic pilots. Other learning settings are unchanged.',async()=>{
      toggle.disabled=true;
      try{
       await api.genesis('school',!e.automatic);
       status.textContent=e.automatic?'Automatic study paused. Your notes are kept.':'Automatic study enabled.';
      }catch{status.textContent='Could not save the automatic study setting.';}
      finally{toggle.disabled=false;await refresh();}
    });
  bar.append(make('span','kicker',e.automatic?'Self-study / automatic':'Self-study / paused'),toggle);
  card.append(bar,make('h3','',e.status),paragraph((e.automatic&&e.next?'Next up, '+e.next.name+'. ':'')+
    (e.automatic?'I save my own observations. After two quiet minutes I can compare approaches on fictional tasks. New work comes first.':'Your study history is kept. You can still run manual comparisons.')),
    make('div','detail',e.spent+(e.cap==null?' automatic attempts in 24 hours. No daily limit. ':' of '+e.cap+' automatic attempts in 24 hours. ')+
       (e.canApply&&e.automatic?'Confirmed ideas can enter live trials.':'No automatic tactics are being applied.')));
  if(e.items.length)card.append(make('span','kicker','Study journal'));
  for(const item of e.items){
   const mark=make('details'),r=item.detail;
   const name=item.name[0].toUpperCase()+item.name.slice(1);
    mark.dataset.subject=item.topic;
    mark.open=Array.from(body.querySelectorAll('details[open]')).some(x=>x.dataset.subject===item.topic);
   mark.append(make('summary','',name+' / '+item.status+(r?' / '+r.n+(r.n===1?' pair':' pairs'):'')),
     make('div','detail',item.why+' '+item.count+(item.count===1?' observation, ':' observations, ')+item.miss+(item.miss===1?' missed check.':' missed checks.')));
   if(r){
    const ms=r.ms?Math.round(100*(r.ams-r.ms)/r.ms):null;
    mark.append(paragraph('Idea under test - '+r.cue),paragraph(r.why),stats([r.wins,'Wins'],[r.losses,'Losses'],[ms==null?'n/a':(ms>0?'+':'')+ms+'%','Test time change','Change in total time relative to original, on paired fixtures only']));
    mark.append(make('div','detail','Passed on fictional tasks with the idea '+r.hint+'/'+r.n+', with the original '+r.base+'/'+r.n+'.'));
     if(r.assisted||r.original)mark.append(make('div','detail','Live checks passed with the idea '+r.live.hint+'/'+r.assisted+', with the original '+r.live.base+'/'+r.original+'.'));
   }else mark.append(paragraph(item.topic==='other'?'There is no safe test for this yet. I will keep it as an observation.':'This observation has no score yet. A recovery alone cannot tell me which step helped.'));
   card.append(mark);
  }
  b.append(card);
 }
 function evolution(b){
  if(data.education)academy(b,data.education);
  const {experiments,next,byFamily}=data.study;
  b.append(make('span','kicker','Optional manual practice / '+(data.focus==='auto'?'automatic':names[data.focus])));
  if(next){
   const f=byFamily.find(r=>r.family===next.topic);
   b.append(make('h3','',names[next.topic]+' / '+next.stage),paragraph(next.cue),
     make('div','detail',f?.judged?(f.judged-f.verified)+' misses in '+f.judged+' scored tasks in this area.':'Limited evidence here. A comparison can establish a baseline.'));
   const controls=make('div','flex'),opts=make('select');opts.setAttribute('aria-label','Pair budget');
   for(const n of [1,3,6,12])opts.add(new Option(n+' pair'+(n>1?'s':''),n,false,budget===n));
   opts.onchange=()=>budget=Number(opts.value);
   controls.append(opts,guard(btn('Start practice','One pair runs the same case with and without the idea. New work interrupts practice.',()=>start('learn',budget),'go'),!data.profile.learn||data.study.error));
   b.append(controls,stats([next.n+' / 12','Pairs'],[next.wins,'Wins'],[next.losses,'Losses'],[next.held.n+' / 6','Fresh checks']));
  }else b.append(make('h3','','No further trials for this focus'));
  b.append(paragraph(data.study.error?'Practice paused. The local journal could not be read or written.':!data.profile.learn?'Learning is paused. Check Adaptive mode and Defender settings.':'Six discovery pairs, then six fresh checks. A pilot needs at least two wins, then three more, no losses and at most 35% extra time and reported tokens per stage. Two misses in five assisted tasks retire it.'));
  for(const e of experiments){
   const details=make('details');details.append(make('summary','',e.stage+' / '+e.wins+' wins, '+e.losses+' losses'),paragraph(e.cue),paragraph(e.why),make('div','detail','Original '+e.base+'/'+e.n+' / idea '+e.hint+'/'+e.n+' / live assisted '+e.live.hint+'/'+e.assisted+' / live original '+e.live.base+'/'+e.original));
   b.append(row(names[e.topic]+' #'+e.id,details,true));
  }
 }
 function project(b){
  const p=data.project;
  b.append(make('span','kicker','Current chat / '+(p?.previous||'new')),make('h3','',p?.nodes.length?'Revision map':'No project drafts yet'));
  if(!p?.nodes.length){b.append(paragraph('Build something here. I can compare the current text with saved copies and the exact revisions tested.'));return;}
  b.append(paragraph(p.advice),make('div','detail',p.open+' open steps / '+p.facts+' recorded facts. References are inferred from file names.'));
  for(const d of p.nodes){
   const info=make('div','detail',d.state+' / '+(d.saved?'exact saved copy':'no matching copy'));
   if(d.refs.length)info.append(make('div','', 'References '+d.refs.map(i=>p.nodes[i].name).join(', ')));
   b.append(row((d.active?'* ':'')+d.name+' v'+d.version,info,d.active));
  }
  b.append(make('div','detail','Say "continue" in this chat to recover the latest build checkpoint. Permissions stay with you.'));
 }
 function trials(b){
  const r=data.report,prev=data.previous;
  b.append(make('span','kicker','Local evaluation / Genesis 1'),make('h3','',r?r.passed+' / '+r.total+' checks passed':'Put this model to work'),
   paragraph('Fixed cases for arithmetic, source evidence, seat selection and interrupted builds. The full run compares 48 pairs and adds 4 interruptions. No website visits or learning. A full run can take a while.'));
  const buttons=make('div','flex');
  for(const n of [8,100])buttons.append(guard(btn('Run '+n+' checks','Uses the connected model. You can interrupt at any time.',()=>start('course',n),n===8?'go':'')));
  b.append(buttons);
  if(!r)return;
  buttons.append(btn('Copy report','Copy scores and case numbers only',async()=>{
   try{await navigator.clipboard.writeText(JSON.stringify(r,null,2));status.textContent='Copied the report.';}
   catch{const area=make('textarea');area.value=JSON.stringify(r,null,2);b.append(area);area.select();status.textContent='Use Ctrl+C to copy.';}
  }));
  b.append(stats([seconds(r.median),'Median'],[seconds(r.p95),'95th percentile'],[r.tokens||'n/a','Reported tokens'],[prev?prev.passed+'/'+prev.total:'n/a','Previous run']));
  for(const t of r.topics)b.append(row(names[t.topic]+' '+t.passed+'/'+t.n,ticks(r.rows.filter(e=>e.topic===t.topic),t.n)));
  b.append(make('div','detail','Original '+r.arms[0].passed+'/'+r.arms[0].n+' / fixed hints '+r.arms[1].passed+'/'+r.arms[1].n+'. Reports last for this session.'));
 }
 function render(){
  if(!active||!data)return;
  for(const [t,x] of Object.entries(picks))x.setAttribute('aria-pressed',String(t===tab));
  state.textContent=data.run?'Testing':!data.connected?'Offline':data.busy?'In session':data.profile.learn?'Learning on':'Observing';
  stop.hidden=!(data.run||running);
  stop.textContent=data.run?.auto?'Stop and pause auto-study':'Stop test';
  if(!status.textContent||selected===status.textContent){
   selected=!data.connected?'Connect a model with tool support.':data.run?'Starting a task stops this test.':tab==='Live'?'Last 24 tasks / mint passed, coral missed, gray unscored.':'Local only / '+(data.profile.act?'guided interventions':'observation only');
   status.textContent=selected;
  }
  let b=make('div','page');
  if(tab==='Live')b=live();else ({Evolution:evolution,Project:project,Trials:trials})[tab](b);
  body.replaceChildren(b);if(data.run)body.append(progress(data.run));draw(0);
 }
 async function refresh(){
  if(!active)return;
  const id=++serial;
  try{const value=await api.genesis('status',tab==='Project');if(id!==serial||!active)return;data=value;render();}
  catch{if(id===serial)status.textContent='Could not read the local status.';}
 }
 api.onEvent(({type,value})=>{
  if(!active)return;
  if(type==='genesis-pulse'&&data){data.last=[...data.last,value].slice(-10);if(tab==='Live')render();}
  if(type==='genesis-timing'&&data?.last.at(-1)?.role==='director'){data.last[data.last.length-1]=value;if(tab==='Live')render();}
  if(type==='genesis-progress'&&data){data.run=value;render();}
  if(['task-running','genesis-idle','companion','education','unit-pip'].includes(type)){clearTimeout(stamp);stamp=setTimeout(refresh,130);}
 });
 return {studies(){picks.Evolution.click();},open(which){active=which==='defender';serial++;clearTimeout(stamp);if(active){pin='';status.textContent='';refresh();}else{cancelAnimationFrame(anim);data=null;body.replaceChildren();}}};
})();
