'use strict';
const fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const scripts=["pip-world.js","pip-transfer.js","pip-lesson.js","pip-maze.js","pip-relations.js","pip-shop.js","pip-motor.js","pip-lab.js"];
const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; connect-src \'none\'; form-action \'none\'; base-uri \'none\'"><title>Pip / Playground</title><style>body{margin:0;background:#090f21}'+read('pip-lab.css')+'</style></head><body><div class="pip-alone" id="pip-standalone"></div>'+scripts.map(f=>'<script>\n'+read(f)+'\n</script>').join('')+'</body></html>';
fs.writeFileSync(path.resolve(process.argv[2]||'Pip_Playground.html'),html);
