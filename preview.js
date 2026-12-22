const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const allowed = new Set(['.html','.htm','.css','.js','.mjs','.json','.svg','.png','.jpg','.jpeg','.gif','.webp','.ico','.woff','.woff2','.ttf','.mp3','.wav','.ogg']);
const mime = {'.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.csv':'text/csv; charset=utf-8','.tsv':'text/tab-separated-values; charset=utf-8','.txt':'text/plain; charset=utf-8','.md':'text/markdown; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg'};
const MAX_TOTAL=20*1024*1024, MAX_FILE=4*1024*1024, MAX_FILES=500;
const VENDOR_ASSETS = Object.freeze({
  '_vendor/three.min.js': path.join(__dirname, 'vendor', 'three.min.js')
});
const vendorCache = new Map();
function readVendorAsset(name) {
  if (!Object.prototype.hasOwnProperty.call(VENDOR_ASSETS, name)) return null;
  if (vendorCache.has(name)) return vendorCache.get(name);
  try {
    const buf = fsSync.readFileSync(VENDOR_ASSETS[name]);
    vendorCache.set(name, buf);
    return buf;
  } catch {
    return null;
  }
}
function inlineVendorAssets(html) {
  if (typeof html !== 'string' || !html) return html;
  const buf = readVendorAsset('_vendor/three.min.js');
  if (!buf) return html;
  let replacedDirect = false;
  const makeInlineBlock = () => {
    const safeJs = buf.toString('utf8').replace(/<\/script>/gi, '<\\/script>');
    return `<script>/* Bundled offline Three.js (MIT) */\n${safeJs}\n</script>`;
  };
  const directOut = html.replace(/<script\b[^>]*\bsrc\s*=\s*["'](?:fieldwork-preview:\/\/project\/)?\/?_vendor\/three\.min\.js["'][^>]*>\s*<\/script>/gi, () => {
    replacedDirect = true;
    return makeInlineBlock();
  });
  if (replacedDirect) return directOut;
  // Also handle dynamic script loaders (e.g. var srcs = ['/_vendor/three.min.js', ...])
  // without injecting into prose-only HTML reports that merely mention it in <code>.
  const hasScriptThreeRef = /<script\b[^>]*>[\s\S]*?_vendor\/three\.min\.js[\s\S]*?<\/script>/i.test(html);
  if (!hasScriptThreeRef) return html;
  const inlineBlock = makeInlineBlock();
  const firstScriptIdx = html.search(/<script\b/i);
  if (firstScriptIdx >= 0) {
    return `${html.slice(0, firstScriptIdx)}${inlineBlock}\n${html.slice(firstScriptIdx)}`;
  }
  return html;
}
function cleanName(name) {if(typeof name!=='string'||!name||name.includes('\\')||name.startsWith('/')||name.split('/').some(p=>!p||p==='.'||p==='..'))throw new Error('Invalid preview path.');return name;}
async function snapshot(folder) {
  const root=await fs.realpath(folder), files=new Map();let total=0;
  if(!(await fs.stat(root)).isDirectory())throw new Error('Choose a project folder.');
  async function walk(dir,relative,depth) {
    if(depth>12)throw new Error('Project folders are nested too deeply.');
    for(const item of await fs.readdir(dir,{withFileTypes:true})) {
      if(item.name.startsWith('.')||['node_modules','vendor','dist','build','coverage'].includes(item.name.toLowerCase())||item.isSymbolicLink())continue;
      const full=path.join(dir,item.name), rel=relative?`${relative}/${item.name}`:item.name;
      if(item.isDirectory()) {await walk(full,rel,depth+1);continue;}
      if(!item.isFile()||!allowed.has(path.extname(item.name).toLowerCase()))continue;
      const real=await fs.realpath(full), inside=path.relative(root,real);if(inside.startsWith('..')||path.isAbsolute(inside))continue;
      const handle=await fs.open(full,'r');let data;try{const stat=await handle.stat();if(!stat.isFile()||stat.size>MAX_FILE)throw new Error(`Preview file too large: ${rel}`);data=await handle.readFile();}finally{await handle.close();}
      if(data.length>MAX_FILE)throw new Error(`Preview file too large: ${rel}`);total+=data.length;if(total>MAX_TOTAL||files.size>=MAX_FILES)throw new Error('Project exceeds preview limits (20 MB or 500 files).');files.set(rel,data);
    }
  }
  await walk(root,'',0);const entry=files.has('index.html')?'index.html':[...files.keys()].find(x=>/\.html?$/i.test(x));if(!entry)throw new Error('No HTML file found in the selected folder.');return {root,files,entry,total};
}
function responseFor(snap, request) {
  const url=new URL(request.url);if(url.hostname!=='project'||!['GET','HEAD'].includes(request.method))return new Response('Not found',{status:404});
  let name;try{name=cleanName(decodeURIComponent(url.pathname.slice(1))||snap.entry);}catch{return new Response('Not found',{status:404});}
  const bytes=snap.files.get(name)||readVendorAsset(name);if(!bytes)return new Response('Not found',{status:404});
  return new Response(request.method==='HEAD'?null:bytes,{headers:{'Content-Type':mime[path.extname(name).toLowerCase()]||'application/octet-stream','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; worker-src 'none'",'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'}});
}
module.exports={snapshot,responseFor,cleanName,VENDOR_ASSETS,inlineVendorAssets};
