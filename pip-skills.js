'use strict';

const {containsSecretLike,isSkillUnderperforming,tokenizeSignificant}=require('./unit-specialists');

const MAX_SKILLS=3,MAX_TEXT=3000;
const empty=()=>({ids:[],text:''});
function safe(text,screen){
  try{return typeof text==='string'&&!containsSecretLike(text)&&screen(text)===true;}
  catch{return false;}
}

// The only source is the host's saved skill store. Renderer requests carry ids,
// never instructions, permissions, specialist feedback or lineage details.
function available(skills,screen){
  const candidates=new Map();
  if(!Array.isArray(skills))return candidates;
  for(const item of skills){
    if(!item||item.enabled===false||item.approved===false||item.disabled===true)continue;
    const {id,name,description='',instructions,builtin,lineage}=item;
    if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(id)||candidates.has(id)||
       typeof name!=='string'||!name.trim()||name.length>100||
       typeof description!=='string'||description.length>300||
       typeof instructions!=='string'||!instructions.trim()||instructions.length>3000)continue;
    if(![id,name,description,instructions].every(value=>!value||safe(value,screen)))continue;
    candidates.set(id,{meta:{id,name:name.trim(),description:description.trim(),builtin:builtin===true},
      instructions:instructions.trim(),weak:lineage?.underperforming===true||isSkillUnderperforming(lineage)});
  }
  return candidates;
}

function catalog(skills,screen){
  try{return [...available(skills,screen).values()].map(r=>r.meta);}
  catch{return [];}
}

// Rank only names and descriptions. Pasted code, URLs and the skill body cannot
// win an automatic match. A lone generic term is too weak to route the task.
function words(text){
  const parts=text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').split(/[^\p{L}\p{N}+#]+/u);
  const latin=tokenizeSignificant(parts.filter(w=>/^[\x00-\x7f]+$/.test(w)).join(' '),96);
  const other=parts.filter(w=>w.length>=2&&/[^\x00-\x7f]/.test(w));
  // Respect short initialisms explicitly named by the author and file
  // extensions. They still need another, independent match in the metadata.
  const short=Array.from(text.matchAll(/\b([A-Z]{2,3})\b|\.([a-zA-Z]{2,3})\b/g),m=>(m[1]||m[2]).toLowerCase());
  return [...new Set([...latin,...other,...short])].slice(0,96);
}
function rank(goalTokens,{meta,weak}){
  if(weak)return 0;
  const title=words(meta.name);
  const details=words(meta.description).filter(w=>!title.includes(w));
  const n=title.filter(w=>goalTokens.has(w)).length;
  const m=details.filter(w=>goalTokens.has(w)).length;
  if(n<2&&!(n===1&&m>=1)&&m<3)return 0;
  return 2*n+m+(title.length&&n===title.length?1:0);
}

// Each reference remains valid JSON even if the workflow is long or contains
// quotes. Long workflows carry their id and an explicit partial flag.
function reference(entry,budget){
  const {id,name}=entry.meta,body=entry.instructions;
  const pack=n=>JSON.stringify({id,name,guidance:body.slice(0,n),partial:n<body.length});
  if(pack(body.length).length<=budget)return pack(body.length);
  let lo=0,hi=body.length;
  while(hi-lo>1){
    const mid=(lo+hi)>>1;
    if(pack(mid).length<=budget)lo=mid;
    else hi=mid;
  }
  return lo?pack(lo):'';
}

function routeSkills(options){
  try{
    const {goal,skills,pins=[],auto,screen}=options;
    if(!Array.isArray(pins)||!safe(goal,screen)||!goal.trim())return empty();
    let selected=[];
    if(pins.length){
      const candidates=available(skills,screen);
      selected=[...new Set(pins.slice(0,MAX_SKILLS))].map(id=>candidates.get(id)).filter(Boolean);
    }else if(auto===true){
      const plain=goal.slice(0,12000).replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|https?:\/\/\S+|^>.*$/gm,' ');
      if(/\b(?:do not|don't|never|without|avoid|skip|no)\b[^.!?\n]{0,65}\b(?:skills?|workflows?)\b/i.test(plain))return empty();
      const tokens=new Set(words(plain));
      if(tokens.size<2)return empty();
      selected=[...available(skills,screen).values()].map(r=>({r,score:rank(tokens,r)}))
        .filter(v=>v.score>0).sort((a,b)=>b.score-a.score).slice(0,MAX_SKILLS).map(v=>v.r);
    }
    if(!selected.length)return empty();
    const rows=[],ids=[];
    let left=MAX_TEXT-selected.length-1;
    for(const [index,entry] of selected.entries()){
      const ref=reference(entry,Math.floor(left/(selected.length-index)));
      if(!ref||!safe(ref,screen))continue;
      left-=ref.length;
      ids.push(entry.meta.id);
      rows.push(ref);
    }
    const text='['+rows.join(',')+']';
    return ids.length&&safe(text,screen)?{text,ids}:empty();
  }catch{return empty();}
}

// Coordinator-only data. Per-role prompts get their own approved assignment,
// not raw saved workflows, draft excerpts or an additional source of authority.
function teamReference(deps,screen){
  try{
    const refs={};
    for(const [key,value,limit] of [['skills',deps.pipSkills,MAX_TEXT],['observations',deps.pipAdvice,1200]]){
      if(typeof value==='string'&&value.trim()&&value.length<=limit&&safe(value,screen))refs[key]=value;
    }
    if(!Object.keys(refs).length)return '';
    const text=JSON.stringify(refs);
    return safe(text,screen)?text:'';
  }catch{return '';}
}

module.exports={catalog,routeSkills,teamReference};
