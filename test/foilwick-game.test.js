'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),vm=require('node:vm');
const contract=require('../game-contract');
require('../game-sample');

// Exercise the shipped court sensor, hit accounting and protocol without
// rendering the 3D scene. The browser suite covers actual keyboard dispatch.
function cup(){
 const source=globalThis.FoilSample.slice(globalThis.FoilSample.indexOf('const cup=(()=>{'));
 const fragment=(from,to)=>{
  const a=source.indexOf(from),b=source.indexOf(to,a+1);
  assert.ok(a>=0&&b>a,from);return source.slice(a,b);
 };
 const captain={status:1,x:-4.2,z:0,vx:2,vz:-3,side:-1};
 const enemy=()=>({status:1,x:4.2,z:0,vx:0,vz:0,side:1,inv:0});
 const noop=()=>{};
 const court={
  window:{addEventListener:noop},parent:{postMessage:packet=>court.packet=packet},setInterval:fn=>{court.publish=fn},
  recovering:false,on:true,mode:'home',dialog:null,beaten:false,level:0,menuPos:0,
  W:8.4,D:5.45,captain,team:[captain,{status:0}],bad:[enemy(),enemy(),enemy()],
  hot:0,held:false,charging:0,catchLock:0,fly:[],frost:0,giftTime:0,giftX:-2,giftZ:3,
  min:Math.min,max:Math.max,abs:Math.abs,pow:Math.pow,clamp:(v,a,b)=>Math.min(b,Math.max(v,a)),
  warnings:[],live:1,pressure:0,combo:0,comboTime:-5,shake:0,slowMo:0,
  stat:{hits:0,helpers:0,best:0},points:0,record:{hard:false},
  smack:noop,tone:noop,soundPop:noop,burst:noop,shock:noop,yellow:0,orange:0,pink:0,white:0
 };
 vm.runInNewContext([
  fragment('const active=a=>','const named=p=>'),
  fragment('let earned=','function select('),
  fragment('function knock(','function revive('),
  fragment('function hostileNear(','function tap('),
  fragment('function observeCup(','return {get on()'),
  ';('+contract.install.toString()+')();'
 ].join('\n'),court,{timeout:1000});
 court.read=()=>{court.publish();return contract.sanitize(court.packet)};
 return court;
}

test('Foilwick only advertises start and replay when those actions are available',()=>{
 const g=cup();
 const menu=g.read();
 assert.equal(menu.phase,'menu');assert.equal(menu.controls.start,'Enter');
 assert.equal(menu.controls.action,'Space');assert.equal(menu.controls.pause,'Escape');
 assert.equal(menu.controls.up,'ArrowUp');assert.equal(menu.controls.down,'ArrowDown');
 g.mode='count';assert.equal(g.read().phase,'waiting');
 g.mode='play';assert.equal(g.read().phase,'playing');
 g.dialog={canDismiss:true};assert.equal(g.read().phase,'paused');
 g.dialog=null;g.mode='resolve';g.beaten=true;
 assert.equal(g.read().phase,'waiting');assert.equal(g.read().outcome,null);
 g.dialog={canDismiss:false};
 assert.equal(g.read().phase,'over');assert.equal(g.read().outcome,'win');
 g.beaten=false;assert.equal(g.read().outcome,'loss');
 g.menuPos=1;assert.equal(g.read().phase,'paused');
 g.dialog=null;g.on=false;assert.equal(g.read().phase,'paused');
});

test('Foilwick reports active rivals, inbound throws and timing cues in the movement axes',()=>{
 const g=cup();g.mode='play';g.hot=.35;g.giftTime=1;
 g.fly=[{side:1,x:-3.2,z:0,vx:-10,vz:0,r:.3},{side:-1,x:0,z:0,vx:9,vz:1,r:.4}];
 const s=g.read();
 assert.equal(s.player.x,.25);assert.equal(s.player.y,.5);
 assert.ok(s.player.vx>0&&s.player.vy<0);
 assert.deepEqual(Array.from(s.objects,o=>o.kind),['enemy','enemy','enemy','hazard','goal']);
 assert.equal(s.metrics.health,2);assert.equal(s.metrics.opponent,3);
 assert.equal(s.actionReady,false);assert.equal(s.reaction,true);
 g.fly[0].dead=true;g.hot=0;g.held=true;g.charging=.9;
 const charged=g.read();
 assert.equal(charged.actionReady,true);assert.equal(charged.charge,1);assert.equal(charged.reaction,false);
 charged.player.x=0;assert.equal(g.read().player.x,.25);
});

test('Foilwick reports actual personal points separately from teammate and round bonuses',()=>{
 const g=cup();g.mode='play';
 g.knock(g.bad[0],{side:-1,friend:true});const assisted=g.read();
 assert.equal(assisted.metrics.points,0);assert.ok(assisted.metrics.score>0);
 assert.equal(assisted.metrics.opponent,2);
 g.knock(g.bad[1],{side:-1,manual:true});const own=g.read();
 assert.ok(own.metrics.points>0);
 assert.equal(own.metrics.points,own.metrics.score-assisted.metrics.score);
 g.award(500);const bonus=g.read();
 assert.equal(bonus.metrics.points,own.metrics.points);assert.equal(bonus.metrics.score,own.metrics.score+500);
});
