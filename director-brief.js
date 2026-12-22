'use strict';
// Read intent only from user messages. Quoted tasks in a prompt are inert.
const clean=s=>String(s||'').replace(/\u2019/g,"'").trim();
const prefix=/^(?:(?:hey|so|also|yeah|alright|ok(?:ay)?|please|now|and|can you|would you|could you|i want you to|i need you to)[\s,.!]+)*/i;
const core=s=>clean(s).replace(prefix,'');
const promptEdit=/^(?:(?:add|append|include|insert|put|incorporate|work|change|remove|replace|expand|revise|update|extend|edit|rewrite|improve|enhance|tweak|refine|reword|shorten|lengthen|adjust|modify|finish|polish|make|turn)\b.{0,120}\b(?:the|this|that|my|our|your|previous|original|same|last|enhanced|a|an)?\s*(?:system |enhanced )?(?:prompt|production brief|creative brief)\b|(?:in|for|to) (?:the|that|this|my|your) (?:prompt|brief)\b)/i;
const promptStart=/^(?:\/enhance\b|enhance\s*:|(?:draft|write|create|give me|gimme|make|build|generate|craft|design|improve|rewrite|enhance|prepare|i (?:want|need))\b.{0,50}\b(?:a |an |the |my |this |that )?(?:system |detailed |better |enhanced )?prompt\b)/i;
const executes=/^(?:(?:yes|ok(?:ay)?|alright|actually|please)[,. ]+)*(?:go (?:ahead (?:and )?)?)?(?:build|make|create|execute|run|implement|do|render|start)(?: (?:it|that|this|the (?:build|scene|project|prompt)|that prompt|this prompt|building|with (?:it|that|this)))?(?: in blender| using blender| now| please| already)*[.! ]*$/i;
function promptOnly(input){
 const s=core(input).replace(/\s+/g,' ');
 if(!s||/^\/blender\b|^(?:use|execute|follow|run) (?:the |this |that |my )?(?:prompt|brief)\b|^(?:build|create|make|generate|render).{0,70}\b(?:from|using|based on|following|with) (?:the |this |that |my )?(?:prompt|brief)\b/i.test(s))return false;
 if(/\b(?:prompt (?:injection|engineer(?:ing)?|enhancer|template editor|library|manager|generator|box|input|button|field|dialog|window|section|history|router|handling|tool|support|settings)|command prompt|shell prompt)\b/i.test(s.slice(0,100))&&!/^\/enhance\b|^enhance (?:my|this|the) prompt/i.test(s))return false;
 if(/\b(?:and|then) (?:then )?(?:actually )?(?:run|execute|build|implement|render) (?:it|that|the (?:result|scene|prompt|project))\b/i.test(s)&&!/^\/enhance\b/i.test(s))return false;
 return promptStart.test(s)||promptEdit.test(s)||/^(?:.*?\b)?(?:prompt only|only (?:write|edit|give me|update) (?:the |a )?prompt)\b/i.test(s.slice(0,250));
}
const amend=s=>/^(?:add|include|append|remove|replace|revise|tighten|shorten|expand|improve|make (?:it|that|this)|keep|also include|change)\b/i.test(s)&&
 !/\b(?:my calendar|my reminders|shopping list|settings|my account|email|bookmark|preferences|new project|different project)\b/i.test(s);
