const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');const {ChatStore}=require('../chat-store');
test('drafts accumulate atomically, persist with the correct chat and reject stale updates',async t=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-draft-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));let store=await new ChatStore(dir).load();const id=(await store.list()).activeId;await store.saveAttachments(id,[{kind:'text',name:'game.html',text:'ship good | ufo fast | screen small'}]);assert.equal((await store.startDraft(id,'game.html')).version,0);assert.equal((await store.updateDraft(id,[{find:'ufo fast',replace:'ufo slow'}],0)).version,1);await assert.rejects(store.updateDraft(id,[{find:'screen small',replace:'screen big'}],0),/version changed/);await assert.rejects(store.updateDraft(id,[{find:'missing',replace:'bad'}],1),/not found/);assert.equal((await store.get(id)).draft.version,1);await store.updateDraft(id,[{find:'screen small',replace:'screen big'}],1);store=await new ChatStore(dir).load();const draft=(await store.get(id)).draft;assert.equal(draft.text,'ship good | ufo slow | screen big');assert.equal(draft.original,'ship good | ufo fast | screen small');assert.equal((await store.startDraft(id,'game.html')).resumed,true);const other=await store.create();assert.equal((await store.get(other.id)).draft,undefined);});
test('a new draft rejects silent overwrite by default and replaces cleanly when overwrite: true is passed',async t=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-new-draft-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const store=await new ChatStore(dir).load();const id=(await store.list()).activeId;await store.startNewDraft(id,'game.html','<html><!-- INSERT --></html>');await store.updateDraft(id,[{find:'<!-- INSERT -->',replace:'<canvas></canvas>'}],0);await assert.rejects(store.startNewDraft(id,'game.html','discarded scaffold'),/already exists.*overwrite: true/);assert.equal((await store.get(id)).draft.text,'<html><canvas></canvas></html>');const replaced=await store.startNewDraft(id,'game.html','<html><main>Fresh</main></html>',{overwrite:true});assert.equal(replaced.overwritten,true);assert.equal(replaced.resumed,false);assert.equal(replaced.version,2);assert.equal((await store.get(id)).draft.text,'<html><main>Fresh</main></html>');});

test('failed batches identify the change and preserve the entire draft',async t=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-draft-failure-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const store=await new ChatStore(dir).load(),id=(await store.list()).activeId;await store.startNewDraft(id,'a.html','<html>first second</html>');await assert.rejects(store.updateDraft(id,[{find:'first',replace:'changed'},{find:'missing',replace:'x'}],0),/Change 2.*No changes were applied/);const draft=(await store.get(id)).draft;assert.equal(draft.version,0);assert.equal(draft.text,'<html>first second</html>');await assert.rejects(store.updateDraft(id,[{find:'first',replace:'x'}],'bad'),/Provide the current draft version/);const autoEd=await store.updateDraft(id,[{find:'first',replace:'auto'}],undefined);assert.equal(autoEd.version,1);});

test('multi-file CSV and HTML drafts coexist in one chat without blocking each other',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-multidraft-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const store=await new ChatStore(dir).load();
  const id=(await store.list()).activeId;

  const csvStart=await store.startNewDraft(id,'laptops.csv','model,ram,price\nThinkPad,128GB,3299\n');
  assert.equal(csvStart.version,0);
  assert.equal(csvStart.resumed,false);

  const csvEntry={name:'laptops.csv',data:Buffer.from('model,ram,price\nThinkPad,128GB,3299\n').toString('base64')};
  await store.commitReviewedDraft(id,0,csvEntry,undefined,()=>true);

  // Starting an HTML draft in the same chat succeeds and switches cleanly
  const htmlStart=await store.startNewDraft(id,'comparison.html','<!doctype html><h1>Laptops</h1>');
  assert.equal(htmlStart.version,0);
  assert.equal(htmlStart.resumed,false);
  assert.equal(htmlStart.switchedFrom,'laptops.csv');

  await store.updateDraft(id,[{find:'<h1>Laptops</h1>',replace:'<h1>128GB Laptops</h1>'}],0);
  const htmlEntry={name:'comparison.html',data:Buffer.from('<!doctype html><h1>128GB Laptops</h1>').toString('base64')};
  await store.commitReviewedDraft(id,1,htmlEntry,undefined,()=>true);

  const chat=await store.get(id);
  assert.deepEqual(chat.sandboxFiles.map(f=>f.name),['laptops.csv','comparison.html']);
  assert.equal(chat.draft.name,'comparison.html');
  assert.equal(chat.draft.version,1);
});

test('switching between unsaved drafts preserves edits and supports committing a stashed draft',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-stash-draft-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const store=await new ChatStore(dir).load();
  const id=(await store.list()).activeId;

  await store.startNewDraft(id,'export.csv','a,b\n1,2\n');
  await store.updateDraft(id,[{find:'1,2',replace:'1,3'}],0);

  // Switch to HTML draft before saving CSV
  const html=await store.startNewDraft(id,'viewer.html','<!doctype html><p>Viewer</p>');
  assert.equal(html.switchedFrom,'export.csv');
  assert.equal((await store.get(id)).draft.name,'viewer.html');

  // Commit the stashed CSV draft while viewer.html remains active
  const csvEntry={name:'export.csv',data:Buffer.from('a,b\n1,3\n').toString('base64')};
  await store.commitReviewedDraft(id,1,csvEntry,undefined,()=>true);

  const afterCommit=await store.get(id);
  assert.equal(afterCommit.draft.name,'viewer.html');
  assert.deepEqual(afterCommit.sandboxFiles.map(f=>f.name),['export.csv']);

  // Stashed unsaved draft rejects accidental overwrite via startNewDraft and preserves edits for read/edit
  await store.startNewDraft(id,'notes.md','# Draft 1');
  await store.updateDraft(id,[{find:'Draft 1',replace:'Draft 2'}],0);
  await assert.rejects(store.startNewDraft(id,'viewer.html','ignored scaffold'),/already exists.*overwrite: true/);
  await assert.rejects(store.startNewDraft(id,'notes.md','ignored scaffold'),/already exists.*overwrite: true/);
  const readNotes=await store.getDraft(id,'notes.md');
  assert.equal(readNotes.version,1);
  assert.equal(readNotes.text,'# Draft 2');
  const overwrittenNotes=await store.startNewDraft(id,'notes.md','# Fresh Draft',{overwrite:true});
  assert.equal(overwrittenNotes.overwritten,true);
  assert.equal(overwrittenNotes.version,2);
  assert.equal((await store.get(id)).draft.text,'# Fresh Draft');
});
