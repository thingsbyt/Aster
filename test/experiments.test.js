const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {ChatStore}=require('../chat-store');
test('switching repeatedly across a restart preserves both texts and original observation provenance',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'i-versions-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 let store=await new ChatStore(folder).load();
 const id=(await store.list()).activeId;
 await store.startNewDraft(id,'scene.html','Day');
 await store.observePreview(id,0,'preview_errors','No errors');
 await store.experiment(id,0,'keep','Daylight');
 await store.updateDraft(id,[{find:'Day',replace:'Night'}],0);
 for(let revision=1;revision<=3;revision++){
   store=await new ChatStore(folder).load();
   const {alternatives}=await store.get(id);
   await assert.rejects(store.experiment(id,revision-1,'switch',alternatives[0].id));
   await store.experiment(id,revision,'switch',alternatives[0].id);
 }
 const {draft,alternatives}=await store.get(id);
 assert.equal(draft.text,'Day');assert.equal(alternatives[0].text,'Night');
 assert.equal(draft.previousChecks.length,1);assert.equal(draft.previousChecks[0].version,0);
});
