'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {legacyVisual,unresolved}=require('../legacy-visual');
const {stripImages}=require('../attachments');
const {ControlLookupMiss}=require('../unit-visual-recovery');
const image='data:image/png;base64,YQ==';
function fixture(options={}){
 const state={busy:false,vision:true,url:'https://example.org/public',messages:[],log:[],calls:0};
 const wc={getURL:()=>state.url,isDestroyed:()=>false,mainFrame:{}};
 state.surface={wc};
 const api=legacyVisual({input:options.input||'Inspect this page',messages:state.messages,
  location:()=>state.surface,current:()=>!state.busy,enabled:()=>state.vision,
  activity:s=>state.log.push(s),capture:async url=>{
   state.calls++;options.capture?.(state);
   return {url,data:image,automatic:!options.manual};
  }});
 return {state,api};
}
test('legacy unresolved stops get one read-only image from the used page, even after a reader fails',async()=>{
 const {state,api}=fixture();
 assert.equal(await api.review(),false);
 api.record('open_site');api.record('read_page',Error('No article text found.'));
 assert.equal(await api.review(),true);
 assert.ok(api.pending()&&api.valid());
 assert.equal(state.messages[0].content[1].image_url.url,image);
 assert.equal(JSON.stringify(stripImages(state.messages)).includes(image),false);
 assert.ok(api.mayRead('read_page'));
 for(const tool of ['click_control','view_page','visual_pointer','fill_field','draft_edit','sandbox_run_python'])assert.equal(api.mayRead(tool),false);
 api.clear();api.record('read_page');
 assert.equal(state.messages.length,0);
 assert.equal(await api.review(),false);
 assert.equal(state.calls,1);
});
test('legacy review uses the same in-chat preview and drops superseded renders',async()=>{
 const {state,api}=fixture();
 state.url='fieldwork-preview://project/index.html';
 state.surface.preview={version:1};
 api.record('draft_preview');api.record('inspect_work');
 assert.ok(await api.review());
 state.surface.preview={version:2};
 assert.equal(api.valid(),false);
 assert.equal(state.messages.length,0);
});
test('legacy review honors cancellations, direction, permission, scope, opt-out and previous image',async()=>{
 const cases=[
  s=>s.busy=true,s=>s.vision=false,s=>s.url='https://example.org/changed',
  s=>s.surface={wc:{...s.surface.wc}},(s,a)=>a.steer('no screenshots'),
  (s,a)=>a.record('click_control',Error('The user declined.')),
  (s,a)=>a.record('click_control',null,'The user did not approve this click.'),
  (s,a)=>a.record('select_option',null,'Approval for selection timed out after 20s.'),
  (s,a)=>a.record('view_page'),(s,a)=>a.record('draft_edit'),
  (s,a)=>a.record('sandbox_run_python')
 ];
 for(const change of cases){
  const {state,api}=fixture();api.record('read_page');change(state,api);
  assert.equal(await api.review(),false);assert.equal(state.calls,0);
 }
 const {api}=fixture({input:'Text only please'});api.record('click_control',new ControlLookupMiss());assert.equal(await api.review(),false);
 for(const url of ['https://example.org/checkout','https://payments.example.org/page','fieldwork-preview://project/index.html','file:///tmp/check']){
  const {state,api}=fixture();state.url=url;api.record('read_page');assert.equal(await api.review(),false);assert.equal(state.calls,0);
 }
});
test('legacy review discards a changed frame, permission loss, an unmarked image or unsupported model',async()=>{
 for(const options of [{manual:true},{capture:s=>s.busy=true},{capture:s=>s.url+='?changed'}]){
  const {state,api}=fixture(options);api.record('read_page');assert.equal(await api.review(),false);assert.equal(state.messages.length,0);
 }
 const {state,api}=fixture();api.record('click_control',new ControlLookupMiss());
 assert.ok(await api.review());assert.equal(api.unsupported(503,'down'),false);
 assert.equal(api.unsupported(400,'Unsupported image input.'),true);
 assert.equal(state.messages.length,0);assert.equal(await api.review(),false);
});
test('legacy completion separates a blocked answer from a routine result',()=>{
 for(const s of ['I cannot see that control.','The page is stuck.','I was unable to finish.',''])assert.ok(unresolved(s));
 assert.equal(unresolved('The schedule lists the first departure at 08:40.'),false);
});
