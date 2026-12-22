'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createRunJournal}=require('../run-journal');
const {createRunNotes,fullTranscript,failureReason}=require('../run-copy');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {ChatStore}=require('../chat-store');
const {database}=require('../private-record');
const fakeOS={isEncryptionAvailable:()=>true,encryptString:x=>Buffer.from(x),decryptString:b=>b.toString(),getSelectedStorageBackend:()=>'gnome_libsecret'};
function setup(){
 const vault=new SecretVault({safeStorage:fakeOS});boundary(vault);
 const journal=createRunJournal(),notes=createRunNotes(),box={children:[]};
 journal.reset('a',false);
 return {vault,journal,notes,box,emit:(type,value)=>journal.event(type,value,box),
  text:(chat={id:'a'})=>fullTranscript({chat,...journal.collect(box,'a')},vault,notes).text};
}

test('Copy full run identifies the current desktop build independently of saved task or renderer metadata',()=>{
 const {vault}=setup(),version=require('../package.json').version;
 for(const restored of [true,false]){
  const copy=fullTranscript({chat:{id:'a',version:'stale'},restored,appVersion:'forged',
    items:[{label:'Aster',text:'Checked.'}]},vault,undefined);
  assert.equal(copy.text.split('\n')[0],'Aster | Full run | Copied in v'+version);
  assert.equal(copy.text.includes('Reopened chat.'),restored);
  assert.doesNotMatch(copy.text,/stale|forged/);
 }
});

function post(box,text,{kind='assistant',local=false}={}){
 const el={previousElementSibling:box.lastElementChild,
  matches:s=>s.includes('.message')||local&&s==='.local-model-reply',classList:{contains:c=>c===kind},
  querySelector:s=>s==='.message-content'?{textContent:text}:null};
 box.children.push(el);box.lastElementChild=el;
}

test('an identical public receipt and reply export once in either order, even with strict checks',()=>{
 const summary='One-time selected on the public form. Fee option selected on the public form. I highlighted the Venmo button on the merchant page. Check the order and total, then click the highlighted button yourself. I did not open or authorize the wallet.';
 for(const replyFirst of [false,true]){
  const {journal,box,vault,emit}=setup();
  for(const group of require('../credential-context').GROUPS)vault.contextGuard.vote(vault.contextGuard.ticket(group),true);
  post(box,'Earlier public result.');
  emit('task-running',true);
  emit('tool-outcome',{name:'click_control',result:'returned'});
  if(replyFirst)post(box,summary);
  emit('unit-receipt',{status:'incomplete',paymentReview:true,summary});
  if(!replyFirst)post(box,summary);
  emit('unit-meter',{footer:'[unit-meter] step=7/200 | ctx=10.9k/131.1k (8%) | calls=7 (0 err)'});
  emit('task-running',false);
  const {text,redactions}=fullTranscript({chat:{id:'a'},...journal.collect(box,'a')},vault);
  assert.equal(redactions,0,text);
  assert.match(text,/Earlier public result\..*Tool: click_control \/ returned/s);
  assert.match(text,/Receipt: awaiting your payment review\n/);
  assert.ok(text.includes('Aster: '+summary));
  assert.equal(text.split(summary).length,2);
 }
});

test('only the local visibility notice can enter the journal, including reopened chats',()=>{
 const {emit,box,text}=setup();
 const summary='Reply shown only on this device for this session. Ref ffe10000-0123-4123-8834-abcdef012345';
 emit('task-running',true);
 emit('unit-receipt',{status:'completed',summary});
 post(box,'SessionCanary',{local:true});
 const live=text();
 assert.match(live,/Receipt: completed \/ Reply shown locally for this session/);
 assert.doesNotMatch(live,/SessionCanary|ffe10000|withheld|Privacy filter/);
 post(box,summary);
 assert.match(text(),/Aster: Reply shown locally for this session/);
 assert.doesNotMatch(text(),/SessionCanary|ffe10000|withheld|Privacy filter/);
});

test('different receipt text and previous replies survive, duplicate secrets stay private',()=>{
 const {emit,box,text}=setup();
 post(box,'Public goal');
 emit('task-running',true);
 emit('unit-receipt',{status:'completed',summary:'Public goal'});
 post(box,'A different response');
 const summary='my password is CanaryXYZ78!';
 emit('unit-receipt',{status:'completed',summary});
 post(box,summary);
 assert.match(text(),/Aster: Public goal.*Receipt: completed \/ Public goal.*Aster: A different response/s);
 assert.doesNotMatch(text(),/CanaryXYZ78/);
});

