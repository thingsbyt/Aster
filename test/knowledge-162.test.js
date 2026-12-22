'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os'),path=require('node:path'),fs=require('node:fs');
const {UnitLibrary}=require('../unit-library'),{LocalWiki}=require('../local-wiki');
const {retrieve,auditViews}=require('../knowledge-search');
const {search}=require('../archive-retrieval');
const {database}=require('../private-record');
const {observation}=require('../context-flow');
const {LocalEncoder}=require('../local-encoder');
const {fieldGuide,createDesk}=require('../aster-tools');
const yes={review:async()=>true};
async function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aster-wiki-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'wiki.dat');
 const storage={isEncryptionAvailable:()=>true,encryptString:x=>Buffer.from(x),decryptString:x=>x.toString(),getSelectedStorageBackend:()=>'gnome_libsecret'};
 const codec=database(storage,'test-wiki'),library=await new UnitLibrary(dir).load();
 const open=()=>new LocalWiki({file,codec,library});
 const source=async(title,content)=>library.shelve({title,content,shelf:'reference',stability:'stable',provenance:'user'});
 const a=await source('Coastal research','Wind turbines generate electricity at the coast.');
 const b=await source('Utilities','Electricity is delivered across the public grid.');
 const page={action:'write',title:'Renewable power',summary:'Evidence for coastal wind power.',content:'Wind turbines can generate electricity.',sources:[{id:a.id,quote:a.content}],views:['Wind turbines','Electricity']};
 return {file,library,open,wiki:open(),a,b,page};
}
test('exact quotations, independent sources, tested questions and encrypted wiki restart',async t=>{
 const {open,wiki,page,file,a}=await fixture(t);
 const saved=await wiki.write(page,yes);
 assert.ok(saved.saved);
 assert.equal(saved.views[0].accepted,true);
 assert.ok(!fs.readFileSync(file,'utf8').includes('Renewable'));
 const again=open();assert.equal(again.read(saved.id).revision,1);
 assert.equal(again.read(saved.id).sources[0].id,a.id);
 assert.equal(again.read(a.id).pages[0],saved.id);
 assert.ok((await again.search({query:'Wind turbines'})).results.some(r=>r.id===saved.id));
 assert.equal(again.snapshot().unlinked.length,1);
});
test('review refusal, fabricated quotes, invalid references, secrets and stale inputs cannot write pages',async t=>{
 const {wiki,page,a,library}=await fixture(t);
 assert.equal((await wiki.write(page,{review:async()=>false})).saved,false);
 for(const patch of [{sources:[]},{sources:[{id:a.id,quote:'A statement made up.'}]},{links:['unknown']},{summary:'password=example_for_test'}]){
  await assert.rejects(wiki.write({...page,...patch},{review:()=>assert.fail()}));
 }
 await library.flagStale(a.id);await assert.rejects(wiki.write(page,yes),/fresh/);
 assert.equal(wiki.snapshot().pages.length,0);
});
test('source changes during review invalidate the proposal',async t=>{
 const {wiki,library,a,page}=await fixture(t);
 await assert.rejects(wiki.write(page,{review:async()=>{await library.markVerified(a.id,{content:'Updated source here.'});return true;}}),/changed/);
 assert.equal(wiki.snapshot().pages.length,0);
});
test('version checks, cross links, multiple citations, conflicts and removal',async t=>{
 const {wiki,library,a,b,page}=await fixture(t);
 const first=await wiki.write(page,yes);
 const sources=[...page.sources,{id:b.id,quote:b.content}];
 const other=await wiki.write({...page,title:'Distribution',sources,links:[first.id]},yes);
 assert.deepEqual(wiki.read(first.id).backlinks,[other.id]);
 assert.equal(wiki.read(other.id).sources.length,2);
 const update={...page,id:first.id,revision:1,conflict:'The estimated capacities disagree.'};
 await wiki.write(update,yes);await assert.rejects(wiki.write(update,yes),/revision/);
 const fresh=await wiki.search({query:'Wind turbines'});
 assert.ok(!fresh.results.some(r=>r.id===first.id));
 assert.ok((await wiki.run({action:'lint'},{})).entries.some(r=>r.id===first.id));
 assert.equal(wiki.remove(a.id),2);await library.remove(a.id);
 assert.equal(wiki.snapshot().pages.length,0);
 assert.equal(wiki.read(b.id).text,b.content);
});
test('stale source removes its derived material from search and triggers lint',async t=>{
 const {wiki,library,a,page}=await fixture(t);
 const p=await wiki.write(page,yes);
 await library.flagStale(a.id);
 assert.ok(wiki.read(p.id).problems.length);
 assert.ok(!(await wiki.search({query:'power'})).results.some(x=>x.id===p.id));
 assert.ok((await wiki.run({action:'lint'},{})).entries.some(r=>r.id===p.id));
});
test('a competing answer defeats a proposed view. One source alone cannot validate a view',async t=>{
 const {library,a,page}=await fixture(t);
 const checks=await auditViews(['public grid'],page.sources,library.list());
 assert.ok(!checks[0].accepted);assert.ok(!(await auditViews(['turbines'],page.sources,[a]))[0].accepted);
});
test('a deleted source cannot escape through an in-flight vector search',async t=>{
 const {wiki,library,a}=await fixture(t);
 wiki.encoder={encode:async()=>{await library.remove(a.id);return null;}};
 await assert.rejects(wiki.search({query:'Wind turbines'}),/changed during search/);
 assert.equal((await wiki.search({query:'wind'})).results.length,0);
});
test('semantic fallback stays local when no encoder is installed',async()=>{
 const enc=new LocalEncoder(null);
 const row={id:'Q',content:'Wind turbines produce electricity at the coast.'};
 assert.equal((await retrieve([row],{query:'turbines',encoder:enc})).method,'BM25');
 assert.equal((await retrieve([row],{query:'nohits',encoder:enc})).results.length,0);
 const ctrl=new AbortController();ctrl.abort();
 await assert.rejects(retrieve([row],{query:'turbines',signal:ctrl.signal}),/Stopped/);
});
test('large retrieval preserves offsets deep in text and finds equivalent model queries',async()=>{
 const content='word '.repeat(9300)+'line with unique flag AB-2277. '+'book '.repeat(1000);
 const r=await retrieve([{id:'z',content}],{query:'arbitrary wording',alternatives:['AB-2277']});
 const hit=r.results[0];assert.ok(hit.offset>44000);assert.match(hit.snippet,/AB-2277/);
 assert.equal(content.slice(hit.offset,hit.offset+hit.snippet.length),hit.snippet);
});
test('earliest archived facts survive a long session without embeddings',async()=>{
 const archive=Array.from({length:150},(_,i)=>({id:'x'+i,role:'tool',text:'The long record contains some words. '.repeat(450)}));
 archive[0].text='Account color spectrum WJ5X. '+archive[0].text;
 const hits=await search(archive,'spectrum WJ5X',{encode:()=>assert.fail('No vector needed')});
 assert.equal(hits[0].id,'x0');assert.equal(hits[0].offset,0);
});
test('large web result remains archived while local read tools have a stable excerpt cap',async()=>{
 let original;
 const text='w'.repeat(121000)+'rare-key';
 const short=await observation('read_page',text,async r=>{original=r[0].content;});
 assert.ok(short.length<=10500);assert.equal(original,text);
 for(const name of ['wiki','handbook','feeds','library_get'])assert.ok((await observation(name,text)).length<=10000);
});
test('desk tools use current sources, including changes on the next request',async t=>{
 const {wiki,page,library}=await fixture(t);
 const ctx={wiki,ui:{library:true},jump(){},...yes};
 const desk=createDesk(ctx);
 const saved=JSON.parse(await desk.call('wiki',page));
 const r=JSON.parse(await desk.call('wiki',{action:'read',id:saved.id}));
 assert.equal(r.title,page.title);
 await library.flagStale(page.sources[0].id);
 const n=JSON.parse(await desk.call('wiki',{action:'search',query:'renewable',scope:'pages'}));
 assert.equal(n.results.length,0);
});
test('tool catalog and self reference contain no task-specific strings',()=>{
 assert.equal(typeof require('../aster-handbook').shortcutFor,'undefined');
 const text=fieldGuide(false);
 assert.match(text,/self-handbook/);
 assert.ok(text.includes('\n\n'));assert.ok(!text.includes('\\n'));
 assert.doesNotMatch(text,/any exciting news today|where are the rss feeds|example\.org/i);
});
test('manual local probe gives the same options to each case and never runs a proposed call',async()=>{
 const {run}=require('../scripts/check-live-routing.cjs');
 const systems=new Set(),menus=new Set();let sent=0;
 const out=await run(async(url,opts)=>{
  assert.equal(opts.redirect,'error');
  if(url==='http://127.0.0.1:8081/v1/models')return Response.json({data:[{id:'probe'}]});
  assert.equal(url,'http://127.0.0.1:8081/v1/chat/completions');
  const req=JSON.parse(opts.body);
  assert.equal(req.tool_choice,'auto');assert.equal(req.messages.length,2);
  systems.add(req.messages[0].content);menus.add(JSON.stringify(req.tools));sent++;
  return Response.json({choices:[{message:{tool_calls:[{function:{name:'handbook',arguments:'{"action":"status"}'}}]}}]});
 });
 assert.equal(out.results.length,12);assert.equal(sent,12);
 assert.equal(systems.size,1);assert.equal(menus.size,1);
 assert.ok(out.results.every(r=>r.calls[0].action==='status'));
});
