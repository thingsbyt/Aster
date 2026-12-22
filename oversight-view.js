'use strict';
window.asterOversight=(()=>{
 const labels={build:'Build',writing:'Writing',research:'Research',code:'Code',scene:'Blender',prompt:'Prompt',general:'Task'};
 const states={seen:'Observed',pending:'Pending',missing:'Open',review:'Review'};
 const create=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls;if(text)n.textContent=text;return n;};
 let panel,header,body,last;
 function clear(){panel?.remove();panel=null;last=null;}
 function stageDone(){if(last&&['working','correcting'].includes(last.stage))clear();}
 function update(value,id,restored=false){
  if(!value||value.chatId&&value.chatId!==id||!Array.isArray(value.lines))return;
  const lines=value.lines.filter(r=>r&&Object.hasOwn(states,r.state)&&typeof r.name==='string').slice(0,64);
  if(!lines.length){clear();return;}
  const messages=document.getElementById('messages');
  if(!messages)return;
  const follow=nearBottom();
  if(!panel?.isConnected){
   panel=create('details','oversight');
   header=create('summary','oversight-head');
   header.title='Expand the checks for this task. Observed means a specific feature or action was detected.';
   body=create('div','oversight-body');
   panel.append(header,body);
  }
  last=value;window.desk?.review(value,restored);
  const pending=lines.filter(x=>x.state==='pending').length,open=lines.filter(x=>x.state==='missing').length,observed=lines.filter(x=>x.state==='seen').length;
  const state=value.stage;
  const busy=state==='working'||state==='correcting';
  const status=state==='failed'?'Failed':state==='correcting'?'Correcting':busy?(pending?'Checking '+pending:'Working'):state==='incomplete'||open?'Needs review':state==='completed'?(observed+' observed'):'Paused';
  const kind=Object.hasOwn(labels,value.kind)?labels[value.kind]:'Task';
  panel.dataset.state=state==='incomplete'||open?'missing':busy?'working':'settled';
  const icon=create('span','oversight-orbits');icon.setAttribute('aria-hidden','true');
  icon.append(create('i',''),create('i',''));
  header.replaceChildren(icon,create('span','oversight-who',busy?'Director + Defender':'Defender'),create('span','oversight-kind',kind),create('span','oversight-status',status));
  const swarm=value.experiment?.workers?.length;
  if(swarm&&busy&&!restored){
   if(!panel.dataset.shownSwarm){panel.open=true;panel.dataset.shownSwarm='1';}
   header.querySelector('.oversight-kind').textContent='Swarm / '+Math.min(3,swarm);
  }
  body.replaceChildren();
  // One inline disclosure. Only create nodes for real recorded stages.
  const trace=Array.isArray(value.trace)?value.trace.filter(t=>typeof t?.label==='string'&&Object.hasOwn(states,t.state)).slice(-16):[];
  if(trace.length){
   const route=create('div','oversight-route'),readout=create('div','oversight-readout');
   readout.setAttribute('aria-live','polite');
   const steps=[];
   const select=i=>{
    steps.forEach((b,k)=>b.setAttribute('aria-pressed',String(k===i)));
    const p=trace[i];
    readout.textContent=String(p.detail||p.label+(p.state==='pending'?' in progress':' reached')).slice(0,220);
   };
   trace.forEach((step,i)=>{
    const btn=create('button','oversight-node');btn.type='button';btn.dataset.phase=step.state;
    btn.append(create('i',''),create('span','',step.label.slice(0,26)));
    btn.title='Inspect step '+(i+1)+' of '+trace.length;
    btn.onclick=()=>select(i);steps.push(btn);route.append(btn);
   });
   select(steps.length-1);body.append(route,readout);
  }
  const study=value.experiment;
  if(study&&Object.hasOwn(states,study.state)&&typeof study.status==='string'){
   const cells=Array.isArray(study.workers)?study.workers.slice(0,3):[];
   const nest=create('section','oversight-forks');
   nest.dataset.result=study.state;
   const lead=create('div','fork-lead');
   lead.append(create('b','',study.status.slice(0,48)),create('span','',cells.length?cells.length+' specialists':'Learning'));
   const caption=create('div','fork-caption',String(study.detail||'').slice(0,195));
   nest.append(lead);
   if(study.reason){
    const reason=create('div','fork-why',String(study.reason).slice(0,180));
    nest.append(reason);
   }
   caption.setAttribute('aria-live','polite');
   nest.append(caption);
   if(cells.length){
    const row=create('div','fork-roles'),note=create('div','fork-note');
    note.hidden=true;
    const active=body.dataset.studyChoice;
    const show=(cell,button)=>{
     const key=cell.id+'-'+cell.name;
     body.dataset.studyChoice=key;
     for(const other of row.children)other.setAttribute('aria-pressed',String(other===button));
     note.textContent=String(cell.detail||'').slice(0,163)+'  /  '+String(cell.id).slice(0,19);
     note.hidden=false;
    };
    let saved;
    for(const cell of cells){
     const button=create('button','fork-role');
     button.type='button';button.title=String(cell.detail||'').slice(0,163);
     button.setAttribute('aria-pressed','false');
     button.append(create('i',''),document.createTextNode(String(cell.name).slice(0,19)));
     button.setAttribute('aria-label',String(cell.name).slice(0,19));
     button.onclick=()=>show(cell,button);
     row.append(button);
     if(active===cell.id+'-'+cell.name)saved=()=>show(cell,button);
    }
    saved?.();nest.append(row,note);
   }
   body.append(nest);
  }
  const result={improved:'The recheck cleared earlier gaps.',unchanged:'The recheck found no measured improvement.',regressed:kind==='Blender'?'The revision got worse. Kept the earlier export.':'The recheck detected a new gap.'};
  if(Object.hasOwn(result,value.outcome))body.append(create('div','oversight-result',result[value.outcome]));
  const list=create('div','oversight-list');
  if(lines.length>3&&observed<lines.length&&observed){
   const filters=create('div','oversight-filters');
   const all=create('button','', 'All '+lines.length),openOnly=create('button','', 'Needs attention '+(lines.length-observed));
   all.type=openOnly.type='button';
   const change=v=>{
    list.classList.toggle('oversight-open-only',v);
    all.setAttribute('aria-pressed',String(!v));openOnly.setAttribute('aria-pressed',String(v));
   };
   all.onclick=()=>change(false);openOnly.onclick=()=>change(true);filters.append(all,openOnly);body.append(filters);change(!busy);
  }
  for(const r of lines){
   const info=typeof r.detail==='string'&&r.detail;
   const row=create(info?'details':'div','oversight-entry');
   row.dataset.state=r.state;
   const line=create(info?'summary':'div','oversight-line');
   line.dataset.state=r.state;
   line.append(create('span','',r.name.slice(0,120)),create('small','',states[r.state]));
   row.append(line);
   if(info)row.append(create('div','oversight-explain',info.slice(0,270)));
   list.append(row);
  }
  body.append(list);
  body.append(create('p','oversight-tip','Director tracks the request. Defender checks the evidence. A detected word or action alone cannot establish accuracy.'));
  if(restored){
   const answer=messages.querySelector('.message.assistant:last-child');
   if(answer)messages.insertBefore(panel,answer);else messages.append(panel);
  }else messages.append(panel);
  if(!restored)followIfNeeded(follow);
 }
 return {update,clear,stageDone};
})();

