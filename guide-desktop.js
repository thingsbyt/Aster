'use strict';
(()=>{
 const el=id=>document.getElementById(id);
 const dialog=el('guide-dialog'),hub=el('aster-dialog'),api=window.fieldwork;
 const {map,tabs}=window.AsterHints;
 const book=window.AsterHandbook;
 let focusBefore,opening=false,pointer=null,current=null,timer=null,oldTitle=null,oldDescription=null;
 const tip=el('guide-tooltip'),copy=tip.querySelector('span');
 const activeHub=()=>tabs[hub.querySelector('.hub-tabs [aria-pressed=true]')?.dataset.hub]||'start';
 function hint(e){
   if(!e||!(e instanceof Element)||dialog.open)return;
   const control=e.closest('button,select,input,textarea,[role="button"],#connection-label');
   if(!control)return;
   const spec=Object.hasOwn(map,control.id)?map[control.id]:null;
   if(spec)return {control,...spec};
   const key=tabs[control.dataset.hub];
   if(key&&book.byId[key])return {control,topic:key,copy:book.byId[key].intro};
   if(control.id==='hub-guide')return {control,topic:activeHub(),copy:'Read instructions for this tab. You can return without losing any changes.'};
 }
 function hide(){
   clearTimeout(timer);
   if(tip.matches(':popover-open'))tip.hidePopover();
   if(current){
     if(oldTitle&&!current.hasAttribute('title'))current.title=oldTitle;
     if(current.getAttribute('aria-describedby')===tip.id){
       if(oldDescription)current.setAttribute('aria-describedby',oldDescription);else current.removeAttribute('aria-describedby');
     }
   }
   current=null;oldTitle=null;oldDescription=null;
 }
 function schedule(info,delay){
   if(!info){hide();return;}
   if(info.control===current)return;
   hide();current=info.control;oldTitle=current.getAttribute('title');
   if(oldTitle)current.removeAttribute('title');
   timer=setTimeout(()=>{
     if(!current?.isConnected||dialog.open||!current.getClientRects().length){hide();return;}
     copy.textContent=info.copy;
     oldDescription=current.getAttribute('aria-describedby');
     current.setAttribute('aria-describedby',tip.id);
     const r=current.getBoundingClientRect();
     tip.showPopover();
     const pad=10,w=tip.offsetWidth,h=tip.offsetHeight;
     // Native WebContentsView sits above the renderer. Keep hints inside the chat area there.
     const edge=!hub.open&&el('sites-modal').hidden&&r.right<=el('assistant-resize').getBoundingClientRect().right?
       el('assistant-resize').getBoundingClientRect().right:innerWidth;
     tip.style.left=Math.max(pad,Math.min(edge-w-pad,r.left+r.width/2-w/2))+'px';
     tip.style.top=Math.max(pad,r.bottom+h+pad*2<innerHeight?r.bottom+8:r.top-h-8)+'px';
   },delay);
 }
 function close(){if(dialog.open)dialog.close();}
 const reader=window.createAsterGuide(dialog,{
    close,status:()=>api.guideStatus(),copyText:t=>api.copy(t),
    openPage(key){
      close();
      if(!el('sites-modal').hidden||!el('visual-lightbox').hidden)return;
      const button=hub.querySelector('.hub-tabs [data-hub="'+key+'"]');
      if(!button||(hub.open&&button.getAttribute('aria-pressed')==='true'))return;
      button.click();
    }
 });
 async function show(id='start',query=''){
    if(opening||el('hab-dialog')?.open)return;
    if(dialog.open){reader.launch(id,query);return;}
    opening=true;hide();pointer=null;focusBefore=document.activeElement;
    try{
      await api.setOverlayOpen(true);
      dialog.showModal();
      dialog.classList.toggle('ag-over-panel',!el('sites-modal').hidden||!el('visual-lightbox').hidden);
      reader.launch(id,query);
    }catch(err){
      if(dialog.open)close();
      else api.setOverlayOpen(hub.open||!el('sites-modal').hidden||!el('visual-lightbox').hidden).catch(()=>{});
      console.error('Guide failed to open',err);
    }finally{opening=false;}
 }
 dialog.addEventListener('close',()=>{
    if(dialog.open||hub.hasAttribute('data-opening'))return;
    api.setOverlayOpen(hub.open||!el('sites-modal').hidden||!el('visual-lightbox').hidden).catch(()=>{});
    if(!hub.open||hub.contains(focusBefore))focusBefore?.focus?.({preventScroll:true});
 });
 dialog.addEventListener('click',e=>{
   if(e.target!==dialog)return;
   const r=dialog.getBoundingClientRect();
   if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();
 });
 window.addEventListener('keydown',e=>{
   if(el('hab-dialog')?.open){
     if(e.key==='F1'||(e.ctrlKey||e.metaKey)&&e.shiftKey&&['m','l'].includes(e.key.toLowerCase())){e.preventDefault();e.stopImmediatePropagation();}
     return;
   }
   if(dialog.open){
     if(e.key==='Escape'||e.key==='F1'||((e.metaKey||e.ctrlKey)&&e.shiftKey&&['m','l'].includes(e.key.toLowerCase()))){
       e.preventDefault();e.stopImmediatePropagation();
       if(e.key==='Escape'){
         const input=el('guide-search');
         if(input.value){input.value='';input.dispatchEvent(new Event('input'));input.focus();}
         else close();
       }else el('guide-search').focus();
     }
     return;
   }
   if(e.key==='F1'&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
     e.preventDefault();e.stopImmediatePropagation();
     const focused=hint(document.activeElement);
     const section=hint(current)?.topic||focused?.topic||hint(pointer)?.topic||
       (hub.open?activeHub():!el('sites-modal').hidden?'sites':'start');
     show(section);return;
   }
   if(e.key==='Escape'&&tip.matches(':popover-open')){
     e.preventDefault();e.stopImmediatePropagation();hide();
   }
 },true);
 document.addEventListener('pointerover',e=>{
   if(e.pointerType==='touch')return;
   pointer=e.target;schedule(hint(pointer),530);
 },true);
 document.addEventListener('pointerout',e=>{
   if(!current?.contains(e.relatedTarget)){pointer=null;hide();}
 },true);
 document.addEventListener('focusin',e=>{if(e.target.matches(':focus-visible'))schedule(hint(e.target),400);},true);
 document.addEventListener('focusout',hide,true);
 document.addEventListener('pointerdown',hide,true);
 document.addEventListener('scroll',hide,true);
 window.addEventListener('blur',hide);
 window.addEventListener('resize',hide);
 el('aster-guide').onclick=()=>show();
 el('hub-guide').onclick=()=>show(activeHub());
 document.addEventListener('click',e=>{
   if(e.target.closest('#messages .welcome .welcome-guide'))show();
 });
 window.addEventListener('open-aster-guide',e=>show('start',String(e.detail||'')));
 window.addEventListener('aster-help-for-error',()=>show(activeHub()==='models'?'connection':activeHub()));
})();
