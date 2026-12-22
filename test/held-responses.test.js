'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createHeldResponses}=require('../held-responses');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {recovery}=require('../generated-privacy');
const {fullTranscript}=require('../run-copy');
const fake='ghp_'+'Q'.repeat(32);
function fixture(){
 const v=new SecretVault(),guard=boundary(v).check,events=[],messages=[];
 const held=createHeldResponses({vault:()=>v,guard,notify:m=>events.push(m)});
 const recover=recovery(guard,(...a)=>messages.push(a),(k,s)=>held.add('test',k,s));
 return {v,guard,events,messages,held,recover};
}
test('redacted local review survives the third held response and enters only a user-requested transcript',()=>{
 const {recover,held,events,messages,v}=fixture();
 const msg=()=>({role:'assistant',content:'The public draft\n'+fake+'\nA second paragraph',reasoning_content:'internal marker'});
 assert.ok(recover(msg()).retry);assert.ok(recover(msg()).retry);
 assert.throws(()=>recover(msg()),{code:'PRIVATE_OUTPUT'});
 const rows=held.list('test');assert.equal(rows.length,3);
 assert.match(rows[0].text,/public draft/);assert.match(rows[0].text,/second paragraph/);
 assert.doesNotMatch(JSON.stringify(rows),new RegExp(fake+'|internal marker'));
 assert.doesNotMatch(JSON.stringify({events,messages}),/public draft|internal marker|QQQQ/);
 const transcript=fullTranscript({chat:{id:'test'},items:[],held:rows},v);
 assert.match(transcript.text,/Recent withheld responses/);assert.match(transcript.text,/public draft/);
 assert.doesNotMatch(transcript.text,/internal marker|QQQQ/);
 assert.equal(held.count('other'),0);assert.deepEqual(held.list('other'),[]);
 held.clear('test');assert.equal(held.count('test'),0);
});
test('an edit is readable only as screened text, other private tool arguments are never reviewed or run',()=>{
 const {recover,held}=fixture();
 const call=(name,args)=>({function:{name,arguments:JSON.stringify(args)}});
 const safe=call('list_files',{}),msg={role:'assistant',content:'',tool_calls:[
  call('draft_start_new',{name:'hidden-path',content:'function build(){}\n// '+fake+'\nrun()'}),
  call('form',{value:fake,other:'confidential field'}),safe]};
 const res=recover(msg);assert.ok(res.notice);assert.deepEqual(msg.tool_calls,[safe]);
 const rows=held.list('test');
 assert.equal(rows.length,2);assert.match(rows[0].text,/function build/);
 assert.doesNotMatch(JSON.stringify(rows),/QQQQ|confidential field|hidden-path|list_files/);
});
test('bounded, rechecked, no reasoning, new credential and vault lock fail closed',()=>{
 const {held,v}=fixture();
 held.add('test','team','hello <think>secret thought</think>');
 held.add('test','reply','hello https://example.org/doc?user=private-value');
 held.add('test','reply','https://login:private-value@example.org/');
 held.add('test','reply','-----BEGIN PRIVATE KEY-----\nprivate-value\n-----END PRIVATE KEY-----\nend');
 assert.doesNotMatch(JSON.stringify(held.list('test')),/secret thought|private-value/);
 for(let i=0;i<14;i++)held.add('test','reply','hello'+i);
 assert.equal(held.count('test'),12);assert.equal(held.list('test')[0].text,'hello2');
 v._scan=fn=>fn(['hello2']);
 assert.doesNotMatch(held.list('test')[0].text,/hello2/);
 v.locked=true;assert.doesNotMatch(JSON.stringify(held.list('test')),/hello/);
});
test('team output is reviewable when held, rejected input and model reasoning never are',async()=>{
 const {held,guard,v}=fixture();
 const {complete}=require('../team-model');
 const o={endpoint:'http://localhost:8081/v1',model:'fixture',onHeld:(k,s)=>held.add('test',k,s),
  screen:s=>{guard(s,'probe');return v.scrubText(s)===s},
  fetchFn:async()=>new Response('data: '+JSON.stringify({choices:[{delta:{content:'public top\n'+fake,reasoning_content:'hidden private'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n')};
 await assert.rejects(complete(o,{system:'system',prompt:'blocked input '+fake}),{code:'PRIVATE_INPUT'});
 assert.equal(held.count('test'),0);
 await assert.rejects(complete(o,{system:'system',prompt:'normal'}),{code:'PRIVATE_INPUT'});
 assert.equal(held.count('test'),1);
 assert.match(held.list('test')[0].text,/public top/);
 assert.doesNotMatch(JSON.stringify(held.list('test')),/QQQQ|blocked input|hidden private/);
});
test('review IPC requires a trusted renderer, scoped active chat and explicit text request',async()=>{
 const {held,events,v}=fixture(),app=fs.readFileSync(require.resolve('../main'),'utf8'),ipc={},writes=[];
 const ctx={ipcMain:{handle:(key,fn)=>ipc[key]=fn},activeChatId:'test',reviewHolds:held,fullTranscript,runNotes:null,secretVault:v,
  chats:{get:async id=>({id})},clipboard:{writeText:t=>writes.push(t)},trusted:e=>{if(!e.ok)throw Error('untrusted')}};
 vm.runInNewContext(app.slice(app.indexOf("ipcMain.handle('held-responses'"),app.indexOf("ipcMain.handle('copy',")),ctx);
 held.add('test','reply','detail '+fake);
 const get=ipc['held-responses'],clear=ipc['clear-held-responses'],ok={ok:true};
 assert.throws(()=>get({},'test'));assert.throws(()=>get(ok,'wrong'));assert.throws(()=>clear(ok,'wrong'));
 assert.equal(get(ok,'test',true),1);assert.equal(events.length,1);
 assert.match(get(ok,'test')[0].text,/detail/);assert.equal(writes.length,0);
 await ipc['copy-full-run'](ok,'test',[],false);
 assert.match(writes[0],/detail/);assert.doesNotMatch(writes[0],/QQQQ/);
 clear(ok,'test');assert.equal(get(ok,'test',true),0);
});
