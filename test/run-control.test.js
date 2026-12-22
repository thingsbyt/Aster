const test=require('node:test');
const assert=require('node:assert/strict');
const {RunControl,settleToolMessages}=require('../run-control');
test('steering interrupts the current model request and preserves ordered directions',()=>{const run=new RunControl();const signal=run.beginRequest();run.steer('Go to lowes.com');assert.equal(signal.aborted,true);assert.equal(run.signal.aborted,false);run.steer('Use the store search');assert.deepEqual(run.takeDirections(),['Go to lowes.com','Use the store search']);assert.equal(run.hasPending(),false);run.endRequest();assert.equal(run.beginRequest().aborted,false);});
test('stop cancels the run and rejects further steering',()=>{const run=new RunControl();const signal=run.beginRequest();run.stop();assert.equal(signal.aborted,true);assert.equal(run.signal.aborted,true);assert.throws(()=>run.steer('continue'),/stopping/);});
test('interrupted tool calls get a matching result',()=>{const m=[{role:'user',content:'Find it'},{role:'assistant',tool_calls:[{id:'a'},{id:'b'}]},{role:'tool',tool_call_id:'a',content:'done'}];settleToolMessages(m);assert.equal(m.at(-1).tool_call_id,'b');assert.match(m.at(-1).content,/interrupted/);});
