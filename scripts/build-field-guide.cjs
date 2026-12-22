'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const dir=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(dir,f),'utf8').replace(/\r\n/g,'\n');
const js=[read('defender-trace.js'),read('service-health.js').replace('module.exports={ServiceHealth};',''),read('scripts/field-lab.js')].join('\n');
const css=read('defender-trace.css')+read('scripts/field-guide.css');
const hash=v=>"'sha256-"+crypto.createHash('sha256').update(v).digest('base64')+"'";
const html=read('scripts/field-guide.template.html').replace('SCRIPT_HASH',hash(js)).replace('STYLE_HASH',hash(css)).replace('STYLE_BODY',()=>css).replace('SCRIPT_BODY',()=>js);
if(/_HASH|STYLE_BODY|SCRIPT_BODY/.test(html))throw Error('Unresolved placeholders');
fs.writeFileSync(path.join(dir,'Defender_Field_Guide.html'),html,'utf8');
