'use strict';
const test=require('node:test'),assert=require('node:assert/strict');const {mapKernelCall,KERNEL_TOOLS}=require('../unit-kernel-tools');
const call=(action,rest={})=>mapKernelCall('browse',{action:'visual_pointer',pointer_action:action,x:10,y:8,...rest});
test('Hold and value feedback are exposed through the kernel; only numeric fields cross the boundary',()=>{
  const schema=KERNEL_TOOLS.find(t=>t.function.name==='browse').function.parameters.properties;
  assert.ok(schema.pointer_action.enum.includes('hold'));assert.equal(schema.target_value.type,'number');
  assert.deepEqual(call('hold',{duration_ms:250}).toolArgs,{action:'hold',x:10,y:8,duration_ms:250});
  assert.deepEqual(call('drag',{target_value:3.5,expression:'not accepted'}).toolArgs,{action:'drag',x:10,y:8,target_value:3.5});
  assert.equal(call('drag',{target_value:0,end_x:50,end_y:8}).kind,'legacy');
  for(const r of [call('hold',{duration_ms:3001}),call('hold',{target_value:3}),call('drag',{target_value:'3'}),call('drag',{target_value:Infinity}),call('drag',{end_x:13}),call('drag',{target_value:3,end_x:13})])assert.equal(r.code,'invalid_schema');
});
