const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');

const {zipStore,zipStoreArchive,validateZipEntryName,crc32}=require('../zip-store');
const {
  listProjectFiles,
  buildExportBundle,
  writeExportToFolder,
  writeExportToZip,
  slugifyProjectName
}=require('../project-export');

function parseStoredZipEntries(buf){
  const entries=[];
  let offset=0;
  while(offset+4<=buf.length&&buf.readUInt32LE(offset)===0x04034b50){
    const flags=buf.readUInt16LE(offset+6);
    const method=buf.readUInt16LE(offset+8);
    const crc=buf.readUInt32LE(offset+14);
    const compSize=buf.readUInt32LE(offset+18);
    const uncompSize=buf.readUInt32LE(offset+22);
    const nameLen=buf.readUInt16LE(offset+26);
    const extraLen=buf.readUInt16LE(offset+28);
    const nameStart=offset+30;
    const name=buf.subarray(nameStart,nameStart+nameLen).toString('utf8');
    const dataStart=nameStart+nameLen+extraLen;
    const data=buf.subarray(dataStart,dataStart+compSize);
    assert.equal(method,0,'expected store method');
    assert.equal(compSize,uncompSize);
    assert.equal(crc32(data),crc,`CRC mismatch for ${name}`);
    entries.push({name,data,flags,crc});
    offset=dataStart+compSize;
  }
  const eocdOffset=buf.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));
  assert.ok(eocdOffset>=offset,'missing End of Central Directory');
  assert.equal(buf.readUInt16LE(eocdOffset+8),entries.length);
  assert.equal(buf.readUInt16LE(eocdOffset+10),entries.length);
  return entries;
}

function makeSampleChat(){
  return {
    id:'chat-export-1',
    title:'Cape Hatteras Study',
    project:{name:'Cape Hatteras Study'},
    sandboxFiles:[
      {name:'lighthouse.html',data:Buffer.from('<!doctype html><h1>Saved Sandbox v1</h1>','utf8').toString('base64')},
      {name:'metrics.csv',data:Buffer.from('metric,value\nheight_ft,198\n','utf8').toString('base64')},
      {name:'diagram.bin',data:Buffer.from([0,1,2,3,255,254]).toString('base64')}
    ],
    draft:{
      name:'lighthouse.html',
      version:3,
      text:'<!doctype html><h1>Newer Draft v3</h1>',
      original:''
    },
    drafts:{
      'notes.md':{
        name:'notes.md',
        version:1,
        text:'# Field Notes\nBuilt in 1870.',
        original:''
      }
    },
    evidence:[
      {
        id:'ev-1',
        ref:'EV-01',
        projectName:'Cape Hatteras Study',
        pageTitle:'Cape Hatteras Light Station — NPS',
        url:'https://www.nps.gov/caha/planyourvisit/chls.htm',
        originalEvidence:'The Cape Hatteras Lighthouse is 198.49 feet tall from base to tip.',
        whyCollected:'Verified official height for 3D model proportions.',
        collectedAt:'2026-12-08T12:00:00.000Z',
        capturedBy:'agent'
      }
    ]
  };
}

test('zipStore keeps strict panel contract while zipStoreArchive supports safe multi-file paths',()=>{
  const panelZip=zipStore([{name:'panel-01.png',data:Buffer.from('PNGDATA')}]);
  const parsedPanel=parseStoredZipEntries(panelZip);
  assert.equal(parsedPanel.length,1);
  assert.equal(parsedPanel[0].name,'panel-01.png');
  assert.throws(()=>zipStore([{name:'report.html',data:Buffer.from('hi')}]),/Invalid ZIP entry/);

  const multiZip=zipStoreArchive([
    {name:'lighthouse.html',data:Buffer.from('<h1>Hi</h1>','utf8')},
    {name:'drafts/lighthouse.html',data:Buffer.from('<h1>Draft</h1>','utf8')},
    {name:'notes — café.md',data:Buffer.from('hello café','utf8')}
  ]);
  const parsed=parseStoredZipEntries(multiZip);
  assert.deepEqual(parsed.map(e=>e.name),['lighthouse.html','drafts/lighthouse.html','notes — café.md']);
  assert.equal(parsed[2].flags&0x0800,0x0800,'UTF-8 flag should be set');
  assert.equal(parsed[2].data.toString('utf8'),'hello café');

  assert.throws(()=>validateZipEntryName('../escape.txt'));
  assert.throws(()=>validateZipEntryName('C:/windows/system.ini'));
  assert.throws(()=>validateZipEntryName('CON.txt'));
  assert.throws(()=>validateZipEntryName('bad:name.txt'));
  assert.throws(()=>zipStoreArchive([
    {name:'Report.md',data:Buffer.from('a')},
    {name:'report.md',data:Buffer.from('b')}
  ]),/Duplicate ZIP entry/);
});

