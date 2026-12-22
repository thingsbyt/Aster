'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const context={};
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
require('node:vm').runInNewContext(read('pip-field-ui.js'),context);
const {parse,tally}=context.PipFieldUI;
const result=x=>JSON.parse(JSON.stringify(x));
test('discovery probes accept mixed text and numeric channels with no answer key',()=>{
 const data=parse(' [4, 3, 6] ',' West sea road\r\n\nEast bay bridge \n[3.1,-3,1e9]');
 assert.deepEqual(result(data),{query:[4,3,6],choices:['West sea road','East bay bridge',[3.1,-3,1e9]]});
 assert.equal(parse('TA','Turtle Aquarium\nTable').query,'TA');
 assert.equal(parse('abc',Array(32).fill('x').join('\n')).choices.length,32);
});
test('malformed or oversized probes are caught before submitting',()=>{
 const bad=['','!!!','[false]','[null]','[1,[1]]','[2e9]','{}','[broken','[]','x'.repeat(513),JSON.stringify(Array(513).fill(3))];
 for(const q of bad)assert.throws(()=>parse(q,'a\nb'),/query/);
 for(const q of bad.slice(1))assert.throws(()=>parse('a','a\n'+q),/Choice 2/);
 assert.throws(()=>parse('abc','abcd'),/2 to 32/);
 assert.throws(()=>parse('abc',Array(33).fill('x').join('\n')),/2 to 32/);
});
test('independent audit counts do not hide simultaneous gains and regressions',()=>{
 const audit=tally([{before:0,after:3,n:4,gains:3,losses:0},{before:3,after:2,n:5,gains:1,losses:2}]);
 assert.deepEqual(result(audit),{before:3,after:5,n:9,gains:4,losses:2});
 const html=read('index.html');
 assert.match(html,/src="pip-field-ui\.js"[\s\S]*src="guided-training\.js"/);
});
