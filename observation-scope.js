'use strict';

// Tray choices can only narrow an existing grant. These sets apply to one task
// and also constrain malformed or out-of-menu calls from a local model.
const current=['read_page','view_page'];
const research=[...current,'search_web','search_site','open_site','read_article','read_web_pdf','read_sources_together'];
function observationScope(mode){
 const actions=mode==='inspect'?current:mode==='research'?research:mode==='summary'?[]:null;
 if(!actions)return null;
 return {
  mode,
  accepts:name=>actions.includes(name),
  allowsCall(call){
   if(call?.function?.name!=='browse')return false;
   try{return actions.includes(JSON.parse(call.function.arguments)?.action);}
   catch{return false;}
  },
  menu(tools){
   if(!actions.length)return [];
   const browse=tools.find(t=>t.function?.name==='browse');
   if(!browse)return [];
   const tool=structuredClone(browse);
   const p=tool.function.parameters.properties;
   p.action.enum=p.action.enum.filter(a=>actions.includes(a));
   if(mode==='inspect'){
    for(const key of Object.keys(p))if(!['action','offset','query'].includes(key))delete p[key];
   }
   tool.function.description='Read-only. Report what is verified and what remains. No actions on the page.';
   return [tool];
  },
  hint:mode==='summary'?'Summarize existing evidence only. No tools are available.':
   'Read-only task. Do not carry out earlier requests, send input or change the page. '+(mode==='inspect'?'Inspect the current tab only. ':'Use approved sources only. ')+'Report only what the evidence establishes.'
 };
}
module.exports={observationScope};
