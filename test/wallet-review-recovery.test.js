'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {action,request,plan}=require('../wallet-once');

test('direct wallet phrases keep visual intent separate from authority',()=>{
 for(const [name,provider] of [['apple pay','Apple Pay'],['gpay','Google Pay'],['Google-Pay','Google Pay'],['venmo','Venmo']]){
  for(const text of ['click '+name+' please. i authorize you','could you tap on the '+name+' button once?',
   'I authorise you to press '+name+' for me.']){
   assert.deepEqual(action(text),{provider,visual:false},text);
  }
  for(const text of ['use vision and click '+name,'please use vision to click '+name,
   'visually check then press '+name+' once, please','check visually and click '+name+'. I authorize you to do so.']){
   assert.deepEqual(action(text),{provider,visual:true},text);
  }
  const tab={},page={owner:1,requested:true,provider,reference:provider,focus:provider};
  const host={tab:()=>tab,page:()=>page,owner:()=>1,manualOnly:()=>true};
  assert.equal(typeof plan(host,'use vision and click it')?.direct,'function');
  page.reference='';
  assert.equal(request(host,'click it please. I authorize you'),null);
  assert.equal(request(host,'use vision and click '+provider),null);
 }
});

test('status, negatives, ambiguity and additional actions never become wallet click requests',()=>{
 const host={owner:()=>1,tab:()=>({}),page:()=>null};
 for(const text of ['do not click Apple Pay','use vision and do not click it','click venmo please. I authorize you if safe',
  'click venmo and apple pay','click Google Pay twice','click PayPal please. I authorize you',
  'use vision and click my card','I authorize you','click it. I authorize you to submit',
  'did you click it?','why did you not click Apple Pay?','check visually','use vision to find Google Pay',
  'use vision and click it again','"click venmo"','click it if available','click Apple Pay. Never mind',
  'click Google Pay and then click confirm','use vision and click it. i authorize you for the session']){
  assert.equal(action(text),null,text);
  assert.equal(plan(host,text),null,text);
 }
});
