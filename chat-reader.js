// Used by trusted main IPC and the local renderer. No write, navigation, or model capability.
(function(root){
  'use strict';
  async function readChatSnapshot(chats,id){
    if(typeof id!=='string'||!id||id.length>128)throw new Error('Invalid chat ID.');
    const chat=await chats.get(id);
    if(chat?.id!==id)throw new Error('Saved conversation unavailable.');
    // Whitelist fields; do not transfer histories, feedback, files, project notes or permissions.
    return {id,title:typeof chat.title==='string'?chat.title:'Saved chat',entries:(Array.isArray(chat.entries)?chat.entries:[])
      .filter(e=>e&&(e.kind==='user'||e.kind==='assistant')&&typeof e.text==='string')
      .map(e=>({kind:e.kind,text:e.text}))};
  }

  // Keep at most one selected snapshot. A late read cannot re-open a closed reader,
  // overwrite a newer visit (even A -> B -> A), or replace the actual task owner.
  function createVisits({read,begin,show,fail,leave}){
    let current=null;
    return {
      get id(){return current?.id??null;},
      async open(id,title){
        if(current?.id===id&&!current.failed)return;
        const visit={id,failed:false};current=visit;
        begin(id,title);
        try{
          const snapshot=await read(id);
          if(current!==visit)return;
          if(snapshot?.id!==id||!Array.isArray(snapshot.entries))throw new Error('Saved conversation unavailable.');
          show(snapshot);
        }catch(error){if(current===visit){visit.failed=true;fail(error);}}
      },
      close(){if(!current)return;current=null;leave();}
    };
  }

  function readerStatus({running,awaitingReply,stopping,questionPending}){
    if(!running)return awaitingReply?{state:'finishing',label:'Finishing task'}:{state:'ended',label:'Task ended'};
    if(stopping)return {state:'stopping',label:'Stop requested'};
    if(questionPending)return {state:'question',label:'Answer needed'};
    return {state:'running',label:'Task running'};
  }

  function controlDisplay({running,stopping,owner,pointer,questionPending,stopError}){
    if(!running)return {state:'idle',label:'',detail:''};
    if(stopping)return {state:'stopping',label:'Stop requested',detail:'Waiting for the task to stop.'};
    if(pointer)return {state:'controlling',label:'Aster is controlling this page',detail:[stopError,pointer.action,pointer.site,'Task: '+owner].filter(Boolean).join(' · ')};
    return {state:'working',label:'Aster is working in '+owner,detail:stopError||(questionPending?'Waiting for your answer.':'Page control is reported here.')};
  }

  // Page long transcripts rather than synchronously constructing a long chat's whole DOM
  // while the human may need Stop. Render literally: no markup, images or clickable links.
  const PAGE_SIZE=12;
  function drawPage(host,entries,page){
    const pages=Math.max(1,Math.ceil(entries.length/PAGE_SIZE));
    const index=Math.max(0,Math.min(pages-1,Number.isInteger(page)?page:pages-1));
    const start=index*PAGE_SIZE,end=Math.min(entries.length,start+PAGE_SIZE),doc=host.ownerDocument;
    const fragment=doc.createDocumentFragment();
    if(!entries.length){const p=doc.createElement('p');p.className='reader-placeholder';p.textContent='No saved messages in this chat yet.';fragment.append(p);}
    for(const entry of entries.slice(start,end)){
      const item=doc.createElement('article'),by=doc.createElement('strong'),text=doc.createElement('p');
      item.className=entry.kind==='user'?'reader-entry reader-user':'reader-entry';
      by.textContent=entry.kind==='user'?'You':'Aster';text.textContent=entry.text;
      item.append(by,text);fragment.append(item);
    }
    host.replaceChildren(fragment);
    return {page:index,pages,start,end};
  }

  const api={readChatSnapshot,createVisits,readerStatus,controlDisplay,drawPage};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ChatReader=api;
})(globalThis);