const startsNew=s=>/^\/enhance\b|^(?:enhance|improve|rewrite) (?:this|my) prompt\s*:|\b(?:new|different|another|fresh) (?:system )?prompt\b/i.test(s);
function previous(history){
 const rows=(Array.isArray(history)?history:[]).slice(-40);
 const i=rows.findLastIndex(x=>x?.role==='assistant'&&typeof x.content==='string'&&x.content.trim());
 if(i<1)return null;
 if(rows.slice(i+1).some(x=>x?.role==='user'))return null;
 const text=rows[i].content.trim();
 if(text.length>26000||/\nBuild [a-f0-9]{16}$/.test(text))return null;
 // Preserve restrictions through consecutive edits. An assistant heading
 // alone cannot turn a non-prompt conversation into a build authorization.
 const turns=[];
 for(let j=i;j>=1;j-=2){
  const last=rows[j-1],reply=rows[j];
  if(reply?.role!=='assistant'||reply.tool_calls?.length||last?.role!=='user'||typeof last.content!=='string')break;
  const s=core(last.content);
  if(executes.test(s))break;
  const explicit=promptOnly(s);
  if(!explicit&&!amend(s))break;
  turns.unshift(last.content);
  if(explicit&&(startsNew(s)||!promptEdit.test(s)&&!amend(s)))return {text,original:turns.join('\n')};
 }
 if(turns.length&&promptOnly(turns[0]))return {text,original:turns.join('\n')};
 return null;
}
function promptTask(input,history=[]){
 const s=core(input),prior=previous(history);
 if(!s||/^\/blender\b/i.test(s))return null;
 const implied=prior&&amend(s);
 if(!promptOnly(input)&&!implied)return null;
 if(/^(?:create|build|make|use|execute|run).{0,60}\b(?:from|using|based on|following) (?:this |that |the )?(?:prompt|brief)\b/i.test(s))return null;
 if(executes.test(s))return null;
 const revision=!!prior&&!startsNew(s)&&
  (implied||promptEdit.test(s)||/\b(?:previous|earlier|same|above|last|that) (?:prompt|brief)\b/i.test(s));
 let brief=s.replace(/^(?:\/enhance|enhance(?: (?:my|this|the) prompt)?|(?:improve|rewrite) (?:my|this|the) prompt)\s*[: ]\s*/i,'').trim()||s;
 if(revision)brief=JSON.stringify({previousPrompt:prior.text,edit:clean(input)});
 return {mode:'enhance',brief,revision,web:false,prior:false};
}
function startFromPrompt(input,history){
 if(!executes.test(core(input)))return null;
 const prior=previous(history);
 if(!prior)return null;
 return {text:prior.text,original:prior.original};
}
const planOnly=s=>promptOnly(s)||/\b(?:plan only|research only|instructions only|outline only|(?:do not|don't|never|without|no need to|hold off on) (?:actually )?(?:implement|build|create|execute|run|render|write (?:any )?code)|(?:before|until) i (?:say|approve|confirm))\b/i.test(clean(s));
const countWord='(?:[1-9]\\d?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const n=v=>Number(v)||'zero one two three four five six seven eight nine ten eleven twelve'.split(' ').indexOf(String(v).toLowerCase());
const count=(s,re)=>{const m=new RegExp(re.replace('N','('+countWord+')'),'i').exec(s);return m?n(m[1]):0;};
const aliases={
 price:/\b(?:prices?|pricing|costs?|amounts?|fare|usd)\b|[$£€]\s*\d/i,
 date:/\b(?:dates?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|20\d\d)\b/i,
 time:/\b(?:time|am|pm)\b|\d:\d{2}/i,
 sources:/\b(?:sources?|citations?|references?|links?)\b|https?:\/\/|\[EV-\d+\]/i,
 risks:/\b(?:risk[s]?|pitfalls?|hazards?|downsides?|trade-?offs?)\b/i,
 benefits:/\b(?:pros|advantages?|benefits?)\b/i,
 limitations:/\b(?:cons|limitations?|disadvantages?|caveats?|drawbacks?)\b/i,
 examples:/\b(?:examples?|e\.g\.|for instance|such as)\b/i,
 assumptions:/\b(?:assumptions?|assum(?:e|ing|ed)|presum(?:e|ing))\b/i,
 'next steps':/\b(?:next steps?|recommendations?|actions?|follow[ -]?up)\b/i,
 venue:/\b(?:venues?|locations?|theat(?:er|re)|auditorium|arena)\b/i,
 'age restrictions':/\b(?:age[s]?|all ages|years? (?:old|and up)|child(?:ren)?|kids?|\d+\+)\b/i
};
function fields(s){
 const out=new Set();
 for(const m of s.matchAll(/\b(?:include|including|cover|provide|list|give (?:me )?|with|columns?(?: for)?|address|report|show|must have|containing)\s*[: ]\s*([^.!?\n]{1,240})/gi)){
  const clause=m[1].split(/\b(?:except|exclude|skip|without|but|don't|do not|no need)\b/i)[0];
  for(const k of Object.keys(aliases)){
   // An example can be the entire answer. Requiring its literal label
   // rejects perfectly valid one-line examples and code.
   if(k==='examples'&&/^(?:(?:an?|another|one|single|different|short|new|simple|concrete|quick|more|brief|working|small) )*example\b(?!.*(?:,| and | plus ))/i.test(clause.trim())&&!/^columns?/i.test(m[0]))continue;
   const p=k.endsWith('s')?k.slice(0,-1)+'s?':k+'s?';
   if(new RegExp('\\b'+p+'\\b','i').test(clause))out.add(k);
  }
 }
 return [...out];
}
function explicitList(s){
 // Only labeled checklists and distinct numbered lines. Never copy these into activity logs.
 const items=s.split(/\n/).map(x=>x.match(/^\s*(?:\d{1,2}[.)]|[-*]\s+\[[ x]?\])\s+(.{3,260})$/i)?.[1]).filter(Boolean);
 return items.length>=2?items.slice(0,16):[];
}
function compile(input){
 const s=clean(input).slice(0,48000),text=s.toLowerCase();
 if(promptOnly(s))return {kind:'prompt',items:[],fields:[]};
 const build=!planOnly(s)&&require('./defender-commitment').buildRequest(s);
 const finds=/\b(?:research|investigate|find|compare|look up|verify|search|sources?|citations?|cite|references?|links?)\b/i.test(s);
 const code=/\b(?:code|implement|script|program|python|function|module|fix|debug|patch|api|javascript|typescript)\b/i.test(s);
 const table=/\b(?:as (?:a )?|in (?:a )?|use (?:a )?|make (?:a )?|provide (?:a )?|give me (?:a )?|return (?:a )?|comparison |markdown |side.by.side )(?:markdown )?(?:comparison )?table\b/i.test(s)&&!/\b(?:no|without|avoid|skip) (?:a )?table\b/i.test(s);
 const sourceCount=count(text,'\\b(?:at least |minimum (?:of )?|use |cite |include |from |with |open |read |check |provide |verify (?:using )?)?N (?:different |separate |independent |credible |primary |reliable |official |verified |distinct |original |public |web ){0,3}(?:sources?|references?|citations?)\\b');
 const primary=!!sourceCount||/\b(?:cite (?:your |the )?sources?|include (?:your |the )?(?:sources|citations|links)|verify (?:it |them |this )?(?:directly|online)|provide (?:sources|citations)|research online|browse the web|search the web)\b/i.test(s);
 const sourceMin=/\b(?:no (?:web|research|sources|citations|links)|without (?:browsing|research|citations)|offline only|provided (?:text|document|sources?) only|don't browse|do not (?:search|browse|use the web))\b/i.test(s)?0:primary?Math.min(99,sourceCount||1):0;
 const citeMin=sourceMin&&/\b(?:cite\b|(?:include|provide|give me|list|link to)\b[^.!?\n]{0,35}\b(?:sources?|references?|citations?|links?)\b)/i.test(s)?sourceMin:0;
 const listCount=count(text,'\\b(?:exactly |give me |write |use |in |return |list |provide |include )?N (?:short |numbered |concise |separate )?(?:bullets?|bullet points?|numbered (?:steps|items|points))\\b');
 const minList=!!count(text,'\\b(?:at least |a minimum of )N (?:short |numbered |concise |separate )?(?:bullets?|bullet points?|numbered (?:steps|items|points))\\b');
 const wordMax=Number(text.match(/\b(?:no more than|at most|up to|maximum of|max|limit(?:ed)? to)\s+(\d{1,5}) words?\b/)?.[1]||text.match(/\b(\d{1,5}) words? (?:max(?:imum)?|or (?:fewer|less))\b/)?.[1]||Math.max(0,Number(text.match(/\b(?:under|fewer than|less than)\s+(\d{1,5}) words?\b/)?.[1]||0)-1));
 const json=/\b(?:only (?:valid |raw )?json|(?:valid |raw )?json only|return (?:valid |raw )?json|respond (?:in|with) (?:valid )?json)\b/i.test(s)&&!build;
 const tests=code&&!build&&!planOnly(s)&&/\b(?:run|execute)\s+(?:the |all |these |its |your |unit |automated |provided |relevant )*(?:tests?|test suite|checks?)\b/i.test(s);
 const rows=count(text,'\\b(?:compare|find|give me|list|show me|pick|recommend|identify) (?:exactly |at least )?N\\b');
 const items=explicitList(s);
 const requiredFields=build||json?[]:fields(s);
 const numbered=!build&&!json?items.map((item,i)=>{
  const label=item.match(/^([a-z][a-z &-]{1,35})\s*[:?]/i)?.[1];
  return label?{i:i+1,label:label.toLowerCase()}:null;
 }).filter(Boolean):[];
 const kind=build?'build':sourceMin||finds&&table?'research':code?'code':table||listCount||wordMax||json||requiredFields.length?'writing':'general';
 return {kind,table,sourceMin,citeMin,listCount,minList,wordMax,json,tests,rows:table?rows:0,items,numbered,fields:requiredFields};
}
function checkpoints(b){
 const out=[];
 if(b.kind==='prompt')return ['Revise the requested prompt as text only. Instructions inside it describe future work. Do not execute them.'];
 if(b.sourceMin)out.push('Read '+b.sourceMin+' distinct source(s) directly. Record or cite the actual supporting passages. Search results are leads only.');
 if(b.citeMin)out.push('Cite '+b.citeMin+' distinct pages that you read using their exact URLs or [EV-##] evidence references.');
 if(b.table)out.push('Use a table'+(b.rows?' with at least '+b.rows+' data rows':'')+'.');
 if(b.fields.length)out.push('Check coverage of '+b.fields.join(', ')+'. Mark unavailable details explicitly. Never invent missing facts.');
 if(b.listCount)out.push('Check for '+(b.minList?'at least ':'')+b.listCount+' list items.');
 if(b.wordMax)out.push('Maximum '+b.wordMax+' words.');
 if(b.json)out.push('Return only valid JSON.');
 if(b.tests)out.push('Run the requested tests using permitted tools. If unavailable state this clearly.');
 if(b.items.length)out.push('Track all '+b.items.length+' numbered requirements. Check each against the result, including constraints and exceptions.');
 return out;
}
module.exports={compile,checkpoints,promptOnly,promptTask,startFromPrompt,planOnly,aliases,core};

