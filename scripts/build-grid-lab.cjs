'use strict';
// Bundle only local code and the benchmark record. No profile reads or CDN.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replace(/\r\n?/g,'\n');
const hash=s=>"'sha256-"+crypto.createHash('sha256').update(s).digest('base64')+"'";
const safeJson=value=>JSON.stringify(value).replace(/</g,'\\u003c');
const escape=text=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;');
function buildGridLab(){
 const data=JSON.parse(read('arc-training.json')), report=JSON.parse(read('grid-results.json'));
 const {budget,studyBudget,rows,memory}=report;
 const {run,grade}=require('../pip-grid-course');
 const G=require('../pip-grid');
 const learned=[];
 let prior=G.empty();
 const sweep={};
 if(!Number.isSafeInteger(budget)||budget<1||!rows?.length)throw Error('Missing grid experiment results.');
 const ids=new Set();
 for(const row of rows){
  const sample=data[row.id];
  if(!/^[a-f0-9]{8}$/.test(row.id)||!sample?.train?.length||!sample?.test?.length||ids.has(row.id))throw Error('Unknown or duplicate grid task.');
  ids.add(row.id);
  if(JSON.stringify(row.memory)!==JSON.stringify(prior))throw Error('Memory does not match the earlier demonstrations.');
  const after=G.study(prior,sample.train,studyBudget);
  learned.push(prior!==after.memory);
  prior=after.memory;
  for(const result of [row.fresh,row.warm]){
   const exact=!!result.outputs&&sample.test.length===result.outputs.length&&sample.test.every((pair,i)=>JSON.stringify(pair.output)===JSON.stringify(result.outputs[i]));
   if(!!result.ok!==exact)throw Error('Invalid exact-match score on '+row.id);
  }
 }
 if(ids.size!==Object.keys(data).length)throw Error('The report does not cover every task.');
 // Replay under other prediction budgets, holding pre-task memories fixed.
 for(const b of [16,32,64,180]){
  if(b===budget)continue;
  sweep[b]=rows.map(row=>{
   const t=data[row.id],fresh=run(t,null,b),warm=run(t,row.memory,b);
   fresh.ok=grade(t,fresh);warm.ok=grade(t,warm);
   return {fresh,warm};
  });
 }
 const css=read('grid-lab.css');
 const scripts=[read('../pip-grid-ops.js'),read('../pip-grid.js'),
  read('grid-lab.js')+'\n;mountGridLab('+safeJson({data,budget,studyBudget,rows,memory,sweep,learned})+');'];
 if(scripts.some(s=>/<\/script/i.test(s))||/<\/style/i.test(css))throw Error('Unexpected markup in the lab source.');
 const csp="default-src 'none'; script-src "+scripts.map(hash).join(' ')+"; style-src "+hash(css)+"; connect-src 'none'; base-uri 'none'; form-action 'none'";
 const pieces={css,scripts:scripts.map(s=>'<script>'+s+'</script>').join('\n'),csp,license:escape(read('ARC-LICENSE.txt'))};
 return read('grid-lab.html').replace(/<!--(css|scripts|csp|license)-->/g,(_,key)=>pieces[key]);
}
if(require.main===module){
 const out=path.resolve(process.argv[2]||path.join(__dirname,'..','..','Pip_Grid_Lab.html'));
 fs.writeFileSync(out,buildGridLab(),'utf8');
 console.log('Built '+out);
}
module.exports={buildGridLab};
