const test = require('node:test');
const assert = require('node:assert/strict');
const {readCompletion} = require('../stream');
test('assembles split reasoning and tool calls from streamed events',async()=>{
  const parts=['data: {"choices":[{"delta":{"reasoning_content":"Checking "}}]}\n\n', 'data: {"choices":[{"delta":{"reasoning_content":"results","tool_calls":[{"index":0,"id":"call_1","function":{"name":"search_web","arguments":"{\\"query\\":"}}]}}]}\n\n', 'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"cats\\"}"}}]}}]}\n\ndata: [DONE]\n\n'];
  const bytes=new TextEncoder().encode(parts.join(''));let i=0;
  const response={body:new ReadableStream({pull(c){if(i>=bytes.length)return c.close();c.enqueue(bytes.slice(i,i+=7));}})};
  let thought='';const msg=await readCompletion(response,s=>thought+=s);
  assert.equal(thought,'Checking results');assert.equal(msg.tool_calls[0].function.name,'search_web');assert.deepEqual(JSON.parse(msg.tool_calls[0].function.arguments),{query:'cats'});
});

test('reports partial tool arguments before completion',async()=>{const parts=[{choices:[{delta:{tool_calls:[{index:0,id:'a',function:{name:'draft_start_new',arguments:'{"content":"hel'}}]}}]},{choices:[{delta:{tool_calls:[{index:0,function:{arguments:'lo"}'}}]}}]}];const bytes=new TextEncoder().encode(parts.map(x=>'data: '+JSON.stringify(x)+'\n\n').join(''));let i=0;const response={body:new ReadableStream({pull(c){if(i>=bytes.length)return c.close();c.enqueue(bytes.slice(i,i+=11));}})};const seen=[];const msg=await readCompletion(response,()=>{},()=>{},x=>seen.push(x.arguments));assert.equal(seen.length,2);assert.ok(seen[0].includes('hel'));assert.equal(JSON.parse(msg.tool_calls[0].function.arguments).content,'hello');});
