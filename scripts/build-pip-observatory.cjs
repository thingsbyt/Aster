'use strict';
// Single local file. The same predictor runs here and in the training worker.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const read=name=>fs.readFileSync(path.resolve(__dirname,name),'utf8').replace(/\r\n?/g,'\n');
function buildObservatory(){
 const model=read('../pip-prediction.js');
 if(/<\/script/i.test(model))throw new Error('Unexpected markup in predictor.');
 const html=read('./pip-observatory-template.html').replace('/* PREDICTOR_SOURCE */',()=>model);
 const hashes=tag=>[...html.matchAll(new RegExp('<'+tag+'>([\\s\\S]*?)</'+tag+'>','g'))].map(m=>"'sha256-"+createHash('sha256').update(m[1]).digest('base64')+"'").join(' ');
 const policy="default-src 'none'; script-src "+hashes('script')+"; style-src "+hashes('style')+"; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
 return html.replace('OFFLINE_POLICY',policy);
}
if(require.main===module){
 const out=path.resolve(process.argv[2]||path.join(__dirname,'..','..','Pip_Observatory_0.24.1.html'));
 fs.writeFileSync(out,buildObservatory(),'utf8');
 console.log('Built '+out);
}
module.exports={buildObservatory};
