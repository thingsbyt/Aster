'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const book=require('../aster-handbook');
const {createDesk,handbookNote,tools}=require('../aster-tools');
const {ReadingRoom,parseFeed}=require('../reading-room');
const {SiteGate}=require('../site-gate');
const {mapKernelCall}=require('../unit-kernel-tools');
const now=+new Date(2026,11,15,14,20),midnight=+new Date(2026,11,15);
const story=(title,key,time=now-500)=>({title,url:'https://example.org/'+key,time});
function setup(t,reader,opts={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aster-brief-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const hits=[],jumps=[];
 const room=new ReadingRoom(path.join(dir,'feeds'),null,async(f,signal)=>{hits.push(f.id);return reader(f,signal);});
 const gate=new SiteGate({list:()=>[],ask:()=>assert.fail('Unexpected request to approve a domain')});
 const desk=createDesk({room,gate,ui:Object.fromEntries(book.controlIndex.map(c=>[c.id,true])),clock:()=>now,interests:()=>[],notify:()=>{},jump:id=>jumps.push(id),confirm:()=>assert.fail('Unexpected check'),...opts});
 const ask=async (action,extra={})=>JSON.parse(await desk.call('feeds',{action,period:'today',...extra}));
 return {room,gate,hits,jumps,desk,ask};
}
test('handbook control metadata is available without recognizing any utterance',async t=>{
 const {desk,hits}=setup(t);
 assert.equal(book.shortcutFor,undefined);assert.equal(book.readerIntent,undefined);
 const ids=new Set(book.controlIndex.map(c=>c.id));
 assert.equal(ids.size,book.controlIndex.length);assert.ok(ids.size>=19);
 for(const c of book.controlIndex){
  const r=JSON.parse(await desk.call('handbook',{action:'read',id:c.id}));
  assert.equal(r.offered,c.label);assert.ok(handbookNote().includes(c.path));
 }
 assert.deepEqual(hits,[]);
});
test('handbook uses inspected state and independent search, never a missing button',async t=>{
 const {desk,jumps}=setup(t,null,{ui:{feeds:false}});
 const r=JSON.parse(await desk.call('handbook',{action:'search',query:'RSS feeds'}));
 assert.equal(r.results[0].id,'feeds');assert.equal(r.results[0].controls[0].available,false);
 assert.equal(r.offered,undefined);assert.deepEqual(jumps,[]);
 await assert.rejects(desk.call('feeds',{action:'headlines'}),/unavailable/);
});
test('only advertised actions map to desktop handlers, with no extra URLs or parameters',async t=>{
 const {desk}=setup(t);
 for(const tool of tools){
  const n=tool.function.name,a={action:tool.function.parameters.properties.action.enum[0]};
  assert.equal(mapKernelCall(n,a).kind,'error');
  assert.equal(mapKernelCall(n,a,true).kind,'legacy');
  assert.equal(mapKernelCall(n,{...a,url:'https://example.org'},true).kind,'error');
 }
 await assert.rejects(desk.call('wiki',{action:'remove',id:'x'}));
 await assert.rejects(desk.call('feeds',{action:'headlines',ids:['https://private.invalid']}));
});
test('catalog and saved subscriptions work locally. The model chooses one-time publishers',async t=>{
 const {room,ask,hits}=setup(t,()=>[]);
 assert.equal((await ask('catalog')).choices.length,21);
 assert.equal((await ask('following')).following.length,0);
 assert.ok((await ask('headlines')).choices.length);
 room.follow('world',true);
 assert.equal((await ask('following')).following[0].publisher,'BBC World');assert.deepEqual(hits,[]);
});
test('local midnight, deduplication and period filtering with no editorial selection',async t=>{
 const {room,ask}=setup(t,f=>f.id==='world'?[story('Fashion','a'),story('Old','b',midnight-1),story('Future','c',now+1),story('No date','d',0)]:
  [story('Robotics','e',midnight),story('Robotics','f',midnight),story('Other','e',midnight)],{interests:()=>[{text:'robotics'}]});
 room.follow('world',true);room.follow('hf',true);
 const data=await ask('headlines');
 assert.deepEqual(data.stories.map(r=>r.title),['Fashion','Robotics']);assert.deepEqual(data.interests,['robotics']);
 assert.equal((await ask('headlines',{period:'24h'})).total,3);
});
test('no automatic starter mix, one review for selected IDs, no subscription changes',async t=>{
 let ok=false;
 const {room,gate,hits,ask}=setup(t,f=>[story('Update '+f.name,f.id)],{confirm:f=>{assert.deepEqual(f.map(v=>v.id),['hf','arts']);return ok;}});
 const ids=['hf','arts'];
 assert.ok((await ask('headlines',{ids})).declined);assert.deepEqual(hits,[]);
 ok=true;
 const fresh=setup(t,f=>[story('Update '+f.name,f.id)],{confirm:()=>true});
 assert.equal((await fresh.ask('headlines',{ids})).checked.length,2);
 assert.deepEqual(fresh.room.state().following,[]);assert.deepEqual(room.state().following,[]);
 gate.setBlockNewSites(true);
 assert.equal((await ask('headlines',{ids})).blocked.length,2);assert.deepEqual(hits,[]);
});
test('site denials and scope still apply, even to subscriptions',async t=>{
 const {room,gate,ask,hits}=setup(t,()=>[]);
 room.follow('world',true);room.follow('hf',true);
 gate.setTaskScope(['huggingface.co']);gate.recordDenial('huggingface.co');
 assert.equal((await ask('headlines')).blocked.length,2);assert.deepEqual(hits,[]);
});
test('pages retain a stable snapshot for one task, with no repeated downloads',async t=>{
 const {room,ask,hits}=setup(t,()=>Array.from({length:30},(_,i)=>story('Story '+i,'s'+i)));
 room.follow('hf',true);
 const a=await ask('headlines'),b=await ask('headlines',{offset:a.nextOffset});
 assert.ok(a.nextOffset>0);assert.equal(hits.length,1);
 assert.notEqual(a.stories[0].url,b.stories[0].url);assert.ok(JSON.stringify(a).length<7500);
});
test('failure does not serve a cached story as fresh',async t=>{
 let ok=true;
 const {room,ask}=setup(t,()=>{if(ok)return [story('Yesterday','a')];throw Error('Offline');});
 room.follow('hf',true);await room.refresh('hf');ok=false;
 const r=await ask('headlines');assert.deepEqual(r.failed,['hf']);assert.equal(r.total,0);
});
test('abort stops queued feed work',async t=>{
 const ctrl=new AbortController();
 const {ask,hits}=setup(t,(f,s)=>{assert.equal(s,ctrl.signal);ctrl.abort();return [story('test','x')];},{signal:ctrl.signal,confirm:()=>true});
 await assert.rejects(ask('headlines',{ids:['world','hf','verge','jpl']}),/Stopped/);assert.equal(hits.length,1);
});
test('Atom prefers publication date over edits and strips unsafe links',()=>{
 const xml='<feed><entry><updated>2025-12-14T04:00:00Z</updated><published>2025-12-10T01:00:00Z</published><title>Sample</title><link href="https://example.org/a?utm_source=foo"/><summary><![CDATA[<strong>Plain</strong> text]]></summary></entry></feed>';
 const [r]=parseFeed(xml,'https://example.org/');assert.equal(r.time,Date.parse('2025-12-10T01:00:00Z'));assert.equal(r.summary,'Plain text');assert.equal(r.url,'https://example.org/a');
});
