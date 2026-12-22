const test=require('node:test');
const assert=require('node:assert/strict');
const {worksheet}=require('../quantity-worksheet');
const step=(name,expression,unit)=>({name,expression,unit});
test('energy computed by electrical and mechanical paths agrees in joules',()=>{
 const rows=worksheet({steps:[step('electrical','12 V * 500 mA * * 10 s * *','J'),step('mechanical','30 N * 200 cm * *','J'),step('difference','electrical mechanical -','J')]});
 assert.deepEqual(rows.map(r=>r.value),[60,60,0]);
});
test('stress converts area consistently',()=>assert.equal(worksheet({steps:[step('stress','2 kN * 50 mm * 20 mm * * /','MPa')]})[0].value,2));
test('invalid physics and numerical errors are rejected',()=>{
 for(const expr of ['1 m * 1 s * +','1 0 /','1 nonsense *','1 1','1e999'])assert.throws(()=>worksheet({steps:[step('value',expr,'1')]}));
 assert.throws(()=>worksheet({steps:[step('time','1 s *','Hz')]}),/dimensions/);
});
test('parenthesized unit arithmetic accepts conventional notation',()=>{
 assert.equal(worksheet({steps:[step('speed','(3 km) / (2 h)','km h /')]})[0].value,1.5);
 assert.throws(()=>worksheet({steps:[step('bad','(3 km) + (2 h)','m')]}),/dimensions/);
});
