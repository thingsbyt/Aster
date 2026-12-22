'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {tmpdir}=require('node:os'),path=require('node:path'),fs=require('node:fs/promises');
const {interests,duplicate,fromEntries}=require('../interests');
const {normalizeMemoryProposal}=require('../memory-policy');
const {retrieveMemories}=require('../memory-retrieval');
const {Store}=require('../store');
const {ReadingRoom,catalog,parseFeed,article}=require('../reading-room');
const storage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'gnome_libsecret',encryptString:v=>Buffer.from(v),decryptString:v=>v.toString()};
async function fixture(fn){
 const dir=await fs.mkdtemp(path.join(tmpdir(),'aster-personal-'));
 try{await fn(dir);}finally{await fs.rm(dir,{force:true,recursive:true});}
}
test('An explicit interest can be proposed using unfamiliar topics. Direct save is scoped to its own clause',()=>{
 const a=interests("I like Vextra. Remember that I love film restoration. I'm into botany.");
 assert.deepEqual(a.map(x=>x.save),[false,true,false]);
 assert.equal(a[0].quote,'I like Vextra');
 assert.deepEqual(interests('i like local AI'),[{quote:'i like local AI',save:false}]);
 assert.ok(duplicate([{text:'I enjoy local AI'}],'I love local ai'));
});
test('No silent learning from a transient remark, a third party, a denial, credentials or quoted text',()=>{
 for(const text of ['I like that one.','I like concise answers.','Do not save this. I like jazz.',
  'He said I love astronomy.', 'I love that!','I love my password','I like it today.','Translate this. I like jazz.',
  'I like http://invalid.invalid', 'I like anything. Don’t remember this.','Remember that I like my password secret.'])
   assert.deepEqual(interests(text),[],text);
});
test('Three similar user requests suggest one topic, without counting a double-logged current question or assistant text',()=>{
 const a={kind:'user',text:'Look up Project Sequoia'},b={kind:'user',text:'Tell me about Project Sequoia.'};
 const c={kind:'user',text:'Any updates on Project Sequoia?'};
 assert.equal(fromEntries(c.text,[a,{...b,kind:'assistant'},c]),null);
 assert.equal(fromEntries(c.text,[a,b,c]).text,'Project Sequoia');
 assert.equal(fromEntries(c.text,[a,b,c]).category,'interest');
 assert.equal(fromEntries(c.text,[a,b,c,c]),null);
 assert.equal(fromEntries('Look up my account',[a,b]),null);
});
test('Memory proposal IDs are unique within a category. Interests are recalled for relevant recommendations',()=>{
 const rows=['lunar imaging','baseball'].map(text=>normalizeMemoryProposal({text,category:'interest'}));
 assert.notEqual(rows[0].id,rows[1].id);
 assert.deepEqual(retrieveMemories(rows,'solve the equation'),[]);
 assert.equal(retrieveMemories(rows,'what do I like?').length,2);
 assert.equal(retrieveMemories(rows,'news on lunar imaging')[0].text,'lunar imaging');
});
test('Saved interests support edit, encrypted reload and delete',()=>fixture(async folder=>{
 const open=()=>new Store(folder,require('../private-record').database(storage,'memory')).load();
 const s=await open();const row=await s.add('memories',{text:'night photography',category:'interest'});
 await s.updateMemory(row.id,{text:'film photography',category:'interest'});
 assert.ok(!(await fs.readFile(s.file,'utf8')).includes('film photography'));
 const other=await open();assert.equal(other.list().memories[0].text,'film photography');
 await other.remove('memories',row.id);assert.deepEqual((await open()).list().memories,[]);
}));
const base='https://example.org/feed';
test('Stock feeds are unique HTTPS subscriptions in six groups',()=>{
 assert.equal(catalog.length,21);assert.equal(new Set(catalog.map(f=>f.id)).size,21);
 assert.equal(new Set(catalog.map(f=>f.group)).size,6);
 for(const x of catalog)assert.equal(new URL(x.url).protocol,'https:');
});
test('RSS, Atom and RDF support CDATA, alternate links, dates, title text and duplicate removal',()=>{
 const row='<item><title><![CDATA[<b>A &amp; B</b>]]></title><link>https://example.org/story?utm_source=ad</link><pubDate>2026-09-01</pubDate></item>';
 const rss=parseFeed('<rss><channel>'+row+row+'</channel></rss>',base);
 assert.deepEqual(rss,[{title:'A & B',url:'https://example.org/story',time:Date.parse('2026-09-01')}]);
 const atom=parseFeed('<feed><entry><link rel="self" href="a"/><link rel="alternate" href="/story"/><title>One <b>two</b></title></entry></feed>',base);
 assert.equal(atom[0].url,'https://example.org/story');assert.equal(atom[0].title,'One two');
 assert.equal(parseFeed('<rdf:RDF>'+row+'</rdf:RDF>',base).length,1);
});
test('Untrusted feed content cannot execute HTML, target private addresses or expand DTDs',()=>{
 for(const url of ['javascript:alert(1)','file:///x','http://example.org','https://127.0.0.1','https://user:pass@example.org','https://[::1]/','https://example.org:1234'])
  assert.equal(article(url,base),null);
 assert.throws(()=>parseFeed('<!DOCTYPE rss><rss/>',base));
 assert.throws(()=>parseFeed('<html/>',base));
 assert.throws(()=>parseFeed('<rss>'+'<a>'.repeat(60),base));
});
test('Only followed catalog IDs can fetch. IDs persist encrypted, stories stay in memory, refresh failure preserves earlier headlines',()=>fixture(async dir=>{
 let calls=0;const file=path.join(dir,'list'),codec=require('../private-record').database(storage,'reading-list');
 const room=new ReadingRoom(file,codec,async()=>{if(calls++)throw Error();return [{title:'sample',url:base,time:0}];});
 assert.throws(()=>room.follow('https://example.org',true));await assert.rejects(room.refresh('openai'));
 room.follow('openai',true);room.follow('openai',true);assert.equal(calls,0);
 await room.refresh('openai');await room.refresh('openai');
 assert.equal(room.state().following[0].items.length,1);assert.ok(room.state().following[0].error);
 const content=await fs.readFile(file,'utf8');assert.ok(!content.includes('openai')&&!content.includes('sample'));
 const reopened=new ReadingRoom(file,codec);assert.deepEqual(reopened.state().following,[{id:'openai',items:[]}]);
 reopened.follow('openai',false);assert.deepEqual(new ReadingRoom(file,codec).state().following,[]);
}));
test('Removing a feed while it loads cannot revive it',()=>fixture(async dir=>{
 let complete;const r=new ReadingRoom(path.join(dir,'list'),null,()=>new Promise(resolve=>complete=resolve));
 r.follow('hf',true);const p=r.refresh('hf');r.follow('hf',false);complete([{title:'old'}]);await p;
 assert.equal(r.state().following.length,0);
}));
test('Desktop saves only a requested quoted fact. Other model suggestions stay pending or require review',()=>fixture(async dir=>{
 const src=await fs.readFile(path.resolve(__dirname,'../main.js'),'utf8');
 const store=await new Store(dir).load(),pendingMemoryProposals=[];
 const context={store,pendingMemoryProposals,currentUserEvidence:[],currentAutoMemoryCount:0,
  interestMemory:require('../interests'),...require('../memory-policy'),
  containsSecretLike:require('../unit-specialists').containsSecretLike,controller:null,control:null,
  event(){},recordDecision(){}};
 const source=src.slice(src.indexOf('function queueMemoryProposal('),src.indexOf('function syncSessionSettings('))+
  'async function suggest(args){const name="remember";'+
  src.slice(src.indexOf("if(name==='remember'&&store.list().settings.autoMemory)"),src.indexOf('    const existingSkill=name==='))+
  "return 'review';}";
 const save=require('node:vm').runInNewContext(source+'\nsuggest',context);
 const say=async (message,text)=>{context.currentUserEvidence=[message];return save({text,source_quote:text,category:'interest'});};
 await store.setAutoMemory(false);
 assert.equal(await say('Remember that I like baseball.','I like baseball.'),'review');
 assert.equal(store.list().memories.length,0);
 await store.setAutoMemory(true);
 const msg='Remember that I like astronomy. I love pottery.';
 await say(msg,'I like astronomy.');await say(msg,'I love pottery.');
 assert.deepEqual(store.list().memories.map(r=>[r.text,r.category]),[['I like astronomy.','interest']]);
 assert.deepEqual(pendingMemoryProposals.map(p=>p.text),['I love pottery.']);
 await say(msg,'I love pottery.');assert.equal(pendingMemoryProposals.length,1);
 await assert.rejects(say('I enjoy my afternoon walk.','This is invented.'),/exact quote/);
 await assert.rejects(say('Do not remember this. I enjoy my afternoon walk.','I enjoy my afternoon walk.'),/not to save/);
}));
