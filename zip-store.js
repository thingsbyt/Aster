const table=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;}
function crc32(buf){let c=0xffffffff;for(const byte of buf)c=table[(c^byte)&255]^(c>>>8);return (c^0xffffffff)>>>0;}

const RESERVED_WIN_NAMES=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const ILLEGAL_SEGMENT_CHARS=/[<>:"|?*\x00-\x1f]/;

function validateZipEntryName(raw){
  if(typeof raw!=='string')throw new Error('ZIP entry name must be a string.');
  const normalized=raw.replace(/\\/g,'/').trim();
  if(!normalized||normalized.length>240)throw new Error('ZIP entry name is empty or too long.');
  if(normalized.startsWith('/')||normalized.endsWith('/')||/^[a-zA-Z]:/.test(normalized))throw new Error(`Invalid ZIP entry path: ${raw}`);
  const parts=normalized.split('/');
  if(parts.length>12)throw new Error(`ZIP entry path is nested too deeply: ${raw}`);
  for(const part of parts){
    if(!part||part==='.'||part==='..'||part.endsWith(' ')||part.endsWith('.')||ILLEGAL_SEGMENT_CHARS.test(part)||RESERVED_WIN_NAMES.test(part)){
      throw new Error(`Unsafe ZIP entry segment "${part}" in ${raw}`);
    }
  }
  return parts.join('/');
}

function dosDateTime(date){
  const d=date instanceof Date&&!Number.isNaN(date.getTime())?date:new Date();
  const year=Math.max(1980,Math.min(2107,d.getFullYear()));
  const dosTime=((d.getHours()&0x1f)<<11)|((d.getMinutes()&0x3f)<<5)|((d.getSeconds()>>1)&0x1f);
  const dosDate=(((year-1980)&0x7f)<<9)|(((d.getMonth()+1)&0x0f)<<5)|(d.getDate()&0x1f);
  return {dosTime,dosDate};
}

function buildZipBuffer(entries,options={}){
  const {dosTime,dosDate}=dosDateTime(options.mtime);
  const utf8Flag=options.utf8!==false?0x0800:0;
  const local=[],central=[];
  let offset=0;
  for(const f of entries){
    const name=Buffer.from(f.name,'utf8');
    const crc=crc32(f.data);
    const h=Buffer.alloc(30);
    const c=Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50,0);
    h.writeUInt16LE(20,4);
    h.writeUInt16LE(utf8Flag,6);
    h.writeUInt16LE(0,8);
    h.writeUInt16LE(dosTime,10);
    h.writeUInt16LE(dosDate,12);
    h.writeUInt32LE(crc,14);
    h.writeUInt32LE(f.data.length,18);
    h.writeUInt32LE(f.data.length,22);
    h.writeUInt16LE(name.length,26);

    c.writeUInt32LE(0x02014b50,0);
    c.writeUInt16LE(20,4);
    c.writeUInt16LE(20,6);
    c.writeUInt16LE(utf8Flag,8);
    c.writeUInt16LE(0,10);
    c.writeUInt16LE(dosTime,12);
    c.writeUInt16LE(dosDate,14);
    c.writeUInt32LE(crc,16);
    c.writeUInt32LE(f.data.length,20);
    c.writeUInt32LE(f.data.length,24);
    c.writeUInt16LE(name.length,28);
    c.writeUInt32LE(offset,42);

    local.push(h,name,f.data);
    central.push(c,name);
    offset+=h.length+name.length+f.data.length;
  }
  const centralSize=central.reduce((n,b)=>n+b.length,0);
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(entries.length,8);
  end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(centralSize,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...central,end]);
}

function zipStore(files){
  if(!Array.isArray(files)||!files.length||files.length>40)throw new Error('Invalid ZIP entries.');
  for(const f of files){
    if(!/^panel-\d{2}\.png$/.test(f.name)||!Buffer.isBuffer(f.data))throw new Error('Invalid ZIP entry.');
  }
  return buildZipBuffer(files,{utf8:false});
}

function zipStoreArchive(files,options={}){
  const maxEntries=Number.isSafeInteger(options.maxEntries)&&options.maxEntries>0?options.maxEntries:200;
  const maxBytes=Number.isSafeInteger(options.maxBytes)&&options.maxBytes>0?options.maxBytes:100*1024*1024;
  if(!Array.isArray(files)||!files.length||files.length>maxEntries)throw new Error(`Choose between 1 and ${maxEntries} files to archive.`);
  const seen=new Set();
  const normalized=[];
  let totalBytes=0;
  for(const f of files){
    if(!f||!Buffer.isBuffer(f.data))throw new Error('ZIP entry data must be a Buffer.');
    const safeName=validateZipEntryName(f.name);
    const key=safeName.toLowerCase();
    if(seen.has(key))throw new Error(`Duplicate ZIP entry: ${safeName}`);
    seen.add(key);
    totalBytes+=f.data.length;
    if(totalBytes>maxBytes)throw new Error(`Archive exceeds the ${Math.round(maxBytes/(1024*1024))} MB limit.`);
    normalized.push({name:safeName,data:f.data});
  }
  return buildZipBuffer(normalized,{mtime:options.mtime,utf8:true});
}

module.exports={zipStore,zipStoreArchive,validateZipEntryName,crc32};