test('full copy retains real decision explanations without disturbing the visible conversation',()=>{
 const {emit,text,notes}=setup();
 emit('task-running',true);
 const note=notes.add('a','Director','Switched to fresh controls.');
 emit('guardian-work',{role:'director',kind:'recover',note,chatId:'a'});
 emit('tool-outcome',{name:'read_page',result:'unconfirmed',raw:'HIDDEN'});
 emit('run-decision',{gate:'Approval',outcome:'paused',reason:'Requires approval',target:'HIDDEN'});
 emit('unit-meter',{footer:'4 requests'});
 emit('task-running',false);
 assert.match(text(),/Started.*Director: Trying another route.*Switched to fresh controls.*Tool: read_page.*Decision: Approval.*Usage: 4 requests.*Ended/s);
 assert.doesNotMatch(text(),/HIDDEN/);
 assert.equal(notes.read('b','Director',note),undefined);
 assert.equal(notes.read('a','Defender',note),undefined);
 notes.reset('b');assert.doesNotMatch(text(),/Switched to fresh/);
});

test('changing review details survive repeated snapshots and do not repeat unchanged checks',()=>{
 const {emit,text}=setup();
 const r={stage:'working',lines:[{name:'Source',state:'seen',detail:'One source'}],
  trace:[{label:'Confirm',state:'seen',detail:'Looked up'}],experiment:{status:'Learning',workers:[{name:'Alternate',detail:'Different method'}]}};
 emit('oversight',r);emit('oversight',r);r.lines[0].detail='Two sources';emit('oversight',r);
 const s=text({id:'a',task:{oversight:r,status:'completed'}});
 assert.match(s,/Looked up.*One source.*Different method.*Two sources/s);
 assert.equal(s.match(/Check: Source/g).length,2);
 assert.equal(s.match(/Looked up/g).length,1);
});

test('receipts include results, discrepancies and advice without raw payloads or private memory proposals',()=>{
 const {emit,text}=setup();
 emit('task-running',true);
 emit('unit-receipt',{status:'completed',summary:'Final review',verifiedResults:[{summary:'Total was 42',raw:'UNWANTED'}],
  verificationDiscrepancies:[{message:'Answer omitted units'}],semanticVerification:{issues:[{concern:'Check rounding'}]},
  specialistBallots:[{name:'Verifier',skill:'UNWANTED'}],memoryProposals:[{text:'UNWANTED'}]});
 assert.match(text(),/Final review.*Total was 42.*Answer omitted units.*Check rounding.*Verifier/s);
 assert.doesNotMatch(text(),/UNWANTED/);
});

test('the selected chat alone contributes evidence, reports and activity',()=>{
 const {emit,journal,box,text}=setup();
 emit('guardian-work',{chatId:'other',role:'defender',kind:'recover'});
 emit('activity','IGNORED');
 const chat={id:'a',profile:'HIDDEN',history:['HIDDEN'],sandboxFiles:[{data:'HIDDEN'}],
  agentReports:[{label:'Scout',assignment:'Review sources',report:'Done',image:'HIDDEN'}],
  evidence:[{chatId:'other',excerpt:'HIDDEN'},{chatId:'a',ref:'E1',title:'Citation',excerpt:'Confirmed amount',note:'HIDDEN'}]};
 const s=text(chat);
 assert.match(s,/Scout.*Review sources.*Done.*Citation.*Confirmed amount/s);
 assert.doesNotMatch(s,/HIDDEN|IGNORED|Trying another route/);
 assert.throws(()=>journal.collect(box,'other'),/Chat changed/);
 journal.reset('other',false);assert.deepEqual(journal.collect(box,'other').items,[]);
});

test('links, synthetic credentials and unknown labels never bypass the normal privacy checks',()=>{
 const {vault}=setup();
 const {text,redactions}=fullTranscript({chat:{id:'a'},items:[
  {label:'Aster',text:'Public https://example.org/doc?signature=NEVER1#NEVER2'},
  {label:'Draft',text:'password=NEVER3'},{label:'Input',text:'NEVER4'},
  {label:'Result',text:'https://NEVER5:NEVER6@example.org/path'},
  {label:'You',text:'Keep this line.'}]},vault);
 assert.doesNotMatch(text,/NEVER/);assert.equal(redactions,3);
 assert.match(text,/Keep this line/);
});

test('an offset-dependent finding cannot erase an entire long run or mask the original tool fault',()=>{
 const {vault}=setup(),chat={id:'a'};
 const items=Array.from({length:188},(_,n)=>({label:'Activity',text:'Checking the visible controls in this tab '+n+'.'}));
 items[0]={label:'You',text:'Look at the page.'};
 items[10]={label:'Activity',text:'Action failed: toolOrigin is not defined'};
 items[120]={label:'Aster',text:'Check the amount and frequency yourself. I sent no payment input.'};
 items[121]={label:'Tool',text:'click_control / returned'};
 items[187]={label:'Task',text:'Run ended.'};
 const copy=()=>fullTranscript({chat,items},vault);
 // Align a word with the detector's overlapping window. The partial
 // word and a neighboring tool name trigger a check only at this offset.
 const prefix=()=>fullTranscript({chat,items:items.slice(0,120)},vault).text;
 items[45].text+=' '.repeat(7680-prefix().length-'\n\nAster: C'.length-1)+'X';
 const wire=prefix()+'\n\nAster: '+items[120].text+'\n\nTool: '+items[121].text;
 assert.equal(wire.slice(7680,7684),'heck');
 assert.ok(vault.contextGuard.checkTree(wire).blocked);
 const out=copy();
 assert.ok(out.redactions>0&&out.redactions<=4);
 assert.match(out.text,/Look at the page.*toolOrigin is not defined.*Task: Run ended/s);
 assert.ok(!vault.inspect(out.text,true)&&!vault.contextGuard.checkTree(out.text).blocked);
});

