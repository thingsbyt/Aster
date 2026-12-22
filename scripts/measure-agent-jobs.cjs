'use strict';
// Cold full-loop test. Model chooses tools. Only the local source reader can
// execute. Each run has fresh history and the same instructions and step limit.
const {station,loopback,manual,cases}=require('./measure-center.cjs');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {boundary}=require('../defender-boundary'),{SecretVault}=require('../secret-vault');
const {readCompletion}=require('../stream'),{createDesk}=require('../aster-tools');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const fresh=[
 ['debug','Which environment variable sets object inspection depth?','DEBUG_DEPTH','DEBUG_DEPTH'],
 ['glob','What option makes a pattern match case insensitive?','nocase','nocase'],
 ['fontkit','Which property gives the offset for drawing the underline?','underlinePosition','underlinePosition'],
 ['tmp','How do I specify a file naming template for random name generation? Give only the required placeholder.','XXXXXX','XXXXXX'],
 ['diff','What is the return value after the algorithm aborts due to the timeout option?','undefined','undefined'],
 ['mammoth','Which option should I disable if I want to preserve empty paragraphs in output?','ignoreEmptyParagraphs','ignoreEmptyParagraphs'],
 ['buffer','Which typed array class does the Buffer constructor subclass?','Uint8Array','Uint8Array'],
 ['semver','Which option is more forgiving about slightly invalid version strings?','loose','loose'],
 ['uuid','Which version 1 option specifies the clock sequence?','clockseq','clockseq'],
 ['fontkit','Which property contains all supported Unicode code points?','characterSet','characterSet'],
 ['glob','What flag prevents the double star matching multiple filenames?','noglobstar','noglobstar'],
 ['debug','Which environment variable toggles colors in emitted debug output?','DEBUG_COLORS','DEBUG_COLORS']
];
async function work(){
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-jobs-'));
 const {port,probe}=await loopback(),{endpoint,model}=port.route;
 const rows=[];let clock=Date.now();
 const config={folder,rows,port,probe,now:()=>clock};
 const seed=await station(config);
 for(let i=0;i<seed.c.cfg.startup.length;i++){clock+=16000;await seed.s.school.tick();}
 const modes={on:await station(config),off:await station({...config,act:false})};
 assert.equal(modes.on.c.active(),true);
 const mixed=process.argv.includes('--library');
 if(mixed){
  for(const id of new Set([...fresh,...cases].map(r=>r[0]))){
   rows.push({id,title:id,content:await manual(id),freshness:'fresh'});
  }
 }
 const guard=boundary(new SecretVault());
 for(const [i,[id,q,anchor,key]] of (process.argv.includes('--fresh')?fresh:cases).entries()){
  const content=await manual(id);
  if(!mixed)rows.splice(0,rows.length,{id,title:id,content,freshness:'fresh'});
  for(const mode of i%2?['on','off']:['off','on']){
   const env=modes[mode],control=new RunControl(),tools=[];
   env.wiki.library.load=async()=>{};
   const desk=createDesk({wiki:env.wiki,growth:env.g,signal:control.signal,guard:guard.check,jump:()=>{}});
   let proof=false;
   const input='Use the local Library wiki to look up this question in the '+id+' manual. '+q+' Give only the supported answer (the number, exact option name, method name, stream or short phrase). If missing, say UNKNOWN. No online sources.';
   const start=Date.now(),uses=env.c.changed;
   const r=await runUnitAgent({endpoint,model,desktopTools:true,profileJson:'{}',modelContext:131072,modelOutputLimit:2400,control,
    activeSignal:control.signal,readCompletion,history:[],getSlots:()=>1,getViewUrl:()=>'',stripImages,stripPriorPageImages,
    maxSteps:6,thinking:'none',guardGenerated:guard.check,saveHistory:async h=>guard.check(h,'history'),fetchFn:process.argv.includes('--fresh')?((u,o)=>port.fetch(u,{...o,body:JSON.stringify({...JSON.parse(o.body),temperature:0,seed:2020})})):port.fetch.bind(port),
    runLegacyTool:async(name,args)=>{
     tools.push([name,args.action]);
     if(name!=='wiki'||!['read','search','index'].includes(args.action))throw Error('This is a read-only Library job.');
     const data=await desk.call(name,args);
     const decoded=JSON.parse(data);
     if(mixed){
      if(args.action==='search'&&decoded.results.some(x=>x.id===id&&x.snippet?.includes(anchor)))proof=true;
      if(args.action==='read'&&decoded.id===id&&data.includes(anchor))proof=true;
     }else if(data.includes(anchor))proof=true;
     return data;
    }
   },input);
   const norm=t=>t.toLowerCase().replace(/[^a-z0-9]/g,'');
   const correct=/^\d+$/.test(key)?(r.answer.match(/\d+/g)||[]).join('')===key:norm(r.answer).includes(norm(key));
   console.log(JSON.stringify({i,id,model,mode,tools,...(mixed?{sources:rows.length}:{}),proof,correct,status:r.trace.status,pass:correct&&proof&&r.trace.status==='completed',
    changed:env.c.changed-uses,answer:r.answer.slice(0,175),ms:Date.now()-start}));
  }
 }
}
if(require.main===module)work().catch(e=>{console.error(e);process.exitCode=1;});
