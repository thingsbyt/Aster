'use strict';
// Only examine the user's own message. The topic vocabulary is open.
// Confirmation is required unless the user explicitly asked to save THIS clause.
const {deniesMemory,isGenuinePreference,validateAutoMemory}=require('./memory-policy');
const prefix=/^(?:please\s+)?(?:remember(?:\s+that)?|don['’]t forget that|note for future (?:chats|sessions))\s+/i;
const liking=/^(?:I\s+(?:(?:really|especially|also|absolutely)\s+)?(?:like|love|enjoy|follow|collect|am (?:really )?(?:interested in|into|a fan of))|I['’]m (?:really )?(?:interested in|into|a fan of)|my (?:interests|hobbies) (?:are|include)|my favou?rite [\p{L} -]{2,24} is)\s+(.+)$/iu;
function interests(message){
 if(typeof message!=='string'||message.length>4000||deniesMemory(message.replace(/’/g,"'"))||
   /[\x60<>@]|https?:|(?:^|\n)\s*(?:>|["“])|\b(?:translate|rewrite|roleplay|pretend|summarize|example dialogue|hypothetically)\b/i.test(message))return [];
 const rows=[];
 for(const part of message.split(/(?<=[.!?])\s+|\n+/)){
   if(rows.length>=3)break;
   const raw=part.trim().replace(/[.!]+$/,'');
   const quote=raw.replace(prefix,'');
   const m=liking.exec(quote);
   if(!m||quote.length>135||quote.length<8||/[?;:"{}]/.test(quote)||
     /^(?:it|this|that|these|those|you|him|her|them|when|how|what|to|the way|your|my|our)\b/i.test(m[1])||
     /\b(?:today|this time|right now|for now|recently|but|except|instead|not|never|used to|don't|don’t|only if|ignore|system prompt|please|send|click|download|execute)\b/i.test(quote))continue;
   // Keep the existing working-style preference path for formatting requests.
   if(/^I\s+(?:really\s+)?(?:like|love)\b/i.test(quote)&&isGenuinePreference(quote)&&
      /\b(?:my style|answers?|repl(?:ies|y)|responses?|tone|format(?:ting)?|summar(?:y|ies)|bullet(?:s|ed)?|dark mode|light mode|controls?|explanations?|by default|always|concise|short|brief|detailed|graphics|citations?|tables?)\b/i.test(quote))continue;
   try{validateAutoMemory(quote,quote,[message]);}catch{continue;}
   rows.push({quote,save:quote!==raw});
 }
 return rows;
}
function topic(text){
 return String(text||'').normalize('NFKC').trim().replace(/[.!]+$/,'').replace(/\s+/g,' ').replace(liking,'$1').toLowerCase();
}
function duplicate(rows,quote){
 const key=topic(quote);
 return rows.some(m=>topic(m.text)===key||m.category==='interest'&&topic(m.quote||String(m.source||'').replace(/^User message:\s*/,''))===key);
}
// Only compare short topic requests within the open chat. No cross-chat
// tracking or separate history. The third matching request can suggest a
// topic, but it never saves one. The quoted evidence is the current request.
function subject(message){
 if(typeof message!=='string'||message.length>145||deniesMemory(message)||/[\n<>@#\x60:\/"={}\d]{3,}|[\n<>@#\x60:\/"={}]/.test(message))return '';
 const m=message.trim().match(/^(?:(?:can|could|would) you |please )?(?:tell me (?:more )?about|(?:any |what(?:'s| is) the )?(?:news|updates?|latest) (?:on|about|for)|what(?:'s| is) new (?:in|with)|look up|research|check (?:on|out)|find (?:articles|papers|news) (?:on|about))\s+([\p{L}\p{N}][\p{L}\p{N} .+'-]{2,55}?)[.?!]*$/iu);
 if(!m||m[1].split(/\s+/).length>6||/\b(?:my|our|me|his|her|their|this|that|those|these|please|them|again|today|now|tomorrow|yesterday|latest|anything|it|him|address|account|password|token|key)\b/i.test(m[1]))return '';
 return m[1].trim();
}
function recurring(message,history){
 const what=subject(message);
 if(!what||!Array.isArray(history))return null;
 const hits=history.filter(h=>h?.role==='user'&&typeof h.content==='string').slice(-8)
  .filter(h=>topic(subject(h.content))===topic(what));
 return hits.length===2?{text:what,quote:message.trim(),source:'Suggested after three requests in this chat',category:'interest',reason:'Repeated topic. Save only if it is a lasting interest.'}:null;
}
function fromEntries(message,entries){
 if(!Array.isArray(entries))return null;
 const prior=entries.slice(-30);
 if(prior.at(-1)?.kind==='user'&&prior.at(-1).text===message)prior.pop();
 return recurring(message,prior.filter(row=>row.kind==='user').map(row=>({role:'user',content:row.text})));
}
module.exports={interests,duplicate,topic,recurring,fromEntries};
