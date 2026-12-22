const path=require('path');
const fsPromises=require('fs/promises');
const {zipStoreArchive,validateZipEntryName}=require('./zip-store');
const {exportEvidence}=require('./evidence-log');
const {inlineVendorAssets}=require('./preview');

const MAX_EXPORT_FILES=200;
const MAX_EXPORT_BYTES=100*1024*1024;
const RESERVED_WIN_NAMES=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function isHtmlLike(name,text=''){
  return /\.html?$/i.test(String(name||''))||/^(?:\s|<!--[^]*?-->)*(?:<!doctype\s+html|<html(?:\s|>))/i.test(String(text||''));
}

function maybeInlineVendorHtml(name,dataBuf){
  if(!Buffer.isBuffer(dataBuf)||dataBuf.includes(0))return {data:dataBuf,vendorInlined:false};
  const text=dataBuf.toString('utf8');
  if(!isHtmlLike(name,text)||!/_vendor\/three\.min\.js/i.test(text))return {data:dataBuf,vendorInlined:false};
  const inlined=inlineVendorAssets(text);
  if(inlined===text)return {data:dataBuf,vendorInlined:false};
  return {data:Buffer.from(inlined,'utf8'),vendorInlined:true};
}

function sanitizeExportSegment(seg,fallback='file'){
  let cleaned=String(seg||'')
    .replace(/[\x00-\x1f<>:"|?*]/g,'_')
    .replace(/[. ]+$/g,'')
    .trim();
  if(!cleaned||cleaned==='.'||cleaned==='..')cleaned=fallback;
  if(RESERVED_WIN_NAMES.test(cleaned))cleaned=`_${cleaned}`;
  return cleaned.slice(0,120);
}

function sanitizeRelativeExportPath(rawName,fallback='file.txt'){
  const raw=String(rawName||'').replace(/\\/g,'/').replace(/^\/+|\/+$/g,'').trim();
  const parts=raw.split('/').filter(p=>p&&p!=='.'&&p!=='..').map(p=>sanitizeExportSegment(p,'item'));
  if(!parts.length)return fallback;
  return validateZipEntryName(parts.slice(0,8).join('/'));
}

function slugifyProjectName(name,fallback='lumen-project'){
  const slug=String(name||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,48);
  return slug||fallback;
}

function collectDraftsFromChat(chat){
  const list=[];
  const seen=new Set();
  const pushDraft=(draft,active)=>{
    if(!draft||typeof draft.name!=='string'||!draft.name.trim())return;
    const key=draft.name.toLowerCase();
    if(seen.has(key))return;
    seen.add(key);
    const text=typeof draft.text==='string'?draft.text:'';
    list.push({
      id:`draft:${draft.name}`,
      kind:'draft',
      name:draft.name,
      bytes:Buffer.byteLength(text,'utf8'),
      version:Number.isFinite(draft.version)?draft.version:0,
      active:Boolean(active),
      isHtml:isHtmlLike(draft.name,text),
      text
    });
  };
  if(chat?.draft)pushDraft(chat.draft,true);
  if(chat?.drafts&&typeof chat.drafts==='object'){
    for(const d of Object.values(chat.drafts))pushDraft(d,false);
  }
  return list;
}

function listProjectFiles(chat){
  const sandboxRaw=Array.isArray(chat?.sandboxFiles)?chat.sandboxFiles:[];
  const draftsRaw=collectDraftsFromChat(chat);
  const sandboxKeys=new Set(sandboxRaw.map(f=>String(f.name||'').toLowerCase()));
  const draftKeys=new Set(draftsRaw.map(d=>String(d.name||'').toLowerCase()));

  const sandboxFiles=sandboxRaw.map(file=>{
    const bytes=typeof file.data==='string'?Buffer.from(file.data,'base64').length:0;
    return {
      id:`sandbox:${file.name}`,
      kind:'sandbox',
      name:file.name,
      bytes,
      version:null,
      active:false,
      isHtml:/\.html?$/i.test(String(file.name||'')),
      hasDraftSibling:draftKeys.has(String(file.name||'').toLowerCase())
    };
  });

  const draftFiles=draftsRaw.map(d=>({
    id:d.id,
    kind:'draft',
    name:d.name,
    bytes:d.bytes,
    version:d.version,
    active:d.active,
    isHtml:d.isHtml,
    hasSandboxSibling:sandboxKeys.has(d.name.toLowerCase())
  }));

  const evidenceCount=Array.isArray(chat?.evidence)?chat.evidence.length:0;
  return {
    sandboxFiles,
    draftFiles,
    files:[...sandboxFiles,...draftFiles],
    evidenceCount
  };
}

function allocateUniquePath(preferredPath,usedLower,options={}){
  const ext=path.posix.extname(preferredPath);
  const dir=path.posix.dirname(preferredPath);
  const base=path.posix.basename(preferredPath,ext);
  const candidate=preferredPath;
  if(!usedLower.has(candidate.toLowerCase())){
    usedLower.add(candidate.toLowerCase());
    return {exportPath:candidate,collisionResolved:false};
  }
  if(options.collisionSubdir){
    const inSubdir=validateZipEntryName(`${options.collisionSubdir}/${preferredPath}`);
    if(!usedLower.has(inSubdir.toLowerCase())){
      usedLower.add(inSubdir.toLowerCase());
      return {exportPath:inSubdir,collisionResolved:true};
    }
    const verTag=options.versionTag?`-${options.versionTag}`:'';
    const baseSubDir=path.posix.dirname(inSubdir);
    for(let i=1;i<=99;i++){
      const suffix=i===1&&verTag?verTag:`${verTag}-${i}`;
      const altName=`${base}${suffix}${ext}`;
      const altPath=validateZipEntryName(baseSubDir&&baseSubDir!=='.'?`${baseSubDir}/${altName}`:altName);
      if(!usedLower.has(altPath.toLowerCase())){
        usedLower.add(altPath.toLowerCase());
        return {exportPath:altPath,collisionResolved:true};
      }
    }
  }
  for(let i=2;i<=99;i++){
    const altName=`${base}-${i}${ext}`;
    const altPath=validateZipEntryName(dir&&dir!=='.'?`${dir}/${altName}`:altName);
    if(!usedLower.has(altPath.toLowerCase())){
      usedLower.add(altPath.toLowerCase());
      return {exportPath:altPath,collisionResolved:true};
    }
  }
  throw new Error(`Could not resolve unique export path for ${preferredPath}`);
}

function buildExportBundle(chat,options={}){
  const sandboxOnly=options.sandboxOnly===true;
  const includeEvidence=!sandboxOnly&&options.includeEvidence===true;
  const rawIds=Array.isArray(options.selectedIds)?options.selectedIds.map(x=>String(x||'')):[];
  const selectedSet=new Set(rawIds);

  const sandboxMap=new Map();
  for(const f of Array.isArray(chat?.sandboxFiles)?chat.sandboxFiles:[]){
    if(f&&typeof f.name==='string'&&typeof f.data==='string'){
      sandboxMap.set(`sandbox:${f.name}`,{name:f.name,data:Buffer.from(f.data,'base64')});
    }
  }
  const draftMap=new Map();
  for(const d of collectDraftsFromChat(chat)){
    draftMap.set(d.id,d);
  }

  const entries=[];
  const usedLower=new Set();
  let sandboxCount=0;
  let draftCount=0;
  let evidenceFiles=0;
  let collisionsResolved=0;
  let vendorInlinedCount=0;

  // 1. Sandbox files first so committed deliverables always keep canonical top-level names
  for(const id of selectedSet){
    if(!id.startsWith('sandbox:'))continue;
    const item=sandboxMap.get(id);
    if(!item)continue;
    const safePath=sanitizeRelativeExportPath(item.name,'sandbox-file.txt');
    const placed=allocateUniquePath(safePath,usedLower);
    if(placed.collisionResolved)collisionsResolved+=1;
    const prepared=maybeInlineVendorHtml(item.name,item.data);
    if(prepared.vendorInlined)vendorInlinedCount+=1;
    entries.push({
      id,
      kind:'sandbox',
      sourceName:item.name,
      exportPath:placed.exportPath,
      data:prepared.data,
      bytes:prepared.data.length,
      collisionResolved:placed.collisionResolved,
      vendorInlined:prepared.vendorInlined
    });
    sandboxCount+=1;
  }

  // 2. Working / stashed drafts (strictly excluded when sandboxOnly is true)
  if(!sandboxOnly){
    for(const id of selectedSet){
      if(!id.startsWith('draft:'))continue;
      const draft=draftMap.get(id);
      if(!draft)continue;
      const safePath=sanitizeRelativeExportPath(draft.name,'draft.txt');
      const placed=allocateUniquePath(safePath,usedLower,{
        collisionSubdir:'drafts',
        versionTag:`v${draft.version}`
      });
      if(placed.collisionResolved)collisionsResolved+=1;
      const prepared=maybeInlineVendorHtml(draft.name,Buffer.from(draft.text,'utf8'));
      if(prepared.vendorInlined)vendorInlinedCount+=1;
      entries.push({
        id,
        kind:'draft',
        sourceName:draft.name,
        version:draft.version,
        exportPath:placed.exportPath,
        data:prepared.data,
        bytes:prepared.data.length,
        collisionResolved:placed.collisionResolved,
        vendorInlined:prepared.vendorInlined
      });
      draftCount+=1;
    }
  }

  // 3. Optional Evidence Log bundle (Markdown and/or JSON; excluded in sandboxOnly mode)
  const evidenceRecords=Array.isArray(chat?.evidence)?chat.evidence:[];
  if(includeEvidence&&evidenceRecords.length){
    const fmtMode=String(options.evidenceFormat||'both').toLowerCase();
    const formats=fmtMode==='markdown'||fmtMode==='md'
      ?['markdown']
      :fmtMode==='json'
        ?['json']
        :['markdown','json'];
    const title=`Aster Evidence Log — ${options.projectTitle||chat?.project?.name||chat?.title||'Current Project'}`;
    for(const fmt of formats){
      const built=exportEvidence(evidenceRecords,fmt,{title});
      const baseFile=`evidence-log.${built.ext}`;
      const preferred=usedLower.has(baseFile.toLowerCase())?`lumen-${baseFile}`:baseFile;
      const placed=allocateUniquePath(preferred,usedLower);
      if(placed.collisionResolved)collisionsResolved+=1;
      const data=Buffer.from(built.content,'utf8');
      entries.push({
        id:`evidence:${built.ext}`,
        kind:'evidence',
        sourceName:baseFile,
        exportPath:placed.exportPath,
        data,
        bytes:data.length,
        collisionResolved:placed.collisionResolved
      });
      evidenceFiles+=1;
    }
  }

  if(!entries.length){
    throw new Error(sandboxOnly
      ?'Select at least one sandbox file to save.'
      :'Select at least one file (or check Include Evidence Log) to save.');
  }
  if(entries.length>MAX_EXPORT_FILES){
    throw new Error(`Too many files selected (maximum ${MAX_EXPORT_FILES}).`);
  }
  const totalBytes=entries.reduce((sum,e)=>sum+e.bytes,0);
  if(totalBytes>MAX_EXPORT_BYTES){
    throw new Error(`Selected files exceed the ${Math.round(MAX_EXPORT_BYTES/(1024*1024))} MB export limit.`);
  }

  return {
    entries,
    summary:{
      totalFiles:entries.length,
      sandboxCount,
      draftCount,
      evidenceFiles,
      totalBytes,
      sandboxOnly,
      collisionsResolved,
      vendorInlinedCount
    }
  };
}

async function createUniqueDirectory(parentDir,baseFolderName,fsMod=fsPromises){
  const safeBase=sanitizeExportSegment(baseFolderName,'lumen-export');
  for(let i=0;i<100;i++){
    const candidateName=i===0?safeBase:`${safeBase}-${i+1}`;
    const candidatePath=path.join(parentDir,candidateName);
    try{
      await fsMod.mkdir(candidatePath,{recursive:false});
      return candidatePath;
    }catch(err){
      if(err&&err.code==='EEXIST')continue;
      throw err;
    }
  }
  throw new Error('Could not create a unique export folder in the selected directory.');
}

async function writeExportToFolder(entries,parentDir,baseFolderName,fsMod=fsPromises){
  if(!Array.isArray(entries)||!entries.length)throw new Error('No files to export.');
  const targetFolder=await createUniqueDirectory(parentDir,baseFolderName,fsMod);
  const resolvedRoot=path.resolve(targetFolder);
  const writtenFiles=[];
  for(const entry of entries){
    const safeRel=validateZipEntryName(entry.exportPath);
    const fullTarget=path.resolve(resolvedRoot,...safeRel.split('/'));
    const relCheck=path.relative(resolvedRoot,fullTarget);
    if(!relCheck||relCheck.startsWith('..')||path.isAbsolute(relCheck)){
      throw new Error(`Refused unsafe export path: ${entry.exportPath}`);
    }
    const dir=path.dirname(fullTarget);
    if(dir!==resolvedRoot){
      await fsMod.mkdir(dir,{recursive:true});
    }
    await fsMod.writeFile(fullTarget,entry.data,{flag:'wx'});
    writtenFiles.push(fullTarget);
  }
  return {targetPath:targetFolder,writtenFiles};
}

async function writeExportToZip(entries,zipFilePath,options={}){
  if(!Array.isArray(entries)||!entries.length)throw new Error('No files to archive.');
  const fsMod=options.fs||fsPromises;
  const allowOverwrite=options.allowOverwrite===true;
  const zipBuffer=zipStoreArchive(
    entries.map(e=>({name:e.exportPath,data:e.data})),
    {maxEntries:MAX_EXPORT_FILES,maxBytes:MAX_EXPORT_BYTES,mtime:options.mtime}
  );
  await fsMod.writeFile(zipFilePath,zipBuffer,allowOverwrite?undefined:{flag:'wx'});
  return {targetPath:zipFilePath,bytes:zipBuffer.length,entryCount:entries.length};
}

module.exports={
  MAX_EXPORT_FILES,
  MAX_EXPORT_BYTES,
  sanitizeRelativeExportPath,
  slugifyProjectName,
  listProjectFiles,
  buildExportBundle,
  writeExportToFolder,
  writeExportToZip
};
