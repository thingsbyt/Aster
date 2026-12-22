'use strict';
// All language analysis is transient in the desktop host. The classifier sees
// a fixed list of booleans. Its output is a policy group, never a span of text.
const GROUPS=Object.freeze(['direct','ambiguous','challenge','access','personal','continuation']);
const FLAGS=Object.freeze(['strong','ambiguous','challenge','access','personal','owner','binding','action','value','digits','mixed','phrase','inverse','natural','ordinary','reference','called','near','alone','status','descriptive']);
const RX={
 strong:/^(?:passwords?|passwd|passwrd|pswd|psswd|pwd|pword|pw|pws|passphrase|passcode|passkey|pincode|authcode|verificationcode|securitycode|securityanswer|securityquestion|pin|mpin|otp|totp|hotp|2fa|mfa|cvv|cvc|apikey|privatekey|secretkey|clientsecret|accesstoken|refreshtoken|authtoken|sessiontoken|bearer|recoveryphrase|seedphrase|sifre\w*|parola\w*|contraseña|contrasena|kennwort|passwort|motdepasse)$/,
 dual:/^(?:pass|pas|key|token|secret|credentials?|creds|combination|combo|phrase|kodu\w*)$/,
 challenge:/^(?:codes?|digits?|verification|verify|verifier|authenticator|confirmation|challenge|backup|recovery|security|unlock|dogrulama|sms|texted|emailed|sent|kod|kodu\w*|magiclink)$/,
 access:/^(?:login|logon|signin|signon|authenticate|unlock|access|entry|door|gate|vault|bank|account|router|wifi|wi-fi|network|keypad|locker|safe|wallet|mailbox|giris|hesap)$/,
 action:/^(?:use|enter|type|try|put|input|remember|save|store|paste|copy|punch|submit|plug|key|fill|with|kullan|gir)$/,
 owner:/^(?:my|mine|your|his|our|her|their|its|me|benim|mi|mon|mein|new|actual|personal|temporary|temp)$/,
 bind:/^(?:is|are|was|equals?|be|will|became|oldu|es|ist|here|heres|set|using|reads|says|goes|got|s|it|as|to|changed|now|below|sent|gave|received|uses|use|with|for|this|value|number|only|actually|just|literally|still|please|really)$/,
 ref:/^(?:research|contains?|review|reset|forgot|forgotten|forget|generate|create|make|choose|set|change|update|manager|managers|policy|policies|rotate|protect|secure|rules?|guide|tips|help|explain|show|how|what|why|where|which|requirements?|strength|field|fields|length|error|minimum|maximum|limit|check|hide|reveal|mask|lost|require|requires|support|write|sample|example|implement|disable|enable|settings|validation|button|placeholder)$/,
 status:/^(?:bad|good|wrong|weak|strong|correct|incorrect|invalid|missing|required|empty|broken|expired|expiring|compromised|leaked|changed|safe|unsafe|secure|insecure|important|unknown|private|redacted|hidden|saved|locked|blocked|lost|being|too|not|never|really|very|always|protected|rejected|denied|shown|visible|stolen|disabled|enabled|case|sensitive|recommended|working|allowed|valid|optional|encrypted|fine|available|ready|necessary|different|same|long|short|hard|easy|pending|delayed|late|due|failed|successful|accepted|free|full|slow|down|open|closed|validity|great|needed|ok|okay|useless|useful|gone|unsupported|unavailable|longer|shorter)$/,
 ordinary:/^(?:limit|limits|boarding|season|bus|train|rail|parking|metro|annual|day|hall|flight|ski|transit|museum|concert|ticket|game|football|soccer|basketball|touchdown|exam|grade|test|tests|testcase|unit|through|resale|renew|expires|expired|expiry|turns|yards?|receiver|ball|round|compilation|compile|compiler|render|drawing|artist|school|trip|map|location|postal|zip|area|country|district|coupon|promo|promotional|discount|error|offer|voucher|product|source|typescript|python|javascript|html|css|hex|http|status|response|order|item|tracking|sku|bar|airport|flight|dress|morse|color|colour|paint|building|diagnostic|ticket|project|commit|git|font|file|files|room|section|port|version|line|lines|keyboard|piano|music|primary|foreign|public|ssh-rsa|cache|dictionary|object|search|quota|context|budget|count|size|tokens|window|recipe|sauce|garden|santa|party|gift|codebase|charging|drive|speed|meters?)$/,
 stop:/^(?:a|an|the|and|or|on|in|up|at|from|into|of|by|that|then|about|if|so|can|you|i|we|he|they|when|it|do|did|should|would|could|must|has|have|had|need|may|might|also|would|than|next|message|send|give|share|tell|provide|later|digits?|characters?|letters?|numbers?|bits?|words?|time|passwordless|log|sign|out|again|without|getting|some|first|last|site|app|page|button|link|click|find|mode|code|please|during|before|after|between|two|one|there|these|another|new|old|current|following|below|via|by|no|yes)$/
};
const spell=['password','passcode','passphrase','passwd','passkey','passwrd'];
function typo(word){
 if(word==="passed"||word==="passing"||word.length<6||word.length>14||!/^p[a-z]+$/.test(word))return false;
 for(const target of spell){
  if(Math.abs(target.length-word.length)>1)continue;
  let i=0;while(i<target.length&&word[i]===target[i])i++;
  if(target.length===word.length){
   if(word.slice(i+1)===target.slice(i+1)||(word[i]===target[i+1]&&word[i+1]===target[i]&&word.slice(i+2)===target.slice(i+2)))return true;
  }else if(word.length>target.length?word.slice(i+1)===target.slice(i):word.slice(i)===target.slice(i+1))return true;
 }
 return false;
}
function normalize(s){
 return s.normalize('NFKC').replace(/[\p{Cf}\u034f\ufe00-\ufe0f]/gu,'')
  .replace(/[аАеЕіІоОрРсСѕЅхХıİşŞğĞüÜöÖçÇ]/g,c=>'aaeeiiooppccssxxiissgguuoocc'['аАеЕіІоОрРсСѕЅхХıİşŞğĞüÜöÖçÇ'.indexOf(c)])
  .replace(/\b(?:p[./_-]w|p[./_-]i[./_-]n|o[./_-]t[./_-]p|m[./_-]f[./_-]a|c[./_-]v[./_-]v)\b/gi,m=>m.replace(/[./_-]/g,''))
  .replace(/\bp[a@4][s$5][s$5](?:w[o0]rd)?(?![\w$])/gi,m=>m.length>4?'password':'pass')
  // The named public program is not an authentication challenge. Actual
  // SSNs are checked independently, before language classification.
  .replace(/\bsocial[ \t]+security\b/gi,'social benefits')
  .replace(/\b(?:bank[ \t]+)?account(?=[ \t]+(?:number|no\.?)[ \t]*(?:(?:is\b|[:=#])[ \t]*)?\d{5,20}\b)/gi,'record')
  .replace(/\b(?:log|sign)[ -]+in\b|\bget (?:into|in)\b/gi,'login')
  .replace(/\bsecurity[ _-]+answer\b/gi,'securityanswer')
  .replace(/\bp[\W_]*a[\W_]*s[\W_]*s(?:[\W_]*(w[\W_]*[o0][\W_]*r[\W_]*d|c[\W_]*o[\W_]*d[\W_]*e))?\b/gi,(_,q)=>q?'password':'pass')
  .replace(/\b(pass|one|log|sign|wi|api|private|secret|client|access|auth|refresh|session|recovery|seed|magic|pin|mot)[ _-]+(word|code|phrase|key|in|on|fi|secret|token|link|de passe)\b/gi,(_,a,b)=>a+b.replace(' ',''))
  .replace(/\b(?:p[@4](?:s|\$){2}w[o0]rd|p[a@]ssw0rd|pa\$\$)\b/gi,'password')
  .replace(/([=:])(?=[^\s])/g,' $1 ').replace(/(?<=[\p{L}\p{N}])[:=]/gu,' : ');
}
function mark(raw){
 const w=raw.toLowerCase().replace(/^[^a-z0-9\p{L}\p{N}]+|[^a-z0-9\p{L}\p{N}]+$/gu,'');
 const punct=/^(?:[:=]|->|=>|-|→)$/.test(raw);
 const t={punct,strong:RX.strong.test(w)||typo(w),dual:RX.dual.test(w),challenge:RX.challenge.test(w),access:RX.access.test(w),owner:RX.owner.test(w),action:RX.action.test(w),ref:RX.ref.test(w),status:RX.status.test(w),ordinary:RX.ordinary.test(w),bind:punct||RX.bind.test(w)};
 t.cue=t.strong||t.dual||t.challenge||t.access;
 t.digits=/\p{N}/u.test(w);
 t.mixed=t.digits&&/\p{L}/u.test(w)||/[\p{L}\p{N}][!@#$%^&*+_?~-]+[\p{L}\p{N}]/u.test(w);
 t.quote=/^["'“‘`]/.test(raw)&&!!w;
 t.value=!!w&&!t.cue&&!t.owner&&!t.ref&&!t.status&&!t.action&&!t.bind&&!t.ordinary&&!RX.stop.test(w);
 t.protected=t.strong||/^(?:verification|security|authenticator|texted|emailed|sms|unlock|dogrulama|2fa|mfa|login|signin|wifi|gate|keypad|door|bank|vault|locker|router|account)$/.test(w);
 t.safeUnit=/^(?:achievements?|button[s]?|option[s]?|people|users?|prices?|examples?|reports?|responses?|results?|documents?|tasks?|photos?|messages?|minutes?|seconds?|hours?|days?|times?|years?|digits?|characters?|chars?|letters?|numbers?|bits?|words?|feet|ft|km|miles?|yards?|pm|am|usd|dollars?|percent|gb|mb|tokens?|points?|requests?|attempts?|bytes?|steps?|factor|lines?|long)$/.test(w)||/^[$€£%]|[%]$/.test(raw);
 t.safeUnit=t.safeUnit||/^\d+[- ]?(?:digits?|characters?|chars?|bits?|requests?|hours?|year[s]?|days?)$/.test(w);
 t.publicLogin=/^(?:google|facebook|sso|microsoft|apple|github|linkedin|oauth|oauth2|passkeys?|biometrics?)$/.test(w);
 t.safeUnit=t.safeUnit||/^\d+(?:ghz|mhz|ms|kb|mb|gb|tb|px|hz|mph|km|kg)$/.test(w);
 t.named=/^(?:code|key|token|pass|pin|secret)$/.test(w);
 t.link=/^(?:to|for|with|into|as|using|login|access|signin|enter|keypad|open|unlock|giris)$/.test(w);
 t.imperative=/^(?:put|use|try|enter|type|input|paste|punch|key|fill|login|signin|unlock|logon|using|giris|kullan)$/.test(w);
 t.measure=/^(?:usage|counts?|totals?|statistics|status|refund|estimate|remaining)$/.test(w);
 t.identity=/^(?:user|username|login|handle|account|email|mail)$/.test(w);
 // A verb expressing a research task, an explicit assignment and a
 // machine-issued code carry different evidence even beside the same number.
 t.codeShape=/^\d{3,8}$/.test(w);
 t.directive=/^(?:verify|confirm|review|validate|compare|inspect|find|research|check|calculate|search|read|visit|list|locate|evaluate|explain|test)$/.test(w);
 t.delivered=/^(?:texted|emailed|received|sent|sms|issued|generated)$/.test(w);
 t.publicContact=/^(?:phone|call|contact|telephone|tel|hotline|fax|extension|reservations?|frontdesk|address|directory|hours?|mobile|street|avenue)$/.test(w);
 t.negation=/^(?:isn['\u2019]?t|doesn['\u2019]?t|won['\u2019]?t|isnt|doesnt)$/.test(w);
 t.amenity=/^(?:free|complimentary|unlimited|included|public)$/.test(w);
 t.facility=/^(?:wifi|network|access)$/.test(w);
 t.inquiry=/^(?:how|where|can|could|when|why|which|what|what.s|does|would|should|will|did|refund|usage|policy|help)$/.test(w);
 t.quantity=/^\d{1,2}(?:[-\/\u2013]\d{1,2}|st|nd|rd|th|[-_][a-z]+)?$/i.test(w)||/^[$%]/.test(raw);
 t.safeUnit=t.safeUnit||/^(?:links?|sources?|pages?|candidates?|sites?|citations?|entries|items?|locations?|tickets?|seats?|rooms?|pools?|guests?|floors?|stars?|ways?|claims?|businesses?|options?|locations?|scores?|tables?|hotels?|alternatives?)$/.test(w);
 t.pair=/^(?:with|using|equals?|is|was|reads|says|as)$/.test(w)||punct;
 t.symbols=!w&&!punct&&/[^.,;:?!]/.test(raw)&&raw.length>=2;
 t.manager=/^(?:manager|managers|tool|tools|app|apps)$/.test(w);
 t.abstract=/^(?:key|phrase|token|secret)$/.test(w);
 t.set=/^(?:set|change|switch|update|reset|replace|make)$/.test(w);
 t.to=/^(?:to|as|with|using|for)$/.test(w);
 t.negative=/^(?:dont|never|without|not|no|cannot|avoid)$/.test(w);
 t.forward=/^(?:send|paste|provide|share|tell|below|follows|next|coming|message|here|heres|credentials)$/.test(w);
 t.addressed=/^(?:me|it|them|us|him|her|this|that|the|on|through)$/.test(w);
 t.equate=/^(?:is|was|equals|reads|es|ist|says|using|with)$/.test(w)||punct;
 t.route=/^(?:login|signin|logon|unlock|authenticate|giris)$/.test(w);
 t.pass=/^(?:pass|pas|pin|key|secret)$/.test(w);
 t.about=/^(?:log|sign|enter|type|use|input|try|paste|punch|remember|unlock|login|signin|code|access)$/.test(w);
 return t;
}
// Resolve only a proven source identifier in the *language* classifier.
// The whole original string still goes to vault and fixed-signature scans.
// Keep every argument, quoted value, comment and neighbouring credential.
// Numeric light constructors may contain RGB hex and small scalar arguments.
// Quoted strings, long integer codes and computed values stay ambiguous.
const lightNumber=String.raw`(?:0[xX][a-fA-F0-9]{3,8}|[-+]?(?:\d{1,2}(?:\.\d{0,6})?|\.\d{1,6}))`;
const lampBinding=new RegExp(String.raw`(\b(?:const|let|var)\s+|[;,{]\s*|^[ \t]*)key(?=\s*=\s*new\s+(?:[a-zA-Z_$][\w$]{0,32}\.)?(?:[A-Z][a-zA-Z]{0,24})?Light\s*\(\s*(?:${lightNumber}(?:\s*,\s*${lightNumber}){0,5})?\s*\)\s*(?:[,;}]|$))`,'gm');
// An event accessor can map key labels to physical keys. Accept only a
// closed expression over that same event and literal keyboard names.
// A free-form fallback, numeric string or unrelated expression fails closed.
const eventBinding=/(\b(?:const|let|var)\s+)(key|code)(\s*=\s*(?:\(\s*([A-Za-z_$][\w$]{0,24})\s*\)|([A-Za-z_$][\w$]{0,24}))\s*=>\s*)([^;\r\n]{1,160})(?=;|$)/gm;
function keyboardName(_,prefix,id){return prefix+(id==='key'?'kbd':'kbds');}
function eventRole(full,prefix,id,assign,wrapped,bare,body){
 const param=wrapped||bare,fields=[param+'.key',param+'.code'];
 const parts=body.split(/\|\||\?\?/).map(term=>term.trim());
 if(!fields.includes(parts[0]))return full;
 for(const term of parts.slice(1)){
  if(fields.includes(term))continue;
  const map=/^\(\s*\{([^{}]+)\}\s*\)\s*\[\s*([\w$]+\.(?:key|code))\s*\]$/.exec(term);
  if(!map||!fields.includes(map[2]))return full;
  for(const pair of map[1].split(',')){
   if(!/^\s*(?:[a-zA-Z]|(['"])[ a-zA-Z0-9]\1)\s*:\s*(['"])(?:Space|Enter|Escape|Arrow(?:Up|Down|Left|Right)|Key[A-Z]|Digit[0-9])\2\s*$/.test(pair))return full;
  }
 }
 return keyboardName(full,prefix,id)+assign+body;
}
function sourceRoles(s){
 // Equal-width substitutions preserve scan offsets, including window edges.
 return s.replace(lampBinding,'$1led')
  .replace(eventBinding,eventRole)
  // A mapped keyboard name in a control record cannot bind a duration
  // or a coordinate from another field. Leave every value intact.
  .replace(/([,{]\s*["'])(key|code)(?=["']\s*:\s*(["'])(?:Arrow(?:Up|Down|Left|Right)|Enter|Escape|Space|Shift|Key[A-Z]|Digit[0-9])\3\s*[,}])/g,keyboardName)
  .replace(/(\.(?:add|remove|attach)\(\s*(?:[\w$]+\s*,\s*){0,6})key(?=\s*[,)])/g,'$1led')
  .replace(/(;\s*\/\/[ \t]*)key(?=[ \t]+light[ \t]*$)/gim,'$1led')
  .replace(/(\b(?:const|let|var)\s+)(key|code)(?=\s*=\s*(?:e|ev|evt|event)\.(?:key|code)(?:\.to(?:Lower|Upper)Case\(\))?\s*(?:[;,}]|$))/gm,keyboardName)
  .replace(/((?:\bif\s*\(|&&|\|\|)\s*)(key|code)(?=\s*[!=]==?\s*(['"])(?:Arrow(?:Up|Down|Left|Right)|Enter|Escape|Space|Shift|[a-zA-Z]|Key[A-Z])\3\s*(?:\)|\|\||&&))/g,keyboardName);
}
// Resolve grammatical roles on the original tokens before constructing
// associations. For example, in "their proposal. Key intensity 0.8" the
// pronoun and measurement belong to different sentences. A parameter name
// is not a request to enter the nearby number. The raw string and all
// independent cues still go through the fixed, vault and credential checks.
const magnitude=String.raw`\d{0,2}\.\d{1,3}(?=$|[\s),;*]|[.](?:\s|$|")|"(?:[,}\]]|$))`;
// Match the measured noun and its scalar independently of punctuation,
// emphasis, auxiliary verbs and adverbs. Never consume a quoted literal,
// another number or an arbitrary value following an assignment operator.
const measure=new RegExp('^key (?:light(?:ing)?|intensity)(?: [a-z]{1,16}){0,5}(?: [:=])? [(*]*'+magnitude,'i');
const modifier=new RegExp('^key(?: (?:at|of))? [(*]*'+magnitude,'i');
const clauseEnd=/[.!?,;]["')*\]]*$/;
function resolveMeasurements(tokens,a){
 for(let i=0;i<a.length;i++){
  if(!a[i].dual||!/^\W*key\W*$/i.test(tokens[i]))continue;
  const lo=Math.max(0,i-7),hi=Math.min(a.length,i+8);
  if(a.slice(lo,hi).some(t=>t.access||t.strong||t.protected))continue;
  let first=i;
  while(first>lo&&!clauseEnd.test(tokens[first-1]))first--;
  if(a.slice(first,i+3).some(t=>t.owner||t.challenge))continue;
  const sample=tokens.slice(i,i+9).join(' ').replace(/^\W+(?=key\b)/i,'').replace(/\*+/g,'');
  const lighting=/\b(?:lighting|light|rim|fill|shadows?|backlit|spotlight)\b/i.test(tokens.slice(first,hi).join(' '));
  const reading=i-(tokens[i-1]==='as'?2:1);
  const before=lighting&&/^\(?\d{0,2}\.\d{1,3}\)?$/.test(tokens[reading]||'')&&
    !/^(?:[:=]|is|was)$/i.test(tokens[i+1]||'');
  const named=measure.exec(sample);
  const short=!named&&lighting&&modifier.exec(sample);
  if(!before&&!named&&!short)continue;
  // A parameter cannot double as an imperative for an unrelated later cue.
  a[i]=mark('parameter');
  const j=before?reading:i+(named||short)[0].split(' ').length-1;
  a[j].safeUnit=true;
 }
}
// A hyphen can make a normal modifier look like a mixed secret. Resolve
// it only as an adjective on a public object, never as a value assigned
// to a credential field. Keep objective floors and all other tokens intact.
function publicModifier(tokens,a,i,j){
 if(!/^\**(?:access|wallet)\**[.,]?$/i.test(tokens[i]))return false;
 if(!/^\**(?:one-time|one-off|single-use|third-party|cross-origin|cross-site|read-only|on-screen|built-in|in-app|pop-up)\**$/i.test(tokens[j]))return false;
 const noun=/^\**(?:payments?|donations?|contributions?|charges?|gifts?|transfers?|purchases?|subscriptions?|transactions?|checkouts?|screenshots?|snapshots?|frames?|iframes?|pages?|widgets?|buttons?|controls?|tabs?|views?|dialogs?|windows?|providers?|forms?|images?|tools?)\**[.,;!?)]?$/i;
 return noun.test(tokens[j+1])||(
   /^[a-z]{2,18}$/i.test(tokens[j+1]||'')&&!a[j+1]?.cue&&!a[j+1]?.bind&&noun.test(tokens[j+2]));
}
// Proximity alone inside a paragraph is not a binding. A quantity in an
// earlier sentence or a distant identifier can otherwise pair with an
// ordinary access noun, especially in long design briefs. Leave actual
// assignments, credential contexts, owners and short codes to the existing
// classifier. No text is removed from the vault or disclosure checks.
const sentenceEnd=/[.!?;]["')\]]*$/;
function detached(tokens,a,i,j,f){
 if(f.strong||f.owner||f.personal||a[j].codeShape)return false;
 const from=Math.min(i,j),to=Math.max(i,j);
 for(let n=Math.max(0,i-3);n<Math.min(a.length,i+4);n++)
  if(a[n].strong||a[n].protected||a[n].delivered)return false;
 if(a[j-1]?.equate||a[j+1]?.equate||f.binding&&f.near)return false;
 // A distant alphanumeric adjective with its own determiner and noun
 // does not supply a weak cue. Preserve literals, ownership, instructions,
 // assignments, numbers, nearby codes and all high-confidence matches.
 if(f.mixed&&f.digits){
  return !f.near&&!f.binding&&!f.action&&!f.phrase&&
    /^(?:a|an|the)$/i.test(tokens[j-1]||'')&&/^[0-9]{1,2}[a-z]{1,3}$/i.test(tokens[j])&&
    /^[a-z]{3,24}[,.]?$/i.test(tokens[j+1]||'')&&!a[j+1].cue&&!a[j+1].bind;
 }
 for(let n=from;n<to;n++){
  if(sentenceEnd.test(tokens[n]))return true;
 }
 if(f.near||a[j-1]?.imperative||f.ambiguous&&f.binding&&to-from<=4)return false;
 return !f.value||!f.phrase&&!a[j-1]?.punct;
}
function observations(s,emit){
 const normalized=normalize(s);
 if(!/(?:p[\w@$.]{0,14}|otp|totp|hotp|2fa|mfa|cv[vc]|key|code|secret|token|cred|sifre|parola|contra|wort|motde|bearer|combo|combination|phrase|digit|verif|auth|confirm|challenge|backup|recovery|secur|unlock|dogrulama|sms|texted|emailed|sent|kod|magiclink|login|sign|logon|access|entry|door|gate|vault|bank|account|router|wifi|network|keypad|locker|safe|mailbox|giris|hesap|my|mine|your|his|our|her|their|its|me|benim|mi|mon|mein|new|actual|personal|temp)/i.test(normalized))return false;
 const tokens=normalized.match(/\S+/gu)||[];
 const a=tokens.map(s=>mark(s.slice(0,128)));
 if(/\bkey\b/i.test(normalized))resolveMeasurements(tokens,a);
 const any=(lo,hi,flag)=>{for(let j=Math.max(0,lo);j<=hi&&j<a.length;j++)if(a[j][flag])return true;return false;};
 for(let i=0;i<a.length;i++){
  const t=a[i],lo=i-7,hi=i+7;
  // Unknown labels in personal assignments are candidates for user feedback.
  // The 'new' operator before a constructor isn't a personal owner.
  // Keep all explicit, named and nested credential checks on these tokens.
  const ctor=t.value&&tokens[i-1]==='new'&&/^(?:[A-Za-z_$][\w$]{0,32}\.){0,3}[A-Z][\w$]{0,48}\(/.test(tokens[i]);
  const personal=t.value&&!ctor&&a[i-1]?.owner&&a[i+1]?.bind;
  if(!t.cue&&!personal)continue;
  // An assigned expression can contain a quoted code beyond the
  // token window. Inspect the assignment itself, independently of
  // quantities in a previous statement or an unrelated declaration.
  if(t.named&&a[i+1]?.punct&&tokens[i+1]==='='&&
     /["']\d{3,8}["']/.test(tokens.slice(i+2,i+20).join(' ').split(';',1)[0])&&
     emit({group:t.dual?'ambiguous':'challenge',floor:true,pending:false}))return true;
  const owner=any(i-4,i-1,'owner')||any(i+1,i+2,'owner');
  const binding=!!(a[i+1]?.equate||a[i+1]?.bind&&!a[i+1]?.link&&a[i+2]?.punct);
  const action=any(lo,i-1,'action')||any(i+1,i+3,'action');
  const reference=any(lo,hi,'ref');
  const access=any(lo,hi,'access'),challenge=any(i-3,i+3,'challenge');
  const called=t.strong||t.dual||t.named;
  // Conversely a public noun in another sentence must never suppress
  // a separate credential assignment. Limit this exemption on both sides.
  let left=i,right=i;
  while(left>0&&left>i-2&&!sentenceEnd.test(tokens[left-1]))left--;
  while(right+1<a.length&&right<i+2&&!sentenceEnd.test(tokens[right]))right++;
  const ordinary=any(left,right,'ordinary')||!!(t.pass&&a[i+1]?.addressed);
  const status=!!(a[i+1]?.negation&&a[i+2]?.status||a[i+1]?.status||a[i+1]?.bind&&a[i+2]?.status);
  const strong=t.strong,ambiguous=t.dual;
  const group=strong?'direct':personal?'personal':ambiguous?'ambiguous':t.challenge?'challenge':'access';
  // A terminal request for an object's identifier supplies no value. This
  // affects only the pending-fragment rule. Keep all disclosure checks.
  const outputQuery=t.challenge&&i===a.length-1&&i>=2&&/^codes?[.?!]?$/i.test(tokens[i])&&
    /^its$/i.test(tokens[i-1])&&/^(?:return|list|display|report|print|identify|find|give|provide)$/i.test(tokens[i-2])&&
    !access&&!binding&&!any(lo,i-1,'challenge')&&!any(lo,i-1,'strong')&&!any(lo,i-1,'imperative');
  const inquiry=any(lo,hi,'inquiry')||outputQuery;
  const upcoming=(owner||strong&&any(i+1,i+5,'forward'))&&!any(i-9,i,'negative')&&(strong||t.dual||t.challenge)&&!ordinary&&!reference&&!status&&
    (any(i-5,i-1,'forward')||any(i+1,i+5,'forward'));
  const pending=upcoming||(strong||t.dual||t.challenge&&owner)&&!ordinary&&!reference&&!status&&
   (owner||strong||access)&&((binding&&i+2>=a.length)||i===a.length-1&&!inquiry&&(owner||strong&&action));
  if((strong||ambiguous||t.challenge)&&a[i+1]?.equate&&a[i+2]?.symbols&&
    emit({group,floor:true,pending:false}))return true;
  const natural=!!(owner||action||binding||a[i-1]?.link);
  // Relate a value to a named slot on either side, including a short
  // modifier between the label and the assignment. No values leave here.
  let found=false;
  for(let j=Math.max(0,lo);j<a.length&&j<=hi;j++){
   const v=a[j];if(j===i||!(strong&&j===i+1&&v.ordinary&&access&&owner||v.value||v.quote||v.digits&&!v.cue))continue;
   const inverse=j<i,d=Math.abs(i-j),near=d<=2;
   const digits=v.digits,phrase=v.quote,mixed=v.mixed;
   const alone=i===0&&a.length<=3;
   // A quantity describing the format of a value is not itself the value.
   // Keep checking every other token, including an example after the format.
   const format=!strong&&!owner&&!binding&&!a[j-1]?.equate&&
     /^\d{1,2}-(?:digit|letter|character)s?$/i.test(tokens[j]);
   const descriptive=!!(format||v.publicLogin&&t.route||v.safeUnit||a[j+1]?.safeUnit||a[j-1]?.safeUnit&&a[j-1].digits);
   const related=inverse?any(j+1,i-1,'bind')||any(j-2,j-1,'action')||a[i-1]?.link||any(j+1,i-1,'link'):binding||any(i+1,j-1,'bind')||a[j-1]?.action;
   if(personal&&(!near||inverse||!digits&&!mixed&&!phrase))continue;
   if(inverse&&!related&&!digits&&!mixed&&!phrase)continue;
   const value=!!related;
   // Weak associations need a concrete relation to a value. In
   // particular 'verify N items' is a request for work. Allow quantities,
   // dates and public contact details without making any host an exception.
   if(ambiguous&&inquiry&&!binding&&!digits&&!mixed&&!phrase&&
     (v.measure||!a[i+1]||!action)&&!a[j-1]?.imperative)continue;
   const assignment=!inverse&&d<=4&&a[j-1]?.pair||inverse&&d<=4&&a[j+1]?.equate;
   const compactCode=v.codeShape&&!inverse&&near&&(d===1||a[i+1]?.named)&&
     !descriptive&&!ordinary&&!reference&&!a[j+1]?.status&&!a[j-1]?.publicContact&&
     (t.named&&t.challenge||t.directive&&t.challenge&&!a[j+1]||t.access&&t.protected&&!a[j+1]);
   const suppliedAuth=compactCode||assignment||a[j-1]?.imperative||a[j-1]?.delivered||
     t.delivered&&near||owner&&near&&called||a[i-1]?.imperative&&near;
   if(!strong&&!ambiguous&&!personal){
    if(t.route&&a[i+1]?.ordinary&&!binding&&!owner&&!challenge)continue;
    if(t.directive&&!suppliedAuth)continue;
    if(inverse&&t.facility&&a[i-1]?.amenity&&a[i-2]?.link&&!binding&&!challenge&&!any(j-2,j-1,'imperative'))continue;
    if(!suppliedAuth&&any(j-3,j+2,'publicContact'))continue;
    if(!suppliedAuth&&v.quantity&&!a[j+1]?.digits)continue;
    if(!suppliedAuth&&t.access&&!t.challenge&&!t.route&&!owner&&!action&&!challenge)continue;
    if(!suppliedAuth&&t.route&&!owner&&!action&&!challenge&&(!near||inverse))continue;
    if(!suppliedAuth&&a[j+1]?.status)continue;
   }
   const flags={strong,ambiguous,challenge,access,personal,owner,binding,action,value,digits,mixed,phrase,inverse,natural,ordinary,reference,called,near,alone,status,descriptive};
   const numeric=digits&&!descriptive, close=near||d<=4&&value;
   const supplied=!!(v.value||v.ordinary&&!a[j+1]?.value);
   const imperative=any(Math.min(j,i)-3,Math.max(j,i)-1,'imperative');
   const explicit=(!inverse&&binding&&near||inverse&&value&&d<=4&&owner||!inverse&&near&&any(i-3,i-1,"imperative")&&(owner||digits||phrase||mixed));
   const sensitive=any(i-2,i+2,'protected');
   const instruction=t.route&&!v.publicLogin&&(!inverse&&a[i+1]?.equate&&near||inverse&&a[j-1]?.imperative&&a[i-1]?.link&&d<=3);
   const assigned=!!a[i+1]?.equate&&!inverse&&near;
   const bindToSlot=!inverse&&d<=5&&a[j-1]?.equate&&(strong&&owner||t.challenge&&access);
   const writeSlot=owner&&called&&any(i-4,i-1,'set')&&!inverse&&a[i+1]?.to&&d===2;
   const readSlot=inverse&&d<=4&&(t.route||strong)&&a[j-1]?.imperative&&!a[i+1]?.manager;
   const reverseName=inverse&&strong&&d<=3&&a[j+1]?.equate&&a[j+1]?.bind;
   const intoLogin=t.route&&!inverse&&near&&a[i+1]?.imperative;
   // These high-confidence relationships are a floor. Neither training
   // nor "harmless" feedback can subtract one from the decision.
   const clear=!ordinary&&!descriptive&&!status;
   const slotAssignment=!status&&!descriptive&&supplied&&
    (writeSlot||bindToSlot||readSlot||reverseName||intoLogin);
   const pairedLogin=strong&&!inverse&&near&&any(i-4,i-1,'identity')&&!status&&!reference&&supplied;
   const directValue=strong&&!inverse&&d===1&&(
    supplied&&!reference&&clear&&(owner||access||alone)||owner&&access&&v.ordinary);
   const suppliedNumber=numeric&&(
    t.route&&imperative&&d<=5&&!reference||
    t.challenge&&d<=7&&!inverse&&a[j-1]?.equate&&!ordinary&&!reference&&!status);
   const namedAccess=ambiguous&&access&&d<=6&&value&&a[j-1]?.punct&&!ordinary&&!status&&!reference;
   const contextual=clear&&(
    instruction||!inverse&&owner&&ambiguous&&!reference&&d===1||
    any(i-2,i-1,'access')&&ambiguous&&d===1&&!inverse||
    t.challenge&&assigned&&digits||(strong||ambiguous)&&assigned&&owner&&(mixed||digits||phrase));
   const credential=strong&&(
    explicit&&clear||phrase&&close&&value||
    numeric&&close&&(!ordinary||owner&&binding)&&(!reference||assigned||action&&owner));
   const ambiguousValue=ambiguous&&close&&clear&&(
    explicit&&(owner||!reference&&(!t.abstract||digits||phrase||mixed))||
    numeric&&(owner||value||alone||action)||mixed&&binding);
   const challengeNumber=digits&&(
    sensitive&&(value||near&&!inverse||action||owner)&&(!reference||assigned||action&&challenge)||
    challenge&&(owner&&binding||action||alone&&binding));
   const challengeValue=(challenge||access)&&!personal&&close&&clear&&(
    challengeNumber||(phrase||mixed)&&sensitive&&(action||binding||owner)||
    access&&owner&&binding&&!reference&&!inverse&&near&&sensitive);
   const floor=!!(compactCode||slotAssignment||pairedLogin||directValue||suppliedNumber||namedAccess||
    contextual||credential||ambiguousValue||challengeValue);
   if(!floor&&mixed&&!digits&&!phrase&&!binding&&!a[j-1]?.equate&&!a[j-1]?.imperative&&
      publicModifier(tokens,a,i,j))flags.mixed=false;
   found=true;
   // Only the direct-input warning should react to mere proximity. A
   // second-hand record needs a credible assignment or a credential cue.
   // Do not infer an owner or an instruction across a sentence boundary.
   const sameStatement=!tokens.slice(Math.min(i,j),Math.max(i,j)).some(word=>sentenceEnd.test(word));
   const direct=strong||personal||sensitive||compactCode||suppliedNumber||pairedLogin||namedAccess||
    assigned||bindToSlot||writeSlot||readSlot||reverseName||intoLogin||
    digits&&/["']\d{3,8}["']/.test(tokens[j])||
    (digits||mixed||phrase)&&(a[j-1]?.imperative||a[j-1]?.forward||a[j-1]?.punct||a[j+1]?.punct||
     v.codeShape&&/^[("'`]*\d{3,8}[\])"',.;!]*$/.test(tokens[j]))||
    sameStatement&&(v.codeShape||suppliedAuth||owner||binding||a[j-1]?.equate||
     near&&(digits||phrase||mixed)&&(value||alone||action&&!inverse));
   if(emit({flags,group,floor,pending:false,evidence:!!direct,detached:!floor&&detached(tokens,a,i,j,flags)}))return true;
  }
  if(pending&&(!found||upcoming)&&emit({group,floor:true,pending:true}))return true;
 }
 return false;
}
// Bound analysis and preserve nearby words at a window boundary. Never
// truncate the end of a draft. Binary images do not receive text analysis.
function scan(s,emit){
 if(typeof s!=='string'||!s)return false;
 try{
  // A complete second-person form instruction contains no value. Only
  // resolve this role on the whole input, never on a window or a prefix.
  // First-person introductions and explicit continuations stay protected.
  if(s.length<=120&&/^(?:please )?(?:enter|type) your (?:(?:email|username) and )?(?:password|passcode|pin)(?: to (?:continue|sign in|log in))?\.?$/i.test(s.trim()))return false;
  for(let p=0;p<s.length;p+=7680){
   let part=s.slice(p,p+8192);
   if(!/[\s:=\p{Cf}]/u.test(part))continue;
   if(/\b(?:key|code)\b/i.test(part)){
    // Resolve syntax across a boundary before evaluating the same window.
    const start=Math.max(0,p-192);
    part=sourceRoles(s.slice(start,p+8192+192)).slice(p-start,p-start+part.length);
   }
   if(observations(part,emit))return true;
  }
  return false;
 }finally{/(?:)/.test('');} // drop the last RegExp input in this realm
}
function score(f,weights){
 let sum=weights[0];
 for(let i=0;i<FLAGS.length;i++)if(f[FLAGS[i]])sum+=weights[i+1];
 return sum;
}
function classify(s,levels=[],weights=require('./credential-weights.json'),requireEvidence=false){
 let best={blocked:false,group:null},top=-Infinity;
 scan(s,o=>{
  if(o.detached||requireEvidence&&o.evidence===false)return false;
  if(o.floor){best={blocked:true,group:o.group,pending:o.pending,kind:'context'};return true;}
  const f=o.flags;
  const v=score(f,weights);
  // The fixed classifier is a lower bound. Feedback only adds caution to
  // near misses. Public references are never used as teaching examples.
  const plausible=(!f.reference||f.owner||f.binding)&&(!f.ambiguous||f.near||f.owner||f.binding||f.access)&&(f.value||f.digits||f.strong||f.owner||f.binding)&&
   (!f.inverse||f.digits||f.owner||f.binding||f.mixed&&f.strong)&&
   (f.near||f.owner||f.strong||f.value||f.binding)&&!f.ordinary&&!f.descriptive&&!f.status&&
   (f.digits||f.mixed||f.phrase||f.strong&&f.binding&&f.value||f.ambiguous&&f.binding&&f.owner&&f.near);
  const baseline=plausible&&v>=0&&!f.personal;
  const learned=plausible&&(levels[GROUPS.indexOf(o.group)]||0)>0&&
    (f.personal||v>=-2.5||f.value&&f.owner);
  if(baseline||learned){best={blocked:true,group:o.group,kind:baseline?'context':'learned'};return true;}
  if(plausible&&v>top){best={blocked:false,group:o.group};top=v;}
  return false;
 });
 return best;
}
function credentialLabel(name){
 if(typeof name!=='string'||name.length>96)return false;
 return mark(normalize(name).replace(/[\s_-]/g,'')).cue;
}
module.exports={classify,scan,score,FLAGS,GROUPS,credentialLabel};
