'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const D=require('../pip-discovery'),R=require('../pip-resolver'),F=require('../pip-field'),H=require('../pip-field-host');
const {LocalWiki}=require('../local-wiki');
// Fixed tree for deterministic validation of the wrapper independently of
// search randomness. The measurement script instead starts from F.bank().
const model={...D.empty(),program:[6,6,['','bh',2],['p','p',0]]};
const gate=R.certify(model);
const titles=['Forest gardening calendar','Garden watering log','Fence repair instructions'];
const rows=titles.map((title,id)=>({id:String(id),title,shelf:'reference',freshness:'fresh',domains:['library.test'],
 content:'A measured observation from the garden. '.repeat(50),provenance:'fixture'}));
function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pip-titles-'));
 t.after(()=>fs.rmdirSync(dir));
 const data=structuredClone(rows);
 const library={list:({shelf,domain}={})=>structuredClone(data.filter(r=>(!shelf||r.shelf===shelf)&&(!domain||r.domains.includes(domain))))};
 const wiki=new LocalWiki({file:path.join(dir,'unused.json'),library});
 wiki.center={titleSuggestion:(pool,q)=>R.resolve(gate,pool,q)};
 return {wiki,data};
}
test('calibration uses separate challenges, stores thresholds, checks each selector and survives restart',()=>{
 assert.ok(gate&&R.valid(gate));
 assert.ok(gate.audited>=5&&gate.negative>0&&gate.audited+gate.negative<=gate.tried);
 const snapshot=JSON.stringify(gate),copy=JSON.parse(snapshot);
 assert.ok(R.valid(copy));
 for(const q of ['FGC','foerst grdening calender','forestgardeningcalendar'])
  assert.equal(R.resolve(copy,rows,q),rows[0]);
 assert.equal(R.resolve(copy,rows.slice().reverse(),'FGC'),rows[0]);
 assert.equal(JSON.stringify(copy),snapshot);
 assert.doesNotMatch(snapshot,/calendar|watering|instructions|gardening/);
 for(const patch of [{selectors:[]},{selectors:Array(2)},{selectors:gate.selectors.concat(gate.selectors[0])},
  {selectors:[{...gate.selectors[0],node:9}]},{selectors:[{...gate.selectors[0],query:'private'}]},
  {lead:0},{negative:0},{audited:gate.tried},{accepted:1},{memory:{...model,program:['','!',0]}},{notes:'private'},
  {score:.01,selectors:[{...gate.selectors[0],score:.01}]}]){
  const bad={...copy,...patch};
  assert.equal(R.valid(bad),false);assert.equal(R.resolve(bad,rows,'FGC'),undefined);
 }
 assert.equal(R.certify({...model,program:['','!',0]}),null);
});
test('abstain on ambiguous initials, anagrams, truncated tokens, conflicting revisions and excessive input',()=>{
 for(const q of ['FG','fgc','GFC','forestgardening','forestgardeningcalendar74','calendar gardening forest',
  'gardening calendar forest','forest management calendar','forestgardeningguide','',null,42,'!@#','x'.repeat(241)])
  assert.equal(R.resolve(gate,rows,q),undefined,String(q));
 const duplicate=[...rows,{title:'Forest-gardening calendar'}];
 assert.equal(R.resolve(gate,duplicate,'forestgardeningcalendar'),undefined);
 assert.equal(R.resolve(gate,[...rows,{title:'Frost gardening checklist'}],'FGC'),undefined);
 assert.equal(R.resolve(gate,[...rows,{title:'Annual forecast 2026'}],'annualforecast2027'),undefined);
 for(const pool of [null,[rows[0]],Array(5),[...rows,{title:'!'}],Array(513).fill(rows[0]),
    Array(128).fill({title:'x'.repeat(512)}),[...rows,{title:'x'.repeat(513)}]])
  assert.equal(R.resolve(gate,pool,'FGC'),undefined);
});
test('crowded initials abstain even when just one exact abbreviation survives the current scope',()=>{
 const titles=['Bright road tickets','Bank rate terms','Bus route map','Book event tickets','Community room taxes'];
 const rows=titles.map(title=>({title})),q='BRT';
 assert.equal(R.resolve(gate,rows,q),undefined);
 for(const removed of [0,1]){
  const live=rows.filter((_,i)=>i!==removed);
  assert.equal(R.resolve(gate,live,q),undefined);
  assert.equal(R.resolve(gate,live.reverse(),q),undefined);
 }
 const sparse=[rows[0],{title:'Country tax planning'},{title:'Where to park'}];
 assert.equal(R.resolve(gate,sparse,q),rows[0]);
});
test('a trained suggestion can recover mixed spacing and an internal typo, never a rival or a changed ID',async t=>{
 const {wiki}=setup(t);
 for(const q of ['forestgardneingcalendar','forestgrdeningcalendar','forestgarrdeningcalendar','forest gard ening claendar']){
  assert.equal(R.resolve(gate,rows,q),rows[0],q);
 }
 const q='forestgrdeningcalendar',hits=(await wiki.search({scope:'sources',query:q})).results;
 assert.equal(hits.length,1);
 assert.equal(hits[0].id,rows[0].id);
 assert.equal(hits[0].tentative,true);
 assert.equal(hits[0].snippet,rows[0].content.slice(0,520));
 const rival={title:'Forest gridening calendar'};
 for(const pool of [[rival,...rows],[...rows,rival]])
  assert.equal(R.resolve(gate,pool,q),undefined);
 for(const bad of ['forestgardeningcalenda','forestgardingcalendar','forestgardeningcalend2r','foestgardenngcalendar','forestgardeningcalendar3'])
  assert.equal(R.resolve(gate,rows,bad),undefined,bad);
 for(const bad of ['forestgrdeningcalendar2026','forestgardeningcalendar2027'])
  assert.equal(R.resolve(gate,[...rows,{title:'Forest gardening calendar 2026'}],bad),undefined,bad);
 const strict={...gate,score:1,lead:1,selectors:[{node:0,score:1,lead:1}]};
 assert.ok(R.valid(strict));
 assert.equal(R.resolve(strict,rows,q),undefined);
});
test('local suggestion only fills an empty result and gives traceable tentative text',async t=>{
 const {wiki}=setup(t);
 let seen;
 wiki.center.observeTitles=x=>{seen=x;};
 wiki.center.refine=()=>assert.fail('A tentative suggestion is not a verified passage');
 const result=await wiki.search({query:'FGC',scope:'sources'});
 assert.equal(result.total,1);assert.match(result.notice,/unconfirmed/);
 assert.deepEqual(seen,titles.map(title=>({title})));
 const [item]=result.results;
 assert.equal(item.id,rows[0].id);assert.equal(item.tentative,true);
 assert.deepEqual(item.matchedBy,['Pip title suggestion']);
 assert.equal(item.offset,0);assert.equal(item.snippet,rows[0].content.slice(0,520));
 assert.ok(!Object.hasOwn(item,'content')&&!Object.hasOwn(item,'summary'));
 wiki.center={titleSuggestion:()=>assert.fail('Existing results must bypass the resolver')};
 assert.ok((await wiki.search({query:'forest'})).results.length);
 assert.ok((await wiki.search({query:'FGC',alternatives:['garden']})).results.length);
 wiki.encoder={encode:async strings=>strings.map(()=>[1,0])};
 assert.ok((await wiki.search({query:'FGC'})).results.length);
});
test('search enforces current permissions, shelf, domain, freshness and page scope before suggestion or observation',async t=>{
 const {wiki,data}=setup(t);
 data[0].shelf='lesson';data[0].domains=['elsewhere.test'];data[0].freshness='needs_recheck';
 let seen;
 wiki.center.observeTitles=x=>{seen=x;};
 for(const limits of [{fresh:true},{domain:'library.test'},{shelf:'reference'},{scope:'pages'}]){
  seen=undefined;
  assert.deepEqual((await wiki.search({query:'FGC',...limits})).results,[]);
  if(seen)assert.ok(!seen.some(x=>x.title===rows[0].title));
 }
 assert.match((await wiki.search({query:'FGC'})).notice,/re-verification/);
 wiki.center.titleSuggestion=()=>rows[0];
 assert.deepEqual((await wiki.search({query:'FGC',fresh:true})).results,[]);
});
test('an in-flight deletion, changed shelf or added competitor invalidates a tentative suggestion',async t=>{
 for(const change of [a=>a.shift(),a=>a[0].shelf='routine',a=>a[0].domains=[],a=>a[0].content='changed',
   a=>a.push({...a[0],title:'Forest greenery contest',id:'competitor'})]){
  const {wiki,data}=setup(t);
  wiki.encoder={encode:async()=>{change(data);return null;}};
  wiki.center.observeTitles=()=>assert.fail('Stale titles escaped');
  await assert.rejects(wiki.search({query:'FGC',shelf:'reference',domain:'library.test'}),/changed during search/);
 }
});
test('the policy gate is checked on every title suggestion, including after a pause',()=>{
 const config={act:true,learn:true};
 const c={cfg:{playground:true},d:{discovery:{...F.bank(),resolver:gate}},g:{enabled:()=>true},s:{lab:{},policy:()=>config},school:{stopped:false}};
 assert.equal(H.resolve(c,rows,'FGC'),rows[0]);
 for(const [obj,k,v] of [[config,'act',false],[config,'learn',false],[c.g,'enabled',()=>false],[c,'error',true],
   [c.school,'stopped',true],[c.school,'closed',true],[c.cfg,'playground',false],[c.s.lab,'error',true],
   [c.d.discovery,'enabled',false],[c.d.discovery,'resolver',null]]){
  const prior=obj[k];obj[k]=v;
  assert.equal(H.resolve(c,rows,'FGC'),undefined,k);obj[k]=prior;
 }
 assert.equal(c.fieldUses,1);
});
