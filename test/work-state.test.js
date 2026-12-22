const test=require('node:test');
const assert=require('node:assert/strict');
const {inspectWork}=require('../work-state');
test('work status uses actual bytes even for renamed files and retires old observations',()=>{
 const chat={draft:{name:'draft.html',version:1,text:'first'},sandboxFiles:[{name:'export.html',data:Buffer.from('first').toString('base64')}],previewObservations:[{version:1,action:'preview_errors',result:'[]'}]};
 assert.deepEqual(inspectWork(chat).draft.matchingCopies,['export.html']);
 chat.draft.text='second';chat.draft.version++;
 const report=inspectWork(chat);
 assert.deepEqual(report.draft.matchingCopies,[]);
 assert.deepEqual(report.draft.observations,[]);assert.equal(report.draft.earlierObservations,1);
 assert.equal(inspectWork({}).draft,null);
});

test('a stalled HTML build can advance to testing once the current draft has been read',()=>{
  const {shouldRecoverPreview}=require('../work-state');
  const chat={draft:{name:'demo.html',version:2},task:{actions:[
    {name:'draft_edit',ok:true},{name:'draft_read',ok:true}
  ]}};
  assert.equal(shouldRecoverPreview(chat,'Build and test the demo.'),true);
  assert.equal(shouldRecoverPreview(chat,'Build it but do not preview it.'),false);
  assert.equal(shouldRecoverPreview(chat,'Explain this.'),false);
  chat.previewObservations=[{version:2}];
  assert.equal(shouldRecoverPreview(chat,'Test the demo.'),false);
  chat.previewObservations=[];
  chat.task.actions.shift();
  assert.equal(shouldRecoverPreview(chat,'Test the demo.'),false);
});
