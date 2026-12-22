'use strict';
const path=require('node:path'),fs=require('node:fs');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const file=process.argv[2]||path.join(__dirname,'..','Pip_Arcade.html');
const nonce='cGlwQXJjYWRlVjE=';
const html=read('pip-arcade.html')
  .replace('<link rel="stylesheet" href="pip-arcade.css">',()=>'<style nonce="'+nonce+'">'+read('pip-arcade.css')+'</style>')
  .replace(/<script src="([a-z-]+\.js)"><\/script>/g,(_,name)=>'<script nonce="'+nonce+'">\n'+read(name).replace(/<\/script/gi,'<\\/script')+'\n</script>');
if(/<(?:link|script) (?:rel|src)=/.test(html))throw Error('unexpected external asset');
fs.writeFileSync(file,html);
console.log(path.basename(file),Buffer.byteLength(html),'bytes');
