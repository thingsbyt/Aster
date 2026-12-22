'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {completionGuide,buildUnitSystemPrompt,buildSystemPrompt}=require('../system-prompt');
const {declinesVision}=require('../unit-visual-recovery');
const page='fieldwork-preview://project/index.html';
const data='data:image/png;base64,iVBORw0KGgo=';
const call=(id,name,a)=>({tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(a)}}]});
const preview=(name='demo.html',id='a')=>call(id,'draft',{action:'preview',name});
const done={content:'I finished checking the preview.'};
const pictures=m=>m.messages.flatMap(x=>Array.isArray(x.content)?x.content.filter(p=>p.type==='image_url'):[]);
async function play({input='Inspect the layout of the local preview.',turns=[preview(),done],vision=true,payment='',change='',unsupported=false,maxSteps=9}={}){
 let url='about:blank',target=null,frame,looks=0;
 const control=new RunControl(),bodies=[],events=[],actions=[];
 const result=await runUnitAgent({
   endpoint:'http://127.0.0.1:8081/v1',model:'fixture',modelContext:65536,maxSteps,
   desktopTools:true,vision,profileJson:'{}',history:[],control,activeSignal:control.signal,stripImages,stripPriorPageImages,
   event:(...args)=>events.push(args),getViewUrl:()=>url,currentPreview:()=>target,
   getPreviewState:()=>({previewOpen:!!target}),paymentContext:()=>payment,
   runLegacyTool:async(name,a)=>{
     actions.push(name);
     if(name==='view_page'){frame={url:page,automatic:false,data};return 'Preview captured.';}
     if(name==='preview_evaluate')return JSON.stringify({result:42});
     if(name==='click_control')throw new (require('../unit-visual-recovery').ControlLookupMiss)('Not found');
     assert.ok(['draft_preview','sandbox_preview'].includes(name),name);
     url=page;target={id:actions.length,name:a.name||a.path,version:a.name?1:undefined};
     return JSON.stringify({name:target.name,version:target.version,consoleErrors:[],blockedRequests:[]});
   },
   observeControlMiss:async u=>{
     assert.equal(u,page);looks++;
     if(change==='unavailable')return null;
     frame={url:u,automatic:true,data};
     if(change==='tab')target={...target,id:77};
     if(change==='revision')target={...target,version:22};
     return {width:640,height:480};
   },
   takePendingPageImage:()=>{const f=frame;frame=null;return f},
   fetchFn:async(u,{body})=>{
     const m=JSON.parse(body);bodies.push(m);
     if(change==='during'&&pictures(m).length)target={...target,id:17};
     if(unsupported&&pictures(m).length)return new Response('model does not support image input',{status:400});
     return Response.json({role:'assistant',...(turns.shift()||{content:'Reviewed.'})});
   },readCompletion:r=>r.json()
 },input);
 assert.equal(JSON.stringify(result.history).includes('base64'),false);
 assert.ok(bodies[0].messages[0].content.includes(completionGuide));
 return {looks,bodies,events,actions,result,images:bodies.map(b=>pictures(b).length)};
}
test('all task prompts guide visual judgment and completion, including local work',()=>{
 for(const p of [buildUnitSystemPrompt('{}'),buildSystemPrompt('{}'),require('../aster-tools').fieldGuide(false)]){
   assert.ok(p.includes(completionGuide));assert.match(p,/last resort/);assert.match(p,/local previews/);
 }
 assert.match(require('../team-plan').base,/supplied images/);
 for(const s of ['no screenshots','do not take any more screenshots','without using vision','text only','don’t use images'])assert.ok(declinesVision(s),s);
});
test('Defender intercepts a premature conclusion and retires the local image after one turn',async()=>{
 const x=await play();
 assert.deepEqual(x.actions,['draft_preview']);assert.equal(x.looks,1);
 assert.deepEqual(x.images,[0,0,1]);assert.equal(x.result.answer,'Reviewed.');
 assert.doesNotMatch(JSON.stringify(x.result.history),/I finished checking|current render against/);
});
test('a requested preview followed by a measurement retires its image and continues to the next inspection',async()=>{
 const view=id=>call(id,'browse',{action:'view_page'});
 const measure=call('c','verify_preview',{action:'evaluate',expression:'window.count'});
 const x=await play({turns:[preview(),view('b'),measure,view('d'),done]});
 assert.deepEqual(x.actions,['draft_preview','view_page','preview_evaluate','view_page']);
 assert.deepEqual(x.images,[0,0,1,0,1]);
 assert.equal(x.result.answer,done.content);
 assert.doesNotMatch(JSON.stringify(x.events),/view or its permissions changed/);
});
test('a real switch during a requested preview discards the stale tool call',async()=>{
 const x=await play({change:'during',turns:[preview(),call('b','browse',{action:'view_page'}),call('c','verify_preview',{action:'evaluate',expression:'window.count'})]});
 assert.deepEqual(x.actions,['draft_preview','view_page']);
 assert.match(x.result.answer,/view changed during inspection/i);
});
test('same URL and revision number with a different file requires a fresh visual',async()=>{
 const x=await play({turns:[preview(),done,preview('second.html','b'),done]});
 assert.deepEqual(x.images,[0,0,1,0,1]);assert.equal(x.looks,2);
});
test('sandbox image review is in scope for an image task',async()=>{
 const x=await play({turns:[call('a','sandbox',{action:'preview',path:'plot.png'}),done]});
 assert.deepEqual(x.images,[0,0,1]);
});
test('a local preview uses the last available turn for a real visual review',async()=>{
 const x=await play({maxSteps:2});
 assert.deepEqual(x.images,[0,1]);assert.equal(x.looks,1);
 assert.deepEqual(x.actions,['draft_preview']);
 assert.equal(x.bodies.at(-1).tool_choice,'none');
 assert.equal(JSON.stringify(x.result.history).includes('current render against'),false);
});
test('stale tab, stale version and unavailable image cannot back a visual claim',async()=>{
 for(const change of ['tab','revision','unavailable']){
  const x=await play({change});assert.equal(x.looks,1);assert.ok(x.images.every(n=>n===0));
 }
});
test('disabled vision, a protected surface or user opt-out skip automatic inspection',async()=>{
 for(const o of [{vision:false},{payment:'checkout'},{input:'Check the file. No screenshots.'},{input:'Check the file without using vision.'}]){
  const x=await play(o);assert.equal(x.looks,0);assert.ok(x.images.every(n=>n===0));
 }
 const x=await play({input:'Check the visible control. No screenshots.',turns:[call('a','browse',{action:'click_control',expected_label:'Help'}),done]});
 assert.equal(x.looks,0);
});
test('a text-only model recovers with no image retry',async()=>{
 const x=await play({unsupported:true});
 assert.equal(x.looks,1);assert.deepEqual(x.images,[0,0,1,0]);
 assert.ok(x.events.some(e=>String(e[1]).includes('did not accept')));
});