test('a long export still withholds credentials in distant entries and a same-speaker continuation',()=>{
 const {vault}=setup();
 const items=Array.from({length:220},(_,n)=>({label:'Activity',text:'Observing a public page and recording the result for step '+n}));
 items[8]={label:'You',text:'My password is'};
 items[13]={label:'You',text:'NeverPrintTheContinuation'};
 items[156]={label:'Draft',text:'api_key=NeverPrintThisValue'};
 items[197]={label:'Tool',text:'view_page / failed'};
 const out=fullTranscript({chat:{id:'a'},items},vault);
 assert.doesNotMatch(out.text,/NeverPrint/);
 assert.match(out.text,/Tool: view_page \/ failed/);
 assert.ok(!vault.inspect(out.text,true)&&!vault.contextGuard.checkTree(out.text).blocked);
});

test('empty, oversized and uncleared transcripts fail without silently truncating text',()=>{
 const {vault}=setup(),args={chat:{id:'a'},items:[]};
 assert.throws(()=>fullTranscript(args,vault),/no run/);
 args.items.push({label:'Activity',text:'x'.repeat(8000001)});
 assert.throws(()=>fullTranscript(args,vault),/limit/);
 assert.throws(()=>fullTranscript(args,{locked:true}),/unavailable/);
 args.items[0].text='hello';
 assert.throws(()=>fullTranscript(args,{scrubText:t=>t,inspect:()=>true}),/Nothing copied/);
});

test('journal reports overflow explicitly, without losing earlier entries',()=>{
 const {journal,emit,box}=setup();
 for(let i=0;i<16002;i++)emit('tool-outcome',{name:'tool',result:String(i)});
 const {items,partial}=journal.collect(box,'a');
 assert.equal(partial,true);assert.match(items.at(-1).text,/^2 additional/);
 assert.equal(items[0].text,'tool / 0');
});

test('reopened encrypted synthetic chat has the latest recorded actions and checks without writing a new journal',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aster-copy-fixture-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const open=()=>new ChatStore(dir,database(fakeOS,'chats')).load();
 let db=await open();const {activeId:id}=await db.list();
 await db.append(id,'user','Check my fixture');await db.startTask(id,'test');
 await db.taskAction(id,'sandbox_read',false,'Permission denied on HIDDEN');
 await db.taskAction(id,'sandbox_list',true,'HIDDEN');
 await db.saveOversight(id,{stage:'completed',lines:[{name:'Found',state:'seen',detail:'Verified directory'}]});
 await db.finishTask(id,'completed');
 const file=db.file,bytes=fs.readFileSync(file);
 assert.doesNotMatch(bytes.toString(),/Verified directory|Check my fixture/);
 db=await open();
 const chat=await db.get(id);
 const {vault}=setup();
 const {text}=fullTranscript({chat,items:chat.entries.map(e=>({label:'You',text:e.text})),restored:true},vault);
 assert.match(text,/Reopened chat.*Check my fixture.*sandbox_read.*Permission denied.*sandbox_list.*Verified directory/s);
 assert.doesNotMatch(text,/HIDDEN/);assert.deepEqual(fs.readFileSync(file),bytes);
 assert.equal(failureReason('unexpected HIDDEN'),'');
});

test('production IPC checks sender and chat both before and after the read and does not write on failure',async()=>{
 const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
 const snippet=main.slice(main.indexOf("ipcMain.handle('copy-full-run'"),main.indexOf("ipcMain.handle('copy',"));
 const {vault,notes}=setup(),writes=[];let click;
 const scope={ipcMain:{handle:(name,fn)=>{assert.equal(name,'copy-full-run');click=fn;}},
  trusted:e=>{if(!e.trusted)throw Error('untrusted');},activeChatId:'a',fullTranscript,runNotes:notes,secretVault:vault,reviewHolds:{list:()=>[]},
  chats:{get:async id=>({id})},clipboard:{writeText:value=>writes.push(value)}};
 vm.runInNewContext(snippet,scope);
 const items=[{label:'Aster',text:'answer'}];
 await click({trusted:true},'a',items,false);
 assert.match(writes[0],/Aster: answer/);
 await assert.rejects(click({},'a',items,false),/untrusted/);
 await assert.rejects(click({trusted:true},'b',items,false),/changed/);
 await assert.rejects(click({trusted:true},'a',[],false),/no run/);
 scope.chats.get=async id=>{scope.activeChatId='b';return {id};};
 await assert.rejects(click({trusted:true},'a',items,false),/changed/);
 assert.equal(writes.length,1);
});
