const {parentPort,workerData}=require('node:worker_threads');
const {Buffer}=require('node:buffer');
async function run(){
  const {action,format}=workerData;
  if(action==='extract'){
    const bytes=Buffer.from(workerData.bytes);
    if(format==='pdf'){
      const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
      const task=pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true});
      const pdf=await task.promise;const chunks=[];let length=0;
      for(let page=1;page<=Math.min(pdf.numPages,200)&&length<400000;page++){const p=await pdf.getPage(page);const text=(await p.getTextContent()).items.map(x=>x.str||'').join(' ');const chunk=`\n[Page ${page}]\n${text}`;chunks.push(chunk);length+=chunk.length;p.cleanup();}
      const note=pdf.numPages>200?'Only the first 200 pages were extracted.':'';await task.destroy();return {text:chunks.join('').slice(0,400000),note};
    }
    if(format==='docx'){const result=await require('mammoth').extractRawText({buffer:bytes},{externalFileAccess:false});return {text:result.value.slice(0,400000),note:result.value.length>400000?'Text was truncated.':''};}
    if(format==='xlsx'){const Excel=require('exceljs');const book=new Excel.Workbook();await book.xlsx.load(bytes);const output=[];let chars=0;for(const sheet of book.worksheets.slice(0,24)){output.push(`\n[Sheet: ${sheet.name}]`);sheet.eachRow({includeEmpty:false},(row,n)=>{if(n>1000||chars>380000)return;const cells=[];row.eachCell({includeEmpty:true},(cell,col)=>{if(col<=50)cells.push(String(cell.text||'').slice(0,500));});const line=cells.join('\t');chars+=line.length;output.push(line);});}return {text:output.join('\n').slice(0,400000),note:'Extracted displayed cell text; formulas are not recalculated. Limited to 24 sheets, 1000 rows, and 50 columns per sheet.'};}
  }
  if(action==='create'){
    const title=String(workerData.title||'Document').slice(0,200),content=String(workerData.content||'');
    if(format==='pdf'){const PDF=require('pdfkit');const doc=new PDF({margin:54});const chunks=[];doc.on('data',x=>chunks.push(x));const done=new Promise((resolve,reject)=>{doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});doc.fontSize(20).text(title);doc.moveDown();doc.fontSize(11).text(content);doc.end();return {bytes:await done};}
    if(format==='docx'){const {Document,Packer,Paragraph,HeadingLevel}=require('docx');const paragraphs=[new Paragraph({text:title,heading:HeadingLevel.TITLE}),...content.split(/\r?\n/).map(line=>new Paragraph({text:line}))];return {bytes:await Packer.toBuffer(new Document({sections:[{children:paragraphs}]}))};}
    if(format==='xlsx'){const Excel=require('exceljs');const workbook=new Excel.Workbook();const sheet=workbook.addWorksheet('Data');for(const row of workerData.rows||[])sheet.addRow(row.map(cell=>String(cell)));sheet.getRow(1).font={bold:true};(sheet.columns||[]).forEach(column=>{column.width=22;});return {bytes:Buffer.from(await workbook.xlsx.writeBuffer())};}
  }
  throw new Error('Unsupported document operation.');
}
run().then(result=>parentPort.postMessage({ok:true,result})).catch(error=>parentPort.postMessage({ok:false,error:error.message}));
