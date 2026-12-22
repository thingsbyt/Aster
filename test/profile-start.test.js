'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {acquireProfile}=require('../lumen-brand');
const {version}=require('../package.json');

test('a blocked launch identifies the requested build and exits before initializing a second session',()=>{
 const events=[];
 const app={requestSingleInstanceLock:()=>false,on:()=>assert.fail('listener on secondary'),quit:()=>events.push('quit')};
 const dialog={showErrorBox:(title,body)=>{
  assert.ok(title.includes(version));assert.ok(body.includes(version));events.push('notice');
 }};
 if(acquireProfile(app,dialog,()=>assert.fail('focus in secondary')))events.push('start');
 assert.deepEqual(events,['notice','quit']);
});
test('profile owner keeps its original focus behavior',()=>{
 let focus,raised=0;
 const app={requestSingleInstanceLock:()=>true,on:(name,cb)=>{assert.equal(name,'second-instance');focus=cb;},quit:()=>assert.fail('owner exited')};
 assert.equal(acquireProfile(app,{showErrorBox:()=>assert.fail('owner warned')},()=>raised++),true);
 focus();assert.equal(raised,1);
});
test('a native error displaying a warning still exits a duplicate',()=>{
 let ended=false;
 const app={requestSingleInstanceLock:()=>false,quit:()=>{ended=true;}};
 assert.throws(()=>acquireProfile(app,{showErrorBox(){throw Error('dialog unavailable')}},()=>{}),/dialog unavailable/);
 assert.ok(ended);
});
