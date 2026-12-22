'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const base=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(base,file),'utf8').replace(/\r\n/g,'\n');
const hash=s=>"'sha256-"+createHash('sha256').update(s).digest('base64')+"'";
function buildGuide(){
 const script=[read('aster-handbook.js'),read('guide-reader.js'),
  "window.createAsterGuide(document.getElementById('offline-guide')).launch(location.hash.slice(1));"].join('\n');
 const css='html{color-scheme:light dark}body{margin:0;display:grid;place-items:center;background:#0e131c;min-height:100vh;min-height:100dvh}@media(prefers-color-scheme:light){body{background:#e6edf0}}\n'+read('guide.css');
 if(/<\/script/i.test(script)||/<\/style/i.test(css))throw Error('Unexpected closing tag in guide source.');
 const csp="default-src 'none'; script-src "+hash(script)+"; style-src "+hash(css)+"; base-uri 'none'; form-action 'none'; connect-src 'none'";
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
 '<meta http-equiv="Content-Security-Policy" content="'+csp+'"><title>Aster guide</title><style>'+css+'</style></head><body>'+
 '<main id="offline-guide" class="aster-guide ag-standalone" aria-label="Aster guide"></main><script>'+script+'</script></body></html>';
}
if(require.main===module){
 const file=path.join(base,'Aster_Guide.html');
 fs.writeFileSync(file,buildGuide(),'utf8');
 console.log('Built '+file);
}
module.exports={buildGuide};
