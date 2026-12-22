'use strict';
(function(root){
const {names,positions}=root.EcologyArt,copy=root.EcologyCopy;
const jobs=[
 'Coordinates four roles and enforces the limits. Any action has to pass through the parent.',
 'Watches failed page actions and verified progress. Can recommend a different route.',
 'Watches vault and service alerts. Receives a signal code only. Cannot view credentials.',
 'Watches Aster service connections, timeouts and recovery. Cannot control other apps.',
 'Checks results and compares recovery hints with ordinary runs. Never changes permissions.'
];
const verbs={watch:'Watch',pivot:'Change route',contain:'Check isolation',confirm:'Confirm progress',verify:'Check result',delay:'Watch cooldown',isolated:'Access revoked'};
function mount(host,{api,examples,exit}={}){
 const demo=!!examples;
 let frames=[],current,at=0,selection=null,playing=null,shown=false,follow=true,scene=0,clearing=false;
 let motion=!matchMedia('(prefers-reduced-motion: reduce)').matches;
 const add=(tag,cls,parent,text)=>{
   const e=document.createElement(tag);e.className='ec-'+cls;if(text!=null)e.textContent=text;parent.append(e);return e;
 };
 const btn=(text,cl,p,title,on)=>{
   const b=add('button',cl,p,text);b.type='button';b.title=title;b.setAttribute('aria-label',title);b.onclick=on;return b;
 };
 host.classList.add('eco');
 const head=add('div','header',host),brand=add('div','brand',head);
 add('i','mark',brand);add('strong','name',brand,'Defender Ecology');
 const status=add('span','status',head),tools=add('div','tools',head);
 let studying=false;
 const switcher=btn('Inquiry','study-switch',tools,'Switch between the specialist map and learning history',()=>{
   studying=!studying;render();
 });
 const animate=btn('Motion','motion',tools,'Turn ambient movement on or off',()=>{motion=!motion;render();});
 let pause,clear;
 if(!demo){
   pause=btn('Recall','recall',tools,'Recall all specialists and pause new deployments',()=>change('pause'));
   clear=btn('Clear','clear',tools,'Clear Ecology replay and aggregate results',()=>{
     if(clearing)return change('clear');
     clearing=true;clear.textContent='Confirm clear';
     setTimeout(()=>{clearing=false;clear.textContent='Clear';},4300);
   });
   btn('Back to Habitat','back',tools,'Back to Habitat',exit);
 }
 let caseButtons=[];
 if(demo){
   const tabs=add('div','tabs',host);
   caseButtons=examples.map((ex,i)=>btn('0'+(i+1)+'  '+ex.label,'tab',tabs,'Rehearse '+ex.label,()=>scenario(i,0,true)));
 }
 const body=add('div','body',host),field=add('div','field',body);
 const strip=add('div','strip',field),population=add('span','population',strip),mode=add('span','mode',strip);
 const area=add('div','area',field),canvas=add('canvas','canvas',area);
 canvas.setAttribute('aria-hidden','true');
 const art=root.EcologyArt.mount(canvas);
 const nodes=names.map((name,i)=>{
   const el=btn('','node',area,name+'. '+jobs[i],()=>{selection=selection===name?null:name;render();});
   el.dataset.role=name;el.style.left=positions[i][0]*100+'%';el.style.top=positions[i][1]*100+'%';
   const label=add('span','node-label',el);add('i','dot',label);add('span','node-name',label,name);
   return el;
 });
 const leg=add('div','leg',field);add('span','help',leg,'Select a cell to inspect it');const births=add('span','births',leg);
 const panel=add('div','panel',body),story=add('div','story',panel);
 story.setAttribute('aria-live','polite');
 const tag=add('div','tag',story),title=add('h2','title',story),explain=add('p','detail',story);
 const passport=add('div','passport',panel),top=add('div','passhead',passport),badge=add('b','role',top),state=add('span','state',top);
 const task=add('p','job',passport),meter=add('div','meter',passport),bar=add('div','bar',meter);
 const rows=add('dl','rows',passport);
 const study=root.InquiryView.mount(body,{add,btn,demo,guide:async goal=>{
   if(demo||!follow||current?.running)return;
   try{load(await api.ecologyGuide(goal));}catch{note.textContent='Unable to change the learning objective. Check Live between tasks.';}
 }});
 const timeline=add('div','timeline',host);
 const play=btn('Play','play',timeline,'Play or pause this replay',()=>playing?stop():start());
 const prev=btn('<','prev',timeline,'Previous event',()=>seek(at-1));
 const track=add('div','track',timeline),ticks=add('div','ticks',track),slider=add('input','slider',track);
 slider.type='range';slider.min='0';slider.setAttribute('aria-label','Inspect event');
 slider.oninput=()=>seek(Number(slider.value));
 const next=btn('>','next',timeline,'Next event',()=>seek(at+1));
 const counter=add('span','counter',timeline);
 const live=btn(demo?'Restart':'Live','live',timeline,demo?'Replay from the beginning':'Follow the latest event',()=>{
   if(demo)scenario(scene,0,true);else{stop();selection=null;follow=true;at=frames.length-1;render();}
 });
 const note=add('div','note',host);
 const row=(k,v,title='')=>{
   add('dt','key',rows,k);const el=add('dd','val',rows,String(v));el.title=title||String(v);
 };
 function stop(){clearInterval(playing);playing=null;play.textContent='Play';}
 function seek(n){stop();selection=null;follow=false;at=Math.max(0,Math.min(n,frames.length-1));render();}
 function start(){
   stop();follow=false;selection=null;if(at>=frames.length-1)at=0;
   playing=setInterval(()=>{if(at>=frames.length-1){stop();return;}at++;render();},1850);
   play.textContent='Pause';render();
 }
 function scenario(i,index,auto=false){
   stop();studying=!!examples[i].inquiry;scene=i;frames=examples[i].frames;at=index;selection=null;current=frames.at(-1);follow=false;
   caseButtons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));if(auto)start();else render();
 }
 function load(data){
   if(!data?.current)return;
   stop();selection=null;follow=true;current=data.current;frames=data.frames;
   at=Math.max(0,frames.length-1);render();
 }
 async function change(kind){
   try{
     clear.disabled=pause.disabled=true;
     const data=kind==='pause'?await api.ecologyPause(!current.paused):await api.ecologyForget();
     clearing=false;clear.textContent='Clear';load(data);
   }catch{note.textContent='Could not confirm the change. Reopen Ecology to check the current state.';}
   finally{clear.disabled=pause.disabled=false;}
 }
 function receive(f){
   if(!shown||!f||f.id<=current?.id)return;
   current=f;if(f.code==='cleared'){frames=[];follow=true;selection=null;stop();}
   frames.push(f);if(frames.length>80){frames.shift();at=Math.max(0,at-1);}
   if(follow)at=frames.length-1;render();
 }
 function render(){
   if(!shown||!current)return;
   const last=frames[at];
   const f=follow&&current.id===last?.id?
     {...last,paused:current.paused,available:current.available,mode:current.mode,learning:current.learning,stats:current.stats,inquiry:current.inquiry}:last||current;
   const code=f.code==='ready'&&f.paused?'paused':f.code;
   const focus=selection||f.who[0]||'Defender';
   const index=names.indexOf(focus),retired=f.retired?.role===focus;
   const c=retired?f.retired:f.children.find(v=>v.role===focus);
   status.textContent=demo?'Rehearsal':!follow?'Replay':current.paused?'Paused':!current.available?'Offline':current.running?'Live':'Standby';
   animate.textContent=motion?'Motion on':'Motion off';animate.setAttribute('aria-pressed',String(motion));
   if(pause){
     pause.textContent=current.paused?'Resume':'Recall';
     pause.title=current.paused?'Resume new deployments':'Recall and pause all specialists';
     pause.setAttribute('aria-label',pause.title);
   }
   mode.textContent=f.mode+' / '+(f.learning?'Adaptive':'Fixed');
   population.textContent=f.children.length+' of 4 active';
   births.textContent=f.born+' / '+f.limit+' deployments';
   nodes.forEach((n,i)=>{
     const active=i===0||f.children.some(v=>v.role===names[i]);
     n.dataset.active=String(active);n.setAttribute('aria-pressed',String(focus===names[i]));
   });
   switcher.textContent=studying?'Cell map':'Inquiry';
   switcher.setAttribute('aria-pressed',String(studying));
   field.hidden=panel.hidden=studying;
   if(studying){art.hide();study.render(f,motion,current,follow);}
   else{study.hide();art.update(f,focus,motion);}
   const event=copy[code]||copy.ready;
   tag.textContent=(demo?'Simulation':follow?'Latest event':'Replay')+'  /  '+(f.who.join(' + ')||'Defender');
   title.textContent=event[0];explain.textContent=code==='hint'&&f.variant==='alternate'?
     'The parent suggested checking for missing evidence and trying another permitted source. No extra model call was made.':event[1];
   if(!f.available&&code==='ready'&&!f.paused){
    title.textContent='Deployments unavailable';explain.textContent='Check Defender mode and quarantine status. Existing safety rules still apply.';
   }
   passport.dataset.role=focus;badge.textContent=focus;
   state.textContent=index===0?'Parent':retired?'Retired':c?'Active':'At rest';
   task.textContent=jobs[index];rows.replaceChildren();meter.hidden=!c;
   if(c){
     bar.style.width=Math.round(100*(c.limit-c.used)/c.limit)+'%';
     meter.title=(c.limit-c.used)+' observations left at this event';
     row('Passport',c.id);row('Parent',c.parent,'Lineage '+c.lineage+' / Generation '+c.generation);
     row('Called by',copy[c.reason]?.[0]||'Signal');row('Decision',verbs[c.decision]||'Watch',c.action?'Local policy output '+c.action:'');
     row('Used',c.used+' / '+c.limit+' observations');
     row('At event',Math.min(90,Math.max(0,Math.floor((f.at-c.start)/1000)))+' / 90 seconds');row('Local updates',c.updates,'Updates to this temporary copy only');
   }else if(index===0){
     row('Passport',f.parent);row('Lineage',f.lineage);
     if(f.evolution){
      const e=f.evolution;
      row('Learned depth',String(e.depth),'Depth of coordination learned in this context. Separate from built-in stages.');
      row('Controllers',e.population+' retained / '+e.pending+' in review',e.formed+' formed, '+e.retired+' retired after regression');
      row('Replay',e.observations+' observed / '+e.compared+' matched','Only measured attempts contribute. No extra tool calls.');
      if(e.arms){
       const rate=a=>a.n?a.passes+'/'+a.n:'no trials';
       row('Assigned outcomes',rate(e.arms.guided)+' guided / '+rate(e.arms.baseline)+' unguided','Verified successes per scored assignment. Includes ignored guidance across retained and retired controllers.');
       row('New combinations',rate(e.arms.offspring),'Verified successes on assignments testing a new sequence.');
      }
      row('Applied plans',e.gains+' of '+e.used+' passed','Only cases where the observed plan matched the suggestion.');
     }
     row('With hint',f.stats.hint.pass+' / '+(f.stats.hint.pass+f.stats.hint.fail)+' passed');
     row('Without hint',f.stats.control.pass+' / '+(f.stats.control.pass+f.stats.control.fail)+' passed');
     row('Inspect page',f.stats.inspect.pass+' / '+(f.stats.inspect.pass+f.stats.inspect.fail)+' passed');
     row('Alternate route',f.stats.alternate.pass+' / '+(f.stats.alternate.pass+f.stats.alternate.fail)+' passed');
   }else{
     const stat=f.stats[focus];row('Parent',f.parent);row('Lineage',f.lineage);
     row('Lifetime','Up to 90 seconds');
     if(focus==='Credential')row('Learning','Frozen on alerts');
     else row('Recorded results',stat.pass+' positive / '+stat.fail+' negative');
   }
   ticks.replaceChildren();
   frames.forEach((v,i)=>{
     const b=add('i','tick',ticks);b.dataset.role=v.who[0]||names[0];b.dataset.selected=String(i===at);
     b.style.height=(6+v.children.length*3+(v.retired?3:0))+'px';
   });
   counter.textContent=(frames.length?at+1:0)+' / '+frames.length;
   slider.max=String(Math.max(0,frames.length-1));slider.value=String(at);
   slider.setAttribute('aria-valuetext',event[0]);
   prev.disabled=at<=0;next.disabled=at>=frames.length-1;slider.disabled=play.disabled=frames.length<2;
   note.textContent=current.storageError?'Local storage unavailable. Changes may last only until restart.':
     demo?'Simulated inputs run through Aster 0.5.0. This replay is offline. It has no connection to your live browser.':
     'Up to 80 events in memory. Select Defender for trial results. Recall pauses specialists only. Clear removes Ecology history and results.';
 }
 return {
   async show(){
    shown=true;studying=false;
    if(demo){scenario(0,examples[0].initial);return;}
    try{
      const d=await api.ecologyStatus();
      if(shown){
        const recent=frames.filter(f=>f.id>d.current.id);
        load(d);recent.forEach(receive);
      }
    }
    catch{note.textContent='Could not read the supervisor. Reopen Ecology to retry.';}
   },
   hide(){shown=false;stop();art.hide();study.hide();current=null;frames=[];clearing=false;if(clear)clear.textContent='Clear';},receive
 };
}
root.EcologyView={mount};
})(globalThis);
