const test=require('node:test');
const assert=require('node:assert/strict');
const {ProgressCoach}=require('../progress-coach');
test('repeated searches prompt a concrete source visit, not a premature stop',()=>{const c=new ProgressCoach();assert.equal(c.observe('search_site',true),null);assert.match(c.observe('search_web',true),/open the most relevant/);assert.equal(c.observe('search_site',true),null);c.observe('click_link',true);assert.equal(c.observe('search_web',true),null);});
test('failed searches do not count as progress and recovery is bounded',()=>{const c=new ProgressCoach();c.observe('search_site',false);assert.equal(c.searches,0);assert.match(c.recover(),/different concrete action/);assert.ok(c.recover());assert.equal(c.recover(),null);c.reset();assert.ok(c.recover());});
test('search coaching repeats if the model keeps refining without visiting a source',()=>{const c=new ProgressCoach();let hints=[];for(let i=0;i<4;i++)hints.push(c.observe('search_web',true));assert.ok(hints[1]);assert.ok(hints[3]);});
test('one further search is paused when results are available, but never permanently blocked',()=>{const c=new ProgressCoach();for(let i=0;i<2;i++)c.observe('search_site',true);assert.equal(c.pauseSearch('search_site',false),false);assert.equal(c.pauseSearch('search_site',true),true);assert.equal(c.pauseSearch('search_site',true),false);c.observe('click_link',true);assert.equal(c.pauseSearch('search_site',true),false);});

test('draft work gets a bounded early-preview nudge and resets after preview',()=>{const c=new ProgressCoach();assert.equal(c.observe('draft_edit',true),null);assert.equal(c.observe('draft_edit',false),null);assert.equal(c.observe('draft_edit',true),null);assert.match(c.observe('draft_edit',true),/open the current draft/);assert.equal(c.observe('draft_edit',true),null);c.observe('draft_preview',true);assert.equal(c.observe('draft_edit',true),null);});

test('long search queries receive one advisory without rewriting or blocking',()=>{const c=new ProgressCoach();assert.equal(c.queryHint('black hole accretion disk'),null);assert.match(c.queryHint('find me papers about the physical structure of black hole accretion disks and photons'),/shorter natural query/);assert.equal(c.queryHint('another long query that includes many more than twelve separate words for research today'),null);c.reset();assert.ok(c.queryHint('one two three four five six seven eight nine ten eleven twelve'));});
test('empty archive searches encourage using current observations rather than looping',()=>{const c=new ProgressCoach(),empty=JSON.stringify({results:[]});assert.equal(c.archiveResult('search_archived_history',empty),null);assert.equal(c.archiveResult('search_archived_history',empty),null);assert.match(c.archiveResult('search_archived_history',empty),/already in the conversation/);});
test('research-build hint requires actual source excerpts, not search snippets',()=>{const c=new ProgressCoach(),r='Research a topic and build an interactive exhibit',snippet=JSON.stringify({url:'https://duckduckgo.com/?q=topic',excerpt:'A useful looking snippet'}),source=JSON.stringify({url:'https://example.com/article',excerpt:'A real source excerpt'});assert.equal(c.evidenceResult('record_evidence',snippet,r),null);assert.equal(c.evidenceResult('record_evidence',source,r),null);assert.match(c.evidenceResult('record_evidence',source,r),/first implementation/);assert.equal(c.evidenceResult('record_evidence',source,r),null);});
test('repeated preview checks trigger one proportionate completion review',()=>{const c=new ProgressCoach();for(let i=0;i<5;i++)assert.equal(c.previewProgress('view_page',true,true),null);assert.match(c.previewProgress('preview_evaluate',true,true),/normal save approval/);assert.equal(c.previewProgress('view_page',true,true),null);c.previewProgress('draft_edit',true,false);for(let i=0;i<5;i++)assert.equal(c.previewProgress('preview_key',true,true),null);assert.ok(c.previewProgress('preview_errors',true,true));});

test('offers the current tested revision once and respects save decisions',()=>{
 const c=new ProgressCoach(), chat={draft:{name:'demo.html',version:1},task:{actions:[{name:'draft_edit',ok:true}]}};
 const offer=(request,comparison)=>c.testedDraftForSave(request,'preview_test_click',JSON.stringify({comparison}),chat);
 assert.equal(offer('Save the file','unchanged'),null);
 assert.equal(offer('Do not save the file','changed'),null);
 assert.deepEqual(offer('Save the file','changed'),{filename:'demo.html',version:1});
 assert.equal(offer('Save the file','changed'),null);
 chat.draft.version++;
 chat.task.actions.push({name:'sandbox_save_draft',ok:false});
 assert.equal(offer('Save the file','changed'),null);
});
