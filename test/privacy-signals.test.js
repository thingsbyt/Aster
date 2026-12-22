const test=require('node:test');
const assert=require('node:assert/strict');
const {privacyHeaders,installPrivacyHeaders}=require('../privacy-signals');
test('privacy signals replace conflicting casing without altering other headers',()=>{
 const original={'sec-gpc':'0',dnt:'0',Accept:'text/html'};
 assert.deepEqual(privacyHeaders(original,true),{Accept:'text/html','Sec-GPC':'1',DNT:'1'});
 assert.deepEqual(privacyHeaders(original,false),original);
});
test('configured browser session adds signals only to HTTP requests and honors toggle',()=>{
 let handler,enabled=true;const session={webRequest:{onBeforeSendHeaders(fn){handler=fn;}}};
 installPrivacyHeaders(session,()=>enabled);let response;
 handler({url:'https://example.com/',requestHeaders:{Accept:'text/html'}},x=>response=x);
 assert.equal(response.requestHeaders['Sec-GPC'],'1');assert.equal(response.requestHeaders.DNT,'1');
 enabled=false;handler({url:'https://example.com/',requestHeaders:{}},x=>response=x);assert.deepEqual(response.requestHeaders,{});
 enabled=true;handler({url:'file:///example',requestHeaders:{}},x=>response=x);assert.deepEqual(response.requestHeaders,{});
});
