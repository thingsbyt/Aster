'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {install,watch,pilot}=require('../game-senses');

// Exercise exactly the serialized function, with no access to the host module.
function sandbox({nodes=[],text='',image}={}){
  const packets=[],events=[],listeners={},frames=[];
  const parent={postMessage:obj=>packets.push(structuredClone(obj))};
  const body={innerText:text,querySelectorAll:()=>nodes,dispatchEvent:e=>events.push(e)};
  const document={body,readyState:'complete',hidden:false,activeElement:body,
    querySelector:()=>nodes.find(n=>n.tagName==='CANVAS'),createElement:()=>({getContext:()=>image}),
    addEventListener:(name,fn)=>{listeners[name]=fn}};
  const window={parent,addEventListener:document.addEventListener};
  const context={window,document,MessagePort,requestAnimationFrame:fn=>frames.push(fn),innerWidth:1000,innerHeight:500,
    KeyboardEvent:class{constructor(type,opts){Object.assign(this,opts,{type,keyCode:0,which:0})}}};
  vm.runInNewContext('('+install.toString()+')()',context,{timeout:1000});
  return {packets,events,listeners,window,document,parent,frame:t=>frames.shift()(t),
    send:(codes,source=parent)=>listeners.message({source,data:{type:'pip-keys',codes}})};
}
function sprite(id,text,x=300,y=100,shown=true){
  return {id,tagName:'DIV',children:[],innerText:text,textContent:text,checkVisibility:()=>shown,
    getAttribute:()=>null,hasAttribute:()=>false,
    getBoundingClientRect:()=>({left:x,top:y,right:x+100,bottom:y+50,width:100,height:50})};
}
function metrics(packet){return Object.fromEntries(packet.metrics.map(m=>[m.label,m.value]))}

test('game senses read visible counters, sprites, clipping and motion without crossing the frame boundary',()=>{
  const hero=sprite('player',''),goal=sprite('goldCoin','',940),enemy=sprite('foe','',120);
  const g=sandbox({text:'Score: 1,225\nLives 3\nLevel 2\nBest Score: 9000',
    nodes:[sprite('playerHP','9',0,0,false),hero,goal,enemy,sprite('hazard','',-200),sprite('bullet','',120,160,false)]});
  g.frame(1);g.frame(60);
  assert.equal(g.packets.length,1);
  const p=g.packets[0];
  assert.deepEqual(metrics(p),{score:1225,lives:3,level:2,best:9000});
  assert.equal(p.type,'pip-sense');assert.equal(p.phase,'playing');assert.equal(p.outcome,null);
  assert.deepEqual(p.objects.map(o=>o.kind),['goal','enemy']);assert.equal(p.player.x,.35);
  assert.ok(Math.abs(p.objects[0].w-.06)<1e-6);
  hero.getBoundingClientRect=sprite('player','',500).getBoundingClientRect;
  g.frame(201);assert.ok(Math.abs(g.packets[1].player.vx-1)<1e-6);
});
test('phase is inferred from visible instructions, with no outcome for pause or ambiguous rematch',()=>{
  const g=sandbox();
  let t=0;
  for(const [text,phase,result] of [['Press Enter to start','menu',null],['Paused\nResume','paused',null],
    ['Game over','over','loss'],['You win!','over','win'],['Rematch?','over',null],['Play tournament','menu',null],
    ['Next match','over',null],['Score: 7\nP to pause/resume','playing',null],['','unknown',null],
    ['Score 2\nDefeat the champion\nP to open menu\nR to retry','playing',null],
    ['Score 4\nPress H for how to play\nTap to catch','playing',null],
    ['Score 1\nTime out\nResume\nRestart match','paused',null],
    ['Cup winners!\nPlay again','over','win']]){
    g.document.body.innerText=text;g.frame(t+=130);
    const p=g.packets.at(-1);assert.equal(p.phase,phase);assert.equal(p.outcome,result);
  }
});
test('side counters and a floating player tag remain distinct from general score',()=>{
  const marker=sprite('','YOU'),g=sandbox({nodes:[marker,sprite('team','Blue\n8',0),sprite('team','Red\n4',800)]});
  g.frame(0);assert.deepEqual(metrics(g.packets[0]),{team:8,opponent:4});
  assert.ok(g.packets[0].player);marker.textContent='JUMP';g.frame(140);assert.ok(g.packets[1].player);
});
test('only the parent can press known keys. Held keys have a single event pair, released on blur or hiding',()=>{
  const g=sandbox();g.window.PipGame={version:1};g.frame(0);
  assert.equal(g.packets.length,0);
  g.send(['Space'],{});g.send(['MetaLeft','Tab','__proto__']);assert.equal(g.events.length,0);
  g.send(['ArrowLeft','Space','Space']);g.send(['ArrowLeft','Space']);g.send(['KeyZ']);
  g.listeners.blur();g.send(['Enter']);g.document.hidden=true;g.listeners.visibilitychange();g.send([]);
  assert.deepEqual(g.events.map(e=>[e.type,e.key,e.which]),[
    ['keydown','ArrowLeft',37],['keydown',' ',32],['keyup','ArrowLeft',37],['keyup',' ',32],
    ['keydown','z',90],['keyup','z',90],['keydown','Enter',13],['keyup','Enter',13]]);
  assert.ok(g.events.every(e=>e.bubbles&&e.cancelable&&e.keyCode===e.which));
});
test('canvas frames are downsampled, unreadable pixels are dropped and DOM output remains bounded',()=>{
  const canvas={...sprite('surface',''),tagName:'CANVAS',width:720,height:480};
  const image={clearRect(){},drawImage(c,x,y,w,h){assert.equal(c,canvas);assert.equal(w,32);assert.equal(h,18)},
    getImageData:()=>({data:new Uint8ClampedArray(576*4).fill(125)})};
  const g=sandbox({nodes:[canvas],text:'Health 4 '+'a'.repeat(8000),image});
  g.frame(0);assert.equal(g.packets[0].pixels.length,576);assert.equal(g.packets[0].pixels[0],125);
  image.getImageData=()=>{throw Error('unavailable')};
  g.frame(140);assert.equal(g.packets[1].text.length,1500);assert.deepEqual(g.packets[1].pixels,[]);
  assert.deepEqual(metrics(g.packets[1]),{health:4});
});
test('watch uses a dedicated mapped input channel, remembers taps once and flushes held keys on focus loss',async t=>{
  const g=sandbox(),released=[],received=[];
  g.document.hasFocus=()=>true;
  const send=(data,_,ports=[])=>g.listeners.message({data,source:g.parent,isTrusted:true,ports,stopImmediatePropagation(){}});
  const observer=watch({contentWindow:{postMessage:send}},
    {left:'ArrowLeft',action:'Space',start:'MetaLeft',pause:'Escape',unrelated:'KeyA'},r=>released.push(r));
  t.after(()=>observer.stop());
  const key=(code,props={},type='keydown')=>g.listeners[type]({code,type,isTrusted:true,composedPath:()=>[g.document.body],...props});
  const flush=async()=>{
    // Synchronize both ends of the local message queue.
    await new Promise(resolve=>{const c=new MessageChannel();c.port1.onmessage=()=>{c.port1.close();c.port2.close();resolve()};c.port2.postMessage(0)});
    received.push(observer.read());
  };
  key('Space',{isTrusted:false});key('Space',{ctrlKey:true});key('Space',{isComposing:true});
  key('ArrowLeft',{composedPath:()=>[{closest:()=>true}]});key('KeyA');key('MetaLeft');
  await flush();assert.deepEqual(received.pop(),[]);
  key('ArrowLeft');key('Space');key('Space',{},'keyup');
  await flush();assert.deepEqual(received.pop(),['ArrowLeft','Space']);
  assert.deepEqual(observer.read(),['ArrowLeft']);
  g.listeners.blur();await flush();assert.deepEqual(received.pop(),[]);
  key('Space');key('Escape');key('ArrowLeft');await flush();
  assert.deepEqual(received.pop(),[]);assert.deepEqual(released,['blur','escape']);
  assert.deepEqual(g.packets,[]);
});

