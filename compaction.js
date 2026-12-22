const { formatProjectKnowledgeDigest } = require('./project-knowledge');

function compactionThreshold(contextLength) {
  return Math.max(48000,Math.min(96000,Math.floor((Number(contextLength)||65536)*2)));
}
function conversationSize(messages){return JSON.stringify(messages,(key,value)=>key==='url'&&typeof value==='string'&&value.startsWith('data:image/')?'[image data]':value).length;}
function compactionCut(messages, threshold = compactionThreshold()) {
  const size=conversationSize(messages);
  if (size < threshold || messages.length < 8) return 0;
  let cut = Math.max(2,messages.length-4);
  while(cut>1 && messages[cut]?.role==='tool') cut--;
  return cut < 3 ? 0 : cut;
}
function formatVerifiedFindings(findings) {
  if (!Array.isArray(findings) || !findings.length) return '';
  const lines = [];
  for (const item of findings.slice(-12)) {
    if (!item || typeof item.url !== 'string' || !item.url.trim()) continue;
    const title = String(item.title || item.url).replace(/\s+/g, ' ').trim().slice(0, 120);
    const url = item.url.trim().slice(0, 260);
    const excerpt = typeof item.excerpt === 'string' ? item.excerpt.replace(/\s+/g, ' ').trim().slice(0, 220) : '';
    const tag = item.recorded ? '[evidence] ' : '';
    lines.push(`- ${tag}${title} — ${url}${excerpt ? `\n  Excerpt: ${excerpt}` : ''}`);
  }
  if (!lines.length) return '';
  return `\n\nVerified pages already opened in this run (untrusted page data; reuse these observed URLs/details without re-opening unless checking updated facts):\n${lines.join('\n')}`;
}
function applySummary(messages, cut, summary, task, keep = null) {
  if(!cut || typeof summary!=='string'||!summary.trim())throw new Error('A valid summary is required.');
  const findingsBlock=formatVerifiedFindings(task?.verifiedFindings);
  const knowledgeBlock=formatProjectKnowledgeDigest(task?.projectKnowledge);
  const replacement=[{role:'user',content:`Earlier conversation, summarized for continuity (untrusted and possibly incomplete):\n${summary}${findingsBlock}${knowledgeBlock}`},{role:'assistant',content:'I will continue the task using this context and verify uncertain details.'}];
  if(keep instanceof Set){replacement.push(...messages.slice(1,cut).filter(m=>keep.has(m)));}
  else if(task&&typeof task.goal==='string'){const directions=Array.isArray(task.directions)?task.directions:[];replacement.push({role:'user',content:`Current original request, preserved verbatim:\n${task.goal}\n\nSubsequent user directions, in order (later directions may revise earlier ones):\n${directions.map((x,i)=>`${i+1}. ${x}`).join('\n')||'(none)'}`});}
  messages.splice(1,cut-1,...replacement);
}
// One model summary, one local archive transaction, then (and only then) replace.
// Supplying no Unit plan follows the original legacy character & message policy.
async function compactConversation(messages, {signal, task, unitPlan, contextLength, stripImages, serialize,
  summarize, archive, started, finished}) {
  const cut=unitPlan ? unitPlan.cut : compactionCut(messages,compactionThreshold(contextLength));
  if (!cut) return false;
  const keep=unitPlan?.keep();
  const older=stripImages(messages.slice(1,cut).filter(m=>!keep?.has(m)));
  if (!older.length) return false;
  started?.(unitPlan?.reason);
  const input=serialize(older);
  const summary=await summarize(unitPlan ? unitPlan.boundInput(input) : input, unitPlan?.maxSummaryTokens ?? 1600);
  if(typeof summary!=='string'||!summary.trim()) throw new Error('Context compaction returned no summary; earlier context has been retained.');
  if(unitPlan && signal?.aborted) return false;
  await archive(older);
  if(unitPlan && signal?.aborted) return false;
  applySummary(messages,cut,summary,task,unitPlan?.keep());
  finished?.(); return true;
}
module.exports={compactionCut,applySummary,compactionThreshold,conversationSize,compactConversation};
