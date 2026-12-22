'use strict';
const {ipcRenderer}=require('electron');
window.addEventListener('DOMContentLoaded',()=>{
 const $=id=>document.getElementById(id);
 ipcRenderer.once('profile-fill',(_e,p)=>{
  $('name').value=p.name;$('bio').value=p.bio;$('remove').hidden=!(p.name||p.bio);
  $('name').focus();
 });
 ipcRenderer.on('profile-error',()=>{$('note').textContent='Could not save. Remove credentials or check OS encryption. Your previous profile is unchanged.';});
 $('edit').onsubmit=e=>{e.preventDefault();ipcRenderer.send('profile-change','save',{name:$('name').value,bio:$('bio').value});};
 $('cancel').onclick=()=>ipcRenderer.send('profile-change','cancel');
 $('remove').onclick=()=>{if($('remove').dataset.yes)ipcRenderer.send('profile-change','remove');else{$('remove').dataset.yes='1';$('remove').textContent='Confirm removal';}};
 document.addEventListener('keydown',e=>{if(e.key==='Escape')$('cancel').click();});
});