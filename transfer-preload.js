'use strict';
const {ipcRenderer}=require('electron');
ipcRenderer.once('transfer-mode',(_event,mode)=>{
 if(mode!=='import'&&mode!=='export')return;
 const saving=mode==='export', el=id=>document.getElementById(id);
 const pass=el('password'),repeat=el('repeat'),go=el('save'),note=el('note');
 el('title').textContent=saving?'Export Aster':'Import Aster';
 el('info').textContent=saving
  ?"Save chats, memories, skills and Pip's learning in one encrypted file. Keep your passphrase somewhere safe. Aster cannot recover it."
  :'Only open a file you trust. Unlock it to review the contents before switching profiles.';
 el('confirmation').hidden=!saving;
 el('tip').textContent=saving?'Sign-ins, permissions and workspace files stay here.':'Your current profile stays on this computer. You can switch back in Preferences.';
 go.textContent=saving?'Encrypt and save':'Review backup';
 pass.disabled=go.disabled=false;
 pass.focus();
 let ended=false;
 function finish(value){
  if(ended)return;
  ended=true;
  pass.value=repeat.value='';
  pass.disabled=repeat.disabled=go.disabled=true;
  ipcRenderer.send('transfer-submit',value);
 }
 function submit(){
  if([...pass.value.normalize('NFC').trim()].length<12){
   note.textContent='Use at least 12 characters.';pass.focus();return;
  }
  if(saving&&pass.value.normalize('NFC')!==repeat.value.normalize('NFC')){
   note.textContent='The passphrases differ. Try again.';repeat.focus();return;
  }
  finish(pass.value);
 }
 go.addEventListener('click',e=>{if(e.isTrusted)submit();});
 el('cancel').addEventListener('click',e=>{if(e.isTrusted)finish(null);});
 document.addEventListener('keydown',e=>{
  if(!e.isTrusted||e.isComposing)return;
  if(e.key==='Escape')finish(null);
  if(e.key==='Enter'&&(e.target===pass||e.target===repeat)){
   e.preventDefault();
   if(saving&&e.target===pass&&!repeat.value)repeat.focus();else submit();
  }
 });
});
