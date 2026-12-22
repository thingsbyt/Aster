'use strict';
(function(root){
 const names=['Experience','Curiosity','Local model','Readers','Evolution','Evidence'];
 const icons=[
  'M2 13h5l3-9 4 16 3-9 2 2h3',
  'M11 2a9 9 0 1 0 9 11M12 12l9-9M18 2h4v4M8 10a4 4 0 1 0 6 6',
  'M4 5h16v13H9l-5 4zM8 10v3m4-5v7m4-5v3',
  'M3 4l8 2v15l-8-2zM21 4l-8 2v15l8-2z',
  'M5 18v-6q0-4 4-4h6q4 0 4-4M5 4v1m0 6q0 5 9 5h5M3 18h4v4H3zM17 2h4v3h-4zM17 14h4v4h-4z',
  'M3 13l5 5L21 5M8 5h-5v16h17v-8'
 ];
 function icon(b,i){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');path.setAttribute('d',icons[i]);svg.append(path);b.append(svg);
 }
 function mount(parent,{api,recording,add,btn,navigate}){
  const demo=!!recording,audit=recording?.growth?.proof;
  const lab=add('section',parent,'lab'),left=add('div',lab,'universe'),map=add('div',left,'constellation');
  lab.hidden=true;
  const canvas=add('canvas',map,'orbit');canvas.setAttribute('aria-hidden','true');
  const top=add('div',map,'labtop'),badge=add('span',top,'labmode'),actions=add('div',top,'rail');
  const tour=btn(actions,'tool',demo?'Watch lesson':'Follow activity',toggle);
  const readings=[],buttons=names.map((name,i)=>{
   const b=btn(map,'module ar-m'+i,'',()=>{stop();select(i);});
   icon(b,i);
   const parts=add('span',b,'parts');add('strong',parts,'modname',name);
   readings.push(add('span',parts,'data'));return b;
  });
  const art=root.ArenaOrbit.orbit(canvas,buttons);
  const center=add('div',map,'corelabel'),core=add('strong',center,'coretitle','Aster'),state=add('div',center,'corestate');
  const band=add('div',map,'labband'),blip=add('span',band,'led'),message=add('span',band,'labmessage');
  const next=btn(band,'tool','Next',()=>{stop();if(monitor)step(cursor+1);else select((at+1)%6);});
  const bottom=add('div',left,'traceline'),rail=add('div',bottom,'tracetop');
  const logtitle=add('span',rail,'tiny');btn(rail,'link','Open replay',()=>navigate(1));
  const flow=add('div',bottom,'agents');
  const actors=root.ArenaModel.actors.map((label,i)=>{
   const b=btn(flow,'agent','',()=>{if(!monitor)switchTo(true);stop();select(i);});
   add('span',b,'actor',label);return add('span',b,'operation');
  });
  const side=add('div',lab,'inspector'),panel=add('div',side,'panel'),alert=add('div',side,'labalert');
  alert.setAttribute('role','status');
  const control=add('div',side,'labcontrol');
  let data=recording?.growth||{},frames=recording?.frames||[],open=false,at=demo?5:0,moving=true,following=false;
  let timeout,rev=0,pending='',focus='',question='',answer,which=-1,filter='',position=0,task=false;
  const latest=()=>data.lessons?.at(-1),known=id=>data.topics?.find(t=>t.id===id)?.title||id;
  const text=(s,p=panel)=>add('p',p,'labnote',s);
  const tiny=s=>add('div',panel,'tiny',s);
  const title=s=>add('h2',panel,'labtitle',s);
  const row=(s,v,cls='')=>{
   const r=add('div',panel,'labrow '+cls);add('span',r,'labkey',s);add('strong',r,'labvalue',v);return r;
  };
  const group=()=>add('div',panel,'rail');
  const quote=s=>add('div',panel,'quote',s);
  function score(label,n,total,i=0){
   const line=row(label,n+' / '+total);
   const m=add('progress',panel,'labscore ar-s'+i);m.max=total;m.value=n;
   m.setAttribute('aria-label',line.textContent);
  }
  const streams=[...root.ArenaModel.actors,'Checks','Outcome'];
  const system=btn(actions,'tool','Task map',()=>switchTo(!monitor));
  actions.prepend(system);
  let monitor=false,cursor=0,feed=false;
  const route=f=>f.tag==='Receipt'||f.tag==='Ended'?5:f.who;
  const touch=f=>f?.alert||['Verified','Check','Handoff'].includes(f?.tag);
  const member=(i,f)=>i===4?touch(f):route(f)===i;
  function switchTo(enabled){
   monitor=enabled;cursor=Math.max(0,frames.length-1);
   system.textContent=enabled?'Learning':'Task map';
   next.textContent=enabled?'Step':'Next';
   buttons.forEach((b,i)=>b.querySelector('.ar-modname').textContent=(enabled?streams:names)[i]);
   stop();feed=enabled&&task;select(enabled&&frames.length?route(frames[cursor]):enabled?0:5);
  }
  function step(to){
   cursor=Math.max(0,Math.min(to,frames.length-1));const f=frames[cursor];
   if(!f)return;
   if(touch(f))art.pulse(4);
   select(route(f),true);
  }
  function playEvents(){
   if(timeout||feed){stop();render();return;}
   if(!frames.length)return;
   if(task){feed=true;step(frames.length-1);return;}
   step(cursor===frames.length-1?0:cursor);
   tour.textContent='Pause';
   timeout=setInterval(()=>{
    step(cursor+1);
    if(cursor===frames.length-1){stop();render();}
   },1800);
  }
  function streamStatus(){
   const list=frames.slice(0,cursor+1),f=list.at(-1);
   badge.textContent=demo?'Recorded task':feed?'Live task':task?'Paused':'Task replay';
   core.textContent=f?(cursor+1)+' / '+frames.length:'Aster';
   state.textContent=f?f.tag:'Waiting';
   message.textContent=f?streams[route(f)]+' / '+f.title:'Waiting for a task in this window.';
   blip.classList.toggle('ar-lit',!!feed);
   tour.disabled=!frames.length;
   tour.textContent=feed||timeout?'Pause':task?'Follow':'Play task';
   tour.setAttribute('aria-pressed',String(!!feed||!!timeout));
   next.disabled=!f||cursor>=frames.length-1;
   buttons.forEach((b,i)=>{
    const n=list.filter(x=>member(i,x)).length;
    b.setAttribute('aria-pressed',String(at===i));b.classList.toggle('ar-busy',!!f&&member(i,f));
    readings[i].textContent=n?n+' event'+(n>1?'s':''):'No events';
   });
   activity();
  }
  function streamPanel(){
   const f=frames[cursor],list=frames.slice(0,cursor+1).filter(x=>member(at,x));
   tiny(streams[at]+' / '+(demo?'Recorded':feed?'Live':'Review'));
   const shown=list.at(-1);
   title(shown?.title||'No events yet');
   if(shown){
    text(shown.why);row('Event '+shown.seq,shown.tag);
    if(Number.isFinite(shown.ms))row('Elapsed',(shown.ms/1000).toFixed(1)+' s');
    for(const k of ['energy','clarity','surprise'])if(Number.isFinite(shown[k]))score(k[0].toUpperCase()+k.slice(1),Math.round(shown[k]*100),100);
   }else text('This module has no reported action up to the selected moment.');
   if(!f)return;
   tiny('Timeline / '+(cursor+1)+' of '+frames.length);
   const range=add('input',panel,'slider');range.type='range';range.min=0;range.max=frames.length-1;range.value=cursor;
   range.setAttribute('aria-label','Task map event');
   range.onchange=()=>{stop();step(+range.value);panel.querySelector('input')?.focus({preventScroll:true});};
   text('The map shows reported activity. A check may also appear under the tool that triggered it.');
   for(const x of list.slice(-8).reverse()){
    btn(panel,'link','#'+x.seq+'   '+x.title,()=>{stop();step(frames.indexOf(x));});
   }
  }

  function stop(){
   clearInterval(timeout);timeout=null;following=false;feed=false;tour.textContent=demo?'Watch lesson':'Follow activity';
   tour.setAttribute('aria-pressed','false');
  }
  function toggle(){
   if(monitor){playEvents();return;}
   if(timeout||following){stop();return;}
   tour.setAttribute('aria-pressed','true');
   if(!demo){if(task){switchTo(true);return;}following=true;tour.textContent='Following';return;}
   tour.textContent='Pause';select(0,true);
   timeout=setInterval(()=>{if(at===4){stop();select(5,true);}else select(at+1,true);},4700);
  }
  function select(i,pulse=false){
   if(at!==i)panel.scrollTop=0;
   at=i;art.select(i);if(pulse)art.pulse(i);render();
  }
  function activity(){
   const visible=monitor?frames.slice(0,cursor+1):frames;
   logtitle.textContent=(demo?'Task replay':task?'Live task':'Latest task')+' / '+visible.length+' events';
   actors.forEach((node,i)=>{
    const f=visible.findLast(x=>x.who===i);
    node.textContent=f?f.title:'No events';
    node.title=f?f.tag+' / '+f.title:'No events';
    node.parentNode.classList.toggle('ar-current',!!f&&visible.at(-1)===f);
   });
  }
  const stageIndex=s=>({Designing:2,Reading:3,Combining:4,Testing:5,Challenge:5})[s]??0;
  function status(){
   if(monitor){streamStatus();return;}
   tour.disabled=false;next.disabled=false;
   const r=data.result,l=latest(),p=data.phase,signals=data.signals||[];
   const lines=[signals.length+' signal'+(signals.length===1?'':'s'),l?.source==='Experience'?'Recent activity':l?.source||'Choose a focus',demo&&data.series?data.series.length+' lessons':l?data.lessons.length+' lesson'+(data.lessons.length===1?'':'s'):'Design a lesson',
    r?r.methods.length+' strategies':'Awaiting study',r?r.steps.length+' rounds':'No rounds',
    audit?audit.n+' questions':r?r.chosen.first+' / '+r.chosen.total:'No results'];
   badge.textContent=demo?'0.18.0  /  Qwen replay':'Local  /  '+(p?'Training':data.learning?'Adaptive':'Standby');
   core.textContent=p?.stage||'Aster';
   state.textContent=p?(p.total?p.done+' / '+p.total:'Writing a drill'):demo?'Lesson replay':data.active?'Learned ranking':'Original ranking';
   const describe=['Signals help Aster decide what to practice.',l?l.source+' / '+l.title:'Aster can revisit a miss or explore a weak area.',
    demo&&data.series?'Four experience-led lessons and one exploration':l?'Latest drill / '+l.before+' to '+l.after+' correct out of 3':'The local model writes six questions.',
    r?r.train+' practice cases / '+r.methods.length+' readers':'Each reader scores handbook entries differently.',
    r?r.treeDepth+' selector levels tested / '+r.depth+' retained':'Strategies compete and combine.',
    audit?audit.wins+' fixes / '+audit.losses+' regressions after restart':r?r.diff.wins+' fixes / '+r.diff.losses+' regressions on validation':'Check the results before adopting a change.'];
   message.textContent=p?[p.stage,p.topic,p.source,p.total?p.done+' of '+p.total:''].filter(Boolean).join(' / '):describe[at];
   blip.classList.toggle('ar-lit',!!p);
   buttons.forEach((b,i)=>{
    b.setAttribute('aria-pressed',String(i===at));b.classList.toggle('ar-busy',!!p&&stageIndex(p.stage)===i);
    readings[i].textContent=p&&stageIndex(p.stage)===i?p.stage:lines[i];
   });
   activity();
  }
  function showCases(){
   if(!filter)return;
   const cases=audit.cases.filter(([,id,base,live])=>filter==='All'||(filter==='Fixes'?live===id&&base!==id:base===id&&live!==id));
   const [q,id,base,live]=cases[position];
   const controls=group();
   btn(controls,'tool','Prev',()=>{position=(position+cases.length-1)%cases.length;render();});
   add('span',controls,'labkey',(position+1)+' / '+cases.length);
   btn(controls,'tool','Next',()=>{position=(position+1)%cases.length;render();});
   quote(q);row('Expected',known(id));row('Original',known(base));row('Initial study',known(audit.initialFirst[audit.cases.indexOf(cases[position])]));row('After lessons',known(live));
  }
  function inspector(){
   if(monitor){streamPanel();return;}
   const r=data.result,l=at===2&&data.series?.length?data.series[Math.max(which,0)]:latest(),p=data.phase,signals=data.signals||[];
   tiny('0'+(at+1)+'  /  '+names[at]);
   if(at===0){
    title('What happened?');
    if(demo)text('Five simulated tool failures triggered real practice with local Qwen. The task replay below the map is a separate recording.');
    else text('Aster uses recent tool outcomes and practice results. Private task text stays out of the lesson.');
    for(const x of signals.slice().reverse().slice(0,6))row(x.tools.join(' / ')||x.topic,x.miss==='tool'?'Miss':'Returned');
    if(!signals.length)text('No tool observations in this window yet. You can still start a practice session.');
    if(!demo&&data.native)row('Desktop self-check',data.native);
    if(!demo&&r)row('Learned lookups this session',data.used);
    if(!demo&&r?.retired)text('Original restored. Reset learning history in Habitat to start fresh.');
    btn(panel,'tool','See how Aster chooses',()=>select(1));
   }
   if(at===1){
    title('What needs practice?');
    text('With enough experience, Aster spends four turns revisiting recent work, then one exploring. Weak and rarely practiced topics get more chances.');
    if(l){tiny('Latest choice');row(l.source,l.title);if(data.cause)text('Signal / '+(data.cause.tools.join(', ')||data.cause.topic));}
    if(!demo)picker();
    for(const it of (data.lessons||[]).slice(-5).reverse())row(it.title,it.kept?'Updated':'Unchanged');
    if(demo)btn(panel,'tool','Read the exercise',()=>select(2));
   }
   if(at===2){
    title(p?.stage==='Designing'?'Writing a lesson':'Inside a lesson');
    text('The model makes three pairs of questions. Aster practices one from each pair and withholds its partner for a check.');
    if(l){
     tiny(l.title);
     if(data.series?.length){
      const nav=group();
      btn(nav,'tool','Prev',()=>{which=(Math.max(0,which)+data.series.length-1)%data.series.length;render();});
      add('span',nav,'labkey',(Math.max(0,which)+1)+' / '+data.series.length);
      btn(nav,'tool','Next',()=>{which=(Math.max(0,which)+1)%data.series.length;render();});
      row(l.source,l.cause?.tools?.join(', ')||'New topic');
     }
     if(l.sample||data.sample)quote(l.sample||data.sample);
     if(l.score)row('Validation',l.score+' / '+r.chosen.total);
     row('Original / proposed',l.before+' of 3  /  '+l.after+' of 3');
     text(l.kept?(l.before===l.after?'Validation improved. The three new questions tied. Aster adopted the change.':'Aster adopted the change.'):'Aster kept the previous ranking. The proposal failed to improve enough across both checks.');
    }
    if(!demo)picker();
    if(!demo&&!data.canTeach&&!p)text(!r?'Run the initial study first.':'Practice needs an idle local model and Adaptive learning.');
    if(demo)text('The expected answer is the originating handbook section. These questions can be ambiguous.');
   }
   if(at===3){
    title('Which reader wins?');
    if(r){
     text('First place on '+r.original.total+' validation questions. Each reader gets the same candidates.');
     score('Selected blend',r.chosen.first,r.chosen.total,1);
     for(const m of r.methods.slice().sort((a,b)=>b.first-a.first))score(m.name,m.first,m.total);
    }else text('The readers compare words, meaning, headings, passages and related examples. Start a study to compare their results.');
   }
   if(at===4){
    title('How did it change?');
    if(r){
     text('Aster mixed readers, then tried a hierarchy that chooses between them. Practice scores are shown in order.');
     r.steps.forEach((s,i)=>score((i+1)+'  '+(s.type==='mix'?'Blend':'Selector'),s.first,r.train,s.type==='mix'?0:2));
     tiny('Validation');row('Blend / hierarchy',r.fixed.first+' / '+r.tree.first);
     if(audit)row('After restart',audit.scores['Learned mix'].first+' / '+audit.scores.Recursive.first);
     text(!r.accepted?'Proposal rejected.':r.depth?'The selector beat simpler rivals.':r.tree.first===r.fixed.first?'They tied. The simpler strategy won.':'The hierarchy did not clear the improvement checks.');
    }else text('A reader can be combined with another reader. A selector can learn when to use each combination, then compete as a unit itself.');
   }
   if(at===5){
    if(audit){
     title('Did it improve?');
     if(!filter){
      text('Correct first choices after restart.');
      score('Original',audit.scores.base.first,audit.n);
      score('Initial study',audit.initial.first,audit.n,2);
      score('After five lessons',audit.scores.live.first,audit.n,1);
      const strip=add('div',panel,'deltas');
      for(const [n,label] of [[audit.wins,'Fixed'],[audit.losses,'Regressed'],[audit.n-audit.losses-audit.wins,'Same outcome']]){
       const col=add('div',strip,'delta');add('strong',col,'figure',n);add('span',col,'labkey',label);
      }
      tiny('Inspect a question');
     }
     const g=group();
     for(const label of ['Fixes','Losses','All'])btn(g,'tool',label,()=>{filter=filter===label?'':label;position=0;render();}).setAttribute('aria-pressed',String(filter===label));
     showCases();
     if(!filter){
      row('Top four',audit.scores.base.top4+' to '+audit.scores.live.top4);
      row('Restored exactly',audit.restored+' / '+audit.n);
      text('Qwen wrote the test questions. Aster never trained on them.');
     }
    }else if(r){
     title(r.retired?'Original restored':data.active?'New ranking active':r.accepted?'Ready in shadow':'Original retained');
     text('Validation uses reserved questions from 11 topics. Results show how often the intended article ranked first.');
     score('Original',r.original.first,r.original.total);score('Proposal',r.chosen.first,r.chosen.total,1);
     row('Fixed / regressed',r.diff.wins+' / '+r.diff.losses);
     tiny('Compare your own question');
     const field=add('input',panel,'probe');field.value=question;field.maxLength=240;field.placeholder='Ask about Aster';field.setAttribute('aria-label','Public handbook question');
     field.oninput=()=>{question=field.value;};field.onkeydown=e=>{if(e.key==='Enter')execute('try',question);};
     btn(panel,'tool','Compare',()=>execute('try',question));
     if(answer){
      row('Original',answer.original);row('Proposed',answer.learned);
      if(answer.canReview&&data.active){
       const g=group();btn(g,'tool','Original better',()=>execute('review',false));btn(g,'tool','Proposal better',()=>execute('review',true));
       text('Two consecutive losses restore the original ranking.');
      }
     }
     if(!r.retired&&r.accepted)btn(panel,'link','Restore original ranking',()=>execute('restore'));
    }else{title('Proof comes first');text('The proposal has to beat the original on separate validation questions without losing top-four recall.');}
   }
  }
  function picker(){
   if(!data.topics?.length)return;
   const pick=add('select',panel,'select');pick.setAttribute('aria-label','Lesson focus');
   for(const {title,id} of [{id:'',title:'Let Aster choose'},...data.topics])add('option',pick,'option',title).value=id;
   pick.value=focus;pick.onchange=()=>{focus=pick.value;};
  }
  function controls(){
   control.replaceChildren();const r=data.result;
   if(monitor){
    btn(control,'tool','Back',()=>{stop();step(cursor-1);}).disabled=cursor===0;
    btn(control,'primary','Latest',()=>{stop();feed=task;step(frames.length-1);}).disabled=!frames.length;
    btn(control,'tool','Learning',()=>switchTo(false));return;
   }
   if(demo){
    btn(control,'primary','Teach Aster',()=>navigate(0));btn(control,'tool','Model trials',()=>navigate(2));
   }else if(data.phase||pending==='run'||pending==='mentor'){
    btn(control,'tool','Stop practice',()=>execute('stop'));
   }else if(!data.learning){
    text('Enable Adaptive learning to train.',control);
   }else if(!r){
    btn(control,'primary','Start study',()=>execute('run')).disabled=task;
   }else if(!r.retired){
    if([1,2].includes(at))btn(control,'primary','Run lesson',()=>execute('mentor',focus||undefined)).disabled=!data.canTeach;
    else btn(control,'primary','Design a lesson',()=>select(1));
    if(at!==5)btn(control,'tool','Compare',()=>select(5));
   }else text('Learning change withdrawn.',control);
  }
  function render(){
   if(!open)return;
   lab.classList.toggle('ar-growth-ready',typeof data.learning==='boolean');
   status();
   const y=panel.scrollTop;
   panel.replaceChildren();inspector();panel.scrollTop=y;controls();
  }
  function accept(v){
   if(!v||typeof v.learning!=='boolean')return;
   const old=data;data=v;
   if(!open||monitor)return;
   if(v.phase){
    const i=stageIndex(v.phase);
    if(following&&i!==at)select(i,true);else{art.pulse(i);status();controls();}
   }else if(old.phase||old.learning!==v.learning||old.active!==v.active||old.canTeach!==v.canTeach||old.lessons?.length!==v.lessons?.length||!lab.classList.contains('ar-growth-ready'))render();
   else{status();if(at===0)render();}
  }
  async function refresh(){
   if(demo||!api||!open)return;
   const id=++rev;
   try{const v=await api.genesis('growth-status');if(id===rev)accept(v);}
   catch{if(id===rev)alert.textContent='Could not read the learning state.';}
  }
  async function execute(op,value){
   if(demo||!api||pending&&op!=='stop')return;
   pending=op;alert.textContent='';answer=null;
   if(op==='mentor'||op==='run'){following=true;tour.textContent='Following';tour.setAttribute('aria-pressed','true');}
   controls();
   try{
    const v=await api.genesis('growth-'+op,value);
    if(op==='try')answer=v;
    if(op==='review')alert.textContent='Review recorded.';
    if(!monitor&&(op==='mentor'||op==='run')){stop();select(op==='mentor'?2:5);}
   }catch{alert.textContent=op==='try'?'Use a short public question and try again.':'Practice stopped or unavailable. No new score.';}
   finally{pending='';if(!monitor)stop();await refresh();render();}
  }
  return {
   show(motion){if(!open&&monitor){cursor=Math.max(0,frames.length-1);feed=task;}lab.hidden=false;open=true;moving=motion;render();art.show(moving);art.select(at);refresh();},
   hide(){open=false;lab.hidden=true;rev++;stop();art.hide();},
   observe(history,running){
    const fresh=history[0]!==frames[0];
    frames=history;task=running;
    if(!open)return;
    if(monitor){
     if(fresh){stop();feed=running;}
     if(feed||fresh){feed=running;step(frames.length-1);}else status();
     return;
    }
    activity();art.pulse(0);
    if(following&&!data.phase)switchTo(true);
   },
   receive({type,value}){
    if(type==='arena-growth'){rev++;accept(value);}
    else if(['genesis-idle','task-running','education','ecology-frame'].includes(type)&&open&&!demo){
     clearTimeout(this.delay);this.delay=setTimeout(refresh,380);
    }
   }
  };
 }
 root.ArenaLab={mount};
})(globalThis);
