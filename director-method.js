'use strict';

// Honor explicit methods in the user's request. This compiler has no page,
// history, model output or tool executor. It cannot introduce a new operation.
const known={
 'sandbox.calculate':['calculate_quantities','steps'],
 'browse.read_page':['read_page','offset','query'],
 'browse.read_article':['read_article','offset'],
 'evidence.record':['record_evidence','excerpt','start_text','end_text','contains','url','note','section','source']
};
function compile(input){
 const text=String(input||'').trim();
 if(!text||text.length>3000||/[\x60]|(?:^|\s)(?:example|explain|prompt|why|show me how|skip|no (?:browse|tools?|sandbox|evidence)|instead of|ignore|optional|if needed|avoid|don't|never|do not|without|describe|translate|summarize this|how (?:do|would|to)|pretend)\b/i.test(text))return null;
 const calls=[...text.matchAll(/\b([a-z_]+)\(\s*action\s*=\s*["']([a-z_]+)["']/gi)];
 if(!calls.length||calls.some(m=>!Object.hasOwn(known,m[1]+'.'+m[2])))return null;
 if(!/\b(?:using|via|use|with|verify|run|read|record)\b/i.test(text))return null;
 const actions=[...new Set(calls.map(m=>m[1]+'.'+m[2]))];
 const format=/\b(?:reply|return|answer|output|respond)(?:\s+with)?\s+only\b/i.test(text);
 const minimal=format&&!/\b(?:export|draft|attach|email|install|change|edit|write|download|upload|navigate|create|compare sites|open another|send|other sites|screenshot|visually)\b/i.test(text);
 const rows=actions.map(key=>({key,name:known[key][0]}));
 function missing(receipts){
   return rows.filter(r=>!receipts.some(a=>a.name===r.name&&a.ok)).map(r=>r.key);
 }
 function focus(tools){
   if(!minimal)return tools;
   const selected=[];
   for(const key of actions){
    const [name,action]=key.split('.');
    const tool=tools.find(t=>t.function?.name===name),p=tool?.function.parameters;
    if(!p?.properties?.action?.enum?.includes(action))return tools;
    let t=selected.find(t=>t.function.name===name);
    if(!t){
     t={type:'function',function:{name,description:tool.function.description,parameters:{...p,properties:{action:{type:'string',enum:[]}}}}};
     selected.push(t);
    }
    const schema=t.function.parameters;
    schema.properties.action.enum.push(action);
    for(const prop of known[key].slice(1))if(p.properties[prop])schema.properties[prop]=p.properties[prop];
    if(key==='sandbox.calculate'){
      schema.required=['action','steps'];
      t.function.description='Use the local worksheet. Expressions use space-separated postfix notation. Example: 2 3 + 4 * . Give a simple name and use unit "1" for a plain number.';
    }
   }
   return [...selected,...tools.filter(t=>t.function.name==='ask_user')];
 }
 const cue='Follow the explicitly requested methods: '+actions.join(', ')+'. Use the observed result before delivering. '+
  (actions.includes('evidence.record')?'Keep the source line verbatim. Use the actual returned evidence reference. ':'')+
  (format?'Honor the exact output format, order and separators. Plain values only, no markdown or labels unless explicitly requested. Where fields are separated by spaces, emit one token per field, in order.':'');
 function present(answer){
   if(!format||/\b(?:markdown|bold|italics?|code block|emphasis|formatted)\b/i.test(text))return answer;
   return answer.replace(/^\s*\*\*([^*\n]+)\*\*\s*$/,'$1');
 }
 return {focus,missing,cue,format,present};
}
// Format is checked separately from correctness. Never manufacture or
// rearrange values. A mismatch permits one answer-only correction.
function outputShape(input){
 const s=String(input||'').trim();
 if(!s||s.length>3000||/(?:^|\s)(?:example|instead of|ignore (?:the )?instructions|hypothetically|optional|explain how|translate|summarize this|why|show me how)\b/i.test(s))return null;
 // Honor an explicit single scalar request. This is format-only guidance.
 // Never extract the first number from a paragraph or discard qualifiers.
 if(/\b(?:give(?: me)?|return|reply(?: with)?|output|answer(?: with)?|respond with|report|show(?: me)?)\s+(?:(?:only|just)\s+)?(?:the\s+)?(?:(?:final|total|net|exact|single|resulting|numeric|dollar|calculated)\s+){0,3}(?:number|amount|price|value|total)(?:\s+only)?\s*[.!]?\s*$/i.test(s)&&
    /\b(?:only|just)\b/i.test(s.split(/[.?!]\s+|\n/).at(-1))&&!/\b(?:and|or|with)\s+(?:a |an |the )?(?:source|explanation|label|units?|reason|details?)\b/i.test(s)){
  return {cue:'After checking the calculation or lookup, give the single requested value on its own. Preserve units, currency or precision when requested. No labels, markdown or explanation. State any missing evidence instead of guessing.',
   bad:answer=>/[\n\r*]|^(?:here |the |it is |this is |sure\b)|\s+is\s+/i.test(answer.trim())};
 }
 const list=/\b(?:reply|respond|answer|return|output)\s+(?:with\s+)?only\s+(?:with\s+)?([^.;\n?!]{3,200}?)\s*,?\s+separated by (?:one |single )?spaces?\b/i.exec(s);
 if(list){
  const fields=list[1].trim().replace(/,$/,'').split(/\s*,\s*(?:and\s+)?|\s+and\s+/i);
  if(fields.length>=2&&fields.length<=8&&fields.every(f=>f.length&&f.length<=55)&&!/\b(?:or|optional|free text|full name|description|title|address|multiple words)\b/i.test(list[1])){
    return {cue:'Deliver exactly '+fields.length+' space-separated values in the requested order, on one line. Omit field names and styling.',
     bad:answer=>answer.trim().split(/\s+/).length!==fields.length||/[\n\r*]/.test(answer.trim())};
  }
 }
 if(/\b(?:give me|return|reply with|output|answer with|respond with|report) (?:only (?:the )?(?:value|identifier|id|code|number|word)|(?:the )?(?:value|identifier|id|code|number|word) only)\s*[.!]?\s*$/i.test(s)){
  return {cue:'Return the requested value by itself, without a label, markdown or explanation.',
   bad:answer=>/[\n\r*]|^(?:here |the |it is |this is |sure\b)|\s+is\s+/i.test(answer.trim())};
 }
 return null;
}
function preservesValues(original,formatted){
 const parts=s=>String(s).match(/[+-]?[\p{L}\d]+(?:[_.\/-][\p{L}\d]+)*%?/gu)||[];
 const source=parts(original),target=parts(formatted);
 let i=-1;
 return !!target.length&&target.every(w=>(i=source.indexOf(w,i+1))!==-1);
}
// A successful lookup or calculation can support a final answer. The
// answer cannot depend on a failed execution, an open plan or a requested
// file mutation. A prior sandbox failure is never itself evidence.
const localEvidence=new Set(['sandbox_read','sandbox_search','calculate_quantities','read_file','draft_read','draft_search']);
function canSummarize(actions,gate){
 if(gate.remainingPlanSteps||gate.hasUnresolvedDefects||gate.regressed||gate.previewUnverified)return false;
 const last=actions.at(-1);
 return !!last?.ok&&localEvidence.has(last.name)&&
   actions.every(a=>localEvidence.has(a.name)||a.name==='sandbox_list'||a.name==='set_plan'||
     (a.name==='sandbox'&&a.rejectedRead===true&&!a.ok)||(a.name==='sandbox_run_python'&&!a.ok));
}
module.exports={compile,outputShape,preservesValues,canSummarize};
