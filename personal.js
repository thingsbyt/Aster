'use strict';
(()=>{
 const api=window.fieldwork,by=id=>document.getElementById(id);
 const el=(tag,cls='',label='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=label;return n;};
 const btn=(label,action,cls='')=>{const b=el('button',cls,label);b.type='button';b.onclick=action;return b;};
 function shell(label,cls){
  const panel=el('section','personal-panel '+cls),head=el('header','personal-head');
  const title=el('h2','',label),close=btn('Close',closeSitesModal,'personal-close');
  head.append(title,close);panel.append(head);
  openSitesModal(panel,label);
  return {panel,head,close};
 }
 window.openReadingRoom=async()=>{
  const {panel,head,close}=shell('Feeds','reading-room');
  const loading=el('p','personal-note','Opening your library...');panel.append(loading);
  let state;
  try{state=await api.feedList();}catch{loading.textContent='Your saved feed list could not be opened.';return;}
  if(!panel.isConnected)return;
  loading.remove();
  const index=new Map(state.catalog.map(f=>[f.id,f]));
  const search=el('input','feed-search');search.type='search';search.placeholder='Search feeds or headlines';search.setAttribute('aria-label',search.placeholder);
  const update=btn('Refresh all',refreshAll,'personal-action');
  head.insertBefore(search,close);head.insertBefore(update,close);
  const body=el('div','feed-body'),side=el('nav','feed-nav'),page=el('div','feed-page');
  const summary=el('div','feed-summary'),listing=el('div','feed-list'),notice=el('div','personal-note');notice.setAttribute('role','status');
  side.setAttribute('aria-label','Feed sections');listing.tabIndex=0;
  body.append(side,page);page.append(summary,listing);
  panel.append(body,notice);
  const info='Add fetches the public feed. Refresh when you want updates. Opening a story uses your site permissions.';
  notice.textContent=info;
  let tab=state.following.length?'Latest':'Explore',filter='',busy=false;
  const pending=new Set(),errors=new Map();
  const following=id=>state.following.find(r=>r.id===id);
  function nav(label,n){
   const b=btn(label,()=>{tab=label;search.value=filter='';listing.scrollTop=0;render();},'feed-tab');
   b.append(el('small','',String(n)));b.setAttribute('aria-pressed',String(tab===label));return b;
  }
  function render(){
   const scroll=listing.scrollTop;
   const has=text=>!filter||text.toLowerCase().includes(filter);
   side.replaceChildren(nav('Latest',state.following.reduce((n,r)=>n+r.items.length,0)),nav('Following',state.following.length),el('div','feed-sub','DISCOVER'),nav('Explore',index.size));
   for(const g of new Set(state.catalog.map(f=>f.group)))side.append(nav(g,state.catalog.filter(f=>f.group===g).length));
   update.disabled=busy||!!pending.size||!state.following.length;
   update.textContent=busy?'Refreshing...':'Refresh all';
   listing.replaceChildren();summary.replaceChildren(el('h3','',tab));
   listing.classList.toggle('stories',tab==='Latest');
   if(tab==='Latest'){
    const all=state.following.flatMap(r=>r.items.map(row=>({...row,feed:index.get(r.id)}))).sort((a,b)=>b.time-a.time);
    const issue=state.following.filter(r=>r.error||errors.has(r.id)).length;
    if(issue)summary.append(btn(issue+' feeds need attention',()=>{tab='Following';render();},'feed-link'));
    const seen=new Set();
    for(const row of all){
     if(!has(row.title+' '+row.feed.name)||seen.has(row.url))continue;
     seen.add(row.url);
     const story=btn('',()=>{
      if(typeof taskRunning!=='undefined'&&taskRunning){notice.textContent='Wait until the task finishes to open a story.';return;}
      closeSitesModal();by('url').value=row.url;by('urlform').requestSubmit();
     },'feed-story');
     const date=row.time?new Date(row.time).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
     story.append(el('small','',row.feed.name+'   /   '+new URL(row.url).hostname+(date?'   /   '+date:'')),el('strong','',row.title));
     story.title=row.url;listing.append(story);
    }
   }else{
    for(const feed of state.catalog){
     const sub=following(feed.id),loading=pending.has(feed.id);
     if(tab==='Following'?!sub:tab!=='Explore'&&feed.group!==tab)continue;
     if(!has([feed.name,feed.about,feed.group,feed.url].join(' ')))continue;
     const card=el('section','feed-card'),meta=el('div','feed-id'),text=el('div','feed-text');
     const mark=el('span','feed-mark',feed.name.replace(/[^a-zA-Z0-9]/g,'').slice(0,2).toUpperCase());
     text.append(el('strong','',feed.name),el('small','',new URL(feed.url).hostname));meta.append(mark,text);
     const actions=el('div','feed-actions');
     const follow=btn(sub?'Remove':'+ Add',()=>toggle(feed.id,!sub),sub?'feed-remove':'personal-action');
     follow.setAttribute('aria-label',(sub?'Remove ':'Add ')+feed.name);follow.disabled=loading||busy;follow.title=feed.url;
     if(sub){
      const refresh=btn(loading?'Updating...':'Refresh',()=>refresh(feed.id),'feed-link');
      refresh.disabled=loading||busy;actions.append(refresh);
     }else actions.append(el('small','',feed.group));
     actions.append(follow);
     const status=errors.get(feed.id)||sub?.error;
     card.append(meta,el('p','',feed.about));
     if(status)card.append(el('small','feed-error',status+(sub?.time?' Showing previous stories.':'')));
     else if(sub&&!loading)card.append(el('small','',sub.time?sub.items.length+' stories / '+new Date(sub.time).toLocaleTimeString():'Refresh to load stories.'));
     card.append(actions);listing.append(card);
    }
   }
   if(!listing.childElementCount){
    const empty=el('section','feed-empty');
    empty.append(el('h3','',filter?'No matches':state.following.length?'No headlines loaded':'Choose your first feed'),
      el('p','',filter?'Try a shorter search.':state.following.length?'Use Refresh all to check your publishers.':'Pick any topic and add a publisher with one click.'));
    if(!filter&&!state.following.length)empty.append(btn('Explore feeds',()=>{tab='Explore';render();},'personal-action'));
    listing.append(empty);
   }
   listing.scrollTop=scroll;
  }
  async function toggle(id,on){
   if(pending.has(id)||busy)return;
   pending.add(id);render();
   try{state=await api.followFeed(id,on);errors.delete(id);}
   catch{notice.textContent='Could not save the changes to this feed.';pending.delete(id);render();return;}
   pending.delete(id);
   notice.textContent=index.get(id).name+(on?' added. See Latest for headlines.':' removed.');
   if(on)await refresh(id);else render();
  }
  async function refresh(id){
   if(pending.has(id))return;
   pending.add(id);errors.delete(id);render();
   try{state=await api.readFeed(id);}
   catch{errors.set(id,'Refresh unavailable. Check site permissions.');}
   finally{pending.delete(id);if(panel.isConnected)render();}
  }
  async function refreshAll(){
   if(busy||pending.size)return;
   busy=true;
   const todo=state.following.map(f=>f.id);
   async function worker(){while(todo.length&&panel.isConnected)await refresh(todo.shift());}
   try{await Promise.all([worker(),worker(),worker()]);}
   finally{busy=false;if(panel.isConnected){notice.textContent='Refresh complete. Check Following for individual results.';render();}}
  }
  search.oninput=()=>{filter=search.value.trim().toLowerCase();listing.scrollTop=0;render();};
  render();search.focus();
 };
})();
