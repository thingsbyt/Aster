'use strict';
// Independent oracle for two local revisions. The correction is scripted.
// No model, browser profile, merchant, payment or remote origin is involved.
const {chromium}=require('playwright');
const {verifyHtml}=require('../team-preview');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME,headless:true});
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-roster-'));
 try{
  for(const fixed of [false,true]){
   const doc='<meta charset=utf-8><h1>Kayak team</h1><p>One paddle per participant plus two spares.</p>'+
     '<button id="plus">Add paddler</button><output>2</output><script>let n=0;'+
     'document.querySelector("#plus").onclick=()=>document.querySelector("output").textContent='+
     (fixed?'++n + 2':'n + 2')+'</script>';
   const file=path.join(folder,fixed?'new.html':'first.html');
   await fs.writeFile(file,doc);
   const reopened=await fs.readFile(file,'utf8');
   assert.equal(doc,reopened);
   const preview=await verifyHtml(reopened,{browser,timeoutMs:20000});
   assert.ok(preview.ok,preview.summary);
   const page=await browser.newPage({offline:true});
   await page.goto(pathToFileURL(file).href);
   const results=[Number(await page.textContent('output'))];
   for(let n=0;n<3;n++){
    await page.getByRole('button').click();
    results.push(Number(await page.textContent('output')));
   }
   assert.deepEqual(results,fixed?[2,3,4,5]:[2,2,2,2]);
   console.log({fixed,render:preview.ok,results});
   await page.close();
  }
 }finally{
  await browser.close();
  await fs.rm(folder,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
