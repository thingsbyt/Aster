'use strict';
const fs=require('node:fs'),path=require('node:path'),O=require('./originals.cjs');
function request(input,prior,attached=[]){
 if(!/^\/?resume (?:the failed )?blender(?: build)?[.!]?$/i.test(String(input).trim()))return null;
 const ref=prior?.studioResume;
 const legacy=prior?.status==='failed'&&prior.oversight?.kind==='scene'&&prior.oversight.stage==='failed'&&prior.oversight.lines?.some(l=>l.name==='Asset modeling failed');
 if(attached.length||prior?.directions?.length||!prior?.goal||(!ref&&!legacy)||ref&&!['failed','incomplete','stopped','interrupted','running'].includes(prior.status))
  throw Error('No eligible Blender checkpoint in this chat. Send the original build request and any references again.');
 // Resolve a fresh, explicit build only. Never infer a task from earlier assistant text.
 const intent=require('./chat.cjs').prepare(prior.goal,[],{},[]);
 if(intent?.mode!=='build'||intent.prior||!intent.originals||ref&&ref.goal!==O.hash(intent.brief))
  throw Error('The saved request needs its original context. Send the complete Blender brief again.');
 return {goal:prior.goal,intent:{...intent,recovery:ref||null}};
}
function folder(p){
 const st=fs.lstatSync(p);
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('Unexpected checkpoint location.');
}
function snapshot(parent,m,brief){
 const root=path.dirname(parent);
 fs.mkdirSync(root,{recursive:true});folder(root);
 fs.mkdirSync(parent);
 const manifest=O.manifest(m);
 fs.writeFileSync(path.join(parent,'layout-manifest.json'),JSON.stringify(manifest),{flag:'wx'});
 return {name:path.basename(parent),goal:O.hash(brief),layout:O.hash(manifest),assets:{}};
}
function read(file,hash,size){
 const st=fs.lstatSync(file);
 if(st.isSymbolicLink()||!st.isFile()||st.size>size)throw Error('Unexpected checkpoint file.');
 const parsed=JSON.parse(fs.readFileSync(file,'utf8'));
 if(O.hash(parsed)!==hash)throw Error('Checkpoint content changed.');
 return parsed;
}
function restore(documents,ref,brief,log){
 if(!/^\d{4}-\d\d-\d\d-[a-f0-9]{8}-[a-f0-9]{3}$/.test(ref.name)||ref.goal!==O.hash(brief))
  throw Error('Invalid Blender checkpoint for this request.');
 const root=path.resolve(documents,'Aster Studio'),parent=path.join(root,ref.name);
 folder(root);folder(parent);
 const manifest=O.manifest(read(path.join(parent,'layout-manifest.json'),ref.layout,1000000));
 const dir=path.join(parent,'designs-1'),ready=new Map();
 for(const spec of manifest.assets){
  if(!Object.hasOwn(ref.assets,spec.id))continue;
  try{
   folder(dir);
   const item=read(path.join(dir,spec.id+'.json'),ref.assets[spec.id],5000000);
   const checked=O.validate({...manifest,format:O.format,assets:[item]}).assets[0];
   const expected=O.asset(spec,item,item.passport.model);
   if(O.hash(checked)!==O.hash(expected))throw Error('Checkpoint layout mismatch.');
   ready.set(spec.id,checked);
  }catch{log('Defender',spec.id+' / saved design unavailable or changed. Modeling again.');}
 }
 return {manifest,ready};
}
module.exports={request,snapshot,restore};
