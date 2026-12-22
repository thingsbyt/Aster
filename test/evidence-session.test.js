'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EvidenceSession}=require('../evidence-session');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const {renderEvidenceReport}=require('../evidence-report');
const fs=require('node:fs');
const url='https://news.example.org/articles/intro';
const data='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const item={chatId:'a',data,url,title:'Overview'};
const answer='An answer with [the original]('+url+').';
function session(){
 const v=new SecretVault(),p=boundary(v);
 return new EvidenceSession({screen:value=>{p.check(value,'probe');return v.scrubText(value)===value;}});
}
function entries(text=answer,id='r1'){
 return [{id:'u1',kind:'user',text:'Look up this source.'},{id,kind:'assistant',text}];
}
test('a manual keeps distinct, complete passages on one page, including a late exception',async()=>{
 const store=session();
 const terms='Community garden plots are available to residents year round. '+
  'Resident applications go through the local office. '.repeat(9)+'Except in winter, the office closes at six.';
 const fees='Handling fee per packet\nSeeds    $3\nBulbs    $5';
 const reply='Winter hours differ [EV-17]. Handling is $3 per packet [EV-29].';
 await store.collect('a',async()=>{
  store.source('a',{url,title:'Garden rules'});
  store.source('a',{url,excerpt:terms,ref:'EV-17'});
  for(let n=0;n<2;n++)store.source('a',{url:url+'#fees',excerpt:fees,ref:'EV-29'});
  return reply;
 });
 const row=store.attach('a',reply,entries(reply));
 const saved=store.get('a',row.id);
 const html=renderEvidenceReport(saved);
 assert.equal(row.sources.length,1);
 assert.equal(row.sources[0].excerpt,terms);
 assert.ok(html.includes(terms));
 assert.ok(html.includes('<a href="#s1-1">[EV-17]</a>'));
 assert.ok(html.includes('<a href="#s1-2">[EV-29]</a>'));
 assert.ok(html.includes('id="s1-2"'));
 assert.equal(html.split(fees).length,2);
 assert.equal(row.sources[0].additionalExcerpts.length,1);
 row.sources[0].additionalExcerpts[0].excerpt='edited through the renderer';
 await store.collect('a',async()=>{store.source('a',{url,excerpt:'A new version.',ref:'EV-40'});return 'A newer answer.';});
 assert.equal(renderEvidenceReport(saved),html);
});
test('missing, ambiguous and blocked citations stay unlinked and are disclosed on export',async()=>{
 const store=session(),reply='Check [EV-11], [EV-12] and [EV-13].\n```\n[EV-44]\n```';
 await store.collect('a',async()=>{
  store.source('a',{url,excerpt:'Permits are valid on weekdays.',ref:'EV-11'});
  store.source('a',{url:url+'/other',excerpt:'Permits are valid on weekends.',ref:'EV-11'});
  store.source('a',{url,excerpt:'Account https://www.example.org/?session=CANARY',ref:'EV-12'});
  return reply;
 });
 const row=store.attach('a',reply,entries(reply));
 const html=renderEvidenceReport(store.get('a',row.id));
 assert.doesNotMatch(html,/CANARY|<a href="#s\d+">\[EV-/);
 assert.match(html,/No unique session match for \[EV-11\], \[EV-12\], \[EV-13\]\./);
 assert.equal(html.split('[EV-44]').length,2);
});
test('a single heavily clipped source cannot crowd out another source or grow without limit',async()=>{
 const store=session();
 await store.collect('a',async()=>{
  for(let i=0;i<80;i++)store.source('a',{url,excerpt:'Different recorded passage '+i,ref:'EV-'+(i+10)});
  store.source('a',{url:url+'/second',excerpt:'Another source remains available.',ref:'EV-99'});
  return answer;
 });
 const row=store.attach('a',answer,entries());
 assert.equal(row.sources[0].additionalExcerpts.length,32);
 assert.equal(row.sources[1].ref,'EV-99');
});
test('screened captures attach only to the exact saved assistant answer and never send pixels in the metadata',async()=>{
 const store=session();
 assert.equal(store.capture(item),false);
 assert.equal(await store.collect('a',async()=>{
  await Promise.resolve();
  assert.equal(store.canTake('a',url),true);
  assert.equal(store.capture({...item,url:url+'?utm_medium=campaign#anchor'}),true);
  assert.equal(store.capture(item),false);
  store.source('a',{url,excerpt:'This is a short, verbatim passage.',ref:'EV-0102'});
  assert.equal(store.canTake('a',url),false);
  assert.equal(store.canTake('a',url,true),true);
  return answer;
 }),answer);
 assert.equal(store.attach('b',answer,entries()),undefined);
 assert.equal(store.attach('a','intermediate',entries('intermediate')),undefined);
 const row=store.attach('a',answer,entries());
 assert.equal(store.attach('a',answer,entries()),undefined);
 assert.equal(row.sources.length,1);assert.equal(row.sources[0].url,url);
 assert.equal(row.images.length,1);assert.equal(row.images[0].sourceId,row.sources[0].id);
 assert.ok(row.sources[0].excerpt.includes('passage.'));assert.equal(row.sources[0].ref,'EV-0102');
 assert.equal(row.turn,1);assert.equal(row.entryId,'r1');
 assert.doesNotMatch(JSON.stringify(row),/base64|An answer/);
 assert.deepEqual(store.list('a'),[row]);assert.deepEqual(store.list('b'),[]);
 assert.equal(store.image('a',row.id,row.images[0].id).data,data);
 assert.equal(store.image('b',row.id,row.images[0].id),undefined);
 assert.equal(store.image('a','other',row.images[0].id),undefined);
 row.sources[0].title='forged';
 const saved=store.get('a',row.id);
 assert.equal(saved.sources[0].title,'Overview');
 assert.equal(saved.answer,answer);
 const report=renderEvidenceReport(saved);
 assert.match(report,/Overview/);assert.ok(report.includes(data));
 store.clear('a');
 assert.deepEqual(store.list('a'),[]);assert.equal(store.image('a',row.id,row.images[0].id),undefined);
});
test('no URL is inferred from an answer and local-only model replies never bind',async()=>{
 const store=session();
 await store.collect('a',async()=>answer);
 assert.equal(store.attach('a',answer,entries()),undefined);
 const local='Reply shown only on this device for this session. Ref test';
 await store.collect('a',async()=>{store.capture(item);return local;});
 assert.equal(store.attach('a',local,entries(local)),undefined);
 assert.equal(store.list('a').length,0);
});
test('private endpoints, payment routes, credential-bearing links and unscreened captions are excluded',async()=>{
 const store=session();
 await store.collect('a',async()=>{
  for(const address of ['file:///e','about:blank','data:image/png;base64,xxxx','https://x:y@www.example.org/',
    'http://127.0.0.1/','https://example.org/%63heckout','https://payments.example.org/',
    'https://example.org/login','https://example.org/billing','https://example.org/private/docs',
    'https://example.org/?access_token=foo','https://example.org/?sid=73463','https://example.org/?%73ecret=example']){
   assert.equal(store.canTake('a',address),false,address);
   assert.equal(store.capture({...item,url:address}),false,address);
   assert.equal(store.source('a',{url:address}),undefined,address);
  }
  for(const uri of ['data:image/svg+xml;base64,AAAA','data:image/png;base64,AAAA',data+'!','x'.repeat(2*1024*1024+1)]){
   assert.equal(store.capture({...item,data:uri}),false);
  }
  store.source('a',{url,title:'My password is test1234',excerpt:'Account https://www.example.org/?session=bad'});
  return answer;
 });
 const row=store.attach('a',answer,entries());
 assert.equal(row.sources.length,1);assert.equal(row.images.length,0);
 assert.equal(row.sources[0].title,'news.example.org');assert.equal(row.sources[0].excerpt,'');
});
test('a delayed capture cannot cross a run boundary in the same chat',async()=>{
 const store=session();
 let release,late;
 await store.collect('a',async()=>{
  late=new Promise(resolve=>{release=resolve;}).then(()=>store.capture(item));
  return answer;
 });
 await store.collect('a',async()=>{
  release();assert.equal(await late,false);
  assert.equal(store.capture({...item,chatId:'b'}),false);
  store.source('a',{url:'https://example.org/second'});
  return answer;
 });
 const row=store.attach('a',answer,entries(answer,'second'));
 assert.equal(row.entryId,'second');assert.equal(row.images.length,0);
 await assert.rejects(store.collect('a',async()=>{store.capture(item);throw Error('interrupted');}));
 assert.equal(store.attach('a',answer,entries()),undefined);
 await store.collect('a',async()=>{store.capture(item);store.clear();return answer;});
 assert.equal(store.attach('a',answer,entries()),undefined);assert.equal(store.list('a').length,0);
});
test('per-run and aggregate limits evict the oldest records, not the new answer',async()=>{
 const store=session();
 let first;
 for(let n=0;n<25;n++){
  await store.collect('a',async()=>{
   if(n===0){
    for(let i=0;i<10;i++){
     const img=data.replace('AAAAE',String(i)+'AAAE');
     assert.equal(store.capture({...item,manual:true,kind:'crop',data:img}),i<8);
    }
    for(let i=0;i<40;i++)store.source('a',{url:url+'/'+i});
   }else store.source('a',{url});
   return answer;
  });
  const row=store.attach('a',answer,entries(answer,'r'+n));
  if(n===0){first=row;assert.equal(row.images.length,8);assert.equal(row.sources.length,32);}
 }
 assert.equal(store.list('a').length,24);assert.equal(store.get('a',first.id),undefined);
 assert.equal(store.list('a').at(-1).entryId,'r24');
});
test('trusted main IPC rejects forged chat and asset IDs, report accepts host answer only',async()=>{
 const raw=fs.readFileSync(require.resolve('../main.js'),'utf8');
 const api=raw.slice(raw.indexOf("ipcMain.handle('evidence-list'"),raw.indexOf("ipcMain.handle('get-evidence'"));
 const store=session();
 await store.collect('a',async()=>{store.capture(item);return answer;});
 const row=store.attach('a',answer,entries());
 const event={},trusted=e=>{if(e!==event)throw Error('Untrusted request');};
 const calls={},ipcMain={handle:(id,f)=>{calls[id]=f;}};
 let valid;
 const report={saveEvidenceReport:(r,opt)=>{valid=opt.valid;assert.equal(r.answer,answer);return {ok:true};}};
 let newSecret=false;
 Function('ipcMain','trusted','sessionEvidence','activeChatId','require','dialog','win','secretVault',api)(ipcMain,trusted,store,'a',()=>report,{},{},{inspect:()=>newSecret});
 const q={chatId:'a',id:row.id,assetId:row.images[0].id,answer:'forged'};
 assert.throws(()=>calls['evidence-list']({},q));
 assert.deepEqual(calls['evidence-list'](event,{...q,chatId:'b'}),[]);
 assert.throws(()=>calls['evidence-image'](event,{...q,chatId:'b'}));
 assert.throws(()=>calls['evidence-image'](event,{...q,assetId:'fake'}));
 assert.equal(calls['evidence-image'](event,q).data,data);
 await assert.rejects(calls['evidence-report'](event,{...q,chatId:'b'}));
 assert.deepEqual(await calls['evidence-report'](event,q),{ok:true});
 assert.equal(valid(),true);newSecret=true;assert.equal(valid(),false);newSecret=false;store.clear('a');assert.equal(valid(),false);
});
