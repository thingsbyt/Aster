'use strict';
const P=require('./plans.cjs'),K=require('./kit.cjs'),S=require('./skills.cjs'),W=require('./world.cjs'),E=require('./engine.cjs');
async function test(){
 let count=0;
 function ok(x,name){if(!x)throw Error('Failed '+name);count++;}
 function fails(fn){try{fn();return false;}catch{return true;}}
 const sample=P.demo(),city=K.assemble(sample);
 ok(city.places.length===91,'three block city');
 ok(city.assets.every(a=>a.parts.length>4),'kit detail');
 ok(city.places.every(p=>city.assets.some(a=>a.id===p.id)),'resolved ids');
 ok(P.parse('<think>hello</think> {"x":1}').x===1,'think tags');
 ok(fails(()=>P.validate({assets:[]})),'empty plans');
 for(const id of ['../tmp','x:/e','world','0','CON','com7','__proto__','a&'])ok(fails(()=>P.validate({assets:[{id,kind:'tree'}]})),'unsafe id');
 const prop={id:'apple',kind:'custom',parts:[{shape:'orb',color:'#ff2222',size:[1,1,1],at:[0,.5,0]}]};
 const plan=P.validate({assets:[prop]});
 ok(P.reuse({assets:[{id:'apple',reuse:true}]},plan).assets[0].parts.length===1,'reuse');
 ok(fails(()=>P.validate({assets:[prop,prop]})),'duplicates');
 for(const fail of [{size:[1,0,1]},{color:'red'},{at:[0,Infinity,0]},{shape:'import'},{rot:[45]}])ok(fails(()=>P.validate({assets:[{...prop,parts:[{...prop.parts[0],...fail}]}]})),'malformed part');
 ok(fails(()=>P.validate({assets:[{...prop,parts:Array(91).fill(prop.parts[0])}]})),'part limit');
 ok(fails(()=>P.validate({assets:[prop],layout:'city'})),'city requires building');
 ok(fails(()=>P.validate({assets:[prop],layout:'stage',placements:[{id:'junk',at:[1,1,1]}]})),'unknown asset');
 for(const layout of ['exhibit','stage','city','street']){
  const d=K.assemble(P.validate({...sample,blocks:5,layout,placements:[{id:'hotel',at:[0,0,0]}]}));
  ok(d.places.length>0&&d.places.length<=340&&d.width>0,layout);
 }
 for(const kind of P.kinds){
  const def=P.validate({assets:[kind==='custom'?prop:{id:'thing',kind}]}).assets[0];
  const a=K.design(def);
  ok(a.parts.every(p=>P.shapes.includes(p.shape)&&p.size.every(n=>n>0)&&p.at.every(Number.isFinite)&&/^#[a-f0-9]{6}$/i.test(p.color)),kind);
 }
 const h=W.html({...city,title:'</script><img src=x>'},{},'');
 ok(!h.includes('<img src=x>')&&!h.includes('http://'),'offline HTML');
 const scripts=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)];ok(scripts.length===2,'script count');for(const m of scripts)new Function(m[1]);
 ok(S.guide('/enhance a brief').includes('production-ready'),'prompt route');
 ok(S.guide('build a 3D house').includes('silhouette'),'asset guide');
 ok(E.evidence([{url:'javascript:test',quote:'Not suitable for evidence intake.'}]).length===0,'unsafe source');
 function fixture(){
  const calls=[],frames=[],recorded=[],logs=[];
  let researchRuns=0,plans=0,views=0;
  const env={signal:{throwIfAborted(){}},brief(){},log:(...a)=>logs.push(a),preview(){},closeView(){},
   research:async topic=>{researchRuns++;return [{url:'https://example.org/x',quote:'Research fixture for a unit test.'}];},
   build:async(p,pass)=>({checks:p.assets.map(a=>({id:a.id,bottom:0})),count:1}),
   frame:async(i,a,id,n)=>{frames.push([i,a]);return {image:'jpeg',contrast:1000};},
   ask:async(sys,user,images)=>{
    calls.push({sys,user,images});
    if(sys.includes('art director of Aster')){
     plans++;const candidate=structuredClone(plan);
     if(plans>1){candidate.assets[0].parts[0].size[1]=1.3;candidate.assets[0].parts[0].at[1]=.65;}
     return JSON.stringify(candidate);
    }
    if(sys.includes('Review only the named')){
     views++;return JSON.stringify({reviews:JSON.parse(user).checks.map(c=>({id:c.id,observed:'Red ball in the center',defect:views===1?'Body should be taller':'',another:false}))});
    }
    return 'An apple';
   },record:r=>recorded.push(r)};
  return {calls,env,frames,recorded,logs,stats:()=>[researchRuns,plans,views]};
 }
 const args={mode:'build',brief:'fruit',web:true,refs:['sample']};
 const a=fixture(),result=await E.run(args,a.env);
 ok(a.stats().join(',')==='1,2,4','research and one repair');
 ok(a.frames.length===12,'three views per subject');
 ok(result.passes[0].issues.length===1&&result.passes[1].issues.length===0,'separate review evidence');
 ok(result.passes[1].plan.assets[0].parts[0].size[1]===1.3,'revised geometry');
 ok(fails(()=>P.validateDesign({...plan,notes:'claimed change'},'fruit',plan,true)),'notes alone cannot fix a scene');
 ok(fails(()=>P.validateDesign(P.validate({layout:'city',assets:[{id:'hall',kind:'house'}]}),'hotel and market hall',null,false)),'separate building roles');
 ok(P.validateDesign(sample,'city without a hospital',null,false)===sample,'negation');
 ok(a.calls[0].images[0]==='sample'&&a.calls[2].images.length===4,'reference and views');
 ok(result.facts.length===1,'reference grounding');
 const b=fixture();b.env.frame=async()=>({contrast:0,image:'blank'});
 ok((await E.run(args,b.env)).passes[0].status.startsWith('Partial'),'blank render');
 const c=fixture();await E.run({...args,mode:'demo'},c.env);
 ok(c.calls.length===0&&c.stats()[0]===0,'model free demo');
 const d=fixture();await E.run({...args,mode:'enhance',web:false},d.env);
 ok(d.calls.length===1&&d.stats()[0]===0&&d.frames.length===0,'private enhancement');
 const e=fixture();e.env.signal.throwIfAborted=()=>{throw Error('stop');};let stopped=false;
 try{await E.run({...args,web:false},e.env);}catch{stopped=true;}
 ok(stopped&&!e.calls.length,'stop');
 const f=fixture(),ask=f.env.ask;let invalid=true;
 f.env.ask=async(s,...v)=>{if(invalid&&s.includes('art director of Aster')){invalid=false;return 'no json';}return ask(s,...v);};
 await E.run(args,f.env);ok(f.logs.some(l=>l[1]==='Repairing structured output'),'json retry');
 const g=fixture(),before=g.env.ask;
 g.env.ask=async(s,...v)=>{if(s.includes('Review only the named'))throw Error('No vision');return before(s,...v);};
 const failed=await E.run(args,g.env);ok(failed.passes[0].reviewed===0&&failed.passes[0].missing.length>0,'no visual claim');
 return count;
}
module.exports={test};
if(typeof require.main!=='undefined'&&require.main===module)test().then(n=>console.log(n,'Studio checks passed')).catch(e=>{console.error(e);process.exitCode=1;});
