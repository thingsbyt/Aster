'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {holdPointer,dragPointer,requireUsablePointer}=require('../pointer-control');
function target(hook=()=>{}){const t=new EventEmitter();Object.assign(t,{events:[],focus(){},isDestroyed:()=>false,sendInputEvent(e){this.events.push(e);hook(e,this);}});return t;}
const start={x:12,y:10},end={x:94,y:10};
const pressed=t=>t.events.filter(e=>e.type==='mouseDown').length;
const ups=t=>t.events.filter(e=>e.type==='mouseUp');
test('hold is a single real left press and release, not repeated clicks',async()=>{
  const t=target(),out=await holdPointer({target:t,start,duration:100});assert.ok(out.held_ms>=97);assert.equal(pressed(t),1);assert.equal(ups(t).length,1);assert.equal(ups(t)[0].x,12);
  await assert.rejects(holdPointer({target:t,start,duration:3001}),/100 and 3000/);assert.equal(pressed(t),1);
});
test('Stop releases immediately into the original view even while a page read never settles',async()=>{
  const ac=new AbortController(),t=target();let checked;const engaged=new Promise(r=>checked=r);
  const pending=dragPointer({target:t,start,end,duration:150,signal:ac.signal,guardPoint:(_p,phase)=>{if(phase==='drag'){checked();return new Promise(()=>{});}}});
  await engaged;ac.abort();assert.deepEqual(ups(t),[{type:'mouseUp',x:-1,y:-1,button:'left',clickCount:1}]);await assert.rejects(pending,/stopped/i);assert.equal(pressed(t),1);assert.equal(t.listenerCount('did-start-navigation'),0);
});
for(const why of ['navigation','authority','stale hit'])test(why+' cancels a hold; cleanup never visits another page control',async()=>{
  let valid=true;const t=target(e=>{if(e.type==='mouseDown'){if(why==='navigation')setTimeout(()=>t.emit('did-start-navigation',{isMainFrame:true}),1);if(why==='authority')valid=false;}});
  await assert.rejects(holdPointer({target:t,start,duration:500,stillValid:()=>valid,guardPoint:(_p,phase)=>{if(why==='stale hit'&&phase==='hold')throw new Error('stale hit');}}),/changed|stopped|stale/);
  assert.equal(pressed(t),1);assert.equal(ups(t).length,1);assert.equal(ups(t)[0].x,-1);assert.equal(t.events.at(-1).type,'mouseUp');
});
test('a possibly queued failing press still gets a cleanup release',async()=>{const t=target(e=>{if(e.type==='mouseDown')throw Error('press unavailable');});await assert.rejects(holdPointer({target:t,start,duration:100}),/press unavailable/);assert.equal(ups(t)[0].x,-1);});
test('a release exception is explicit even if the off-content retry succeeds',async()=>{let fail=true;const t=target(e=>{if(e.type==='mouseUp'&&fail){fail=false;throw Error('unavailable');}});await assert.rejects(holdPointer({target:t,start,duration:100}),/cleanup release was sent/);assert.deepEqual(ups(t).map(e=>e.x),[12,-1]);assert.doesNotThrow(()=>requireUsablePointer(t));});
test('unconfirmed button delivery quarantines that view (not another target)',async()=>{const t=target(e=>{if(e.type==='mouseUp')throw Error('failed');});await assert.rejects(holdPointer({target:t,start,duration:100}),/state is unknown/);await assert.rejects(holdPointer({target:t,start,duration:100}),/release could not be confirmed/);assert.equal(pressed(t),1);assert.doesNotThrow(()=>requireUsablePointer(target()));});
test('destroyed view cannot receive a release; error does not claim success',async()=>{let dead=false;const t=target(e=>{if(e.type==='mouseDown'){dead=true;t.emit('destroyed');}});t.isDestroyed=()=>dead;await assert.rejects(holdPointer({target:t,start,duration:100}),/original view closed/);assert.equal(ups(t).length,0);});
