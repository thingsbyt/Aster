'use strict';
function mountGridLab({data,budget,studyBudget,rows,memory,sweep,learned}){
 const $=id=>document.getElementById(id);
 const el=(tag,text,style)=>{
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(style)node.className=style;
  return node;
 };
 const btn=(title,act,style)=>{
  const node=el('button',title,style);
  node.type='button';node.onclick=act;
  return node;
 };
 const padded=n=>String(n).padStart(3,'0');
 const plural=(n,s)=>n+' '+(n===1?s:({try:'tries',loss:'losses','memory entry':'memory entries'}[s]||s+'s'));
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const active=(node,yes)=>node.setAttribute('aria-pressed',String(yes));
 const labels={gain:'Memory only',loss:'Fresh only',both:'Both exact',neither:'Both missed'};
 const short={gain:'Gain',loss:'Loss',both:'Both exact',neither:'Both missed'};
 const classify=r=>r.warm.ok?r.fresh.ok?'both':'gain':r.fresh.ok?'loss':'neither';
 const sets={...sweep,[budget]:rows};
 const caps=Object.keys(sets).map(Number).sort((a,b)=>a-b);
 const stats={};
 for(const cap of caps){
  const count={gain:0,loss:0,both:0,neither:0};
  for(const row of sets[cap])count[classify(row)]++;
  stats[cap]={...count,fresh:count.both+count.loss,warm:count.both+count.gain};
 }
 let cap=budget,index=Math.max(0,rows.findIndex(r=>classify(r)==='gain')),filter='',tab=0;
 let own=null,replay=null;
 const current=()=>own?.task||data[rows[index].id];
 const saved=()=>own?.result||sets[cap][index];
 const seed=()=>own?memory:rows[index].memory;
 const outcome=i=>classify(sets[cap][i]);
 const positions=()=>rows.map((_,i)=>i).filter(i=>!filter||outcome(i)===filter);
 const dims=g=>g[0].length+' x '+g.length;
 const palette=['#212628','#3676cf','#e84939','#42b561','#f5ce3e','#949c9e','#b653c3','#ef8c28','#39c0d5','#992554'];
 function picture(grid){
  const canvas=el('canvas'),cell=35;
  canvas.width=grid[0].length*cell;canvas.height=grid.length*cell;
  canvas.setAttribute('aria-hidden','true');
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#4a5252';ctx.fillRect(0,0,canvas.width,canvas.height);
  for(const [y,row] of grid.entries())for(const [x,n] of row.entries()){
   ctx.fillStyle=palette[n];ctx.fillRect(x*cell,y*cell,cell-1,cell-1);
  }
  return canvas;
 }
 function tile(grid,name){
  if(!grid){
   const empty=el('div',null,'no-grid');
   empty.append(el('span',name==='Target'?'No key supplied':'No prediction'));
   return empty;
  }
  const open=btn(null,()=>{
   $('zoom-title').textContent=name+' / '+dims(grid);
   $('large').replaceChildren(picture(grid));
   $('values').textContent=grid.map(r=>r.join(' ')).join('\n');
   $('zoom').showModal();
  },'grid-button');
  open.setAttribute('aria-label','Enlarge '+name+' grid, '+dims(grid));
  open.append(picture(grid));return open;
 }
 function card(title,g,result){
  const node=el('div'),meta=el('div',null,'reading'),truth=current().test[tab].output;
  if(g)meta.append(el('span',dims(g)));
  if(result){
   if(!g)meta.append(el('span',plural(result.cost,'try')));
   else if(truth){
    const right=eq(g,truth);
    meta.append(el('span',right?'Exact':'Different','tag '+(right?'gain':'loss')));
   }else meta.append(el('span','Unscored'));
  }
  node.append(el('div',title,'title'),tile(g,title),meta);return node;
 }
 function explain(r){
  const hasKey=current().test.every(t=>t.output);
  const key=classify(r);
  if(!hasKey)return 'This custom puzzle has no complete answer key. The results are unscored.';
  if(key==='both')return 'Both searches reproduced every target. The fresh search tried '+plural(r.fresh.cost,'program')+' and the search with memory tried '+r.warm.cost+'.';
  if(key==='neither')return !r.warm.outputs&&!r.fresh.outputs?
   'Neither search found a rule that fit the examples and produced all predictions within the limit.':
   'A rule can fit the demonstrations and still miss a new grid. Neither search solved the whole task.';
  const win=key==='gain'?r.warm:r.fresh,lose=key==='gain'?r.fresh:r.warm;
  return (key==='gain'?'With memory, Pip':'Starting fresh, Pip')+' solved the task on attempt '+win.cost+'. '+
   (key==='gain'?'The fresh search':'The search with memory')+(lose.outputs?' made an incorrect prediction.':' made no prediction after '+lose.cost+' attempts.');
 }
 function pairView({input,output},name){
  const pair=el('div',null,'pair');
  const arrow=document.createElementNS('http://www.w3.org/2000/svg','svg');
  arrow.setAttribute('class','icon');arrow.setAttribute('aria-hidden','true');
  const use=document.createElementNS(arrow.namespaceURI,'use');
  use.setAttribute('href','#arrow');arrow.append(use);
  pair.append(tile(input,name+' input'),arrow,tile(output,name+' output'));
  return pair;
 }
 function traceLesson(r){
  const trigger=$('trace');
  trigger.hidden=true;
  if(own||!r.warm.ok)return;
  const p=r.warm.program.filter(op=>op!=='recolor');
  const match=lesson=>eq(lesson.slice(1),p);
  const before=seed(),position=before.lessons.findIndex(match);
  if(position<0)return;
  // The bank retains the 64 most recent lessons in reverse chronology.
  // Locate the newest matching entry, including duplicates of the same rule.
  const prior=learned.slice(0,index).flatMap((yes,i)=>yes?[i]:[]).reverse()[position];
  if(prior==null)return;
  trigger.hidden=false;
  trigger.textContent='Trace '+p.join(' + ')+' back to task '+padded(prior+1);
  trigger.onclick=()=>{
   const row=rows[prior],old=sets[cap][prior],task=current();
   const less={...before,lessons:before.lessons.filter(x=>!match(x))};
   const count=before.lessons.length-less.lessons.length;
   const test=globalThis.PipGrid.solve(task.train,task.test.map(x=>x.input),less,cap);
   const success=eq(test.outputs,task.test.map(x=>x.output));
   $('earlier').textContent='Task '+padded(prior+1)+' / '+row.id+'. '+
    (old.warm.ok?'Pip solved this earlier task. ':'Pip missed this earlier task. ')+
    'After scoring, it found '+p.join(' + ')+' on rehearsal attempt '+row.studyCost+
    '. The rule passed a check with each demonstration held out in turn. Here is the first pair.';
   $('source-pair').replaceChildren(pairView(data[row.id].train[0],'Earlier example'));
   $('intervention').textContent='For task '+padded(index+1)+', the lab removed '+plural(count,'memory entry')+
    ' for this rule, keeping the same tools and limit of '+cap+' attempts. '+
    (success?'Pip still solved it on attempt '+test.cost+'.':test.outputs?'Pip made a wrong prediction.':'Pip made no prediction.')+
    ' With the full history it solved it on attempt '+r.warm.cost+'.';
   $('visit').textContent='View task '+padded(prior+1);
   $('visit').onclick=()=>{$('origin').close();filter='';choose(prior,true);};
   $('origin').showModal();
  };
 }
 function showTest(){
  const t=current(),example=t.test[tab],r=replay||saved();
  $('comparison-title').textContent=t.test.length>1?'Test '+(tab+1)+' of '+t.test.length:'Test grids';
  $('tabs').replaceChildren();
  if(t.test.length>1)t.test.forEach((_,i)=>{
   const b=btn(String(i+1),()=>{tab=i;showTest();$('tabs').children[i].focus();});
   b.setAttribute('aria-label','Test input '+(i+1));active(b,i===tab);$('tabs').append(b);
  });
  $('predictions').replaceChildren(card('Input',example.input),
   card('Fresh',r.fresh.outputs?.[tab],r.fresh),
   card('With memory',r.warm.outputs?.[tab],r.warm),card('Target',example.output));
  $('summary').textContent=explain(r);
  traceLesson(r);
  $('programs').replaceChildren();
  for(const [name,run] of [['Fresh',r.fresh],['With memory',r.warm]]){
   const section=el('div');
   section.append(el('strong',name),el('p',run.program?.join(' + ')||'No full prediction'),
    el('small',run.cost+' of '+cap+' candidate programs tried.'));
   $('programs').append(section);
  }
  const n=seed()?.lessons?.length||0;
  $('programs').append(el('small',plural(n,'lesson')+' in the starting memory.'),
   el('small',own?'This custom task is never added to memory.':plural(rows[index].studyCost,'extra attempt')+' for rehearsal after scoring.'));
 }
 function showTask(){
  const t=current(),scored=t.test.every(x=>x.output);
  const state=scored?classify(replay||saved()):'';
  $('task').textContent=own?'Your task':'Task '+padded(index+1);
  $('code').textContent=own?'Custom':rows[index].id;
  $('outcome').className=state;$('outcome').textContent=short[state]||'Unscored';
  $('back').disabled=$('forward').disabled=!own&&positions().length<2;
  $('feedback').textContent='';
  showTest();$('pairs').replaceChildren();
  for(const [i,pair] of t.train.entries())$('pairs').append(pairView(pair,'Example '+(i+1)));
 }
 function choose(i,scroll=false){
  if(filter&&outcome(i)!==filter)filter='';
  index=i;tab=0;replay=own=null;$('find-note').textContent='';
  showMap();showTask();
  if(scroll&&matchMedia('(max-width:920px)').matches)$('task').scrollIntoView({block:'start'});
 }
 function move(step){
  if(own){choose(index);return;}
  const list=positions(),k=list.indexOf(index);
  choose(list[(k+step+list.length)%list.length]);
 }
 const cells=rows.map((r,i)=>{
  const b=btn(null,()=>choose(i,true));$('map').append(b);return b;
 });
 const filters=Object.entries(labels).map(([key,name])=>{
  const b=btn(name,()=>{
   filter=filter===key?'':key;
   choose(positions().includes(index)?index:positions()[0],true);
  });
  b.append(el('span'));$('filters').append(b);
  return {key,b};
 });
 function showMap(){
  const count=stats[cap];
  cells.forEach((b,i)=>{
   const kind=outcome(i),dim=!!filter&&filter!==kind,selected=i===index&&!own;
   b.className='cell '+kind+(dim?' dim':'');
   b.title='Task '+padded(i+1)+' / '+rows[i].id+' / '+short[kind];
   b.setAttribute('aria-label',b.title);b.setAttribute('aria-current',String(selected));
   b.tabIndex=i===index?0:-1;
  });
  for(const {key,b} of filters){
   b.className=key;b.disabled=!count[key];active(b,filter===key);b.lastChild.textContent=count[key];
  }
  $('reset').textContent=own?'Back to tasks':filter?'Clear filter':'Show all';
  $('reset').disabled=!own&&!filter;
 }
 function setCap(n){
  cap=n;filter='';tab=0;replay=null;
  if(own)own.result=predict(own.task,memory);
  const counts=stats[cap],delta=counts.warm-counts.fresh;
  for(const key of ['fresh','warm']){
   $(key+'-score').replaceChildren(document.createTextNode(String(counts[key])),el('small',' / '+rows.length));
  }
  $('change-score').textContent=(delta>0?'+':'')+delta;
  $('change-score').className=delta>0?'gain':delta<0?'loss':'';
  $('criterion').textContent=plural(counts.gain,'gain')+', '+plural(counts.loss,'loss')+
   '. Up to '+cap+' programs per search. Every grid must match.';
  $('budget-copy').textContent='Both searches try up to '+cap+' programs. One starts fresh. The other prioritizes operations that worked on earlier demonstrations. Change the limit to see how the comparison shifts.';
  for(const b of $('limits').children)active(b,Number(b.textContent)===cap);
  for(const tr of $('budget-table').querySelectorAll('tbody tr'))tr.classList.toggle('selected',Number(tr.firstChild.textContent)===cap);
  showMap();showTask();
 }
 for(const n of caps)$('limits').append(btn(String(n),()=>setCap(n)));
 const table=el('table'),head=table.createTHead().insertRow(),body=table.createTBody();
 for(const label of ['Limit','Fresh','Memory','Gains','Losses'])head.append(el('th',label));
 for(const n of caps){
  const tr=body.insertRow(),c=stats[n];
  for(const number of [n,c.fresh,c.warm,c.gain,c.loss])tr.insertCell().textContent=number;
 }
 $('budget-table').append(table);
 $('budget-table').append(el('p','Rehearsal has its own limit of '+studyBudget+' candidate programs per task. The same saved histories are used at every search limit.'));
 $('back').onclick=()=>move(-1);$('forward').onclick=()=>move(1);
 $('reset').onclick=()=>{filter='';choose(index,true);};
 $('jump').onsubmit=e=>{
  e.preventDefault();
  const q=$('find').value.trim().toLowerCase();
  const i=/^[0-9]{1,3}$/.test(q)?Number(q)-1:rows.findIndex(r=>r.id===q);
  if(i<0||i>=rows.length){$('find-note').textContent='Use 1 to '+rows.length+' or an eight-character ID.';return;}
  filter='';$('find').value='';choose(i,true);
 };
 document.addEventListener('keydown',e=>{
  if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||document.querySelector('dialog[open]')||e.target.matches('input,textarea,select'))return;
  const inMap=$('map').contains(e.target),moves={ArrowLeft:-1,ArrowRight:1};
  if(inMap)Object.assign(moves,{ArrowUp:-20,ArrowDown:20});
  if(!Object.hasOwn(moves,e.key))return;
  e.preventDefault();move(moves[e.key]);
  if(inMap)cells[index].focus({preventScroll:true});
 });
 function predict(t,m){
  // Keep the test keys outside both calls. Compute credit only afterwards.
  const solve=prior=>globalThis.PipGrid.solve(t.train,t.test.map(r=>r.input),prior,cap);
  const fresh=solve(null),warm=solve(m);
  for(const run of [fresh,warm])run.ok=!!run.outputs&&eq(run.outputs,t.test.map(x=>x.output));
  return {fresh,warm};
 }
 $('rerun').onclick=()=>{
  try{
   const result=predict(current(),seed());
   const matches=['fresh','warm'].every(k=>['outputs','cost','program'].every(f=>eq(saved()[k][f],result[k][f])));
   replay=result;showTask();
   $('feedback').textContent=matches?'Both searches reproduced the saved results.':'This replay differs from the saved run. The map still shows the original scores.';
  }catch{$('feedback').textContent='Replay failed. The recorded run is unchanged.';}
 };
 const sample='{\n  "train": [\n'+
  '    {"input": [[2,0,3],[0,8,0]], "output": [[3,0,2],[0,8,0]]},\n'+
  '    {"input": [[0,1,0],[4,0,5]], "output": [[0,1,0],[5,0,4]]}\n'+
  '  ],\n  "test": [\n    {"input": [[1,2,3],[4,5,6]], "output": [[3,2,1],[6,5,4]]}\n  ]\n}';
 $('json').value=sample;
 $('example').onclick=()=>{$('json').value=sample;$('invalid').textContent='';};
 $('solve').onclick=()=>{
  try{
   const t=JSON.parse($('json').value);
   const grid=g=>Array.isArray(g)&&g.length&&g.length<=30&&g.every(r=>Array.isArray(r)&&r.length&&r.length<=30&&r.length===g[0].length&&r.every(x=>Number.isInteger(x)&&x>=0&&x<=9));
   const pairs=(a,n,optional)=>Array.isArray(a)&&a.length&&a.length<=n&&a.every(r=>grid(r?.input)&&(optional&&r.output===undefined||grid(r.output)));
   if(!pairs(t?.train,12,false)||!pairs(t?.test,4,true))throw Error();
   const task={train:t.train.map(({input,output})=>({input,output})),test:t.test.map(({input,output})=>({input,output}))};
   const result=predict(task,memory);
   own={task,result};tab=0;filter='';replay=null;
   $('custom').close();showMap();showTask();$('task').scrollIntoView({block:'nearest'});
  }catch(e){
   $('invalid').textContent=e instanceof SyntaxError?'Check the JSON brackets, quotes and commas.':'Check the number of examples, grid dimensions and cell values. Each demonstration needs an output.';
  }
 };
 $('method').onclick=()=>$('info').showModal();
 $('open-custom').onclick=()=>{$('invalid').textContent='';$('custom').showModal();};
 $('credits').onclick=()=>$('source').showModal();
 for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>b.closest('dialog').close();
 setCap(budget);
}
