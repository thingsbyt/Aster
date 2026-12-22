'use strict';
// BM25 over a bounded selection of the current chat's authorized records.
// No shared index or stored vectors. A deletion takes effect on the next lookup.
const stop=new Set('the a an and or of to for in on at is are was were it this that i me my you your we our with from what how do does can could would please tell use about'.split(' '));
function words(text){
 return (String(text??'').normalize('NFKC').toLowerCase().replace(/\u0307/g,'').match(/[\p{L}\p{N}]{2,64}/gu)||[]).filter(w=>!stop.has(w));
}
function rank(rows,query,field=r=>r.text){
 const terms=[...new Set(words(query))].slice(-64),df=new Map();
 if(!rows.length||!terms.length)return [];
 const wanted=new Set(terms);
 let total=0;
 const docs=rows.map((m,index)=>{
  const tokens=words(field(m)),freq=new Map();
  for(const t of tokens)if(wanted.has(t))freq.set(t,1+(freq.get(t)||0));
  for(const t of freq.keys())df.set(t,1+(df.get(t)||0));
  total+=tokens.length;
  return {m,index,freq,n:tokens.length};
 });
 const mean=total/rows.length||1,results=[];
 for(const {m,index,freq,n} of docs){
  let score=0;
  for(const [t,f] of freq){
   const idf=Math.log(1+(rows.length-df.get(t)+.5)/(df.get(t)+.5));
   score+=idf*f*2.2/(f+1.2*(.25+.75*n/mean));
  }
  if(score>0)results.push({m,index,score,matched:[...freq.keys()]});
 }
 return results.sort((a,b)=>b.score-a.score||b.index-a.index);
}
function archiveSearch(archive,query,limit=12){
 const q=query.toLowerCase(),exact=[],blocks=[];
 // Retain literal search including punctuation. Rank bounded passages when
 // a paraphrase or reordering yields no literal match.
 for(let i=archive.length-1;i>=0;i--){
  const m=archive[i],s=String(m.text??'')+(m.toolCalls?'\nActions: '+JSON.stringify(m.toolCalls):'');
  const at=s.toLowerCase().indexOf(q);
  if(at>=0){
   const offset=Math.max(0,at-200);
   exact.push({id:m.id,role:m.role,offset,excerpt:s.slice(offset,at+400)});
   if(exact.length>=limit)break;
  }else if(!exact.length){
   for(let pos=0;pos<s.length;pos+=950)blocks.push({m,offset:pos,text:s.slice(pos,pos+1100)});
  }
 }
 if(exact.length)return exact;
 const selected=[],ids=new Set();
 for(const {m:b,matched} of rank(blocks,query)){
  if(ids.has(b.m.id))continue;
  const pos=Math.max(0,b.text.toLowerCase().indexOf(matched[0])-170);
  selected.push({id:b.m.id,role:b.m.role,offset:b.offset+pos,excerpt:b.text.slice(pos,pos+600),match:'related terms',terms:matched.slice(0,6)});
  ids.add(b.m.id);if(selected.length>=limit)break;
 }
 return selected;
}
// Project-specific context is fixed across calls sharing evidence. Introduce
// only the subject-specific material at the end of the request.
function relevantFacts(facts,subject){
 if(!Array.isArray(facts)||facts.length<=1)return facts;
 const matches=rank(facts,subject.replace(/_/g,' '),m=>m.title+' '+m.quote);
 if(!matches.length)return facts.slice(0,2);
 const ids=new Set(matches.slice(0,2).filter(r=>r.score>=matches[0].score*.4).map(r=>r.index));
 return facts.filter((_,i)=>ids.has(i));
}
module.exports={rank,archiveSearch,relevantFacts,words};
