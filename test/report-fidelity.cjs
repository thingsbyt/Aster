'use strict';
// node test/report-fidelity.cjs [trusted prior source directory]
// The answers are scripted. Only preservation and navigation are under test.
const assert=require('node:assert/strict'),os=require('node:os');
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs/promises'), path=require('node:path'),{randomUUID}=require('node:crypto');
const current=path.resolve(__dirname,'..');
const roots=process.argv[2]?[path.resolve(process.argv[2]),current]:[current];
const fixtures=[
 ['weekend workshop','Gates open at nine on Saturday.','Only the north entrance accepts walk-ins.'],
 ['tool shed','Loans are free to residents with a permit.','Return deadlines\nSpades   Tuesday\nDrills   Thursday'],
 ['rail extension','The last express departs at 18:40.','No express service on festival days.'],
 ['wet storage','Seal the lid before moving the unit.','Drain the reservoir before long term storage.'],
 ['collection hours','A curbside appointment reserves pickup.','Unclaimed boxes return to inventory at noon.'],
 ['breakfast menu','All meals include a choice of juice.','Side substitutions cost $2.50 per person.']
];
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const tab=await browser.newPage({viewport:{width:450,height:780}});
  let requests=0;
  await tab.route(/^https?:/,r=>{requests++;return r.abort()});
  for(const root of roots){
   const {boundary}=require(path.join(root,'defender-boundary')),{SecretVault}=require(path.join(root,'secret-vault'));
   const {EvidenceSession}=require(path.join(root,'evidence-session'));
   const {buildEvidenceRecord,clipFromPage}=require(path.join(root,'evidence-log'));
   const {saveEvidenceReport}=require(path.join(root,'evidence-report'));
   const vault=new SecretVault(), guard=boundary(vault);
   const store=new EvidenceSession({screen:s=>{guard.check(s,'probe');return vault.scrubText(s)===s;}});
   const result={build:path.basename(root),filesOpened:0,linked:0,correctTargetAndText:0,complete:0};
   for(const [index,[title,...clips]] of fixtures.entries()){
    const source={title,url:'https://notices.example.org/archive/'+index,text:clips.join('\n\n')};
    const records=[];
    const reply=await store.collect('isotest',async()=>{
     store.source('isotest',source);
     for(const excerpt of clips){
      const hit=clipFromPage(source,{excerpt});
      assert.equal(hit.excerpt,excerpt);
      const {record}=buildEvidenceRecord({...hit,url:source.url,title},{existing:records});
      records.push(record);store.source('isotest',record);
     }
     return records.map(r=>r.excerpt+' ['+r.ref+']').join('\n');
    });
    const row=store.attach('isotest',reply,[{id:'run'+index,kind:'assistant',text:reply}]);
    const file=path.join(os.tmpdir(),'aster-report-'+randomUUID()+'.html');
    try{
     await saveEvidenceReport(store.get('isotest',row.id),{dialog:{showSaveDialog:async()=>({filePath:file})},valid:()=>true});
     await tab.goto(pathToFileURL(file).href);
     result.filesOpened++;
     const validBefore=result.correctTargetAndText;
     for(const {ref,excerpt} of records){
      const link=tab.locator('article a',{hasText:'['+ref+']'});
      if(await link.count()!==1)continue;
      result.linked++;await link.click();
      const hit=tab.locator(':target');
      const text=await hit.count()===1?await hit.textContent():'';
      if(text.includes('['+ref+']')&&text.includes(excerpt))result.correctTargetAndText++;
     }
     if(result.correctTargetAndText-validBefore===2)result.complete++;
    }finally{await fs.unlink(file).catch(()=>{})}
   }
   console.log({...result,requests});
   assert.equal(requests,0);
   if(root===current)assert.equal(result.complete,fixtures.length);
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
