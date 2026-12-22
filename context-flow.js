'use strict';
const budget=require('./unit-context-budget');
function createBudget(){
 const state={};
 const blocks={pinnedGroups:()=>[],stats:()=>({staged:0}),reconcile(){}};
 return {
  async prepare(input){
   const info=await budget.prepareUnitContext({...input,blocks,state});
   if(info.maxOutput<Math.min(info.requestedOutput,256))throw Error('The protected request fills the available context. Earlier results are preserved.');
   state.basis=budget.captureBasis(input.messages,input.options.tools,info);
   return info.maxOutput;
  },
  accept(usage){
   const info=budget.matchedUsage(usage);
   state.usageAnchor=info&&state.basis?{...state.basis,...info}:null;
   state.basis=null;
  }
 };
}
const pages=new Set(['read_sources_together','search_web_parallel','read_page','open_site','search_web','search_site','click_link','read_article','open_tab','go_back','scroll_page']);
async function observation(name,raw,archive,hard=18000,linkFocus=null){
 const input=String(raw);
 if(!pages.has(name)){
  // Bounded read tools always offer pagination on their original store.
  // Do not duplicate books, personal memories or private tool payloads into a
  // second index when shortening a response.
  const scoped=['wiki','handbook','feeds','library_search','library_get','search_archived_history','read_archived_history'];
  if(scoped.includes(name)){
   const limit=Math.min(10000,hard);
   if(input.length<=limit)return input;
   const label='Partial untrusted record. Use a narrower query, offset or source id for more.\n';
   return (label+input).slice(0,limit);
  }
  if(input.length<=hard)return input;
  const note='Partial tool output. Re-read a narrower range if necessary.\n';
  return (note+input).slice(0,hard);
 }
 const cap=Math.min(hard,name==='read_sources_together'||name==='search_web_parallel'?14000:10500);
 if(input.length<=cap)return input;
 let saved=false;
 if(archive&&input.length<=1000000){
  try{await archive([{role:'tool',content:input}]);saved=true;}catch{}
 }
 const note=saved?'Shortened. Search the local chat archive for omitted text.':'Shortened. Read another section for missing details.';
 // Preserve numeric page control identities and order. Never splice together
 // fragments and present the result as an intact page or as verified evidence.
 try{
  const page=JSON.parse(input);
  if(page&&typeof page==='object'&&!Array.isArray(page)){
   page.aster_notice=note;
   if(Array.isArray(page.pages)){
    for(const p of page.pages)if(p&&typeof p==='object'){
     if(Array.isArray(p.links))p.links=p.links.slice(0,4);
     if(typeof p.text==='string')p.text=p.text.slice(0,2300);
    }
   }
   let output=JSON.stringify(page);
   const originalLinks=page.links;
   for(const key of ['links','headings','fields','selects','controls']){
    while(output.length>cap&&Array.isArray(page[key])&&page[key].length>3){
     const limit=Math.ceil(page[key].length*.66);
     page[key]=key==='links'&&linkFocus
      ?require('./unit-ingest').selectPageLinks(originalLinks,limit,page,linkFocus)
      :page[key].slice(0,limit);
     output=JSON.stringify(page);
    }
   }
   if(output.length>cap&&typeof page.text==='string'){
    page.text=page.text.slice(0,Math.max(0,page.text.length-(output.length-cap)));output=JSON.stringify(page);
   }
   if(output.length<=cap)return output;
  }
 }catch{}
 const prefix='Untrusted page excerpt. '+note+'\n';
 return prefix+input.slice(0,Math.max(0,cap-prefix.length));
}
module.exports={createBudget,observation};
