'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createHash}=require('node:crypto');
const book=require('../aster-handbook');
const {formatLumenGuideBlock,guideStatus}=require('../lumen-guide');
const {adapt}=require('../model-port');
const {buildGuide}=require('../scripts/build-guide.cjs');
const read=f=>fs.readFileSync(path.resolve(__dirname,'..',f),'utf8').replace(/\r\n/g,'\n');

test('each help article is findable and points to existing pages and controls',()=>{
  const html=read('index.html');
  assert.equal(book.version,JSON.parse(read('package.json')).version);
  assert.equal(new Set(book.sections.map(s=>s.id)).size,book.sections.length);
  assert.ok(book.sections.length>=20);
  for(const t of book.sections){
    assert.equal(book.search(t.title)[0].id,t.id,t.title);
    assert.equal(t.steps.length,3);
    assert.ok(t.recovery&&book.byId[t.next]&&t.next!==t.id,t.id);
    if(t.hub)assert.ok(html.includes('data-hub="'+t.hub+'"'),t.id);
  }
  assert.ok(book.sections.filter(t=>t.example).length>=5);
  assert.deepEqual(book.search('xxyyunknown'),[]);
});

test('help search recognizes tasks, symptoms and product vocabulary',()=>{
  const cases={
    'how do I install Aster':'setup','how do i use this app':'start',
    'how do I connect a model':'models','wrong port':'connection','my model will not connect':'connection',
    'why is my model disconnected':'connection','why is Aster so slow':'context',
    'why can’t Aster browse?':'tools','ad blocker':'privacy',
    'how do I mount a read-only local folder in Aster?':'session',
    'Defender':'defender','what is a cartridge passport':'cartridges',
    'strategy lab':'lab','Partridge':'cartridges','LoRA':'adapters',
    'Director':'director','why is my model offline?':'connection','how do I save a file':'export',
    'where is the Defender decision log and CSV export?':'director','Stop all':'steer'
  };
  for(const [q,expected] of Object.entries(cases))assert.equal(book.search(q)[0]?.id,expected,q);
});

test('a help question gets local procedures while unrelated work has no guide cost',()=>{
  for(const q of ['Why is my model disconnected?','How do I open Director?', 'How do I enable Conversation only?', 'Where is my cartridge passport?', 'How do I stop a run?', 'How can I mount a read-only local folder in Aster?']){
    const text=formatLumenGuideBlock(q);
    assert.match(text,/Aster Built-In UI Guide/,q);
    assert.ok(text.length<=1900);
  }
  for(const q of ['How do I use a model in Python?', 'What is a film director?', 'How do I enable Windows Defender?', 'What is an aster flower?', 'Build a website for Aster', 'How do I use a USB adapter?', 'Explain the heat equation', 'Compare two sources on https://example.org']){
    assert.equal(formatLumenGuideBlock(q),'',q);
  }
});

test('settings snapshot omits names, hostnames, paths, conversations, keys and imported labels',()=>{
  const privateValue='sensitive-value';
  const snapshot=guideStatus({
    route:{endpoint:'http://sensitive-value:8081/v1',model:privateValue,pref:{chatOnly:true}},
    settings:{trackerBlocking:false,token:privateValue},shield:{list:new Set([privateValue]),options:{cookies:true}},
    habitat:{mode:privateValue,evaluateGraduation:()=>({recommendProtector:true}),evaluateTurchinStage:()=>({stage:3})},
    rack:{get:()=>[privateValue]},lab:{data:{mode:privateValue}},harness:privateValue
  });
  assert.deepEqual([snapshot.port,snapshot.stage,snapshot.bindings,snapshot.domains],[8081,3,1,1]);
  assert.equal(snapshot.ready,true);
  assert.equal(snapshot.tracking,false);
  const block=formatLumenGuideBlock('What is Defender in Aster? '+privateValue,snapshot);
  assert.doesNotMatch(block,/sensitive-value/);
  assert.match(block,/"chatOnly":true/);
  assert.doesNotThrow(()=>guideStatus({}));
});

test('conversation-only adaptation keeps only a known article without restoring tools or old system text',()=>{
  const route={model:'demo',dialect:'portable',pref:{chatOnly:true,stream:false}};
  const run=content=>adapt({model:'demo',messages:[{role:'system',content},{role:'user',content:'Help'}],tools:[{}],tool_choice:'auto'},route);
  const result=run('private context\n\n'+formatLumenGuideBlock('How do I export a cartridge in Aster?')+'\nprivate tail');
  assert.equal(result.tools,undefined);
  assert.equal(result.tool_choice,undefined);
  assert.match(result.messages[0].content,/exchange interface is deferred/);
  assert.doesNotMatch(result.messages[0].content,/private context|private tail/);
  assert.doesNotMatch(run('system\n[Aster Built-In UI Guide] [topic=unknown]').messages[0].content,/Built-In/);
});

test('guide tips target actual controls or generated privacy toggles',()=>{
  const win={};
  vm.runInNewContext(read('guide-tips.js'),{window:win});
  const {map,tabs}=win.AsterHints;
  const html=read('index.html'),ui=read('aster-ui.js');
  assert.ok(Object.keys(map).length>=80);
  for(const [id,t] of Object.entries(map)){
    assert.ok(t.copy&&book.byId[t.topic],id);
    if(/^shield-(cookies|links|subscribe|graduate)$/.test(id)){
      assert.ok(ui.includes("'shield-'+name")&&ui.includes("'"+id.slice(7)+"'"),id);
    }else assert.ok(html.includes('id="'+id+'"')||ui.includes("'"+id+"'")||read('renderer.js').includes("'"+id+"'"),id);
  }
  for(const [hub,id] of Object.entries(tabs))assert.ok(html.includes('data-hub="'+hub+'"')&&book.byId[id]);
});

test('offline guide is current, self-contained and restricts scripts, styles and network',()=>{
  const html=read('Aster_Guide.html');
  assert.ok(html===buildGuide(),'Regenerate the guide with npm run guide.');
  assert.match(html,/connect-src 'none'/);
  assert.doesNotMatch(html,/<(?:script|img|link)\b[^>]*(?:src|href)=|unsafe-inline|unsafe-eval/i);
  for(const tag of ['style','script']){
    const data=html.split('<'+tag+'>')[1].split('</'+tag+'>')[0];
    const hash=createHash('sha256').update(data).digest('base64');
    assert.ok(html.includes(tag+"-src 'sha256-"+hash+"'"));
  }
});
