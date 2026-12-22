'use strict';
// Synthetic corpus only. Same questions and unmodified raw sources for all engines.
// No generated views, page links, live services or pre-filled model responses.
const {LocalEncoder}=require('../local-encoder'),{retrieve}=require('../knowledge-search');
const {UnitLibrary}=require('../unit-library');
const encoder=new LocalEncoder();
const pairs=[
 ['The veterinarian vaccinates kittens each spring.','When do baby cats receive shots?'],
 ['The city bus terminates beside the railway station.','Where does public transportation stop near trains?'],
 ['Insulate the attic with mineral wool.','How can heat escape through my roof be reduced?'],
 ['The bicycle mechanic repairs punctured tires.','Who fixes flats on a bike?'],
 ['A dentist removes cavities and fits crowns.','My tooth hurts. Who should I see?'],
 ['Slow cooked beans provide dietary protein.','Which legumes are a good meat substitute?'],
 ['A library membership lets residents borrow novels.','How can someone check out fiction?'],
 ['Wind turbines generate electricity at the coast.','Offshore renewable power generation'],
 ['A violinist performs in the orchestra.','Who plays a string instrument at the concert?'],
 ['The bakery prepares loaves before sunrise.','When is fresh bread made?'],
 ['Cloud droplets freeze into tiny ice crystals.','How does snow form?'],
 ['The pediatrician monitors infant growth.','Who checks a baby for healthy development?'],
 ['Route KJ-742 has a 17 minute layover.','KJ-742'],
 ['Project cyan-354 uses the east hall.','cyan-354'],
 ['The temporary batch marker is R8Z98Q.','R8Z98Q'],
 ['Daily backups run at 8 am. Policy D17.','Policy D17'],
 ['The bookstore closes early on Tuesdays.','bookstore closes early'],
 ['The freight train stops at Junction 52.','Junction 52'],
 ['A baker repairs an old stone oven.','old stone oven'],
 ['The dental clinic needs a new air filter.','clinic air filter'],
 ['The mechanic commutes to the office by bus.','commutes to the office'],
 ['Fruit bats navigate at night.','fruit bats']
];
(async()=>{
 const lib=new UnitLibrary('.');
 lib.data.entries=pairs.map(([content],i)=>({id:'d'+i,title:'Record '+(i+1),content,tags:[],domains:[],provenance:'fixture',shelf:'reference',stability:'stable',verifiedAt:'2025-01-01T00:00:00Z'}));
 const rows=lib.list(),tests=[];
 for(const [i,[,query]] of pairs.entries()){
  const test={kind:i<12?'paraphrase':'literal',query,correct:'d'+i};
  for(const m of ['previous','lexical','dense','hybrid']){
   const t=performance.now();
   const r=m==='previous'?lib.search({query}):await retrieve(rows,{query,mode:m,encoder});
   if(['dense','hybrid'].includes(m)&&!r.vectorCount)throw Error('MiniLM unavailable');
   test[m]={rank:r.results.findIndex(x=>x.id===test.correct)+1,ms:Math.round(performance.now()-t)};
  }
  tests.push(test);
 }
 const score={};
 for(const kind of ['paraphrase','literal'])for(const m of ['previous','lexical','dense','hybrid']){
  const v=tests.filter(t=>t.kind===kind).map(t=>t[m]);
  score[kind+' '+m]={n:v.length,top1:v.filter(x=>x.rank===1).length,top3:v.filter(x=>x.rank>0&&x.rank<=3).length};
 }
 const text='bright oak timber desk apple juice water field walking paper '.repeat(1000);
 const archive=Array.from({length:40},(_,i)=>({id:'p'+i,role:'user',text}));
 const needles=[];
 for(const i of [0,1,9,20,36,39]){
  const key='WQ-'+(30591+i*173),pos=(i*4319)%56000;
  archive[i].text=text.slice(0,pos)+' '+key+' handoff color jade. '+text.slice(pos);
  needles.push({key,i});
 }
 const recovery=[];
 for(const {key,i} of needles){
  const result=await require('../archive-retrieval').search(archive,key,encoder);
  const best=result[0];
  recovery.push(best?.id==='p'+i&&best.excerpt.includes(key+' handoff color jade')&&archive[i].text.slice(best.offset).startsWith(best.excerpt));
 }
 console.log(JSON.stringify({score,large:{whitespaceWords:archive.reduce((n,x)=>n+x.text.trim().split(/\s+/).length,0),recovery},tests},null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>encoder.stop());
