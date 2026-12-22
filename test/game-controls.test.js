'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {detect}=require('../game-controls');
function roles(source,visible){
  const r=detect(source,visible);
  assert.equal(new Set(r.keys.map(k=>k.code)).size,r.keys.length);
  for(const k of r.keys){
    assert.ok(k.label&&k.evidence&&k.confidence>0&&k.confidence<=1);
    assert.match(k.code,/^(?:Arrow(?:Left|Right|Up|Down)|Key[A-Z]|Space|Enter|Escape|ShiftLeft|ShiftRight|Digit\d)$/);
  }
  return Object.fromEntries(r.keys.map(k=>[k.code,k.role]));
}
const arrows={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right'};
const wasd={KeyW:'up',KeyA:'left',KeyS:'down',KeyD:'right'};
test('keycaps and natural instruction labels work even with no script',()=>{
  assert.deepEqual(roles('<kbd>&larr; &#8593; &darr; &rarr;</kbd> Move <kbd>Space</kbd> Throw'),{...arrows,Space:'action'});
  assert.deepEqual(roles('Arrow keys and space'),{...arrows,Space:'action'});
  assert.deepEqual(roles('','Left and right arrows to move. Up arrow jumps.'),{ArrowLeft:'left',ArrowRight:'right',ArrowUp:'action'});
  assert.deepEqual(roles('','W A S D to move. J to jump. Shift to sprint. Press 1 to shoot.'),{...wasd,KeyJ:'action',ShiftLeft:'action',Digit1:'action'});
  assert.deepEqual(roles('','Move left with H. Move right with L. Jump with X.'),{KeyH:'left',KeyL:'right',KeyX:'action'});
});
test('reads KeyboardEvent code, lowercase key, key sets and case labels',()=>{
  assert.deepEqual(roles('<script>document.onkeydown=e=>{if(e.code==="KeyX") jump();if(e.code==="KeyP")pause()};</script>'),{KeyX:'action',KeyP:'pause'});
  assert.deepEqual(roles("const keys=new Set(); keys.has('arrowleft'); keys.has('arrowright'); keys.has(' ');"),{ArrowLeft:'left',ArrowRight:'right',Space:'action'});
  assert.deepEqual(roles("addEventListener('keydown',e=>{let k=e.key.toLowerCase();if(k==='w'||k==='s')walk(k);if(k==='a'||k==='d')turn(k);if(k===' ')hit();})"),{...wasd,Space:'action'});
  assert.deepEqual(roles("switch(event.key){case 'j':moveLeft();break;case 'l':moveRight();break;case 'e':interact()}"),{KeyJ:'left',KeyL:'right',KeyE:'action'});
});
test('legacy key codes count only within input handlers or key state access',()=>{
  assert.deepEqual(roles("addEventListener('keydown',e=>{if(e.keyCode===37)dx--;if(e.which===39)dx++;switch(e.which){case 32:shoot();break;case 13:start()}})"),{ArrowLeft:'left',ArrowRight:'right',Space:'action',Enter:'start'});
  assert.deepEqual(roles('<script>const keys={};if(keys[65])x--;if(keys[68])x++;if(keys[32])jump()</script>'),{KeyA:'left',KeyD:'right',Space:'action'});
  assert.deepEqual(roles('<script>switch(i){case 32:jump();case 37:run()}</script>'),{});
});
test('recognizes compact key lists and reversed comparisons without inferring keys from prose',()=>{
  assert.deepEqual(roles("window.onkeydown=e=>{if(['w','a','s','d'].includes(e.key))move(e.key);if(' '===e.key)jump()}"),{...wasd,Space:'action'});
  assert.deepEqual(roles("window.onkeydown=e=>{if([37,39,32].includes(e.keyCode))act(e.keyCode)}"),{ArrowLeft:'left',ArrowRight:'right',Space:'action'});
  assert.deepEqual(roles('<p>Controls: [W] [A] [S] [D] movement, [SPACE] boost</p>'),{...wasd,Space:'action'});
  assert.deepEqual(roles('<h1>Space station</h1><p>Controls: click to start. Enter your name.</p>'),{});
});
test('visible custom mappings win and aliases preserve physical identity',()=>{
  const src='<script>const settings={KeyZ:"up",KeyS:"down",left:"KeyQ",right:"KeyD",KeyX:"attack"};</script>';
  assert.deepEqual(roles(src,'Z to jump. X to pause.'),{KeyZ:'action',KeyS:'down',KeyQ:'left',KeyD:'right',KeyX:'pause'});
  assert.deepEqual(roles('<p>Press Space to throw. Enter to start.</p>','SPACE Play'),{Enter:'start',Space:'action'});
  assert.deepEqual(roles('<p>Space to jump</p>','Space to mute'),{Space:'other'});
});
test('pause, menu, audio and replay buttons are not generic gameplay actions',()=>{
  assert.deepEqual(roles('','Space opens the menu. Arrow Down toggles options. Esc to attack.'),{Space:'pause',ArrowDown:'pause',Escape:'pause'});
  assert.deepEqual(roles("document.onkeydown=e=>{if(e.code==='Space')togglePause();if(e.code==='Enter')openMenu()}"),{Space:'pause',Enter:'pause'});
  assert.deepEqual(roles('','Arrows to move. Space to jump. P to pause. R to restart. M to mute.'),{...arrows,Space:'action',KeyP:'pause',KeyM:'other',KeyR:'restart'});
  assert.deepEqual(roles("document.onkeydown=e=>{if(e.key==='s')mute();if(e.key==='r')restart();if(e.key==='Escape')menu()}"),{KeyS:'other',KeyR:'restart',Escape:'pause'});
  assert.deepEqual(roles('<title>Space Journey</title><p>Click a bubble to play</p>'),{});
  assert.deepEqual(roles(null),{});
});
test('browser build scans a large local document without invoking its script or exposing its text',()=>{
  const context=vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('../game-controls'),'utf8'),context);
  const html='<script>globalThis.untrusted=123;/*'+'a'.repeat(1100000)+'*/</script><p>Tap Space to catch a ball.</p><script>window.onkeydown=e=>{if(e.code==="ArrowLeft")x--}</script>';
  const result=context.GameControls.detect(html);
  assert.equal(context.untrusted,undefined);
  assert.deepEqual(Array.from(result.keys,k=>k.code).sort(),['ArrowLeft','Space']);
  assert.doesNotMatch(JSON.stringify(result),/untrusted|catch a ball/);
});
