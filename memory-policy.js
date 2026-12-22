function deniesMemory(message){return typeof message==='string'&&/\b(?:don['’]t|do not|never)\s+(?:save|remember|store|retain)\b/i.test(message);}
function validateAutoMemory(text,quote,userMessages){
 if(Array.isArray(userMessages)&&userMessages.some(deniesMemory))throw new Error('The user asked not to save memory for this task.');
 if(typeof text!=='string'||!text.trim()||text.length>1000)throw new Error('Invalid memory text.');
 if(typeof quote!=='string'||quote.trim().length<8||quote.trim().length>300||!Array.isArray(userMessages)||!userMessages.some(x=>typeof x==='string'&&x.includes(quote.trim())))throw new Error('For automatic memory, provide an exact quote from this user request or a steering message. Do not use website or attachment content.');
 if(/\b(?:password|passcode|api[ _-]?key|secret[ _-]?key|private[ _-]?key|access[ _-]?token|credit card|social security|bearer\s+\S+)\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{16,}/i.test(`${text} ${quote}`))throw new Error('Do not automatically save credentials or sensitive secrets.');
 return {text:text.trim(),quote:quote.trim()};
}
const DURABLE_SCOPE_RE=/\b(?:always|usually|generally|typically|in general|by default|from now on|every time|for all|when you|my style|my preference)\b/i;
const WORK_PREFERENCE_RE=/\b(?:concise|brief|short|detailed|thorough|plain[- ]?english|bullet(?:ed|s)?|table(?:s)?|markdown|summar(?:y|ies)|tone|format(?:ting)?|visual(?:s)?|graphic(?:s)?|chart(?:s)?|diagram(?:s)?|dark mode|light mode|theme|sound(?:s)?|audio|font(?:s)?|layout|ui|ux|code|python|typescript|javascript|metric|imperial|celsius|fahrenheit|citation(?:s)?|source(?:s)?|link(?:s)?|disclos(?:e|ure)|verif(?:y|ied)|privacy|local|offline|shortcut(?:s)?|arrow key(?:s)?|control(?:s)?|report(?:s)?|draft(?:s)?|email(?:s)?|answer(?:s)?|repl(?:y|ies)|explanation(?:s)?|update(?:s)?|note(?:s)?|output(?:s)?|response(?:s)?|writing)\b/i;
const TRANSIENT_OR_DEICTIC_RE=/^(?:I\s+(?:really\s+)?(?:prefer|like|love|dislike|hate|don['’]t like|do not like)\s+(?:that|this|these|those|it|them|him|her)\b)|\b(?:right now|today|this time|for now|this one|that one|section['’]?s?\s+content)\b/i;

function isGenuinePreference(clause){
 const clean=String(clause||'').replace(/\s+/g,' ').trim();
 if(clean.length<10||clean.length>160)return false;
 if(TRANSIENT_OR_DEICTIC_RE.test(clean))return false;
 const isStrongVerb=/^I\s+(?:really\s+)?(?:prefer|dislike)\b/i.test(clean);
 const hasWorkCue=WORK_PREFERENCE_RE.test(clean);
 const hasDurableScope=DURABLE_SCOPE_RE.test(clean);
 if(isStrongVerb)return hasWorkCue||hasDurableScope||clean.split(/\s+/).length>=4;
 return hasWorkCue||hasDurableScope;
}

function explicitPreferences(message){
 if(typeof message!=='string'||deniesMemory(message))return [];
 const matches=[...message.matchAll(/(?:^|[.!?\n]\s*)\s*(I\s+(?:(?:really|always|usually|generally|typically)\s+)?(?:prefer|like|love|dislike|hate|don['’]t like|do not like)\b[^.!?\n]{3,160})/gim)]
  .map(x=>x[1].trim())
  .filter(isGenuinePreference);
 return matches.slice(0,3);
}
const EXPLICIT_REMEMBER_RE = /\b(?:remember\s+(?:that|this|my|to\b)|save\s+(?:this|that|it)\s+(?:to\s+|in\s+)?memory|add\s+(?:this|that)\s+to\s+(?:my\s+)?memory|keep\s+(?:this|that)\s+in\s+memory|from\s+now\s+on\b|don['’]t\s+forget\s+that|note\s+for\s+future\s+(?:chats|sessions|runs))\b/i;

function isExplicitRememberRequest(message){
 if(typeof message!=='string'||deniesMemory(message))return false;
 return EXPLICIT_REMEMBER_RE.test(message);
}

function normalizeMemoryProposal({text,quote,category,source,reason}={}){
 const cleanText=String(text||'').replace(/\s+/g,' ').trim().slice(0,500);
 const cleanQuote=String(quote||'').replace(/\s+/g,' ').trim().slice(0,300);
 if(!cleanText||cleanText.length<6)return null;
 if(/\b(?:password|passcode|api[ _-]?key|secret[ _-]?key|private[ _-]?key|access[ _-]?token|credit card|social security|bearer\s+\S+)\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{16,})/i.test(`${cleanText} ${cleanQuote}`))return null;
 const validCat=['person','project','preference','interest','fact'].includes(category)?category:'preference';
 const id='memp-'+require('node:crypto').createHash('sha256').update(`${validCat}:${cleanText.toLowerCase()}`).digest('hex').slice(0,24);
 return {
  id,
  text:cleanText,
  quote:cleanQuote,
  category:validCat,
  source:String(source||(cleanQuote?`User message: ${cleanQuote}`:'Proposed from this chat')).trim().slice(0,360),
  reason:String(reason||'Inferred from your message; confirm to save permanently.').trim().slice(0,180)
 };
}

module.exports={validateAutoMemory,explicitPreferences,deniesMemory,isGenuinePreference,isExplicitRememberRequest,normalizeMemoryProposal};
