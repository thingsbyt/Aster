'use strict';
const GESTURES=new Set(['visual_pointer','click_link','click_control','fill_field','select_option','preview_key','preview_click','preview_test_key','preview_test_click','go_back','open_site','search_site','search_web','open_collected_source','sandbox_preview','draft_preview']);
const actions={visual_pointer:'using the pointer',click_link:'opening a link',click_control:'clicking a control',fill_field:'filling a field',select_option:'selecting an option',preview_key:'testing a key',preview_click:'testing a click',preview_test_key:'testing a key',preview_test_click:'testing a click',go_back:'navigating back',open_site:'opening a page',search_site:'searching a site',search_web:'searching',open_collected_source:'opening a source',sandbox_preview:'opening a preview',draft_preview:'opening a preview'};
function displaySite(url){try{const u=new URL(url);if(u.protocol==='fieldwork-preview:')return 'local preview';return ['https:','http:'].includes(u.protocol)?u.hostname:'';}catch{return '';}}
function bindTakeback(contents,getRun,stop){
 const before=(event,key)=>{if(key?.type!=='keyDown'||!(key.key==='Escape'||key.code==='Escape')||!getRun())return;event.preventDefault();stop();};
 contents.on('before-input-event',before);return ()=>contents.removeListener('before-input-event',before);
}
class ControlNotice {
 constructor({getOwner,publish,wait=ms=>new Promise(r=>setTimeout(r,ms))}){this.getOwner=getOwner;this.publish=publish;this.wait=wait;this.generation=0;this.open=0;}
 async execute(name,args,url,invoke){const owner=this.getOwner();if(owner?.signal.aborted)throw Error('Task stopped.');if(!owner||!GESTURES.has(name))return invoke();if((name==='preview_key'||name==='preview_test_key')&&args?.key==='Escape')throw Error('Escape is reserved for human takeover. No key was sent.');const seq=++this.generation;const site=displaySite(url);const action=name==='visual_pointer'&&['move','click','drag','hold','scroll'].includes(args?.action)?args.action:actions[name];this.publish({active:true,action,site});this.open=seq;
  try{await this.wait(120);if(this.getOwner()!==owner||owner.signal.aborted)throw Error('Page control returned to you.');return await invoke();}
  finally{if(this.open===seq){this.open=0;this.publish({active:false,action:null,site:''});}}
 }
}
module.exports={bindTakeback,ControlNotice,displaySite};
