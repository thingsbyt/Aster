'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PaymentSession}=require('../payment-session');
function sample(scope='session',amount='42.07'){
 const s=new PaymentSession({prompt:async()=>assert.fail('unexpected prompt')});
 s.enable({scope,amount});
 const flow=()=>s.flow({current:()=>true});
 const details=(cents,charge={},other={})=>({charge,cents,host:'garden.test',provider:'Google Pay',
  terms:{once:true,verifiedBase:true,base:cents-47,fees:true,cents},...other});
 return {s,flow,details};
}
test('wallet limits parse exact USD cents and never quietly turn invalid text into unlimited approval',()=>{
 for(const amount of ['0','00.00','.35','-1','+45','0.001','1e3','0x1','3,000','12.',' 9','1000000000','NaN','Infinity',true,null,undefined,23]){
  assert.throws(()=>new PaymentSession({}).enable({scope:'checkout',amount}),/cap|invalid/i,String(amount));
 }
 assert.throws(()=>sample('once','2'),/invalid/i);
 assert.equal(sample('session','0000.01').s.limit.cents,1);
 assert.equal(sample('checkout','999999999.99').s.limit.cents,99999999999);
 assert.equal(sample('checkout','81.5').s.limit.cents,8150);
 assert.equal(sample('session','').s.limit,null);
});
test('fee-inclusive checkout cap allows equality on independent tasks, and rejects the first cent over',async()=>{
 const {s,flow,details}=sample('checkout','42.07');
 for(const amount of [4207,4207,4208,4210,1797]){
  const f=flow();assert.equal(await f.confirm(details(amount)),amount<=4207);
  if(amount>4207)assert.match(f.denial(),/checkout cap/);
 }
 assert.equal(s.limit.remaining,4207);
});
test('one verified checkout uses one reservation across sites, stages and same-terms wallet changes',async()=>{
 const {s,flow,details}=sample(),id={};
 const first=flow();assert.ok(await first.confirm(details(2738,id)));
 assert.equal(s.limit.remaining,1469);
 assert.equal(await flow().confirm(details(2738,id)),false);
 first.settle(id,true);
 for(const item of [{kind:'choice'},{kind:'gateway',host:'checkout.garden.test'},
   {kind:'change',sourceHost:'garden.test',ready:true,previous:'Apple Pay'},{provider:'Venmo'}]){
  assert.ok(await flow().confirm(details(2738,id,item)));
  assert.equal(s.limit.remaining,1469);
 }
 assert.equal(await flow().confirm(details(2739,id)),false);
 assert.equal(await flow().confirm(details(1470)),false);
 assert.equal(await flow().confirm(details(1469)),true);
 assert.equal(s.limit.remaining,0);
 assert.equal(s.enable({amount:'42.07',scope:'session'}),true);
 assert.equal(s.limit.remaining,0);
 assert.equal(s.enable({amount:'',scope:'checkout'}),false);
 assert.equal(await flow().confirm(details(539)),false);
});
test('an unsent action releases its reservation and a possible dispatch keeps it',async()=>{
 const {s,flow,details}=sample(),a=flow(),b=flow(),key={};
 assert.ok(await a.confirm(details(2710,key)));
 b.settle(key,false);assert.equal(s.limit.remaining,1497);
 a.settle(key,false);a.settle(key,false);assert.equal(s.limit.remaining,4207);
 assert.ok(await b.confirm(details(2710,key)));b.settle(key,true);b.settle(key,false);
 assert.equal(s.limit.remaining,1497);
 s.revoke();assert.equal(s.limit,null);s.enable({scope:'session',amount:'10'});
 assert.equal(await a.confirm(details(900)),false);assert.equal(s.limit.remaining,1000);
});
test('unknown, recurring, missing and contradictory terms cannot fall back to manual clicks while capped',async()=>{
 const {s,flow,details}=sample(),d=details(2078);
 for(const patch of [{charge:null},{cents:undefined},{cents:2080},{kind:'named'},{terms:null},
   ...[{once:false},{verifiedBase:false},{fees:false},{base:2078},{base:0}].map(x=>({terms:{...d.terms,...x}}))]){
  const f=flow();
  assert.equal(await f.confirm({...d,...patch},()=>assert.fail('manual fallback')),false);
  assert.match(f.denial(),/cap/);assert.equal(s.limit.remaining,4207);
 }
});
