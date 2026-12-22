'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {renderEvidenceReport,saveEvidenceReport}=require('../evidence-report');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2WQAAAAASUVORK5CYII=';
const url='https://news.example.org/library?town=West&lang=en';
const answer='Young readers may check out **four** books for three weeks. [Loan terms]('+url+') [1]';
const createdAt='2026-12-17T16:45:33.000Z';
const record={id:'private-id',answer,createdAt,turn:14,chatId:'private-cid',history:'ORIGINAL-REQUEST',
 sources:[{id:'1',title:'Directions',url:'https://news.example.org/map'},{id:'2',title:'Library',url,excerpt:'Four books per reader.'}],
 images:[{id:'im1',url,title:'Rules',sourceId:'2',capturedAt:createdAt,data:png,kind:'screenshot'}]};
test('one self-contained report links answer and screenshot to the exact source URL, not model numbers or image metadata',()=>{
 const html=renderEvidenceReport({...record,answer:answer+' [EV-36] [EV-88]',
  sources:[{...record.sources[0],ref:'EV-36'},record.sources[1]],images:[{...record.images[0],sourceId:'1'}]});
 assert.ok(html.includes('<a href="#s1">[EV-36]</a> [EV-88]'));
 assert.match(html,/<strong>four<\/strong>/);
 assert.match(html,/<a href="#s2">Loan terms<\/a> \[1\]/);
 assert.match(html,/<a href="#s2">Source S02<\/a>/);
 assert.match(html,/<a class="jump" href="#f1">Screenshot 1<\/a>/);
 assert.ok(html.includes(png));
 assert.match(html,/2026-12-17 16:45 UTC/);
 assert.match(html,/@media print/);
 const css=html.match(/<style>([\s\S]+?)<\/style>/)[1];
 const sha=createHash('sha256').update(css).digest('base64');
 assert.ok(html.includes("style-src 'sha256-"+sha+"'"));
 assert.match(html,/default-src 'none'; img-src data:/);
 assert.doesNotMatch(html,/private-id|private-cid|ORIGINAL-REQUEST|<script|<iframe|src="https?:/i);
});
test('malicious source strings, credential links, remote images and nonraster data never become executable content or network requests',()=>{
 const attack='</style><img src=x onerror=alert(1)><script>throw 0</script>';
 const bad=['https://user:CANARY@news.example.org','javascript:CANARY','file:///CANARY','https://127.0.0.1/CANARY','https://news.example.org/account/security/CANARY','https://news.example.org/%63heckout/CANARY'];
 const html=renderEvidenceReport({...record,
  answer:attack+'\n[Quoted](https://news.example.org/path?token=CANARY)\n[Read](https://news.example.org/help#CANARY)',
  sources:[{url,title:attack,excerpt:attack},...bad.map(url=>({url,title:'CANARY'}))],
  images:[{url,kind:'crop',title:attack,data:png},...bad.map(url=>({url,data:png})),
   ...['https://news.example.org/CANARY','data:image/svg+xml;base64,CANARY',png+'" onload="CANARY','data:image/png;base64,PHN2Zz4='].map(data=>({url,data}))]});
 assert.doesNotMatch(html,/CANARY|<script|<img src=x|<iframe|<embed|<object|src="https?:/i);
 assert.match(html,/&lt;script&gt;/);
 assert.equal(html.match(/<img /g).length,1);
 assert.match(html,/Image detail 1/);
 assert.throws(()=>renderEvidenceReport({...record,answer:'password=TEST_FIXTURE'}),/Private/);
 assert.throws(()=>renderEvidenceReport({answer:'No records.'}),/eligible/);
});
test('save uses the local picker, returns no path, rechecks chat on save and cleans up rejected temporary files',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-proof-'));
 try{
  const target=path.join(dir,'sample.html');
  const options={parent:{},valid:()=>true,dialog:{showSaveDialog:async(parent,opts)=>{
   assert.equal(parent,options.parent);assert.match(opts.defaultPath,/^Aster-report-[0-9-]+\.html$/);
   return {filePath:target,canceled:false};
  }}};
  assert.deepEqual(await saveEvidenceReport({...record,filePath:'must not be used'},options),{ok:true});
  const first=await fs.readFile(target,'utf8');
  assert.equal(first,renderEvidenceReport(record));
  let count=0;
  await assert.rejects(saveEvidenceReport({...record,answer:'Replaced'}, {...options,valid:()=>++count<3}),/Unable to save/);
  assert.equal(count,3);
  assert.equal(await fs.readFile(target,'utf8'),first);
  assert.deepEqual(await fs.readdir(dir),['sample.html']);
  const choose=result=>({...options,dialog:{showSaveDialog:async()=>result}});
  assert.deepEqual(await saveEvidenceReport(record,choose({canceled:true})),{ok:false,canceled:true});
  await assert.rejects(saveEvidenceReport(record,choose({filePath:target+'.exe'})),/Unable to save/);
  await assert.rejects(saveEvidenceReport(record,{...options,valid:()=>false}),/no longer active/);
 }finally{
  await fs.unlink(path.join(dir,'sample.html')).catch(()=>{});
  await fs.rmdir(dir);
 }
});