test('pilot takeover releases input before the first human move and transfers a tap only when teaching',async t=>{
  for(const teach of [false,true]){
    const g=sandbox(),notices=[],controls={left:'ArrowLeft',right:'ArrowRight',action:'Space',pause:'KeyP'};
    g.document.hasFocus=()=>true;
    const frame={contentWindow:{postMessage(data,_,ports=[]){
      g.listeners.message({data,source:g.parent,isTrusted:true,ports,stopImmediatePropagation(){}});
    }}};
    const press=(code,extra={})=>{
      const event={type:'keydown',code,isTrusted:true,composedPath:()=>[g.document.body],...extra};
      g.listeners[event.type](event);
    };
    const flush=()=>new Promise(resolve=>{const c=new MessageChannel();c.port1.onmessage=()=>{c.port1.close();c.port2.close();resolve()};c.port2.postMessage(0)});
    let observer;
    const driver=pilot(frame,controls,event=>{
      notices.push(event);driver.stop();
      if(teach)observer=watch(frame,controls,r=>notices.push(r));
    },teach);
    t.after(()=>{observer?.stop();driver.stop()});
    assert.equal(await driver.ready,true);
    assert.equal(driver.read,undefined);
    g.send(['ArrowRight']);
    press('ArrowLeft',{isTrusted:false});press('ArrowLeft',{altKey:true});press('Space',{isComposing:true});
    press('Space',{composedPath:()=>[{closest:()=>true}]});press('KeyP');press('KeyA');
    await flush();assert.deepEqual(notices,[]);
    press('ArrowLeft');press('ArrowLeft',{type:'keyup'});
    g.send(['ArrowRight']); // Delayed old command while the port is transferring.
    assert.deepEqual(g.events.map(x=>[x.type,x.code]),[['keydown','ArrowRight'],['keyup','ArrowRight']]);
    await flush();
    assert.deepEqual(notices,['takeover']);
    assert.equal(!!observer,teach);
    if(teach){
      driver.stop(); // A stale pilot handle must not close Watch me.
      assert.deepEqual(observer.read(),['ArrowLeft']);
      assert.deepEqual(observer.read(),[]);
      press('Space');await flush();
      assert.deepEqual(observer.read(),['Space']);
      observer.stop();assert.equal(g.events.at(-1).type,'keyup');assert.equal(g.events.at(-1).code,'Space');
    }
    const next=pilot(frame,controls,r=>notices.push(r));
    t.after(()=>next.stop());
    await next.ready;
    if(teach){
      g.send(['Space']);
      let stopped=false;
      press('Space',{type:'keyup',stopImmediatePropagation:()=>stopped=true});
      assert.equal(stopped,true);
    }
    let stops=0;
    for(const type of ['keydown','keyup'])press('Escape',{type,stopImmediatePropagation:()=>stops++});
    await flush();assert.equal(stops,2);assert.deepEqual(notices,['takeover','escape']);
    assert.deepEqual(g.packets,[]);
  }
});
if(process.env.ASTER_ARCADE_CHROMIUM==='1')test('offline Chromium watch accepts gameplay in the focused sandbox, excluding text fields and simulated presses',async()=>{
  const {chromium}=require('playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
  try{
    const p=await browser.newPage({offline:true});
    await p.setContent('<button>outside</button><iframe sandbox="allow-scripts"></iframe>');
    await p.addScriptTag({path:require.resolve('../game-senses')});
    await p.evaluate(async()=>{
      const f=document.querySelector('iframe');
      await new Promise(resolve=>{
        f.onload=resolve;
        f.srcdoc='<script>('+GameSenses.install.toString()+')();window.PipGame={};window.leaks=0;onmessage=e=>{if(e.ports.length)leaks++};</script>'+
          '<canvas tabindex="0" width="70" height="30"></canvas><input type="password"><div contenteditable="true">editable</div>';
      });
      window.releases=[];
      window.observer=GameSenses.watch(f,{left:'ArrowLeft',action:'KeyJ'},x=>releases.push(x));
    });
    const frame=p.frames()[1];
    const read=()=>p.evaluate(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return observer.read()});
    await frame.click('canvas');await p.keyboard.down('ArrowLeft');await p.keyboard.press('j');
    assert.deepEqual(await read(),['ArrowLeft','KeyJ']);
    assert.deepEqual(await read(),['ArrowLeft']);
    await p.click('button');await p.keyboard.up('ArrowLeft');await p.keyboard.press('j');
    assert.deepEqual(await read(),[]);
    for(const el of ['input','div']){
      await frame.click(el);await p.keyboard.press('j');await p.keyboard.press('ArrowLeft');
      assert.deepEqual(await read(),[]);
    }
    await frame.click('canvas');
    await frame.evaluate(()=>{
      dispatchEvent(new KeyboardEvent('keydown',{code:'KeyJ'}));
      parent.postMessage({type:'pip-sense',human:['ArrowLeft']},'*');
    });
    await p.evaluate(()=>document.querySelector('iframe').contentWindow.postMessage({type:'pip-keys',codes:['KeyJ']},'*'));
    assert.deepEqual(await read(),[]);assert.equal(await frame.evaluate(()=>leaks),0);
    await p.keyboard.press('Escape');await p.keyboard.press('j');
    assert.deepEqual(await read(),[]);assert.equal(await p.evaluate(()=>releases.at(-1)),'escape');
    await p.evaluate(()=>{window.observer=GameSenses.watch(document.querySelector('iframe'),{action:'KeyJ'})});
    await read();await p.keyboard.down('j');assert.deepEqual(await read(),['KeyJ']);
    await p.evaluate(()=>observer.stop());await p.keyboard.up('j');await p.keyboard.press('j');
    assert.deepEqual(await read(),[]);
    await frame.evaluate(()=>{
      window.edges=[];
      for(const type of ['keydown','keyup'])addEventListener(type,e=>edges.push([type,e.code,e.isTrusted]));
    });
    await p.evaluate(async()=>{
      const f=document.querySelector('iframe'),controls={left:'ArrowLeft',right:'ArrowRight'};
      window.driver=GameSenses.pilot(f,controls,reason=>{
        releases.push(reason);driver.stop();
        window.observer=GameSenses.watch(f,controls,event=>releases.push(event));
      },true);
      await driver.ready;
      f.contentWindow.postMessage({type:'pip-keys',codes:['ArrowRight']},'*');
    });
    await frame.waitForFunction(()=>edges.length>=1);
    await p.keyboard.press('ArrowLeft');
    await p.waitForFunction(()=>releases.at(-1)==='takeover');
    assert.deepEqual(await read(),['ArrowLeft']);
    assert.deepEqual(await read(),[]);
    await p.keyboard.press('Escape');
    await p.waitForFunction(()=>releases.at(-1)==='escape');
    assert.deepEqual(await frame.evaluate(()=>edges),[
      ['keydown','ArrowRight',false],['keyup','ArrowRight',false],
      ['keydown','ArrowLeft',true],['keyup','ArrowLeft',true]]);
    assert.equal(await frame.evaluate(()=>leaks),0);
  }finally{await browser.close()}
});
