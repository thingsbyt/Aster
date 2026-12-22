'use strict';
const {ipcRenderer}=require('electron');

window.addEventListener('DOMContentLoaded',()=>{
 const $=id=>document.getElementById(id);
 const names={password:'Password',ssn:'Social Security number',card:'Card number'};
 const tips={password:'Use at least four characters. Keep the value out of the label.',
  ssn:'Enter 9 digits. Spaces and hyphens are optional.',
  card:'Enter 12 to 19 digits. Leave out the expiration date and security code.'};
 const value=$('value'),kind=$('kind'),label=$('label'),note=$('note');
 const send=(op,data)=>ipcRenderer.send('private-entry-action',op,data);
 const trusted=e=>e.isTrusted&&document.hasFocus();
 let seq=0,visible=null,timer,armed;
 function hide(){
  seq++;clearTimeout(timer);
  if(visible){
   visible.output.textContent='';visible.output.hidden=true;
   visible.button.textContent='Show';visible=null;
  }
  if(armed){armed.textContent='Forget';armed=null}
 }
 function clear(){
  hide();value.value='';label.value='';
 }
 function make(tag,text){
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  return node;
 }
 function addEntry({id,label,kind}){
  const row=make('div'),name=make('div',label),button=make('button','Show');
  const forget=make('button','Forget'),output=make('output');
  output.hidden=true;output.setAttribute('aria-live','off');
  row.className='item';name.className='name';name.append(make('small',names[kind]));
  button.onclick=e=>{
   if(!trusted(e))return;
   const closing=visible?.button===button;
   hide();if(closing)return;
   visible={button,output};
   send('reveal',{id,seq});
  };
  forget.onclick=e=>{
   if(!trusted(e))return;
   const confirmed=armed===forget;
   hide();
   if(confirmed)return send('forget',{id});
   armed=forget;forget.textContent='Confirm forget';timer=setTimeout(hide,6000);
  };
  row.append(name,button,forget);
  $('items').append(row,output);
 }
 ipcRenderer.once('private-entry-list',(_event,entries)=>{
  entries.forEach(addEntry);
  $('save').disabled=false;
  label.focus();
 });
 ipcRenderer.on('private-entry-show',(_event,id,text)=>{
  if(seq!==id||!visible||!document.hasFocus()||document.hidden)return;
  visible.output.textContent=text;visible.output.hidden=false;
  visible.output.scrollIntoView({block:'nearest'});
  visible.button.textContent='Hide';
  timer=setTimeout(hide,10000);
 });
 ipcRenderer.on('private-entry-error',()=>{
  hide();$('save').disabled=false;
  note.textContent='Could not make that change. Use a unique label without secrets and check that OS encryption is available.';
 });
 kind.onchange=()=>{
  hide();value.value='';note.textContent='';
  $('value-label').textContent=names[kind.value];$('hint').textContent=tips[kind.value];
  value.inputMode=kind.value==='password'?'text':'numeric';
 };
 $('entry').onsubmit=e=>{
  e.preventDefault();
  if(!trusted(e)||$('save').disabled)return;
  hide();
  if(!label.value.trim()){note.textContent='Enter a private label.';return}
  const valid=kind.value==='password'?value.value.trim().length>=4:
   (kind.value==='ssn'?/^\d{9}$/:/^\d{12,19}$/).test(value.value.replace(/[ -]/g,''));
  if(!valid){note.textContent=tips[kind.value];return}
  $('save').disabled=true;
  send('save',{kind:kind.value,label:label.value,value:value.value});
  value.value='';
 };
 $('close').onclick=e=>{if(trusted(e)){clear();send('close')}};
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&trusted(e)){clear();send('close')}});
 for(const type of ['copy','cut','dragstart'])document.addEventListener(type,e=>e.preventDefault());
 window.addEventListener('pagehide',clear);
 window.addEventListener('blur',hide);
 document.addEventListener('visibilitychange',hide);
});
