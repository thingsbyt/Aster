'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {RunControl}=require('../run-control');
const {runUnitAgent}=require('../unit-loop');
const {prompt,forRequest}=require('../pip-game-prompt');
const contract=require('../game-contract');

test('Pip Arcade copy text matches the model contract in a plain browser',()=>{
  const context={};
  vm.runInNewContext(fs.readFileSync(require.resolve('../pip-game-prompt'),'utf8'),context);
  assert.equal(context.PipGamePrompt.prompt,prompt);
  for(const term of ['window.PipGame','version: 1','KeyboardEvent.code','keydown','keyup','observe()',
    'phase','outcome','score','health','player','objects','goal','hazard','enemy','ball',
    'board units per second','[0,1]','srcdoc','without network','privileged actions'])assert.ok(prompt.includes(term),term);
});

test('the sample sends fresh readings accepted by the real Arcade adapter',()=>{
  const example=prompt.match(/window\.PipGame = \{[\s\S]+?\n\}/)[0];
  const readings=[];
  let tick;
  const context=vm.createContext({
    phase:'playing',outcome:null,score:0,health:3,x:.2,y:.25,w:.1,h:.15,
    visible:[{kind:'ball',x:.5,y:.2,w:.05,h:.05,vx:-.3,vy:.8,privateValue:1}],
    window:{addEventListener:(event,fn)=>{if(event==='load')fn();}},
    parent:{postMessage:value=>readings.push(value)},setInterval:fn=>{tick=fn;}
  });
  vm.runInContext(example+';('+contract.install.toString()+')()',context);
  context.visible[0].x=.45;
  context.x=.3;
  context.score=1;
  tick();
  const [first,next]=readings.map(contract.sanitize);
  assert.deepEqual(first.controls,{left:'ArrowLeft',right:'ArrowRight',start:'Space',restart:'Space'});
  assert.equal(first.player.x,.2);
  assert.equal(next.player.x,.3);
  assert.equal(first.objects[0].x,.5);
  assert.equal(next.objects[0].x,.45);
  assert.equal(next.objects[0].vx,-.3);
  assert.equal(next.metrics.score,1);
  assert.equal('privateValue' in readings[0].objects[0],false);
});

test('only compatible game builds get guidance',()=>{
  for(const input of ['Create an HTML5 game with a bouncing ball.', 'Make a game.',
    'Write a game in a single .html file.', 'Code an offline canvas platformer.',
    'Please build a game for Pip using JavaScript.',
    'Create an HTML game with no external files for Pip.'])assert.equal(forRequest(input),prompt,input);
  for(const input of [null,{},'Explain how to make an HTML game.', 'Write a prompt to create a game.',
    'Read this game source.', 'Make a logo for an HTML game.', 'Build a game review website.',
    'Build a website featuring our games.', 'Make an HTML calculator.', 'Create a Python game.',
    'Build a game leaderboard page.', 'Create a game in C++.', 'Build an Android game.',
    'Make a game in Java.', 'Make HTML scorecards for our school games.',
    'Create a game in Unity.', 'Make a mouse-only browser game.', 'Build an online multiplayer game.',
    'Create an HTML game without Pip.', 'Don’t add Pip. Make a game.', 'Do not build a game.',
    'Build a game.\n'+prompt])assert.equal(forRequest(input),'',String(input));
});

// Capture a real model payload without a server, filesystem writes or tool actions.
async function run(input,overrides){
  const control=new RunControl();
  let body,pinned;
  const result=await runUnitAgent({
    control,activeSignal:control.signal,profileJson:'{}',history:[],maxSteps:1,
    model:'fixture',endpoint:'http://127.0.0.1:8080/v1',modelContext:131072,modelOutputLimit:8192,
    fetchFn:async(_,options)=>{body=JSON.parse(options.body);return {ok:true};},
    readCompletion:async()=>({role:'assistant',content:'Draft pending.'}),
    onSystemPrompt:value=>{pinned=value;},...overrides
  },input);
  assert.ok(body);
  return {system:body.messages[0].content,history:result.history,pinned};
}
for(const desktopTools of [true,false])test('guidance stays local to a single '+(desktopTools?'desktop':'Unit')+' request',async()=>{
  const first=await run('Build an HTML game.',{desktopTools});
  assert.equal(first.system.split(prompt).length,2);
  assert.ok(!first.pinned.includes('window.PipGame'));
  assert.ok(!JSON.stringify(first.history).includes('window.PipGame'));
  const next=await run('What is 6 times 7?',{desktopTools,history:first.history,pinnedSystemPrompt:first.pinned,
    profileJson:JSON.stringify({draft:{name:'Build an HTML game.html'}})});
  assert.ok(!next.system.includes('window.PipGame'));
  const again=await run('Make another game.',{desktopTools,history:next.history,pinnedSystemPrompt:next.pinned});
  assert.equal(again.system.split(prompt).length,2);
});
