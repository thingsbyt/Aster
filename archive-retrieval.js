'use strict';
const {retrieve}=require('./knowledge-search');
async function search(archive,query,encoder,signal){
 const rows=archive.map(x=>({id:x.id,title:'',content:String(x.text??'')+(x.toolCalls?'\nActions: '+JSON.stringify(x.toolCalls):'')}));
 const literal=[],q=query.toLowerCase();
 for(let i=rows.length-1;i>=0&&literal.length<6;i--){
  const at=rows[i].content.toLowerCase().indexOf(q);
  if(at<0)continue;
  const offset=Math.max(0,at-200);
  literal.push({id:rows[i].id,role:archive[i].role,offset,excerpt:rows[i].content.slice(offset,at+query.length+380)});
 }
 if(literal.length)return literal;
 const found=await retrieve(rows,{query,encoder,signal});
 return found.results.map(r=>({id:r.id,offset:r.offset,excerpt:r.snippet,role:archive.find(x=>x.id===r.id)?.role,match:r.matchedBy.join(' + ')}));
}
module.exports={search};
