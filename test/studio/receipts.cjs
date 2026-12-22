'use strict';
// Only server-created references owned by the active chat may resolve to exports.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function create(folder,plan,report){
 const files={};
 for(const name of ['index.html','plan.json','passports.json','world-view-1.jpg','world-view-0.jpg',plan.assets[0].id+'-view-1.jpg']){
  const p=path.join(folder,name);
  if(fs.existsSync(p))files[name]=hash(fs.readFileSync(p));
 }
 if(!files['index.html']||!files['plan.json'])throw Error('Missing Blender export');
 return {key:crypto.randomBytes(8).toString('hex'),name:path.basename(path.dirname(folder)),version:path.basename(folder),files,
  title:plan.title,count:report.placements,assets:plan.assets.length,status:report.status,frames:report.frames,
  issues:[...report.missing,...report.issues].slice(0,12).map(t=>String(t).slice(0,260))};
}
function locate(documents,ref,file){
 if(!ref||!/^\d{4}-\d\d-\d\d-[a-f0-9]{8}-[a-f0-9]{3}$/.test(ref.name)||!/^v[12]$/.test(ref.version)||
 !/^(?:index\.html|plan\.json|passports\.json|[a-z][a-z0-9_-]{0,23}-view-[01]\.jpg)$/.test(file)||!Object.hasOwn(ref.files,file))throw Error('Unknown build');
 const root=path.resolve(documents,'Aster Studio'),p=path.join(root,ref.name,ref.version,file);
 for(const target of [root,path.dirname(path.dirname(p)),path.dirname(p),p]){
  if(fs.lstatSync(target).isSymbolicLink())throw Error('The build location changed.');
 }
 const st=fs.statSync(p);
 if(!st.isFile()||st.size>16*1024*1024||hash(fs.readFileSync(p))!==ref.files[file])throw Error('The exported file changed. Open your copy from Documents / Aster Studio.');
 return p;
}
function plan(documents,r){return require('./plans.cjs').validate(JSON.parse(fs.readFileSync(locate(documents,r,'plan.json'),'utf8')));}
function access({documents,list,key,action,shell}){
 if(!/^[a-f0-9]{16}$/.test(key)||!Array.isArray(list))throw Error('Unknown build');
 const r=list.find(t=>t.key===key);if(!r)throw Error('This build does not belong to the current chat.');
 if(action==='card'){
  let photo;
  const image=Object.keys(r.files).find(f=>f.endsWith('.jpg'));
  if(image)try{photo='data:image/jpeg;base64,'+fs.readFileSync(locate(documents,r,image)).toString('base64');}catch{}
  let passports;
  if(r.files['passports.json']){
   try{passports=JSON.parse(fs.readFileSync(locate(documents,r,'passports.json'),'utf8'));}
   catch{passports=null;}
  }
  return {title:r.title,photo,assets:r.assets,count:r.count,status:r.status,frames:r.frames,issues:r.issues,passports};
 }
 const p=locate(documents,r,'index.html');
 if(action==='view')return shell.openPath(p);
 if(action==='folder'){shell.showItemInFolder(p);return '';}
 throw Error('Unknown build action');
}
module.exports={create,locate,plan,access};
