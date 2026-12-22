'use strict';
// A portable profile is a projection, never a directory copy. Each native
// reader below has a fixed filename. No imported value chooses a file to open.
const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {database} = require('./private-record');
const {Store, normalizeWorkingStyle} = require('./store');
const {normalizeSkillLineage} = require('./unit-specialists');
const {UnitLibrary, containsSecret} = require('./unit-library');
const {catalog} = require('./reading-room');
const {BUDGETS} = require('./reasoning-settings');
const {progressSeconds} = require('./task-progress');

const stores = [
  ['memory', 'fieldwork-memory.json', 'memory'],
  ['chats', 'fieldwork-chats.json', 'chats'],
  ['wiki', 'wiki-pages.dat', 'wiki-pages'],
  ['readingList', 'reading-list.dat', 'reading-list'],
  // The existing UnitLibrary reader expects JSON. Keep the file private
  // and do not transfer routines or claims of current verification.
  ['library', 'unit-library.json', null]
];
const feeds = new Set(catalog.map(row => row.id));
const defaults = new Store('.').data;
const allowedRoles = ['user', 'assistant'];
class SensitiveText extends Error {}
function check(ok, where) {
  if (!ok) throw Error('Invalid or unsupported transfer content in ' + where + '.');
}
function list(value, limit = 100000) {
  check(Array.isArray(value) && value.length <= limit, 'record list');
  return value;
}
function unique(rows, where) {
  check(new Set(rows.map(x => typeof x === 'string' ? x : x.id)).size === rows.length, where);
  return rows;
}
function select(value, options, where) {
  check(options.includes(value), where);
  return value;
}
function count(n, min = 0) {
  check(Number.isSafeInteger(n) && n >= min, 'counter');
  return n;
}
function date(value) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) && Number.isFinite(Date.parse(value)), 'timestamp');
  return value;
}
function id(value) {
  check(typeof value === 'string' && /^[a-zA-Z0-9][\w.:-]{0,99}$/.test(value) &&
    !Object.hasOwn(Object.prototype,value) && value !== 'prototype' && !containsSecret(value), 'record ID');
  return value;
}
function text(value, max, where, required = false) {
  check(typeof value === 'string' && value.length <= max && !value.includes('\0') && (!required || value.trim()), where);
  // Data fields can also contain pasted credentials or local file references.
  // Never include the suspect text in an error message or silently lose it.
  if (containsSecret(value) ||
    /(?:\b(?:token|api[_ -]?key|authorization|cookie|session[_ -]?id|refresh[_ -]?token|secret|signature|x-amz-signature|mcp[_ -]?token)\b["']?\s*[:=]\s*\S|-----BEGIN [\w ]*PRIVATE KEY-----|:\/\/[^/\s]*@|\bdata:[\w.+/-]+;base64,|\beyJ[\w-]+\.[\w-]+\.[\w-]+)/i.test(value) ||
    /(?:\bfile:\/|(?:^|[\s"'(=<\x60])(?:[a-z]:[\\/]|\\\\[^\\\s]+\\|~\/|\/(?:users|home|root|private|windows|volumes|mnt|tmp|var|etc|opt|workspace|applications)\/))/i.test(value))
    throw new SensitiveText('Review ' + where + ' for credentials or local paths before transferring. No text was copied.');
  return value;
}
function memoryData({memories, skills, settings = {}}) {
  const s = {...defaults.settings, ...settings};
  const style = normalizeWorkingStyle(s.workingStyle);
  check(progressSeconds(s.progressSeconds) === s.progressSeconds && BUDGETS.has(s.reasoningBudget), 'preferences');
  const safe = {
    preferences:text(s.preferences,4000,'preferences'), workingStyle:style,
    thinking:select(s.thinking,['auto','none','low','medium','high','xhigh'],'thinking'),
    reasoningBudget:s.reasoningBudget, progressSeconds:s.progressSeconds,
    researchBudget:select(s.researchBudget,['auto','quick','focused','deep','long'],'research budget'),
    outputTokens:select(s.outputTokens,[4096,8192,16384,32768],'response limit'),
    theme:select(s.theme,['light','dark'],'theme'), autoMemory:select(s.autoMemory,[false,true],'memory preference')
  };
  const saved = list(memories).map((m,i) => {
    const where = 'memory ' + (i+1);
    return {id:id(m.id), created:date(m.created), ...(m.updated && {updated:date(m.updated)}),
      text:text(m.text,1000,where,true), source:text(m.source ?? '',1000,where),
      category:select(m.category ?? 'fact',['person','project','preference','interest','fact'],where),
      automatic:select(m.automatic ?? false,[false,true],where)};
  });
  const custom = list(skills).filter(k => k.builtin !== true).map((s,i) => {
    const where = 'custom skill ' + (i+1);
    check(!defaults.skills.some(x=>x.id===s.id),where);
    const item = {id:id(s.id), created:date(s.created), ...(s.updated && {updated:date(s.updated)}), builtin:false,
      name:text(s.name,100,where,true),description:text(s.description ?? '',300,where),
      instructions:text(s.instructions,3000,where,true)};
    if(s.lineage) {
      const l=s.lineage;
      item.lineage=normalizeSkillLineage({
        origin:text(l.origin,48,where,true), proofSummary:text(l.proofSummary,220,where),
        bornAt:date(l.bornAt), lastUsedAt:l.lastUsedAt===null?null:date(l.lastUsedAt),
        uses:count(l.uses), verifiedWins:count(l.verifiedWins), regressions:count(l.regressions)
      });
    }
    return item;
  });
  return {memories:unique(saved,'memories'), skills:unique(custom,'skills'), settings:safe};
}
function historyText(content,where,archive=false) {
  // ChatStore archives multipart messages as JSON strings. Remove the
  // attachment bodies there as well as in the live multipart history.
  if(archive && typeof content==='string' && content.startsWith('[{"type":')) {
    try {
      const parts=JSON.parse(content);
      if(Array.isArray(parts) && parts.some(p=>p?.type==='image_url'||p?.type==='text')) content=parts;
    } catch { /* a literal message */ }
  }
  if(Array.isArray(content)) content = list(content,1000).filter(p=>p.type==='text' &&
      !/^Attached (?:text file|image): /.test(p.text))
    .map(p=>text(p.text,2000000,where)).join('\n');
  return text(content ?? '',2000000,where);
}
function conversation(chat,i) {
    const where='conversation '+(i+1);
    // ChatStore.append persists only user and assistant messages. Older
    // activity rows are operational logs and must never become model turns.
    const entries=list(chat.entries).filter(e=>e.kind!=='activity').map((e,n)=>{
      // Legacy transcripts lack IDs. Generate a stable key without writing
      // to the original profile, even when the caller double-reads a snapshot.
      const entryId=e.id===undefined?'legacy-'+createHash('sha256').update(JSON.stringify([id(chat.id),n,date(e.at)])).digest('hex'):e.id;
      const entry={id:id(entryId), kind:select(e.kind,allowedRoles,where),
        at:date(e.at), text:text(e.text,300000,where)};
      if(e.feedback) {
        check(e.kind==='assistant',where);
        entry.feedback={rating:select(e.feedback.rating,['like','dislike'],where),
          note:text(e.feedback.note,1000,where),updated:date(e.feedback.updated)};
      }
      return entry;
    });
    // Tool invocations/results, images, system messages, tasks, artifacts and
    // approvals have no representation in the imported conversation.
    const history=list(chat.history ?? []).filter(m=>allowedRoles.includes(m.role))
      .map(m=>({role:m.role,content:historyText(m.content,where)})).filter(m=>m.content);
    const archive=list(chat.archive ?? [],4000).filter(m=>allowedRoles.includes(m.role))
      .map(m=>({role:m.role,id:id(m.id),text:historyText(m.text,where,true),at:date(m.at)})).filter(m=>m.text);
    return {id:id(chat.id),title:text(chat.title,1000,where),created:date(chat.created),updated:date(chat.updated),
      entries:unique(entries,where),history,archive:unique(archive,where)};
}
function chatData({activeId,chats},omission) {
  unique(list(chats),'chats');
  check(chats.length?chats.some(c=>c.id===activeId):activeId===null,'active conversation');
  const kept=[];
  for(const [i,chat] of chats.entries()) {
    id(chat.id);
    try { kept.push(conversation(chat,i)); }
    catch(error) {
      if(!omission || !(error instanceof SensitiveText)) throw error;
      omission.count++;
    }
  }
  return {activeId:kept.some(c=>c.id===activeId)?activeId:kept[0]?.id??null,chats:kept};
}
function libraryData({version,entries}) {
  check(version===1,'Library version');
  const library=new UnitLibrary('.');
  const rows=list(entries,500).filter(e=>e.shelf!=='routine').map((e,i)=>{
    const where='Library entry '+(i+1);
    // Use the same source, limits and provenance checks as the live Library.
    let entry;
    try { entry=library._validate(e); } catch { throw Error('Cannot transfer '+where+'. Check the source and text.'); }
    id(e.id);
    for(const value of [entry.title,entry.content,...entry.tags,
      ...(typeof entry.provenance==='string'?[entry.provenance]:Object.values(entry.provenance))]) text(value,120000,where);
    if(entry.provenance.url) check(/^https?:\/\//i.test(entry.provenance.url),where);
    return {...entry,verifiedAt:date(e.verifiedAt),needsReverify:true,staleReason:'Recheck this imported source.'};
  });
  return {version,entries:unique(rows,'Library')};
}
function wikiData({v,pages,log}) {
  check(v===1,'wiki version');
  const records=list(pages,500).map((p,i)=>{
    const where='wiki page '+(i+1);
    const sources=list(p.sources,6).map(s=>{
      check(typeof s.stamp==='string' && /^[0-9a-f]{64}$/.test(s.stamp),'wiki source');
      return {id:id(s.id),quote:text(s.quote,300,where,true),offset:count(s.offset),stamp:s.stamp};
    });
    check(sources.length>0,where);
    const views=list(p.views,4).map(r=>({text:text(r.text,170,where,true),
      accepted:select(r.accepted,[false,true],where),
      check:select(r.check,['large corpus','needs comparison','matched source','unconfirmed'],where)}));
    return {id:id(p.id),title:text(p.title,150,where,true),summary:text(p.summary,380,where,true),
      content:text(p.content,6400,where,true),sources,views,links:unique(list(p.links,10).map(id),where),
      conflict:text(p.conflict,480,where),revision:count(p.revision,1),updated:date(p.updated)};
  });
  const events=list(log,500).map(e=>e.change==='removed'?
    {change:'removed',count:count(e.count,1),when:date(e.when)}:
    {change:select(e.change,['created','revised'],'wiki change'),when:date(e.when),id:id(e.id),revision:count(e.revision,1)});
  const wiki={v,pages:unique(records,'wiki'),log:events};
  check(JSON.stringify(wiki).length<=8000000,'wiki size');
  return wiki;
}
function project({memory,chats,wiki,library,readingList},omission) {
  const ids=list(readingList,feeds.size);
  check(ids.every(v=>feeds.has(v)),'reading list');
  return {memory:memoryData(memory), chats:chatData(chats,omission), wiki:wikiData(wiki),
    library:libraryData(library), readingList:unique(ids.slice(),'reading list')};
}
function plain(value,depth=0) {
  check(depth<14,'record depth');
  if(value===null || typeof value!=='object') {
    check(typeof value==='string'||typeof value==='boolean'||Number.isFinite(value)&&!Object.is(value,-0)||value===null,'value');
    return;
  }
  const array=Array.isArray(value);
  check(Object.getPrototypeOf(value)===(array?Array.prototype:Object.prototype),'record type');
  const keys=Reflect.ownKeys(value);
  if(array) check(keys.length===value.length+1 && value.length<=100000,'array');
  for(const key of keys) {
    if(array && key==='length') continue;
    const desc=Object.getOwnPropertyDescriptor(value,key);
    check(typeof key==='string' && !['__proto__','constructor','prototype'].includes(key) &&
      desc.enumerable && Object.hasOwn(desc,'value') &&
      (!array || /^(0|[1-9]\d*)$/.test(key) && Number(key)<value.length), 'field');
    plain(desc.value,depth+1);
  }
}
function validateContent(data) {
  plain(data);
  // Require a fixed point on import so added properties, even nested ones,
  // cannot become executable data or permissions in future app versions.
  check(isDeepStrictEqual(project(data),data),'content fields');
  return data;
}
async function readContent(dir,storage,{omitSensitiveChats=false,onOmit}={}) {
  // Exclusion is export-only and must be reported to the confirmation UI.
  const omission=omitSensitiveChats===true?{count:0}:null;
  if(omission) check(typeof onOmit==='function','omission reporting');
  const data={memory:defaults,chats:{activeId:null,chats:[]},wiki:{v:1,pages:[],log:[]},
    library:{version:1,entries:[]},readingList:[]};
  check((await fs.lstat(dir)).isDirectory(),'profile directory');
  for(const [key,name,label] of stores) {
    const file=path.join(dir,name);
    let stat;
    try { stat=await fs.lstat(file); } catch(e) { if(e.code==='ENOENT') continue; throw e; }
    check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink===1 && stat.size<=256*1024*1024,key);
    const fd=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
    try {
      const current=await fd.stat();
      check(current.isFile() && current.dev===stat.dev && current.ino===stat.ino &&
        current.nlink===1 && current.size===stat.size,key);
      const bytes=Buffer.alloc(stat.size+1);
      let offset=0;
      while(offset<bytes.length) {
        const {bytesRead}=await fd.read(bytes,offset,bytes.length-offset,offset);
        if(!bytesRead) break;
        offset+=bytesRead;
      }
      check(offset===stat.size,key);
      const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,offset));
      data[key]=label?database(storage,label).decode(raw):JSON.parse(raw);
    } catch { throw Error('Cannot read '+key+'. Check OS encryption and file integrity.'); }
    finally { await fd.close(); }
  }
  const result=project(data,omission);
  if(omission) onOmit(omission.count);
  return result;
}
async function writeContent(dir,storage,data) {
  validateContent(data);
  const files=stores.map(([key,name,label])=>{
    const raw=JSON.stringify(data[key]);
    return [path.join(dir,name),label?database(storage,label).encode(raw):raw];
  });
  try { await fs.mkdir(dir,{mode:0o700}); } catch(e) { if(e.code!=='EEXIST') throw e; }
  check((await fs.lstat(dir)).isDirectory() && !(await fs.readdir(dir)).length,'destination (must be empty)');
  const created=[];
  try {
    for(const [file,body] of files) {
      const handle=await fs.open(file,'wx',0o600);
      created.push(file);
      try { await handle.writeFile(body,'utf8'); await handle.sync(); } finally { await handle.close(); }
    }
  } catch(e) {
    for(const file of created) await fs.unlink(file).catch(()=>{});
    throw e;
  }
}
module.exports={readContent,validateContent,writeContent};
