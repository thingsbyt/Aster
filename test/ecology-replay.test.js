'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {examples}=require('../scripts/build-ecology.cjs');
require('../ecology-copy');
test('rehearsals run on the supervisor, include the actual training outcome and all retirements',()=>{
 const all=examples();
 assert.ok(all[0].frames.some(f=>f.code==='echo'&&f.children.length===4));
 assert.ok(all[0].frames.some(f=>f.code==='isolated'));
 assert.equal(all[1].frames.at(-1).stats.hint.pass,1);
 assert.ok(all[2].frames.some(f=>f.code==='briefHold'));
 assert.ok(all[2].frames.some(f=>f.code==='recovered'));
 for(const example of all){
   assert.equal(example.frames.at(-1).children.length,0);
   assert.ok(example.frames.every(f=>Object.hasOwn(globalThis.EcologyCopy,f.code)));
 }
});
test('shipped offline viewer has current scripts, matching CSP hashes and no external resources',()=>{
 const read=p=>fs.readFileSync(path.resolve(__dirname,'..',p),'utf8').replace(/\r\n/g,'\n');
 const html=read('Aster_Ecology.html');
 assert.match(html,/connect-src 'none'/);assert.doesNotMatch(html,/unsafe-inline|unsafe-eval|<script [^>]*src=|<link /);
 for(const tag of ['style','script']){
   const code=html.split('<'+tag+'>')[1].split('</'+tag+'>')[0];
   const hash=createHash('sha256').update(code).digest('base64');
   assert.ok(html.includes(tag+"-src 'sha256-"+hash+"'"));
 }
 for(const file of ['ecology.css','ecology-copy.js','inquiry-view.js','ecology-art.js','ecology-view.js'])assert.ok(html.includes(read(file)));
});
