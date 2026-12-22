'use strict';
// Host-selected browser observations only. No user draft, model argument,
// non-browser tool or history entry can claim to be a browser observation.
const web=new Set([
 'search_web','search_web_parallel','search_site','read_page','read_article',
 'read_sources_together','open_site','go_back','scroll_page','click_link',
 'click_control','select_option','fill_field','fill_form','type_text',
 'visual_pointer','view_page','press_key','open_tab','switch_tab','close_tab','list_tabs','read_web_pdf'
]);
const withheld='[Private content withheld]';
const fallback=JSON.stringify({readable:false,notice:'Private content withheld. Use another public result or another allowed source. Do not infer the missing information.'});
const groups=new Set(['results','sources','searches','pages','items']);
const records=new Set(['controls','links','tabs','fields','forms','elements','buttons','inputs','options']);
// Never slice a suspected assignment or renumber its neighbors. A credential
// can span more than one line, and a click index must still identify the same
// element. Omit the whole field or record that caused the match.
function protectObservation(name,raw,inspect,filtered){
 if(!web.has(name)||!raw||typeof raw!=='string')return raw;
 if(!inspect(raw).blocked)return raw;
 const finish=value=>{filtered();return value;};
 let doc;
 try{doc=JSON.parse(raw);}catch{return finish(fallback);}
 if(!doc||typeof doc!=='object')return finish(fallback);
 let remaining=256;
 function blocked(x){
  if(--remaining<0)return true;
  return inspect(x).blocked;
 }
 function cleanRecord(node,depth){
  if(!node||typeof node!=='object'||depth>3||remaining<=0)return null;
  if(Array.isArray(node))return node.map(o=>blocked(o)?cleanRecord(o,depth+1):o);
  const safe=Object.create(null);
  for(const [key,v] of Object.entries(node)){
   // The key itself can be a credential label. Never copy untrusted keys
   // with a replacement value if the key/value pair tripped a check.
   if(!blocked({[key]:v})){safe[key]=v;continue;}
   if(Array.isArray(v)&&groups.has(key)){
    safe[key]=v.map(o=>blocked(o)?cleanRecord(o,depth+1):o);
   }else if(Array.isArray(v)&&records.has(key)){
    safe[key]=v.map(o=>blocked(o)?{withheld:true}:o);
   }else if(['text','title','snippet','description','summary','content','body','excerpt'].includes(key)){
    safe[key]=withheld;
   }else if(['url','href','link','origin','location'].includes(key)){
    // Evidence and route must stay together. Never invent a replacement URL.
    return {readable:false,notice:withheld};
   }
  }
  if(safe.text===withheld)safe.readable=false;
  return safe;
 }
 const safe=cleanRecord(doc,0);
 if(!safe||remaining<0||JSON.stringify(doc)===JSON.stringify(safe))return finish(fallback);
 if(!Array.isArray(safe))safe.privacy='Some private content was withheld. Continue with the remaining public evidence or another permitted source.';
 const result=JSON.stringify(safe);
 // A check that cannot be localized to one record withholds everything.
 if(inspect(result).blocked)return finish(fallback);
 return finish(result);
}
module.exports={protectObservation};
