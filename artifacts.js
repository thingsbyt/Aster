let items=[],selected=null;const list=document.getElementById('list'),detail=document.getElementById('detail');
function render(){list.replaceChildren();if(!items.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='No sources or saved files recorded in this chat yet.';list.append(empty);}for(const item of items.slice().reverse()){const button=document.createElement('button');button.className='item'+(item.id===selected?' selected':'');const title=document.createElement('strong');title.textContent=item.title;const kind=document.createElement('small');kind.textContent=item.kind==='work'?'◈ Draft status':item.kind==='source'?'↗ Source':item.kind==='sandbox'?'▤ Sandbox file':'▤ Saved file';button.append(title,kind);button.onclick=()=>{selected=item.id;render();};list.append(button);}detail.replaceChildren();const current=items.find(x=>x.id===selected);if(!current){const empty=document.createElement('div');empty.className='empty';empty.textContent='Choose an item to see its details.';detail.append(empty);return;}const title=document.createElement('h2');title.textContent=current.title;if(current.kind==='work'){
  const state=current.work,draft=state.draft;
  const line=text=>{const p=document.createElement('p');p.textContent=text;detail.append(p);};
  detail.append(title);
  const section=document.createElement('section');section.className='versions';
  const heading=document.createElement('h3');heading.textContent='Explore versions';section.append(heading);
  const input=document.createElement('input');input.placeholder='Name this version';input.maxLength=80;input.setAttribute('aria-label','Version name');section.append(input);
  const notice=document.createElement('p');notice.setAttribute('role','status');
  if(state.testedCheckpoint){
    const saved=state.testedCheckpoint;
    const label=document.createElement('p');label.textContent='Last version with a measured interaction · '+saved.name+' · version '+saved.version;section.append(label);
    const exportTested=document.createElement('button');exportTested.textContent='Export tested version…';
    exportTested.onclick=async()=>{try{const result=await window.artifacts.exportCopy('work:tested',saved.version,state.chatId);if(result?.path)notice.textContent='Saved '+result.path;}catch(error){notice.textContent=error.message;}};
    section.append(exportTested);
  }
  const exportDraft=document.createElement('button');exportDraft.textContent='Save a copy of this draft…';
  exportDraft.onclick=async()=>{
    exportDraft.disabled=true;
    try{const result=await window.artifacts.exportCopy(current.id,draft.version,state.chatId);if(result.path)notice.textContent='Saved copy: '+result.path;}
    catch(error){notice.textContent=error.message;}
    finally{exportDraft.disabled=false;}
  };
  detail.append(exportDraft);
  function control(label,operation,getValue,disabled=false){
    const button=document.createElement('button');button.textContent=label;button.disabled=disabled;
    button.onclick=async()=>{button.disabled=true;try{await window.artifacts.experiment({chatId:state.chatId,version:draft.version,operation,value:getValue()});}catch(error){notice.textContent=error.message;button.disabled=false;}};
    section.append(button);
  }
  control('Keep this version','keep',()=>input.value);
  for(const alternative of state.alternatives){
    const row=document.createElement('p');row.textContent=alternative.label+' · '+alternative.bytes+' bytes · '+alternative.checks+' preview observations';section.append(row);
    control(alternative.current?'Current version':'Switch here and keep current','switch',()=>alternative.id,alternative.current);
  }
  section.append(notice);detail.append(section);
  for(const check of draft.previousChecks||[])line('Before restoring · '+check.action.replaceAll('_',' ')+': '+check.result);
  line('Revision '+draft.version+' · '+draft.bytes.toLocaleString()+' bytes');
  line(draft.matchingCopies.length?'Saved copy matches this revision: '+draft.matchingCopies.join(', '):'This revision has no matching copy in the chat workspace.');
  line(state.sourcesOpened+' sources opened · '+state.recordedExcerpts+' recorded excerpts');
  line('Preview observations for this revision: '+draft.observations.length);
  for(const check of draft.observations){const el=document.createElement('details'),label=document.createElement('summary'),result=document.createElement('pre');label.textContent=check.action.replaceAll('_',' ');result.textContent=check.result;el.append(label,result);detail.append(el);}
  if(draft.earlierObservations)line(draft.earlierObservations+' observations belong to earlier revisions.');
  return;
}const kind=document.createElement('p');kind.textContent=current.kind==='source'?'Source opened by an agent':current.kind==='sandbox'?'File saved in this chat’s sandbox':'File saved in your workspace';const location=document.createElement('p');location.textContent=current.value;const description=document.createElement('p');description.textContent=current.detail||'';const button=document.createElement('button');button.textContent=current.kind==='source'?'Open in Aster ↗':current.kind==='sandbox'?(/\.html?$/i.test(current.value)?'Open preview ↗':'View text'):'Show in folder ↗';const error=document.createElement('p');error.id='error';button.onclick=async()=>{error.textContent='';try{const result=await window.artifacts.open(current.id);if(result?.text!==undefined){let output=document.getElementById('file-content');if(!output){output=document.createElement('pre');output.id='file-content';detail.append(output);}output.textContent=result.text;}}catch(e){error.textContent=e.message||String(e);}};detail.append(title,kind,location,description);if(current.kind==='source'&&current.evidence?.length){const heading=document.createElement('strong');heading.textContent='Saved evidence';detail.append(heading);for(const item of current.evidence){const metaParts=[item.ref?`[${item.ref}]`:'',item.projectName||'',item.capturedBy==='user'?'User clip':'',item.section?`Section: ${item.section}`:'',Number.isInteger(item.offset)?`Offset: ${item.offset}`:''].filter(Boolean);if(metaParts.length){const section=document.createElement('p');section.textContent=metaParts.join(' · ');detail.append(section);}const quote=document.createElement('blockquote');quote.textContent=item.excerpt;const note=document.createElement('p');note.textContent=item.note?`Why collected: ${item.note}`:'Saved verbatim excerpt';detail.append(quote,note);}const hint=document.createElement('p');hint.textContent='Excerpts and notes are recorded evidence; they do not automatically prove a claim.';detail.append(hint);}detail.append(button);if(current.kind==='source'){const copy=document.createElement('button');copy.className='copy-source';copy.textContent='Copy source link';copy.onclick=async()=>{error.textContent='';try{await window.artifacts.copySource(current.id);copy.textContent='Copied';setTimeout(()=>copy.textContent='Copy source link',1500);}catch(e){error.textContent=e.message||String(e);}};detail.append(copy);}if(current.kind==='sandbox'){const exportButton=document.createElement('button');exportButton.className='export-copy';exportButton.textContent='Save copy & show folder ↗';exportButton.onclick=async()=>{error.textContent='';exportButton.disabled=true;try{const result=await window.artifacts.exportCopy(current.id);if(result?.path)error.textContent=`Saved copy: ${result.path}`;}catch(e){error.textContent=e.message||String(e);}finally{exportButton.disabled=false;}};detail.append(exportButton);}detail.append(error);}
window.artifacts.onTheme?.(theme=>{document.documentElement.dataset.theme=theme==='light'?'light':'dark';});
window.artifacts.onUpdate(next=>{items=Array.isArray(next)?next:[];if(!items.some(x=>x.id===selected))selected=null;render();});render();
