'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// Only booleans enter the web page. No reference to Electron, IPC, account
// state, site history or a persistent identifier is shared.
const settings=ipcRenderer.sendSync('privacy-page-settings');
if(settings?.signals||settings?.devices){
 contextBridge.executeInMainWorld({args:[!!settings.signals,!!settings.devices],func:(signals,devices)=>{
  if(signals){
   try{Object.defineProperty(Navigator.prototype,'globalPrivacyControl',{get:()=>true,configurable:true});}catch{}
   try{Object.defineProperty(Navigator.prototype,'doNotTrack',{get:()=> '1',configurable:true});}catch{}
  }
  if(!devices)return;
  // Limit the scheduling hint in top-level documents. Keep the receiver
  // checks of the original getters. No random value or browser identity.
  try{
   const p=Navigator.prototype,d=Object.getOwnPropertyDescriptor(p,'hardwareConcurrency');
   if(d?.get&&d.configurable)Object.defineProperty(p,'hardwareConcurrency',{...d,get(){
    const n=Reflect.apply(d.get,this,[]);
    return n>=8?8:n>=4?4:n>=2?2:n;
   }});
  }catch{}
  // Permissions Policy support varies. Always ask for the basic set only.
  try{
   const p=globalThis.NavigatorUAData?.prototype;
   const d=p&&Object.getOwnPropertyDescriptor(p,'getHighEntropyValues');
   if(d?.value&&d.configurable)Object.defineProperty(p,'getHighEntropyValues',{...d,value:function getHighEntropyValues(hints){
    return Reflect.apply(d.value,this,[[]]);
   }});
  }catch{}
  // Leave drawing, readback, QR codes and ordinary WebGL capabilities intact.
  for(const name of ['WebGLRenderingContext','WebGL2RenderingContext']){
   try{
    const p=globalThis[name]?.prototype;if(!p)continue;
    const get=Object.getOwnPropertyDescriptor(p,'getExtension');
    const list=Object.getOwnPropertyDescriptor(p,'getSupportedExtensions');
    if(!get?.value||!list?.value||!get.configurable||!list.configurable)continue;
    const debug=s=>s.toLowerCase()==='webgl_debug_renderer_info';
    Object.defineProperty(p,'getExtension',{...get,value:function getExtension(name){
     const key=String(name);
     return debug(key)?null:Reflect.apply(get.value,this,[key]);
    }});
    Object.defineProperty(p,'getSupportedExtensions',{...list,value:function getSupportedExtensions(){
     const all=Reflect.apply(list.value,this,[]);
     return all?all.filter(s=>!debug(s)):all;
    }});
   }catch{}
  }
 }});
}
