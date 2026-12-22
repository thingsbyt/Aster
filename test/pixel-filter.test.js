'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Shield}=require('../aster-shield');
const {PrivacyLedger}=require('../privacy-ledger');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const url='https://shop.example/';
const opts={enabled:true,pageUrl:url};
function request(endpoint,type='image',method='GET'){
 return {webContents:{getURL:()=>url},url:new URL(endpoint,url).href,resourceType:type,method};
}
test('pixel evidence covers unknown hosts, first-party aliases, image tags, ID sync and replay ingestion',()=>{
 const shield=new Shield();
 const probes=[
  ['/pixel.gif?recipient_id=91'],['/pixe%6c.png?visitorId=synthetic'],['/OPEN.GIF?mid=29'],
  ['/assets/transparent.png?uid=8'],['/ads/1x1.gif?event=open'],['/news/read-receipt.gif'],
  ['https://cdn.example.com/track?id=45&event=open'],['https://unknown.example.org/1x1.gif'],
  ['/impression-pixel.png'],['/cookie_sync?uid=1','xhr'],['/matomo.php?idsite=8&rec=1','xhr'],
  ['/g/collect?v=2&tid=metrics','xhr'],['/analytics/events','ping','POST'],
  ['/telemetry/beacon','xhr','POST'],['/session-replay/ingest','xhr','POST'],
  ['/fingerprint/collect','xhr','POST'],['/tracking/record?client_id=34','beacon','POST'],
  ['/stats/web-beacon','ping','POST'],['/tracking/track?uid=x&event=load','xhr']
 ];
 for(const [p,...rest] of probes){
  const d=request(p,...rest);
  assert.deepEqual(shield.before(d,opts),{cancel:true},p);
  assert.ok(shield.pixelBlocks.has(d),p);
 }
 assert.equal(shield.count.pixels,probes.length);assert.equal(shield.count.blocked,probes.length);
});
test('no false matches on checkout components, navigation, assets, ordinary operations and first-party pings',()=>{
 const shield=new Shield();
 for(const args of [
  ['/pixel.gif?uid=1','mainFrame'],['/pixel.gif?uid=1','subFrame'],['/tracking/track?uid=2','stylesheet'],
  ['/images/pixel-art.png?width=1'],['/img/transparent.png'],['/spacer.gif'],['/pixel.gif'],['/open?file=3','xhr'],
  ['/api/login?uid=4','xhr','POST'],['/telemetry/health','ping','POST'],['/checkout/open.gif?uid=3'],
  ['/wallet/qr.png?session_id=a'],['/pay/collect?uid=1&event=done','xhr'],['/products/google-pixel.png?id=1'],
  ['/catalog/image.png?visitor_id=97'],['/images/qrcode.png?id=1'],['/api/orders/collect','xhr','POST'],
  ['https://applepay.cdn-apple.com/jsapi/v1/apple-pay-sdk.js','script'],
  ['https://applepay.cdn-apple.com/checkout/qr?session_id=x','image'],
  ['https://js.stripe.com/v3/','script'],['https://checkout.example.org/verify/challenge','subFrame'],
  ['/user/preferences','ping','POST'],['/analytics/chart.png?date=now'],['/open?uid=2','xhr']
 ])assert.equal(shield.before(request(...args),opts),null,args[0]);
 assert.equal(shield.count.pixels,0);
});
test('per-site pauses, master control and stored option work independently of existing rules',async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'aster-pixels-'));
 t.after(()=>fs.rmSync(folder,{force:true,recursive:true}));
 const shield=await new Shield().load(folder),d=request('/pixel.gif?recipient_id=83');
 assert.equal(shield.before(d,{...opts,enabled:false}),null);
 assert.equal(shield.before(d,{...opts,domains:['shop.example'],sitePermissions:{'shop.example':{adblockPaused:true}}}),null);
 await shield.configure('pixels',false);
 const reopened=await new Shield().load(folder);
 assert.equal(reopened.before(d,opts),null);
 assert.deepEqual(reopened.before(request('https://doubleclick.net/ad.gif'),opts),{cancel:true});
 assert.equal(reopened.count.pixels,0);
 assert.equal(reopened.options.cookies,true);
});
test('a pixel block stores only aggregate counts and domain-level evidence',()=>{
 const shield=new Shield(),ledger=new PrivacyLedger();
 const d=request('https://media.example.org/secret-path/open.gif?recipient_id=sample-person');
 shield.before(d,opts);
 ledger.record(d,shield.pixelBlocks.has(d)?'Pixel or beacon':'Tracker rule');
 assert.equal(ledger.snapshot().rows[0].category,'Likely tracking signal');
 assert.doesNotMatch(JSON.stringify([ledger.snapshot(),shield.snapshot()]),/sample-person|recipient_id|secret-path/);
});
