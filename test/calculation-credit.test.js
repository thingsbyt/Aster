'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {extractVerifiedFact}=require('../project-knowledge');
const {verification}=require('../outcome-policy');
const {StrategyLab,calculationEvidence,requestedMethod,reviewGap}=require('../strategy-lab');
const py='sandbox_run_python',calc='calculate_quantities';
const python=(stdout,meta={exitCode:0})=>extractVerifiedFact(py,{code:'print(value)'},JSON.stringify({...meta,stdout}),true);
const worksheet=value=>extractVerifiedFact(calc,{steps:[]},JSON.stringify({rows:[{name:'total',value,unit:'1'}]}),true);
function observation(answer,...rows){
 const facts=rows.filter(Boolean);
 return {status:'completed',actions:facts.map(f=>({name:f.category==='calculation'?calc:py,ok:true})),facts,...calculationEvidence(answer,facts)};
}
const req='Use a Python script to calculate the answer';
test('one scalar from a successful Python run counts, logs and failures do not',()=>{
 for(const value of ['42','-2.5','-3e2','+17','.5','0']){
  const fact=python('  '+value+'\n');
  assert.equal(fact.metrics[0].value,Number(value));
  assert.equal(verification(req,'coding',observation('Answer '+Number(value),fact)),true);
 }
 for(const value of ['42 43','line 42','42\n45','[42]','NaN','3e999',''])
  assert.equal(verification(req,'coding',observation('Answer 42',python(value))),false);
 for(const meta of [{exitCode:1},{exit_code:1},{ok:false},{exitCode:0,exit_code:1}])assert.equal(python('42',meta),null);
});
test('a request for a specific method cannot get credit from another tool or another fact',()=>{
 const a=worksheet(42),b=python('51');
 assert.equal(verification(req,'coding',observation('42',a)),false);
 assert.equal(verification(req,'coding',observation('42',b,a)),false);
 assert.equal(verification(req,'coding',observation('51',b,a)),true);
 assert.equal(verification('Calculate using a worksheet','general',observation('51',b)),false);
 assert.equal(verification('Calculate using a worksheet','general',observation('42',a)),true);
 assert.equal(verification('Calculate using Python','coding',{...observation('51',b),executionFailed:true}),false);
 assert.equal(verification('Calculate using Python','coding',{...observation('51',b),declined:true}),null);
 assert.equal(verification(req,'coding',{...observation('51',b),actions:[]}),false);
});
test('method choices remain optional and do not change ordinary numerical scoring',()=>{
 for(const s of ['You can use Python','Calculate using Python or a calculator','How many Python books are there?','Calculate, Python optional','Do not use Python'])assert.equal(requestedMethod(s),null);
 for(const row of [worksheet(42),python('42'),python('count: 42')]){
  assert.equal(verification('Calculate my total','general',observation('42',row)),true);
  assert.equal(verification('Calculate my total','general',observation('420',row)),false);
 }
});
test('strategy trial and host award identical credit for the required calculation method',async()=>{
 const lab=new StrategyLab(null,()=>1);
 for(const row of [worksheet(33),python('33')]){
  const t=lab.start({text:req,kind:'coding',signature:'fixture'});
  const o=observation('33',row),result=await lab.finish(t,o);
  assert.equal(result.pass,verification(req,'coding',o));
  assert.equal(result.pass,row.category==='python_result');
  assert.equal(reviewGap({...t,arm:true},{...o,declined:true,answer:'33'}),'');
 }
 assert.doesNotMatch(JSON.stringify(lab.data),/Use a Python script|python_result|sandbox_run_python/);
});