test('listProjectFiles surfaces sandbox files, active/stashed drafts, sibling collision hints, and evidence count',()=>{
  const pf=listProjectFiles(makeSampleChat());
  assert.equal(pf.sandboxFiles.length,3);
  assert.equal(pf.draftFiles.length,2);
  assert.equal(pf.files.length,5);
  assert.equal(pf.evidenceCount,1);

  const sandboxHtml=pf.sandboxFiles.find(f=>f.name==='lighthouse.html');
  assert.equal(sandboxHtml.hasDraftSibling,true);
  const sandboxCsv=pf.sandboxFiles.find(f=>f.name==='metrics.csv');
  assert.equal(sandboxCsv.hasDraftSibling,false);

  const draftHtml=pf.draftFiles.find(f=>f.name==='lighthouse.html');
  assert.equal(draftHtml.active,true);
  assert.equal(draftHtml.version,3);
  assert.equal(draftHtml.hasSandboxSibling,true);

  const draftNotes=pf.draftFiles.find(f=>f.name==='notes.md');
  assert.equal(draftNotes.active,false);
  assert.equal(draftNotes.hasSandboxSibling,false);
});

test('buildExportBundle handles select-all, collision-safe drafts, sandboxOnly enforcement, and Evidence Log bundling',()=>{
  const chat=makeSampleChat();
  const allIds=listProjectFiles(chat).files.map(f=>f.id);

  // Full Select All + Evidence Log (MD + JSON)
  const full=buildExportBundle(chat,{
    selectedIds:allIds,
    sandboxOnly:false,
    includeEvidence:true,
    evidenceFormat:'both'
  });
  assert.equal(full.summary.sandboxCount,3);
  assert.equal(full.summary.draftCount,2);
  assert.equal(full.summary.evidenceFiles,2);
  assert.equal(full.summary.collisionsResolved,1);
  const paths=full.entries.map(e=>e.exportPath);
  assert.ok(paths.includes('lighthouse.html'));
  assert.ok(paths.includes('metrics.csv'));
  assert.ok(paths.includes('diagram.bin'));
  assert.ok(paths.includes('drafts/lighthouse.html'),'colliding draft should be isolated under drafts/');
  assert.ok(paths.includes('notes.md'),'non-colliding draft should stay top-level');
  assert.ok(paths.includes('evidence-log.md'));
  assert.ok(paths.includes('evidence-log.json'));

  const evMd=full.entries.find(e=>e.exportPath==='evidence-log.md').data.toString('utf8');
  assert.ok(evMd.includes('198.49 feet tall'));
  const evJson=JSON.parse(full.entries.find(e=>e.exportPath==='evidence-log.json').data.toString('utf8'));
  assert.equal(evJson.count,1);
  assert.equal(evJson.evidence[0].ref,'EV-01');

  // Evidence filename collision with existing sandbox file falls back cleanly to lumen-evidence-log.md
  const chatWithEvFile=makeSampleChat();
  chatWithEvFile.sandboxFiles.push({name:'evidence-log.md',data:Buffer.from('# Custom file','utf8').toString('base64')});
  const evCollision=buildExportBundle(chatWithEvFile,{
    selectedIds:['sandbox:evidence-log.md'],
    sandboxOnly:false,
    includeEvidence:true,
    evidenceFormat:'markdown'
  });
  assert.deepEqual(evCollision.entries.map(e=>e.exportPath),['evidence-log.md','lumen-evidence-log.md']);

  // Sandbox-only mode strictly excludes drafts AND Evidence Log even if passed
  const sbOnly=buildExportBundle(chat,{
    selectedIds:allIds,
    sandboxOnly:true,
    includeEvidence:true,
    evidenceFormat:'both'
  });
  assert.equal(sbOnly.summary.sandboxOnly,true);
  assert.equal(sbOnly.summary.sandboxCount,3);
  assert.equal(sbOnly.summary.draftCount,0);
  assert.equal(sbOnly.summary.evidenceFiles,0);
  assert.deepEqual(sbOnly.entries.map(e=>e.exportPath),['lighthouse.html','metrics.csv','diagram.bin']);

  // Selective export of single Evidence Log only (markdown)
  const evOnly=buildExportBundle(chat,{
    selectedIds:[],
    sandboxOnly:false,
    includeEvidence:true,
    evidenceFormat:'markdown'
  });
  assert.deepEqual(evOnly.entries.map(e=>e.exportPath),['evidence-log.md']);

  // Empty selection fails cleanly
  assert.throws(()=>buildExportBundle(chat,{selectedIds:[],sandboxOnly:true}),/Select at least one sandbox file/);
  assert.throws(()=>buildExportBundle(chat,{selectedIds:[],sandboxOnly:false,includeEvidence:false}),/Select at least one file/);
});

