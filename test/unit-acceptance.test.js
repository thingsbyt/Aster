'use strict';
const test=require('node:test'),assert=require('node:assert/strict');const {WorkingBlockIndex}=require('../unit-loop'),{compactBrowseResult}=require('../unit-ingest'),{deliverFile,asksForFile}=require('../unit-delivery');
const msg=(id,content)=>({role:'tool',tool_call_id:id,content});
test('stale or moved context cards cannot replace a user direction or unrelated tool output',()=>{
 const bs=new WorkingBlockIndex();const a=msg('1','a'.repeat(700)),b=msg('2','b'.repeat(700));const m=[{role:'system',content:'policy'},a,b];const aId=bs.track(1,{message:a,chars:700}).id,bId=bs.track(2,{message:b,chars:700}).id;
 m.splice(1,1,{role:'user',content:'Important user direction'},{role:'assistant',content:'Summary'});
 assert.equal(JSON.parse(bs.apply('prune',{block_id:aId},m)).ok,false);assert.equal(m[1].content,'Important user direction');assert.equal(m[0].content,'policy');
 assert.equal(JSON.parse(bs.apply('prune',{block_id:bId},m)).ok,true);assert.match(m[3].content,/Pruned block/);assert.equal(m[2].content,'Summary');
});
test('pinning retains a complete assistant call/result group, not a detached tool message',()=>{
 const b=new WorkingBlockIndex(),a=msg('1','answer1'),s=msg('2','answer2'),c={role:'assistant',tool_calls:[{id:'1'},{id:'2'}]};const m=[c,a,s];const {id}=b.track(1,{message:a,chars:a.content.length});b.apply('pin',{block_id:id},m);assert.deepEqual(b.pinnedGroups(m),[[c,a,s]]);assert.equal(JSON.parse(b.apply('prune',{block_id:id},m)).ok,false);b.apply('unpin',{block_id:id},m);assert.deepEqual(b.pinnedGroups(m),[]);
});
test('short search responses retain explicit link bounds; clipped listings expose the first unseen raw offset',()=>{
 const links=[{number:1,text:'Paper',href:'https://example.org/p'}],url='https://example.org/search?q=x';const small=JSON.parse(compactBrowseResult('search_site',JSON.stringify({url,text:'Found.',links})).text);assert.equal(small.validLinkRange,'1..1');const text='Z'.repeat(3200)+'next raw character'+'A'.repeat(2300);const page=JSON.parse(compactBrowseResult('search_site',JSON.stringify({url,text,offset:100,total:10000,nextOffset:6600,links})).text);assert.equal(page.nextOffset,3300);assert.equal(text.slice(page.nextOffset-100,3318-100),'next raw character');
});
test('file handoff requires an explicit file request and a new edit; no writing for examples, drafts, or refusals',async()=>{
 assert.equal(asksForFile('Build a dashboard in one HTML file.'),true);assert.equal(asksForFile('How can I create a text file?'),false);assert.equal(asksForFile('Create a report file.', ['Do not save anything.']),false);assert.equal(asksForFile('Only a preview. Create a CSV file later.'),false);let reads=0;
 assert.equal(await deliverFile({input:'Create a file.',actions:[{ok:true,name:'read_page'}],readDraft:()=>{reads++;}}),null);assert.equal(reads,0);
});
test('delivery receipt requires approved current draft bytes; a false success string or mismatched version cannot pass',async()=>{
 const setup={input:'Write a text file.',actions:[{name:'draft_start_new',draftChanged:true,ok:true}]};const initial={version:0,name:'note.txt',matchingCopies:[]};for(const mode of ['accept','decline','stale','wrong-bytes']){let reads=0,reviews=0;const result=await deliverFile({...setup,readDraft:async()=>++reads===1?initial:{...initial,version:mode==='stale'?1:0,matchingCopies:mode==='wrong-bytes'?[]:['note.txt']},review:async a=>{reviews++;assert.deepEqual(a,{path:'note.txt',version:0});return mode==='decline'?'The sandbox file was not saved.':'Saved sandbox file: note.txt';}});assert.equal(result.ok,mode==='accept');assert.equal(reviews,1);}
});
test('a declined or interrupted draft is not sent for another save review',async()=>{let count=0;const d={input:'Save a file.',readDraft:async()=>({name:'a.txt',version:0,matchingCopies:[]}),review:()=>{count++;},actions:[{ok:true,draftChanged:true},{ok:false,name:'sandbox_save_draft'}]};assert.equal((await deliverFile(d)).attempted,false);d.actions.pop();assert.equal(await deliverFile({...d,current:()=>false}),null);assert.equal(count,0);});
