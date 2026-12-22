'use strict';
window.createAsterGuide=function(root,{openPage,close,status,copyText}={}){
  const book=window.AsterHandbook;
  const dom=(tag,cls,txt)=>{
    const n=document.createElement(tag);if(cls)n.className=cls;
    if(txt!=null)n.textContent=txt;return n;
  };
  const button=(cls,text,doIt)=>{
    const b=dom('button',cls,text);b.type='button';b.onclick=doIt;return b;
  };
  const label=(n,t)=>{n.setAttribute('aria-label',t);return n;};
  const header=dom('div','ag-top'),brand=dom('div','ag-identity');
  const icon=dom('div','ag-mark','✳');icon.setAttribute('aria-hidden','true');
  brand.append(icon,dom('span','','Aster guide'));
  const searchBox=dom('div','ag-search'),input=label(dom('input'),'Search the Aster guide');
  input.id='guide-search';input.type='search';input.maxLength=240;input.placeholder='Search features or ask a question';input.autocomplete='off';input.spellcheck=false;
  const clear=label(button('ag-clear','×',()=>{resetFilter();input.focus();}),'Clear search');
  searchBox.append(input,clear);header.append(brand,searchBox);
  if(close)header.append(label(button('ag-close','×',close),'Close guide'));
  else header.append(dom('span','ag-build','OFFLINE / '+book.version));
  const layout=dom('div','ag-layout'),list=label(dom('nav','ag-index'),'Topics'),article=dom('article','ag-article');
  article.setAttribute('aria-label','Guide article');article.tabIndex=0;
  layout.append(list,article);
  const footer=dom('div','ag-foot');
  const live=dom('span','ag-live');live.setAttribute('role','status');
  footer.append(live,dom('span','ag-hint',close?'F1 for help on a control   ·   Esc to close':'Offline edition   /   No connection required'));
  root.replaceChildren(header,layout,footer);
  let current='start',state=null,results=[],cursor=0,epoch=0;
  const hints={
    start:s=>s.selected?'Model selected'+(s.port?' on port '+s.port:'')+'. '+(s.chatOnly?'Turn off Conversation only to try the worksheet.':'Try the calculation below to check tool use.'):'No model selected. You can read this guide before you connect.',
    models:s=>s.selected?'Profile selected'+(s.port?' on port '+s.port:'')+'. '+(s.chatOnly?'Conversation only is on.':'Tools are enabled in this profile.'):'Start your server first, then choose a profile here.',
    tools:s=>!s.selected?'Choose a profile in Models first.':s.chatOnly?'Conversation only is on. Tool calls are disabled.':'Your model profile allows tool calls. Check the specific action below.',
    connection:s=>s.selected?'A profile is selected. A short answer is the best check that the server can respond.':'No model selected yet.',
    adapters:s=>!s.selected?'Select a model first.':s.bindings?s.bindings+' saved skill routes on this model.':'No routes saved on this profile. Server defaults apply.',
    lab:s=>s.harness==='legacy'?'Switch to Unit in Settings for strategy trials.':s.chatOnly?'Conversation only excludes live strategy trials.':'Trial setting / '+(({off:'Original only',freeze:'Freeze winners',adaptive:'Adaptive'})[s.lab]||'Unknown'),
    privacy:s=>'Tracker blocking '+(s.tracking?'on':'off')+'  ·  Cookie isolation '+(s.cookies?'on':'off')+'  ·  '+(s.domains?s.domains.toLocaleString('en-US')+' extra domains':s.extra?'Extended list enabled, no cached domains':'Built-in rules only'),
    defender:s=>s.quarantined?'Defender is quarantined. Review the Observatory before changing modes.':'Stage '+s.stage+' / '+s.defender+(s.ready&&s.graduate&&s.lab==='adaptive'?' / Calibrated for the next eligible verified task.':''),
    director:s=>'Stage '+s.stage+' / '+(s.stage<4?'Live Director comparisons begin at stage 4.':s.lab==='adaptive'?'Eligible for live comparisons.':'Use Adaptive for live comparisons.')
  };
  const mark=()=>{
    const buttons=list.querySelectorAll('button[data-article]');
    buttons.forEach((b,i)=>{
      const same=b.dataset.article===current;
      if(same)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
      b.classList.toggle('ag-choice',document.activeElement===input&&!!input.value&&i===cursor);
    });
  };
  function show(id,{move=false,scroll=false}={}){
    const page=book.byId[id];if(!page)return;
    current=id;article.replaceChildren();
    cursor=Math.max(0,results.findIndex(t=>t.id===id));
    const head=dom('div','ag-article-head'),route=dom('div','ag-path',page.path);
    head.append(dom('span','ag-eyebrow',page.group),route);
    const title=dom('h2','ag-title',page.title);title.tabIndex=-1;
    article.append(head,title,dom('p','ag-intro',page.intro));
    if(state&&hints[id]){
      const note=dom('div','ag-state');note.append(dom('span','ag-status-dot'),dom('span','',hints[id](state)));
      article.append(note);
    }
    const steps=dom('ol','ag-steps');
    page.steps.forEach((t,i)=>{
      const item=dom('li');const number=dom('span','ag-number',String(i+1));
      number.setAttribute('aria-hidden','true');item.append(number,dom('span','',t));steps.append(item);
    });
    article.append(steps);
    const tip=dom('aside','ag-recovery');
    tip.append(dom('strong','',id==='start'?'Anytime you need help':'Good to know'),dom('p','',page.recovery));
    article.append(tip);
    const actions=dom('div','ag-actions');
    if(page.hub&&openPage){
      const name={models:'Models',privacy:'Privacy',lab:'Strategy lab',defender:'Defender',bench:'Benchmark',adapters:'Adapters',cartridges:'Cartridges'}[page.hub];
      actions.append(button('ag-go','Open '+name+' ↗',()=>openPage(page.hub)));
    }
    if(page.example){
      const copy=button('ag-copy','Copy example prompt',async()=>{
        try{
          if(copyText)await copyText(page.example);else await navigator.clipboard.writeText(page.example);
          copy.textContent='Copied. Paste into chat to try it.';
        }catch{
          const field=label(dom('textarea','ag-example'),'Example prompt');
          field.value=page.example;field.readOnly=true;field.rows=4;
          actions.after(field);copy.remove();field.focus();field.select();
        }
      });
      copy.setAttribute('aria-live','polite');
      copy.title=page.example;
      actions.append(copy);
    }
    const next=book.byId[page.next];
    actions.append(button('ag-next',next.title+' →',()=>choose(next.id,true)));
    article.append(actions);article.scrollTop=0;
    if(!close&&!input.value.trim()&&location.hash!=='#'+id)location.hash=id;
    mark();
    if(scroll){if(current===results[0]?.id){list.scrollTop=0;list.scrollLeft=0;}else list.querySelector('[aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'});}
    if(move){title.focus({preventScroll:true});article.scrollTop=0;}
  }
  function choose(id,move=false){
    input.value='';renderIndex();show(id,{move,scroll:true});
  }
  function resetFilter(){
    input.value='';renderIndex();show(current,{scroll:true});
  }
  function renderIndex(){
    list.replaceChildren();cursor=0;
    const q=input.value.trim();
    clear.hidden=!q;results=book.search(q);
    live.textContent=q?results.length+' matching topic'+(results.length===1?'':'s'):book.sections.length+' topics  /  '+(close?'On this computer':'Aster '+book.version);
    let group='';
    if(q)list.append(dom('div','ag-group','Search results'));
    if(!results.length){
      list.append(dom('p','ag-no-match','No matching topics. Try “model”, “sites” or “export”.'),button('ag-topic','Show all topics',resetFilter));
    }
    results.forEach(page=>{
      if(!q&&group!==page.group){group=page.group;list.append(dom('div','ag-group',group));}
      const b=button('ag-topic',page.title,()=>choose(page.id,true));
      b.dataset.article=page.id;list.append(b);
    });
    mark();
  }
  input.oninput=()=>{
    renderIndex();
    if(input.value.trim()&&results.length)show(results[0].id);
    if(!results.length){
      article.replaceChildren(dom('div','ag-eyebrow','Search tips'),dom('h2','ag-title','Try another term'),dom('p','ag-intro','Search for a button name, a task or a problem. For example, try “cannot connect” or “save a file”.'));
      for(const id of ['connection','sites','steer','export'])article.append(button('ag-topic',book.byId[id].title,()=>choose(id,true)));
    }else if(!input.value.trim())show(current);
    if(input.value.trim())list.scrollTop=0;
    else list.querySelector('[aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  };
  input.onfocus=mark;input.onblur=()=>{for(const b of list.querySelectorAll('.ag-choice'))b.classList.remove('ag-choice');};
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'){
      e.preventDefault();e.stopImmediatePropagation();
      if(input.value){resetFilter();input.focus();}else if(close)close();
    }
    if(e.target!==input||e.isComposing||!results.length)return;
    if(e.key==='Enter'){e.preventDefault();choose(results[cursor]?.id||current,true);}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();cursor=Math.min(results.length-1,Math.max(0,cursor+(e.key==='ArrowDown'?1:-1)));
      show(results[cursor].id,{scroll:true});
    }
  });
  function launch(id='start',query=''){
    const rev=++epoch;
    state=null;current=Object.hasOwn(book.byId,id)?id:'start';
    input.value=query.slice(0,240);renderIndex();
    if(query)input.oninput();else show(current,{scroll:true});
    if(close){input.focus({preventScroll:true});if(query)input.select();}
    if(status)Promise.resolve().then(status).then(s=>{
      if(rev!==epoch||!s||typeof s.selected!=='boolean')return;
      state=s;
      if(results.length&&!article.contains(document.activeElement)){
        const y=article.scrollTop;show(current);article.scrollTop=y;
      }
    }).catch(()=>{});
  }
  if(!close)window.addEventListener('hashchange',()=>{
    const id=location.hash.slice(1);
    if(id!==current&&Object.hasOwn(book.byId,id))choose(id);
  });
  return {launch};
};
