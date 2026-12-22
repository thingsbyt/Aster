const test=require('node:test'),assert=require('node:assert/strict');
const {PrivacyLedger}=require('../privacy-ledger');
test('privacy ledger groups known decisions without keeping paths or identifiers',()=>{
 const ledger=new PrivacyLedger(1);
 const request={url:'https://ads.example/cookiesync/secret?uid=private',referrer:'https://reader.example/private',resourceType:'script'};
 ledger.record(request,'Tracker rule');ledger.record(request,'Tracker rule');
 ledger.record({...request,url:'https://cdn.example/image.png'},'Site policy');
 const snapshot=ledger.snapshot();
 assert.equal(snapshot.total,3);assert.equal(snapshot.overflow,1);
 assert.deepEqual(snapshot.rows,[{page:'reader.example',destination:'ads.example',category:'Possible identifier matching',reason:'Tracker rule',count:2,scripts:2}]);
 assert.doesNotMatch(JSON.stringify(snapshot),/secret|uid|private/);
});
