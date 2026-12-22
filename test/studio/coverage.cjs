'use strict';
// A receipt stores known requirement keys. No page text, commands, or model
// assertions can populate the rules or promote inventory to a functional pass.
const definitions=[
 ['season','Season changes',/\b(?:seasonal|seasons|season (?:toggle|control|switch)|summer and winter|winter and summer)\b/i],
 ['day','Continuous time of day',/\b(?:day\s*(?:\/|-|and|to)\s*night|time (?:slider|control)|sun cycle|animated (?:lighting|sun)|night cycles?)\b/i],
 ['tour','Custom camera sequence',/\b(?:multiple cameras|camera (?:presets|tours?|paths?|sequences?)|fly[ -]?throughs?|(?:guided|cinematic) tours?)\b/i],
 ['weather','Changing weather',/\b(?:weather|rainfall|snowfall|thunderstorms?)\b/i],
 ['reflection','Reflections',/\breflections?\b/i],
 ['real','Photorealism has no independent acceptance check',/\b(?:photorealistic|hyper.?realistic|true.to.life)\b/i],
 ['people','People',/\b(?:people|pedestrians?|crowds?)\b/i,/\b(?:person|man|woman|pedestrian|people)\b/i],
 ['vendor','Street vendors',/\b(?:street |food |market )?vendors?\b/i,/\b(?:vendor|seller|merchant|hawker)\b/i],
 ['car','Vehicles',/\b(?:cars?|vehicles?|traffic)\b/i,/\b(?:car|truck|van|vehicle|sedan|bus)\b/i],
 ['tree','Trees',/\btrees?\b/i,/\b(?:tree|cedar|pine|oak|cypress)\b/i],
 ['boat','Boats',/\bboats?\b/i,/\b(?:boat|ferry|ship|vessel)\b/i],
 ['ferry','Ferries',/\b(?:ferry(?! (?:captain|worker|driver))|ferries)\b/i,/\b(?:ferry|ferries|vapur)\b/i],
 ['animal','Animals',/\banimals?\b/i,/\b(?:cat|bird|seagull|animal|dog|gull)\b/i],
 ['cat','Cats',/\bcats?\b/i,/\b(?:cats?|kitten|kedi)\b/i],
 ['bird','Birds',/\bbirds?\b/i,/\b(?:birds?|gulls?|seagulls?|pigeon)\b/i],
 ['gull','Seagulls',/\b(?:sea[ -]?)?gulls?\b/i,/\b(?:sea[ -]?)?gulls?\b/i],
 ['tram','Trams',/\b(?:trams?|streetcars?)\b/i,/\b(?:tram|streetcar|tramway)\b/i],
 ['road','Road layout',/\b(?:roads?|streets?(?![ -](?:level|vendors?|lamp|light|food)))\b/i,/\b(?:road|street)\b/i],
 ['vehiclesMove','Vehicle routes',/\b(?:(?:animated|moving|driving) (?:cars?|vehicles?|traffic)|traffic flow)\b/i,/\b(?:vehicle|car|truck|bus)\b/i,true],
 ['boatMove','Boat routes',/\b(?:(?:animated|moving) (?:[a-z]+ ){0,2}(?:boats?|ferries|ferry))\b/i,/\b(?:boat|ferry)\b/i,true],
 ['walk','Walking characters',/\b(?:(?:animated|moving|walking) (?:crowd|people|pedestrians)|walk cycles?|people walking)\b/i,/\b(?:person|pedestrian)\b/i,true],
 ['wild','Animal movement',/\b(?:(?:animated|moving) animals|flocking)\b/i,/\banimal\b/i,true],
 ['research','Source verification',/\b(?:research|verified dimensions|source.?verified|check against sources)\b/i],
 ['motionTram','Tram routes',/\b(?:moving|animated) trams?\b/i,/\b(?:tram|streetcar|tramway)\b/i,true]
];
function compile(brief,prior=[]){
 const allowed=new Set(definitions.map(d=>d[0])),keys=new Set(Array.isArray(prior)?prior.filter(k=>allowed.has(k)):[]);
 const text=String(brief||'').slice(0,44000);
 for(const [k,,re] of definitions){
  for(const m of text.matchAll(new RegExp(re.source,'gi'))){
   const before=text.slice(Math.max(0,m.index-60),m.index);
   if(/\b(?:no|omit|without|remove|skip|drop|exclude|avoid|delete|do not include|don['’]t include)\s+(?:(?:the|any|all|web|moving|animated|changing|continuous|cinematic|street)\s+)*$/i.test(before))keys.delete(k);
   else keys.add(k);
  }
 }
 return [...keys];
}
function rows(keys,report={},facts=[]){
 const p=report.plan||{},items=p.assets||[];
 return definitions.filter(([key])=>keys.includes(key)).map(([key,label,,pattern,travel])=>{
  const matches=pattern?items.filter(a=>pattern.test([a.category,a.kind,String(a.id||'').replace(/[_-]+/g,' ')].join(' '))&&(!travel||a.route?.length>1)):[];
  const exists=key==='research'?!!facts.length:matches.length>0||key==='road'&&['city','street'].includes(p.layout);
  const state=exists?'seen':pattern||key==='research'?'missing':'review';
  const detail=key==='research'?facts.length+' source excerpts available. Accuracy still needs review.':
    exists?(travel?'Route data for ':'Inventory only, ')+matches.map(m=>m.id).slice(0,4).join(', '):
    state==='review'?'No independent feature test is available. This remains unverified.':
    travel?'No matching travel path found.':'No matching subject in the inventory.';
  return {key,name:label,state,detail};
 });
}
function unconfirmed(brief,report,facts=[],prior=[]){
 return rows(compile(brief,prior),report,facts).filter(r=>r.state!=='seen').map(r=>r.name+'.');
}
const exclusions=/\b(?:remove|delete|drop|omit|exclude|replace|no longer|without|make (?:it|them|the \w+) (?:static|stationary)|start over|from scratch)\b/i;
function lost(old,next,request='',repair=false){
 if(!old?.assets?.length)return [];
 const byId=new Map(next.assets.map(a=>[a.id,a]));
 const explicit=!repair&&exclusions.test(request);
 const losses=[];
 for(const a of old.assets){
  const b=byId.get(a.id);
  if(explicit){
   const names=new Set([a.id,a.category,...a.id.split(/[_-]/)].filter(v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{2,23}$/.test(v)));
   if(/\b(?:start over|from scratch)\b/i.test(request)||[...names].some(k=>new RegExp('\\b(?:remove|delete|drop|omit|exclude|replace|without|no longer|make)\\s+(?:(?:all|any|the|both|my|these|those|a|moving|stationary)\\s+){0,3}'+(k==='ferry'?'ferr(?:y|ies)':k+'(?:s|es)?')+'\\b','i').test(request)))continue;
  }
  if(!b||b.category!==a.category)losses.push(a.id+' subject');
  else if(a.route?.length>1&&!(b.route?.length>1))losses.push(a.id+' route');
  else if(a.poses?.length>b.poses?.length)losses.push(a.id+' placements');
 }
 return losses;
}
function compare(first,second){
 const names=r=>new Set([...(r.issues||[]),...(r.missing||[])].map(s=>String(s).split(/[\s/]/)[0]));
 const before=names(first),after=names(second);
 const added=[...after].filter(k=>!before.has(k));
 const recovered=[...before].filter(k=>!after.has(k));
 const worse=added.length>0||second.reviewed<first.reviewed||second.missing.length>first.missing.length||
    second.issues.length>first.issues.length||lost(first.plan,second.plan,'',true).length>0;
 return {keep:worse?0:1,added:added.length,recovered:recovered.length,
   outcome:worse?'regressed':recovered.length&&second.reviewed>=first.reviewed?'improved':'unchanged'};
}
module.exports={compile,rows,unconfirmed,lost,compare,definitions};
