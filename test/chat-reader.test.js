'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {ChatStore}=require('../chat-store');
const {readChatSnapshot,createVisits,readerStatus,controlDisplay,drawPage}=require('../chat-reader');

function deferred(){let resolve,reject;const promise=new Promise((ok,no)=>{resolve=ok;reject=no;});return {promise,resolve,reject};}

test('peeking at an actual saved chat transfers only literal transcript and leaves store bytes, task owner and history unchanged',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fw-peek-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=await new ChatStore(dir).load(),earlier=(await store.list()).activeId;
 await store.append(earlier,'user','Earlier notes');await store.append(earlier,'assistant','![image](https://invalid.example/a.png) <strong>literal</strong>');
 await store.saveHistory(earlier,[{role:'tool',content:'private tool history'}]);await store.updateProject(earlier,{goal:'private goal'});
 const answerId=(await store.get(earlier)).entries[1].id;await store.rateMessage(earlier,answerId,'like','private note');
 await store.saveAttachments(earlier,[{kind:'text',name:'local.txt',text:'attachment body'}]);
 const owner=await store.create();await store.startTask(owner.id,'Keep working');await store.saveHistory(owner.id,[{role:'user',content:'The owning task'}]);
 const before=await fs.readFile(store.file),summary=await store.list();
 assert.deepEqual(await readChatSnapshot(store,earlier),{id:earlier,title:'Earlier notes',entries:[{kind:'user',text:'Earlier notes'},{kind:'assistant',text:'![image](https://invalid.example/a.png) <strong>literal</strong>'}]});
 assert.deepEqual(await store.list(),summary);assert.equal((await store.list()).activeId,owner.id);assert.deepEqual(await fs.readFile(store.file),before);
 await assert.rejects(readChatSnapshot(store,'does-not-exist'),/not found/i);assert.equal((await store.list()).activeId,owner.id);
});

test('invalid chat ids fail before any read; empty chats stay empty',async()=>{
 let calls=0;const source={get:async id=>{calls++;return {id,title:'Empty',entries:[{kind:'tool',text:'not a transcript message'},null]};}};
 for(const id of [null,{},9,'','x'.repeat(129)])await assert.rejects(readChatSnapshot(source,id),/invalid/i);
 assert.equal(calls,0);assert.deepEqual(await readChatSnapshot(source,'valid'),{id:'valid',title:'Empty',entries:[]});assert.equal(calls,1);
});

function model(){const events=[],pending=[];const visits=createVisits({read(id){const d=deferred();pending.push(d);return d.promise;},begin:(id,title)=>events.push(['open',id,title]),show:x=>events.push(['show',x.id,x.title]),leave:()=>events.push(['leave']),fail:e=>events.push(['error',e.message])});return {events,pending,visits};}
const receipt=(id,title)=>({id,title,entries:[]});

test('rapid A→B→A visits apply only the newest read even for the same id; redundant clicks coalesce',async()=>{
 const {visits,pending,events}=model();const a=visits.open('a','A'),b=visits.open('b','B'),a2=visits.open('a','A again');await visits.open('a','A again');
 assert.equal(pending.length,3);pending[2].resolve(receipt('a','A fresh'));await a2;pending[1].reject(Error('stale error'));pending[0].resolve(receipt('a','A stale'));await Promise.all([a,b]);
 assert.deepEqual(events.filter(x=>x[0]==='show'||x[0]==='error'),[['show','a','A fresh']]);assert.equal(visits.id,'a');
});

test('return cancels in-flight delivery, including after a new visit; failed reads stay in reader and retry',async()=>{
 const {visits,pending,events}=model(),old=visits.open('x','X');visits.close();visits.close();assert.equal(visits.id,null);const b=visits.open('y','Y');
 pending[0].resolve(receipt('x','stale'));await old;pending[1].reject(Error('read failed'));await b;assert.equal(visits.id,'y');
 const retry=visits.open('y','Y');pending[2].resolve(receipt('unexpected','wrong owner'));await retry;const safe=visits.open('y','Y');pending[3].resolve(receipt('y','Y'));await safe;
 assert.deepEqual(events.filter(x=>['leave','error','show'].includes(x[0])),[['leave'],['error','read failed'],['error','Saved conversation unavailable.'],['show','y','Y']]);
});

test('attention requires a real question, stop request or completion; an ended task is not marked a success',()=>{
 assert.equal(readerStatus({running:true,status:'Waiting for your approval'}).state,'running');
 assert.equal(readerStatus({running:true,questionPending:true}).state,'question');
 assert.equal(readerStatus({running:true,questionPending:true,stopping:true}).state,'stopping');
 assert.equal(readerStatus({running:false,awaitingReply:true,questionPending:true}).state,'finishing');
 assert.deepEqual(readerStatus({running:false,questionPending:true}),{state:'ended',label:'Task ended'});
});

// This test double allows only textContent + element construction. Markup/URL APIs are errors.
function literalDom(){const made=[];const node=tag=>{const obj={tag,children:[],textContent:'',append(...c){this.children.push(...c);},replaceChildren(...c){this.children=c;}};Object.defineProperty(obj,'innerHTML',{set(){throw Error('markup forbidden');}});made.push(obj);return obj;};const doc={createElement:node,createDocumentFragment:()=>node('#fragment')},host=node('div');host.ownerDocument=doc;return {made,host};}
test('reader renders URLs and markup literally, pages boundedly and represents empty transcripts',()=>{
 const {made,host}=literalDom(),entries=Array.from({length:31},(_,k)=>({kind:k%2?'assistant':'user',text:k+' <img src=x> [Site](https://example.invalid)'}));
 let state=drawPage(host,entries);assert.equal(state.end,31);assert.ok(state.start>0&&state.pages>1);assert.equal(host.children[0].children.at(-1).children[1].textContent,entries.at(-1).text);
 state=drawPage(host,entries,-1);assert.equal(state.start,0);assert.equal(host.children[0].children[0].children[1].textContent,entries[0].text);assert.ok(state.end<31);
 assert.deepEqual([...new Set(made.map(x=>x.tag))].sort(),['#fragment','article','div','p','strong']);
 state=drawPage(host,[]);assert.equal(state.end,0);assert.match(host.children[0].children[0].textContent,/no saved messages/i);
});

test('takeback rail never implies page control from thinking, stale pointer on a finished task, or a status string',()=>{
 const info={owner:'Task A',running:true};assert.equal(controlDisplay(info).state,'working');assert.equal(controlDisplay(info).label,'Aster is working in Task A');assert.equal(controlDisplay({...info,questionPending:true}).detail,'Waiting for your answer.');
 const pointer={action:'drag',site:'preview'};assert.deepEqual(controlDisplay({...info,pointer}),{state:'controlling',label:'Aster is controlling this page',detail:'drag · preview · Task: Task A'});
 assert.equal(controlDisplay({...info,pointer,stopping:true}).state,'stopping');assert.deepEqual(controlDisplay({...info,pointer,stopping:true,running:false}),{state:'idle',label:'',detail:''});
 assert.equal(controlDisplay({...info,stopError:'Unconfirmed. Try again.'}).detail,'Unconfirmed. Try again.');
});