test('writeExportToFolder and writeExportToZip write collision-free non-destructive outputs to disk',async()=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'lumen-proj-export-'));
  try{
    const chat=makeSampleChat();
    const allIds=listProjectFiles(chat).files.map(f=>f.id);
    const bundle=buildExportBundle(chat,{
      selectedIds:allIds,
      sandboxOnly:false,
      includeEvidence:true,
      evidenceFormat:'both'
    });

    // Folder export #1
    const baseName=`${slugifyProjectName(chat.project.name)}-2026-12-08`;
    const first=await writeExportToFolder(bundle.entries,tmp,baseName);
    assert.equal(path.basename(first.targetPath),'cape-hatteras-study-2026-12-08');
    assert.equal(first.writtenFiles.length,7);
    assert.equal(await fs.readFile(path.join(first.targetPath,'lighthouse.html'),'utf8'),'<!doctype html><h1>Saved Sandbox v1</h1>');
    assert.equal(await fs.readFile(path.join(first.targetPath,'drafts','lighthouse.html'),'utf8'),'<!doctype html><h1>Newer Draft v3</h1>');
    assert.deepEqual(await fs.readFile(path.join(first.targetPath,'diagram.bin')),Buffer.from([0,1,2,3,255,254]));

    // Folder export #2 into same parent does not overwrite #1
    const second=await writeExportToFolder(bundle.entries,tmp,baseName);
    assert.equal(path.basename(second.targetPath),'cape-hatteras-study-2026-12-08-2');

    // ZIP export & verify archive integrity
    const zipPath=path.join(tmp,'bundle.zip');
    const zipRes=await writeExportToZip(bundle.entries,zipPath,{allowOverwrite:false});
    assert.equal(zipRes.entryCount,7);
    const rawZip=await fs.readFile(zipPath);
    const entries=parseStoredZipEntries(rawZip);
    assert.equal(entries.length,7);
    assert.equal(entries.find(e=>e.name==='drafts/lighthouse.html').data.toString('utf8'),'<!doctype html><h1>Newer Draft v3</h1>');
    assert.deepEqual(entries.find(e=>e.name==='diagram.bin').data,Buffer.from([0,1,2,3,255,254]));

    // allowOverwrite:false refuses overwrite
    await assert.rejects(()=>writeExportToZip(bundle.entries,zipPath,{allowOverwrite:false}),/EEXIST/);
    // allowOverwrite:true succeeds after user Save As confirmation
    await writeExportToZip(bundle.entries,zipPath,{allowOverwrite:true});
  }finally{
    await fs.rm(tmp,{recursive:true,force:true});
  }
});

test('main.js, preload.js, and renderer.js wire the Project modal multi-file export picker cleanly',async()=>{
  const [mainSrc,preloadSrc,rendererSrc]=await Promise.all([
    fs.readFile(path.join(__dirname,'..','main.js'),'utf8'),
    fs.readFile(path.join(__dirname,'..','preload.js'),'utf8'),
    fs.readFile(path.join(__dirname,'..','renderer.js'),'utf8')
  ]);
  assert.ok(mainSrc.includes("ipcMain.handle('export-project-files'"));
  assert.ok(mainSrc.includes("ipcMain.handle('draft-read-ui'"));
  assert.ok(mainSrc.includes("ipcMain.handle('draft-preview-ui'"));
  assert.ok(preloadSrc.includes("exportProjectFiles:"));
  assert.ok(preloadSrc.includes("readDraftFile:"));
  assert.ok(preloadSrc.includes("previewDraftFile:"));
  assert.ok(rendererSrc.includes('project-export-sandbox-only'));
  assert.ok(rendererSrc.includes('project-export-include-evidence'));
  assert.ok(rendererSrc.includes('Save to folder'));
  assert.ok(rendererSrc.includes('Save as ZIP'));
  assert.ok(rendererSrc.includes('Select all'));
});
