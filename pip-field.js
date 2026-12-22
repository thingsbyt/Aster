'use strict';
// The examiner may create worlds. No environment code or family identifiers
// enter the learner. Scoring uses the origin of each observation before noise.
const D=require('./pip-discovery'),Resolver=require('./pip-resolver');
const families=['Damaged lettering','Shorthand','Joined labels','Scrambled words','Drifting readings','Uneven amplification','Mirror motion','Pulse widths'];
const Grid=require('./pip-grid-course');
const bank=()=>({v:1,memory:D.empty(),history:[],undo:null,enabled:true,resolver:null});
const stateOK=x=>!!x&&D.validMemory(x.memory)&&Resolver.valid(x.resolver)&&
 (x.spatial===undefined||Grid.valid(x.spatial))&&
 (x.plan===undefined||require("./pip-prediction").valid(x.plan))&&
 (x.explore===undefined||require("./pip-exploration").valid(x.explore))&&
 (x.applications===undefined||Array.isArray(x.applications)&&x.applications.length<=16&&
  x.applications.every(g=>g&&Resolver.valid(g)&&x.explore?.skills.some(rule=>JSON.stringify(rule)===JSON.stringify(g.memory.program))));
const shuffle=(a,g)=>{a=a.slice();for(let i=a.length-1;i>0;i--){const j=g(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;};
function cases(kind,seed,n=12,shapes=null){
 const draw=D.random(seed||1),alphabet='abcdefghijklmnopqrstuvwxyz';
 const word=len=>Array.from({length:len},()=>alphabet[draw(alphabet.length)]).join('');
 const rows=[];
 for(let rep=0;rep<n;rep++){
  // Only tightly bounded word lengths can cross the idle worker boundary.
  const words=shapes?shapes[draw(shapes.length)].map(word):Array.from({length:3+draw(3)},()=>word(3+draw(7)));
  const title=words.join(' '),initials=words.map(x=>x[0]).join('');
  const pattern=Array.from({length:12+draw(14)},()=>draw(90)+100);
  let query,truth,rest=[];
  if(kind===0||kind===2){
   truth=title;
   query=kind===0?words.map(w=>{const at=draw(w.length);return w.slice(0,at)+word(1)+w.slice(at+1);}).join(' '):words.join('');
   for(let i=0;i<6;i++)rest.push(words.map(w=>shuffle([...w],draw).join('')).join(' '));
  }else if(kind===1||kind===7){
   truth=title;query=kind===1?initials:words.map(w=>w.length);
   for(let i=0;i<6;i++){
    const parts=words.map(w=>word(3+draw(7)));
    if(kind===1){
     // Include near neighbours so a comparison must inspect the whole cue.
     const changed=draw(words.length);
     parts.forEach((w,k)=>{if(k!==changed)parts[k]=initials[k]+w.slice(1);});
     parts[1]+=initials;
    }
    rest.push(parts.join(' '));
   }
  }else if(kind===3){
   truth=title;query=shuffle(words,draw).join(' ');
   for(let i=0;i<6;i++)rest.push(words.map(w=>shuffle([...w],draw).join('')).join(' '));
  }else{
   truth=pattern;
   const scale=2+draw(8),zero=500+draw(1500);
   query=kind===4?pattern.map(x=>x+zero):kind===5?pattern.map(x=>x*x*scale+zero):pattern.slice().reverse();
   for(let i=0;i<6;i++)rest.push(shuffle(pattern,draw));
  }
  const choices=shuffle([truth,...rest],draw);
  rows.push({query,choices,answer:choices.indexOf(truth)});
 }
 return rows;
}
const integer=(x,n)=>Number.isSafeInteger(x)&&x>=0&&x<=n;
const validScore=s=>!!s&&['n','before','after','gains','losses'].every(k=>integer(s[k],400))&&s.n>0&&s.after<=s.n&&s.before<=s.n&&s.after-s.before===s.gains-s.losses;
function valid(b){
 return b?.v===1&&typeof b.enabled==='boolean'&&stateOK(b)&&(b.undo===null||stateOK(b.undo))&&Array.isArray(b.history)&&b.history.length<=32&&
 b.history.every(r=>r&&integer(r.kind,families.length-1)&&integer(r.seed,4294967295)&&integer(r.at,1e14)&&typeof r.auto==='boolean'&&
  typeof r.retained==='boolean'&&integer(r.tries,1000)&&validScore(r.test)&&integer(r.depth,8)&&integer(r.experts,8)&&Array.isArray(r.children)&&r.children.length<=2&&r.children.every(validScore)&&
  Array.isArray(r.results)&&r.results.length===families.length&&r.results.every(validScore));
}
function select(b,draw){
 const past=b.history;
 const options=families.map((_,kind)=>{
  const seen=past.filter(r=>r.kind===kind),result=past[0]?.results[kind];
  const deficit=result?1-result.after/result.n:1;
  const recent=past.findIndex(r=>r.kind===kind);
  return {kind,priority:(!seen.length?5:0)+deficit+1/Math.sqrt(1+seen.length)+Math.min(recent,8)/15+draw(50)/100};
 });
 return options.sort((a,b)=>b.priority-a.priority)[0].kind;
}
function round(b=bank(),{seed=1,at=Date.now(),auto=false,adaptive=true,spatial=false,shapes=null,curriculum="legacy",planning=false,recipe=null}={}){
 if(!valid(b)||!integer(seed,4294967295)||!seed||!b.enabled)throw Error('Discovery is paused or unavailable');
 const draw=D.random(seed),kind=curriculum==="progress"?require("./pip-curiosity").choose(b.history,families,draw):select(b,draw),nextSeed=()=>1+draw(2147483646);
 const rows=cases(kind,nextSeed(),24);
 for(let i=0;i<families.length;i++)rows.push(...cases(i,nextSeed(),5));
 const observed=Array.isArray(shapes)&&shapes.length>=4&&shapes.length<=32&&shapes.every(shape=>
  Array.isArray(shape)&&shape.length>=2&&shape.length<=6&&shape.every(n=>integer(n,12)&&n>=3));
 if(observed)for(const i of [0,1,2])rows.push(...cases(i,nextSeed(),4,shapes));
 const proposal=D.propose(b.memory,rows,{seed:nextSeed(),adaptive});
 const validation=families.flatMap((_,i)=>cases(i,nextSeed(),16));
 if(observed)for(const i of [0,1,2])validation.push(...cases(i,nextSeed(),6,shapes));
 const {next,retained,compared,children,nullTail}=D.check(b.memory,proposal,validation);
 // Fresh audit samples after the promotion decision. Never score selection
 // or validation as an independent post-training result.
 const results=families.map((_,i)=>D.evaluate(b.memory,next,cases(i,nextSeed(),12)));
 const item={kind,seed,at,auto,observed,tries:proposal.tries,editTries:proposal.editTries,test:compared,children,nullTail,retained,depth:D.depth(next.program),experts:D.nodes(next.program),results};
 const gate=retained?Resolver.certify(next):null;
 const resolver=gate&&(!b.resolver||gate.audited>=b.resolver.audited)?gate:b.resolver;
 item.promoted=!!gate&&gate===resolver;
 const undo={memory:b.memory,resolver:b.resolver,spatial:b.spatial,plan:b.plan,explore:b.explore,applications:b.applications};
 const state={v:1,memory:next,resolver,undo,enabled:b.enabled,history:[item,...b.history].slice(0,32)};
 if(spatial)state.spatial=Grid.batch(b.spatial);
 else if(b.spatial)state.spatial=b.spatial;
 if(planning)state.plan=require('./pip-prediction').advance(b.plan,seed,next.round);
 else if(b.plan)state.plan=b.plan;
 if(curriculum==='explore'){
  const E=require('./pip-exploration');
  state.explore=E.advance(b.explore,next,seed,'active',recipe);
  // A compound proposal may fail for many reasons. Test its components
  // independently, keeping the same motif, edit distribution and direction.
  // A component cannot earn credit for the full model prediction.
  if(recipe?.changes.length>1&&!state.explore.last.kept){
   const check=D.random((seed^0x41882c67)>>>0||1);
   for(const op of recipe.changes){
    state.explore=E.advance(state.explore,next,1+check(2147483646),'active',{...recipe,changes:[op]});
    if(state.explore.last.kept)break;
   }
  }
 }
 else if(b.explore)state.explore=b.explore;
 if(b.applications)state.applications=b.applications;
 // Independent title calibration for each transferred rule. Never change
 // the original search program or its decision from an exploration result.
 if(state.explore!==b.explore&&state.explore?.last.kept){
  const known=new Set(state.explore.skills.map(r=>JSON.stringify(r)));
  const apps=(b.applications||[]).filter(g=>known.has(JSON.stringify(g.memory.program)));
  const candidate=Resolver.certify({...D.empty(),round:next.round,program:state.explore.last.rule});
  if(candidate)apps.push(candidate);
  state.applications=apps;
 }
 if(!valid(state))throw Error('Invalid induction record');
 return state;
}
function tree(p){
 return {label:D.describe(p),children:p.length===3?[]:p.slice(2).map(tree)};
}
function summary(b=bank()){
 if(!valid(b))throw Error('Discovery record unavailable');
 return {appliedRules:b.applications?.length||0,exploration:require('./pip-exploration').summary(b.explore),motivation:require('./pip-curiosity').describe(b.history,families),forecast:b.plan?.forecast||null,
  resolver:b.resolver?{round:b.resolver.memory.round,audited:b.resolver.audited,tried:b.resolver.tried,negative:b.resolver.negative}:null,round:b.memory.round,canUndo:!!b.undo,enabled:b.enabled,history:b.history,families,tree:tree(b.memory.program),
  observed:b.history.filter(r=>r.observed).length,edits:b.memory.edits?.length||0,spatial:Grid.summary(b.spatial),
  experts:D.nodes(b.memory.program),depth:D.depth(b.memory.program),mutations:b.memory.moves.length};
}
function match(b,query,choices){
 return require('./pip-exploration').match(b.memory,b.explore,query,choices);
}
module.exports={families,bank,cases,valid,round,summary,match};
