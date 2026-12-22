const STOP=new Set('the a an and or of to for in on at is are was were it this that i me my you your we our with from what how do does can could would please tell use about'.split(' '));
function tokens(text){return new Set((String(text).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]).filter(w=>!STOP.has(w)));}
function retrieveMemories(memories,query,limit=12){
  const relevant=require('./local-rank').rank(memories,query);
  if(/\b(?:my (?:interests|hobbies|tastes)|what (?:i|do i) (?:like|love|enjoy)|based on (?:my|what you know)|recommend (?:me|something)|personalized|for me to (?:read|watch|try))\b/i.test(query)){
    const seen=new Set(relevant.map(x=>x.index));
    for(let i=memories.length-1;i>=0&&relevant.length<limit;i--)
      if(!seen.has(i)&&memories[i].category==='interest')relevant.push({m:memories[i],index:i});
  }
  const selected=relevant.slice(0,limit);const used=new Set(selected.map(x=>x.index));
  for(let i=memories.length-1;i>=0&&selected.length<limit;i--)if(!used.has(i)&&memories[i].category==='preference')selected.push({m:memories[i],index:i});
  return selected.map(x=>x.m);
}
function memoryCandidates(memories,query,limit=80){const relevant=retrieveMemories(memories,query,limit);const candidates=[...relevant],seen=new Set(candidates);for(let i=memories.length-1;i>=0&&candidates.length<limit;i--)if(!seen.has(memories[i])){candidates.push(memories[i]);seen.add(memories[i]);}return candidates;}
function selectModelMemories(memories,response,query,limit=12){
  let ids;try{const match=String(response).match(/\[[\s\S]*?\]/);ids=match?JSON.parse(match[0]):null;}catch{return retrieveMemories(memories,query,limit);}
  if(!Array.isArray(ids))return retrieveMemories(memories,query,limit);
  const byId=new Map(memories.map(x=>[x.id,x]));const selected=[];for(const id of ids){const item=byId.get(id);if(item&&!selected.includes(item))selected.push(item);if(selected.length>=limit)break;}
  for(const item of retrieveMemories(memories,query,limit))if(selected.length<limit&&!selected.includes(item))selected.push(item);
  return selected;
}
function explainMemories(memories,query){const terms=tokens(query);return memories.map(m=>{const matched=[...tokens(m.text||'')].filter(t=>terms.has(t)).slice(0,5);return {id:m.id,text:m.text,source:m.source||'',reason:matched.length?`Matched terms: ${matched.join(', ')}`:m.category==='preference'?'Saved working preference.':m.category==='interest'?'Saved under What you like.':'Selected by local relevance review.'};});}
module.exports={retrieveMemories,memoryCandidates,selectModelMemories,explainMemories};
