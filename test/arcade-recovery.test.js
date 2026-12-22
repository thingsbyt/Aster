'use strict';
const {recovery}=require('../generated-privacy'),assert=require('node:assert/strict'),test=require('node:test');
test('draft recovery gives a clean alternative without sending rejected text or weakening the boundary',()=>{
 const events=[],bad='private_canary_4242',guard=v=>{
   if(JSON.stringify(v).includes(bad))throw Object.assign(Error('private'),{code:'PRIVATE_INPUT'});
 };
 const gate=recovery(guard,(_,value)=>events.push(value));
 const draft=()=>({tool_calls:[{function:{name:'draft',arguments:JSON.stringify({name:bad,content:'<html>\n'+bad+'\n</html>'})}}]});
 const first=gate(draft()),second=gate(draft());
 assert.match(first.retry,/near line 2/);assert.match(second.retry,/Inspect the draft list/);
 assert.ok(!JSON.stringify({events,first,second}).includes(bad));
 assert.throws(()=>gate(draft()),{code:'PRIVATE_OUTPUT'});
 assert.deepEqual(gate({content:'plain public text'}),{});
 assert.match(gate(draft()).retry,/smallest independent/);
});
