'use strict';
// Precompute public input measurements only. No trained weights or test scores.
const {sections,examples}=require('../arena-study');
const {LocalEncoder}=require('../local-encoder'),C=require('../arena-coordination');
const book=require('../aster-handbook'),course=require('../arena-course.json');
const fs=require('node:fs'),path=require('node:path');
(async()=>{
 const {build,blind}=sections(),ctx=C.prepare(book,course),encoder=new LocalEncoder();
 try{
  if(!encoder.info)throw Error('The release measurements require the local encoder.');
  await encoder.encode(ctx.vectors);
  const read=async deck=>{
   const a=await examples(ctx,deck,encoder);
   return a.map((row,i)=>({...row,query:deck[Math.floor(i/4)].questions[i%4]}));
  };
  const input={topics:book.sections.map(s=>s.title),train:await read(build),check:await read(blind)};
  input.id=C.hash([input,C.labels]);
  fs.writeFileSync(path.join(__dirname,'../arena-practice.json'),JSON.stringify(input));
  console.log(input.id,input.train.length,input.check.length);
 }finally{encoder.stop();}
})().catch(e=>{console.error(e);process.exitCode=1;});
