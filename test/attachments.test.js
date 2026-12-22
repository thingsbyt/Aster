const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const fsSync=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {readAttachment,readAttachmentBuffer,attachFilesBatch,toUserContent,stripImages,MAX_ATTACHMENTS}=require('../attachments');
const {compactionCut}=require('../compaction');

test('reads UTF-8 code and builds multimodal content',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-attachment-'));try{const file=path.join(dir,'example.py');await fs.writeFile(file,'print("hello")');const item=await readAttachment(file);assert.equal(item.kind,'text');assert.equal(item.name,'example.py');const content=toUserContent('Explain it',[item]);assert.match(content[1].text,/print\("hello"\)/);assert.match(content[0].text,/user-provided data/);}finally{await fs.rm(dir,{recursive:true,force:true});}});
test('rejects unsupported or invalid files',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-attachment-'));try{const binary=path.join(dir,'a.exe');await fs.writeFile(binary,'x');await assert.rejects(readAttachment(binary),/Supported files/);const bad=path.join(dir,'bad.txt');await fs.writeFile(bad,Buffer.from([0xff,0xfe]));await assert.rejects(readAttachment(bad),/UTF-8/);}finally{await fs.rm(dir,{recursive:true,force:true});}});
test('drops image payloads from later history and excludes base64 from compaction size',()=>{const image={type:'image_url',image_url:{url:'data:image/png;base64,'+'a'.repeat(100000)}};const messages=[{role:'system',content:'rules'},...Array.from({length:7},()=>({role:'user',content:[image]}))];assert.equal(compactionCut(messages),0);assert.match(stripImages(messages)[1].content[0].text,/omitted/);assert.equal(messages[1].content[0].type,'image_url');});

test('new screenshots replace earlier page images without removing user attachments',()=>{const {stripPriorPageImages}=require('../attachments');const messages=[{role:'user',content:[{type:'text',text:'Attached image: cat.png'},{type:'image_url',image_url:{url:'data:user'}}]},{role:'user',content:[{type:'text',text:'The preceding tool captured this webpage image from https://example.com'},{type:'image_url',image_url:{url:'data:old'}}]}];stripPriorPageImages(messages);assert.equal(messages[0].content[1].type,'image_url');assert.equal(messages[1].content[1].type,'text');});
test('a consumed page screenshot is removed without removing user attachments',()=>{const {stripPriorPageImages}=require('../attachments');const m=[{role:'user',content:[{type:'text',text:'Attached image: a.png'},{type:'image_url',image_url:{url:'data:user'}}]},{role:'user',content:[{type:'text',text:'The preceding tool captured this webpage image from https://example.com'},{type:'image_url',image_url:{url:'data:page'}}]}];stripPriorPageImages(m,'consumed');assert.equal(m[0].content[1].type,'image_url');assert.match(m[1].content[1].text,/preceding model request/);assert.match(m[1].content[1].text,/Capture the page again/);});

test('readAttachmentBuffer validates pasted images and text buffers safely',async()=>{
  const pngBytes=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13]);
  const img=await readAttachmentBuffer('',new Uint8Array(pngBytes));
  assert.equal(img.kind,'image');
  assert.equal(img.mime,'image/png');
  assert.equal(img.name,'pasted-image.png');
  assert.ok(img.data.startsWith('data:image/png;base64,'));

  const txt=await readAttachmentBuffer('notes.md',Buffer.from('# Hello\nworld'));
  assert.equal(txt.kind,'text');
  assert.equal(txt.name,'notes.md');
  assert.equal(txt.text,'# Hello\nworld');

  await assert.rejects(readAttachmentBuffer('malware.exe',Buffer.from('nope')),/Supported files/);
  await assert.rejects(readAttachmentBuffer('null.txt',Buffer.from('a\0b')),/binary/);
});

test('attachFilesBatch supports partial success, path deduplication, and MAX_ATTACHMENTS cap',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'fieldwork-drop-'));
  try{
    const good=path.join(dir,'data.csv');
    const bad=path.join(dir,'archive.zip');
    const sub=path.join(dir,'folder');
    await fs.writeFile(good,'a,b\n1,2');
    await fs.writeFile(bad,'PK');
    await fs.mkdir(sub);

    const pngBytes=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13]);
    const res=await attachFilesBatch({
      paths:[good,good,bad,sub],
      buffers:[{name:'clip.png',data:new Uint8Array(pngBytes)}],
      currentCount:0
    });
    assert.equal(res.attached.length,2);
    assert.deepEqual(res.attached.map(x=>x.name),['data.csv','clip.png']);
    assert.equal(res.errors.length,2);
    assert.match(res.errors[0],/archive\.zip/);
    assert.match(res.errors[1],/folder/);

    const capped=await attachFilesBatch({
      paths:[good],
      buffers:[{name:'extra.txt',data:Buffer.from('hi')}],
      currentCount:MAX_ATTACHMENTS-1
    });
    assert.equal(capped.attached.length,1);
    assert.equal(capped.errors.length,1);
    assert.match(capped.errors[0],/at most 10 files/i);
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('drag-and-drop and paste attachment wiring uses Electron webUtils across preload, main, and renderer',()=>{
  const root=path.resolve(__dirname,'..');
  const preloadSrc=fsSync.readFileSync(path.join(root,'preload.js'),'utf8');
  const mainSrc=fsSync.readFileSync(path.join(root,'main.js'),'utf8');
  const htmlSrc=fsSync.readFileSync(path.join(root,'index.html'),'utf8');
  const rendererSrc=fsSync.readFileSync(path.join(root,'renderer.js'),'utf8');
  const cssSrc=fsSync.readFileSync(path.join(root,'style.css'),'utf8');

  assert.match(preloadSrc,/webUtils/);
  assert.match(preloadSrc,/webUtils\.getPathForFile/);
  assert.match(preloadSrc,/attachDroppedFiles:\s*files\s*=>\s*prepareDroppedFiles\(files\)/);
  assert.match(mainSrc,/ipcMain\.handle\('attach-dropped-files'/);
  assert.match(mainSrc,/attachFilesBatch\(/);
  assert.ok(htmlSrc.includes('id="composer-drop-hint"'));
  assert.match(rendererSrc,/const composerDragDrop=\(\(\)=>/);
  assert.match(rendererSrc,/addEventListener\('drop'/);
  assert.match(rendererSrc,/addEventListener\('paste'/);
  assert.match(cssSrc,/\.composer\.is-dragover/);
  assert.match(cssSrc,/\.composer-drop-hint/);
});
