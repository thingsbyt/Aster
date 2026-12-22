// Parse OpenAI-compatible streamed chat completions without relying on chunk boundaries.
async function readCompletionWithStatus(response, onReasoning = () => {}, onContent = () => {}, onToolProgress = () => {}) {
  if (!response.body) throw new Error('The model returned no response stream.');
  const reader = response.body.getReader(); const decoder = new TextDecoder();
  let buffer = '', content = '', reasoning = '', calls = new Map(), done = false, finishReason = null, usage = null, timings = null;
  let sawDone = false, interrupted = false;
  function consume(line) {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim(); if (!payload) return;
    if (payload === '[DONE]') { sawDone = true; return; }
    let item; try { item = JSON.parse(payload); } catch { throw new Error('The model returned an invalid stream.'); }
    if (item.error) throw new Error(item.error.message || 'The model stream failed.');
    if (item.usage && typeof item.usage === 'object') usage = item.usage;
    if (item.timings && typeof item.timings === 'object') timings = item.timings;
    const delta = item.choices?.[0]?.delta || {};
    // A normal llama.cpp chat stop covers both EOS and stop sequences. Usage
    // frames may follow. A later sentinel cannot repair a failed generation.
    const reason = item.choices?.[0]?.finish_reason;
    if (sawDone || (reason != null && reason !== 'stop') || delta.refusal || delta.function_call ||
        (finishReason && (delta.content || delta.reasoning_content || delta.reasoning))) interrupted = true;
    if (typeof reason === 'string') finishReason = reason;
    if (typeof delta.content === 'string') {content += delta.content;onContent(delta.content);}
    const thought = delta.reasoning_content ?? delta.reasoning;
    if (typeof thought === 'string') { reasoning += thought; onReasoning(thought); }
    for (const part of delta.tool_calls || []) {
      const index = part.index ?? 0; const call = calls.get(index) || {id:'',type:'function',function:{name:'',arguments:''}};
      if (part.id) call.id += part.id;
      if (part.function?.name) call.function.name += part.function.name;
      if (part.function?.arguments) call.function.arguments += typeof part.function.arguments==='string'?part.function.arguments:JSON.stringify(part.function.arguments);
      calls.set(index,call);
      onToolProgress({index,name:call.function.name,arguments:call.function.arguments});
    }
  }
  try {
    while (!done) {
      const chunk = await reader.read(); done = chunk.done;
      buffer += decoder.decode(chunk.value || new Uint8Array(), {stream:!done});
      let i; while ((i=buffer.indexOf('\n')) >= 0) { consume(buffer.slice(0,i).replace(/\r$/,'')); buffer=buffer.slice(i+1); }
    }
    if (buffer.trim()) consume(buffer.replace(/\r$/,''));
  } finally { reader.releaseLock(); }
  const message = {role:'assistant',content:content || null};
  if (calls.size) message.tool_calls=[...calls.entries()].sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
  if (reasoning) message.reasoning_content=reasoning;
  if(finishReason)message.finish_reason=finishReason;
  if (usage) message.usage=usage;
  if (timings) message.timings=timings;
  const completeText = !interrupted && !calls.size && (finishReason === 'stop' || sawDone);
  return {message, completeText};
}
// Keep protocol metadata out of chat history and preserve partial streaming
// for callers that handle tools or a continuation themselves.
async function readCompletion(...args) {
  return (await readCompletionWithStatus(...args)).message;
}
module.exports = {readCompletion, readCompletionWithStatus};
