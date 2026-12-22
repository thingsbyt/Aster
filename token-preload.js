'use strict';
const {ipcRenderer}=require('electron');
ipcRenderer.once('private-token-target',(_event,{destination,policy,local})=>{
  const el=id=>document.getElementById(id),field=el('token');
  el('destination').textContent=destination;
  el('policy').textContent=policy;
  el('detail').textContent=local?'This local program receives the token in its environment and can copy it. Use only a program you trust.':'This service receives the token directly from Aster. Verify the entire address. Use a short-lived, narrowly scoped token.';
  field.disabled=false;field.focus();
  let sent=false;
  const valid=()=>field.value.trim().length>=8&&field.value.length<=8192;
  const submit=save=>{
    if(sent||(save&&!valid()))return;
    sent=true;
    const value=save?field.value:null;
    field.value='';field.disabled=true;
    ipcRenderer.send('private-token-submit',value);
  };
  field.addEventListener('input',()=>{el('save').disabled=!valid();});
  el('save').onclick=()=>submit(true);
  el('cancel').onclick=()=>submit(false);
  document.addEventListener('keydown',e=>{if(e.key==='Escape')submit(false);});
  window.addEventListener('pagehide',()=>{field.value='';});
});
