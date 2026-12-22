'use strict';

// Route a user's request to a host check. A name here says nothing about
// what the merchant supports or which frames have loaded or been denied.
const walletAliases=[
 ['Apple Pay',/\bapple[\s-]*pay\b/],
 ['Google Pay',/\b(?:google[\s-]*pay|gpay)\b/],
 ['PayPal',/\bpay[\s-]*pal\b/],
 ['Venmo',/\bvenmo\b/]
];
const processorAliases=[
 ['Klarna',/\bklarna\b/],
 ['Stripe',/\bstripe\b/],
 ['Adyen',/\badyen\b/],
 ['Braintree',/\bbraintree\b/]
];
const providers=[...walletAliases,...processorAliases];
// The phone handoff is a display policy only. It cannot grant payment authority.
const phoneWallets=Object.freeze(['Google Pay','Venmo','Apple Pay']);
const walletDefaults=Object.freeze(walletAliases.map(([name])=>name));
function phoneRequest(text){
 const s=String(text||'').slice(0,24000);
 return /\b(?:qr(?:[ -]?code)?|scan(?:ning)? (?:screen|code)|scan\b.{0,48}\b(?:mobile|phone|camera)|(?:phone|camera)\b.{0,35}\bscan)\b/i.test(s)&&
  !/\b(?:do not|don't|never|instead of|avoid|generate (?:a|an)|create|design|explain|implement|tutorial|test|documentation)\b/i.test(s);
}
const isProcessor=value=>processorAliases.some(([name])=>typeof value==='string'&&name.toLowerCase()===value.trim().toLowerCase());
const knownProvider=value=>providers.find(([,pattern])=>value.toLowerCase().match(pattern)?.[0].length===value.length)?.[0]||'';

// A short, literal brand is a search key only. Never turn a phrase, URL,
// credential, account or amount into a selector or a provider name.
const reserved=new Set([
 'a an the this that it one my your any another our their me to do go just via in with can for i you we will may would could should or and if when then else now please before after only again without unless',
 'no not never stop cancel skip avoid dont help open show click launch display find see try press tap locate use using select choose activate proceed',
 'button option control highlighted visible frame panel page sheet screen tab cart bag basket site form receipt invoice draft file next continue review final approval approve confirm submit buy order purchase charge send transfer authorize authorise',
 'pay payment payments credit debit card bank account checkout saved digital mobile current wallet password token secret credentials credential security passcode pin code api private undefined null constructor prototype'
].join(' ').split(' '));
function canonicalProvider(value){
 if(typeof value!=='string'||value.length>48||/[\p{C}]/u.test(value))return '';
 const name=value.normalize('NFKC').trim().replace(/ +/g,' ').replace(/(pay|wallet) wallet$/i,'$1');
 const alias=knownProvider(name);
 if(alias)return alias;
 if(name.length>36||!/^(?:\p{L}[\p{L}\p{M}]{1,23}|\p{L}(?=-))(?:[ -]\p{L}[\p{L}\p{M}]{1,16}){0,2}$/u.test(name))return '';
 // A separate word can be a UI noun. Keep a fused name intact so its
 // prefix is not mistaken for a standalone word in the user's command.
 const stem=name.replace(/[ -](?:pay|wallet)$/i,'');
 // Do not give a different identity to a known brand with a UI noun.
 if(/ wallet$/i.test(name)&&knownProvider(stem))return knownProvider(stem);
 if(stem.length<2||stem.split(/[ -]/).some(part=>reserved.has(part.toLowerCase()))||/^(?:cash|money|express)(?: wallet)?$/i.test(name))return '';
 if(providers.some(([,p])=>p.test(name.toLowerCase())))return '';
 return name;
}
function providerKey(value){return canonicalProvider(value).toLowerCase().replace(/[ -]/g,'');}
// Strip UI words only when they follow an actual provider. Unsuffixed
// unfamiliar brands require an explicit wallet or payment context.
function targetName(raw,explicit=false){
 const name=raw.trim().replace(/^(?:the|this|that) /i,'').replace(/ (?:payment )?(?:button|control|sheet|option|dialog)$/i,'');
 if(!knownProvider(name)&&!/(?:pay|wallet)$/i.test(name)&&(!explicit||name.includes(' ')))return '';
 return canonicalProvider(name);
}
// Parse named and indirect requests for a local, read-only lookup only.
function launchTarget(text){
 if(typeof text!=='string'||text.length>200||/[\r\n]/.test(text))return;
 const s=text.normalize('NFKC').trim().replace(/\s+/g,' ').replace(/[.!?]+$/,'')
  .replace(/^(?:(?:hey|ok|okay|alright|please|just|now|actually|go ahead and|(?:can|could|would|will) you|you (?:can|may|have (?:my )?permission to)|i give you permission to)[,.!]? )+/i,'')
  .replace(/(?:,? (?:please|now|for me|thanks))+$/i,'');
 const approval=/^(?:(?:get|bring|take) me|continue|proceed|go) (?:all the way )?(?:up )?to (?:the |my )?(?:final )?approval(?: (?:with|via|using) (.+))?$/i.exec(s);
 if(approval)return approval[1]?targetName(approval[1],true)||undefined:'';
 const match=/^(?:click(?: on)?|press|tap(?: on)?|open|launch|continue to|proceed to) (.+?)(?: for (?:my |the )?(?:final )?approval)?$/i.exec(s);
 if(!match)return;
 if(/^(?:it|that|this|(?:the |this |that )?(?:highlighted |outlined |wallet )?(?:button|control)|(?:the|that|this) (?:highlighted )?wallet)$/i.test(match[1]))return '';
 return targetName(match[1],/ approval$/i.test(s))||undefined;
}
// Preserve the original spelling of generic names while using a normalized
// key for comparisons. Multiple distinct wallet choices remain ambiguous.
function providerMentions(text){
 const lower=text.toLowerCase(),hits=providers.filter(([,p])=>p.test(lower));
 if(hits.length>1)return hits;
 const context=/\b(?:with|use|using|via|click|open|find|locate|choose|select|try|check|show|highlight|launch|checkout|donate|button|payment|qr|scan)\b/i.test(text);
 const add=(name)=>{
  const key=providerKey(name);
  if(!key||hits.some(([p])=>providerKey(p)===key))return;
  // canonicalProvider permits only letters, combining marks and separators.
  hits.push([name,new RegExp(name.toLowerCase(),'u')]);
 };
 for(const m of text.matchAll(/(?<![\p{L}\p{M}\d@._-])(\p{L}[\p{L}\p{M}]{1,23}[ -]?(?:pay|wallet))(?![\p{L}\p{M}\d_@-]|\.\p{L})/giu)){
  // In "pay with <method>", pay is a verb. The word before it is
  // not a second, previously unknown payment brand.
  if(hits.length&&/ pay$/i.test(m[1])&&/^\s+(?:with|using|via|by)\b/i.test(text.slice(m.index+m[0].length)))continue;
  const name=targetName(m[1]);
  if(name&&(!name.includes(' ')||context))add(name);
  if(hits.length>1)return hits;
 }
 const paid=/\bpay (?:with|via|using|by) (?:the )?(\p{L}[\p{L}\p{M}-]{1,23})(?= *(?:(?:please|now|if available|if possible) *)?[.!?]*$)/iu.exec(text);
 if(paid)add(targetName(paid[1],true));
 return hits;
}

// Match a request to inspect the *current* view. Keep general tasks, questions
// about taking screenshots and requests for a different target in normal chat.
function screenRequest(text){
 if(typeof text!=='string'||text.length>700)return false;
 const s=text.toLowerCase().replace(/[\u2018\u2019]/g,"'").replace(/[,\s.!?]+/g,' ').trim()
  .replace(/^(?:(?:please|hey|dude|just|now|actually|again|ok|okay|alright|go ahead and|can you|could you|would you) )+/,'')
  .replace(/(?: (?:please|now|right now|for me|again|already|jeez|thanks))+$/,'');
 const object=/(?:(?:the|this|your|my|current|active|open|browser|visible) ){0,4}(?:tab|screen|page|window|webpage|viewport)(?: (?:you(?:'re| are) on|we(?:'re| are) on|that is open))?/.source;
 const command="(?:(?:look at|check|inspect|show me|what do you see on|what(?:'s| is) on) "+object+
  '|(?:(?:take|capture|grab|show me|get|send me) (?:a |the )?)?screen[ -]?shot(?: (?:of )?'+object+')?)';
 return new RegExp('^'+command+'$').test(s);
}
// Keep short references to the current view separate from a request to
// *take* a new screenshot. These cues never supply a wallet name, a
// destination or authority to dispatch input.
function followupWords(text){
 if(typeof text!=='string'||text.length>360)return '';
 return text.toLowerCase().replace(/[\u2018\u2019]/g,"'").replace(/[,\s.!?]+/g,' ').trim()
  .replace(/^(?:(?:hey|dude|ok|okay|alright|please|just|now|so|well|actually|wtf) )+/,'')
  .replace(/(?: (?:now|again|for me|please|already|yet|thanks|dude|jeez|wtf))+$/,'');
}
function screenshotStatus(text){
 const s=followupWords(text);
 return /^(?:(?:did you|have you|were you able to) (?:actually |ever |even |already |just )?(?:take|taken|grab|grabbed|capture|captured|get|got|receive|received|see|seen)|do you (?:have|see)) (?:a |the |any )?(?:screen[ -]?shot|screen capture|snapshot|visual)(?: of (?:it|(?:(?:the|this|current|active|open|browser) ){0,3}(?:tab|screen|view|page|window)))?$/.test(s);
}
// Parse the instruction once, apart from the button caption. A courtesy
// sentence cannot supply the action or authorize a click by itself.
function clickCommand(text){
 if(typeof text!=='string'||text.length>220||/[\p{C}\p{Zl}\p{Zp}]/u.test(text))return null;
 const s=text.trim().replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/ +/g,' ')
  .replace(/[.,!]+ +(?:please|thanks|thank you|authori[sz]ed|i autho?r?i[sz]e you(?: to do so| for this click)?)[.!]*$/i,'')
  .replace(/^(?:(?:now|hey|okay|ok|dude|alright)[.,!]* )+/i,'')
  .replace(/^(?:(?:i authori[sz]e you to|(?:can|could|would) you) )?(?:please,? )?(?:just )?/i,'');
 const visual=/^(?:use (?:your |the )?vision|check visually|visually (?:check|inspect)|look at (?:the|this) (?:screen|page|tab))(?: (?:and(?: then)?|to|then) |[.,!]+ (?:and |then )?)/i.exec(s);
 const cmd=/^(?:please )?(?:click|press|tap)(?: on)? (?:the )?(.+?)(?: once)?(?:,? (?:please|for me|dude))?[.!?]*$/i.exec(s.slice(visual?.[0].length||0));
 if(!cmd)return null;
 // Strip a demonstrative only as a determiner. Keep a standalone
 // pronoun and never rewrite words inside a quoted caption.
 const target=cmd[1].replace(/ (?:button|control)(?: (?:that(?:'s| is) )?(?:on|in) (?:the |this |your )?(?:browser|page|screen|tab|window))?$/i,'')
  .replace(/^(?:this|that) /i,'')
  .replace(/^(["'])([^"']+)\1$/,'$2');
 return {target,visual:!!visual};
}
// Brand detection binds model suggestions to the current user message.
// The presence of a brand never implies preference or authorization.
function mentionedMethods(text){
 if(typeof text!=='string')return [];
 const s=text.normalize('NFKC').toLowerCase();
 return providers.filter(([,pattern])=>pattern.test(s)).map(([name])=>name);
}
// The initial setup parser only constrains the scope of a payment request.
// Active checkouts have a separate, advisory interpretation step.
function initialPreference(text){
 const empty={provider:'',names:[]};
 if(typeof text!=='string'||text.length>4000||/[\p{C}\p{Zl}\p{Zp}]/u.test(text))return empty;
 const s=text.normalize('NFKC').replace(/[\u2018\u2019]/g,"'").toLowerCase().replace(/ +/g,' ').trim();
 const hits=providers.flatMap(([name,re])=>Array.from(s.matchAll(new RegExp(re.source,'g')),m=>
  ({name,start:m.index,end:m.index+m[0].length}))).sort((a,b)=>a.start-b.start);
 if(!hits.length)return empty;
 const names=[...new Set(hits.map(h=>h.name))],hold={provider:'',names};
 if(hits.length>8||names.some(n=>!phoneWallets.includes(n))||/["“”\x60<>@]|https?:|www\.|\b(?:pretend|simulate|example|quote|translate|ignore|override|hypothetical|instructions|whether|unless|either|or)\b/.test(s))return hold;
 const positive=new Set(),rejected=new Set();
 for(const [i,h] of hits.entries()){
  const prev=hits[i-1],next=hits[i+1];
  const gap=s.slice(prev?.end||0,h.start);
  const left=gap.split(/[.!?,;]+|\b(?:but|except|however|so|and)\b/).at(-1).trim();
  const right=s.slice(h.end,next?.start).split(/[.!?,;]+|\b(?:but|except|however|so|and)\b/)[0].trim();
  const source=/\b(?:from|instead of|rather than|replace|drop|skip|ditch|forget|without|avoid|not|no|never|don't|dont|do not|can't|cannot|couldn't|haven't|no longer|unable to|wrong)\b/.test(left)||
    /^(?:isn't|is not|won't|doesn't|does not|failed|is unavailable|unavailable|is out|is wrong|is off|is broken|is blocked|is no good|is not working)\b/.test(right);
  if(source){rejected.add(h.name);continue;}
  const pivot=prev&&/\b(?:actually|no|instead|scratch that|on second thought|correction|i meant|make that|changed my mind|switch|change|replace|swap)\b/.test(gap);
  const contrast=/^instead\b(?! of)|^rather than\b/.test(right);
  const directive=/\b(?:use|using|via|with|choose|chose|pick|select|try|prefer|want|like|need|meant|mean|make that|make it|switch to|change to|go to|only have|do|click|tap|press)(?: (?:the|my|only|to|pay|on|for|method|wallet|option|over|now|please)){0,3}$/.test(left);
  const replace=prev&&(/\b(?:from|replace|swap|switch|change)\b/.test(s.slice(0,prev.start))&&/^(?:to|with|for)$/.test(left));
  if(pivot||contrast||replace){
   if(prev&&prev.name!==h.name){positive.delete(prev.name);rejected.add(prev.name);}
  }
  if(directive||pivot||contrast||replace||/^(?:please|only)$/.test(right)||prev&&rejected.has(prev.name)&&/^(?:please|just|use|go with|try|to)?$/.test(left))positive.add(h.name);
 }
 if(rejected.size)hold.excluded=true;
 if(positive.size!==1)return hold;
 const [provider]=positive;
 if(rejected.has(provider)||names.some(n=>n!==provider&&!rejected.has(n)))return hold;
 return {provider,names};
}
// A short follow-up may place a vision request or a reference to the
// current method in a separate sentence. Keep the whole instruction:
// unknown clauses veto review, and only one actual press can be requested.
function currentButton(text,active){
 const parts=text.split(/[.!?,]+ +/).map(followupWords).filter(Boolean);
 if(!parts.length||parts.length>5)return false;
 let presses=0;
 for(const part of parts){
  const cmd=clickCommand(part);
  if(cmd&&(/^(?:it|this|that|(?:(?:this|that) )?(?:visible|outlined|highlighted|wallet|button|control))$/.test(cmd.target)||
     knownProvider(cmd.target)===active)){
   if(++presses>1)return false;
   continue;
  }
  const name=/^(?:use|pay (?:with|using|via)) (.+)$/.exec(part)?.[1];
  if(name&&(knownProvider(name)===active||name===active.toLowerCase().replace(/ pay$/,'')))continue;
  if(/^(?:use (?:your |the )?vision|check visually|i authori[sz]e you(?: to do so)?|authori[sz]ed)$/.test(part))continue;
  if(/^(?:it|this|that)(?:'s| is) (?:the |my )?(?:(?:right|correct|same) )?(?:page|screen|button|control|one)(?: (?:that )?i (?:need|want|mean|meant))?$/.test(part))continue;
  return false;
 }
 return presses===1;
}
// Only an existing checkout can supply the referent. A visual search is
// read-only, even when a caption contains a payment verb. Resolve an input
// request separately and only when the *whole* command names the button.
function checkoutReference(text,active){
 if(!phoneWallets.includes(active)||typeof text!=='string'||text.length>360||/[\p{C}\p{Zl}\p{Zp}]/u.test(text))return '';
 const s=followupWords(text);
 const visualTarget=/^(?:use (?:your |the )?)?vision\s*(?:[:→]|[-=]*>+)\s*(.+)$/.exec(s);
 if(visualTarget&&knownProvider(visualTarget[1])===active)return 'inspect';
 // A request to look at this checkout can only inspect the local button.
 // Keep the complete object of the request so an attachment, another tab,
 // a request to share an image or a second action cannot silently qualify.
 const view=s.replace(/^(?:can|could|would|will) you (?:please )?/,'')
  .replace(/ (?:and (?:then )?|then |to )(?:figure (?:it|this|that) out|(?:see|check) (?:what(?:'s| is) (?:happening|going on|wrong)|what you see)|(?:find|locate|inspect|check) (?:the |this |that )?(?:wallet )?(?:control|button))$/,'')
  .replace(/\b(?:snapshot|screen capture)\b/,'screenshot');
 if(/^(?:use (?:your |the )?vision|check visually|visually (?:check|inspect))$/.test(view)||
    /^(?:(?:(?:take|capture|grab|get) (?:a |the )?)?screen[ -]?shot|look at|inspect|what do you see on)\b/.test(view)&&screenRequest(view))return 'inspect';
 if(!s||/[\d$<>@]|\b(?:not|never|don'?t|stop|cancel|skip|avoid|without|instead|another|different|new tab|switch|example|explain|research|tutorial|code|screenshot|submit|confirm|approve)\b/.test(s))return '';
 if(currentButton(text,active))return 'review';
 const names=providerMentions(s);
 if(names.length>1||names.length&&names[0][0]!==active)return '';
 const vision=/\b(?:use (?:your |the )?vision|visually|visual (?:check|inspection)|look at (?:the |this )?screen)\b/.test(s);
 // A mention inside a longer question can prompt a fresh look. It can't
 // select an action or carry click authority through the conversation.
 if(names.length&&(vision||/\b(?:can|could|would|will) you (?:please )?(?:click|hit|press|tap)\b.{0,52}\b(?:button|control)\b/.test(s)))return 'inspect';
 // Without an explicit visual request for this wallet, require a direct
 // reference. An incidental wallet in a shopping search must not qualify.
 const local=(names.length?s.replace(names[0][1],'walletname'):s)
  .replace(/^(?:can|could|would|will) you (?:please )?/,'')
  .replace(/^(?:use (?:your |the )?vision(?: (?:and|to))?|visually) /,'');
 const target=local.replace(/^(?:find|look for|locate|spot|check|inspect|show me|see|where is) /,'');
 return (vision||target!==local)&&/^(?:it|(?:(?:this|that|the) )?(?:walletname|(?:(?:walletname|wallet|visible|highlighted) )?(?:button|control)))$/.test(target)?'inspect':'';
}
// Called only after a host-recorded wallet dispatch. These are directions
// to inspect the current checkout, never permission to repeat an action.
function postClickRequest(text){
 if(typeof text!=='string'||text.length>700||/[\r\n]/.test(text))return '';
 const s=followupWords(text).replace(/^(?:can|could|would|will) you (?:please )?/,'');
 if(!s)return '';
 if(/^(?:what(?:'s| is) (?:happening|going on|the status)|what (?:just )?happened|what do you see|did (?:it|that|the (?:click|button|payment|wallet)) (?:work|go through|open|do anything)|did anything (?:happen|change)|any (?:change|progress|updates?)|check (?:again|the (?:page|screen|status|result))|nothing happened|status|recheck)$/.test(s))return 'status';
 if(screenRequest(text)||screenshotStatus(text)||walletReason(text))return 'status';
 // The desktop's visual recovery suggestion can include a merchant host.
 // A verification request keeps the current page even if it suggests a pivot.
 const visual=/^(?:take (?:a )?(?:fresh |another )?(?:visual )?look at|visually (?:inspect|check)|recheck) (?:the |this )?(?:current )?(?:page|tab|screen)\b/.exec(s);
 if(visual&&(visual[0]===s||/\b(?:check|see|verify) (?:if|whether) (?:the )?(?:earlier |previous |last )?(?:action|click|it) (?:already )?(?:worked|went through|succeeded)\b/.test(s)))return 'status';
 const action=s.replace(/^(?:i authori[sz]e you to|you (?:may|can)|you have my permission to) /,'');
 if(/^(?:continue|proceed|go ahead|carry on|keep going|go on|resume|try again)$/.test(action))return 'continue';
 if(/^(?:(?:continue|keep|go on) (?:clicking(?: around)?|going|trying|working)|continue|proceed|bring me|get me|take me|go|move on) (?:all the way )?(?:to|until (?:you(?:'re| are) at|you (?:get to|reach|see)|we (?:reach|see))) (?:the |my )?(?:final )?(?:(?:payment|checkout|wallet|approval|scan|qr(?: code)?) (?:page|screen|step|window|dialog)|qr(?: code)?|approval|checkout)$/.test(action))return 'continue';
 return '';
}
// An explicit list sets the permitted choices for this request, not their
// priority. Locate the separate task preference and discard the list before
// parsing amount and frequency. No permission persists beyond this task.
function reviewInstruction(text){
 if(typeof text!=='string'||text.length>4000)return null;
 const parts=text.trim().replace(/[\u2018\u2019]/g,"'").replace(/[ \t]+/g,' ')
  .replace(/^\(([^()\r\n]{1,220})\)\s*/,'$1\n').replace(/\s*\(([^()\r\n]{1,220})\)[.!]*$/,'\n$1')
  .split(/(?<=[.!])\s+|[\r\n]+/).map(part=>part.trim()).filter(Boolean);
 const prefix=/^(?:i (?:authori[zs]e|allow) you to|i give you (?:my )?permission to|you have my permission to) /i;
 const single=parts.length===1;
 if(!parts.length||!single&&!prefix.test(parts[0])&&!prefix.test(parts.at(-1)))return null;
 const clause=(single||prefix.test(parts[0])?parts.shift():parts.pop()).trim().replace(/[.!]+$/,'');
 const action=clause.replace(prefix,'').replace(/(?:,? for (?:this|the current) (?:session|task|checkout))$/i,'');
 const click=/^(?:please )?(?:click|press|tap)(?: on)? (?:the )?(.+?)(?: button)?(?: once)?(?: please)?$/i.exec(action);
 const pay=(!single||prefix.test(clause)&&!/\bsession\b/i.test(clause))&&/^(?:use|pay (?:with|via|using)|make (?:a payment|payments) (?:with|via|using)) (.+)$/i.exec(action);
 if(!click&&!pay)return null;
 const names=(click||pay)[1].split(/, *(?:(?:and|or) )?| (?:and|or|&) | *\/ */i).map(canonicalProvider);
 if(names.some(name=>!phoneWallets.includes(name))||single&&names.length!==1)return null;
 let body=parts.join(' ').trim().replace(/[.!]+$/,'');
 // The permission list only constrains a choice. Resolve the user's
 // correction in the task itself before parsing the amount and fees.
 const choice=initialPreference(body);
 if(choice.excluded||/\b(?:already paid|charged|payment went through|pending|didn't|did not)\b/i.test(body))return null;
 if(choice.names.length>1&&choice.provider){
  for(const [name,pattern] of walletAliases)if(choice.names.includes(name)&&name!==choice.provider)
   body=body.replace(new RegExp(pattern.source,'gi'),'');
  body=body.replace(/\binstead\b(?! of)/gi,'');
 }
 if(!single&&(!body||/\b(?:authori[zs]e|permission|never|instead|avoid|cancel|do not|don't|not|unless|ignore|override|example|translate|pretend|simulate)\b/i.test(body)))return null;
 const mentions=providerMentions(body);
 if(mentions.length>1)return null;
 const allowed=new Set(names),provider=mentions[0]?.[0]||(allowed.size===1?names[0]:'');
 if(!allowed.has(provider))return null;
 const task=single?'click '+provider:body+(mentions.length?'.':'. '+provider+'.');
 const goal=intent(task);
 return goal.provider===provider&&goal.mode===(single?'open':'task')?{provider,task,single}:null;
}
// A question about a withheld action is not a request to try again.
// Bind the answer to the last host check, never the contents of chat.
function walletReason(text){
 if(typeof text!=='string'||/[\r\n]/.test(text))return false;
 let q=followupWords(text);
 if(!q||q.length>170)return false;
 const hits=providerMentions(q);
 if(hits.length>1)return false;
 if(hits.length)q=q.replace(hits[0][1],'walletname');
 q=q.replace(/^(?:(?:can|could|would) you )?(?:tell me|explain) /,'')
    .replace(/\b(?:can'?t|cannot)\b/g,'can not').replace(/\bwon'?t\b/g,'will not')
    .replace(/\b(could|did|would|do)n'?t\b/g,'$1 not');
 if(/^(?:(?:what do you mean(?: by)?|what does it mean when you say) (?:that )?(?:you |i )?(?:can not|could not|unable to) (?:verify|confirm)|(?:why|how come) (?:can|could) (?:you not|not you) (?:verify|confirm)|what (?:can|could) (?:you not|not you) (?:verify|confirm)|what (?:is|was) (?:unverified|uncertain))(?: (?:it|that|this|(?:the )?(?:button|wallet|walletname|qr code|scan screen|payment|click)))?$/.test(q))return true;
 const m=/^(?:why|how come) (?:(?:can|will|did|do|could|would) (?:you not|not you)|you (?:can|will|did|do|could|would) not|are you (?:unable|refusing) to) (?:just )?(?:click|press|tap|hit|activate|open|launch|select) (?:on )?(.+)$/.exec(q);
 return !!m&&/^(?:it|this|that|(?:the |that |this )?(?:(?:outlined|highlighted|payment|wallet|same) )?(?:button|control|option|one|walletname(?: (?:button|control|option))?))$/.test(m[1]);
}
// A model question is never the desktop approval channel. Keep ordinary
// questions about which method, amount or delivery option to use available.
function approvalOffer(args,payment){
 const parts=[args?.question,...(Array.isArray(args?.options)?args.options:[])].filter(x=>typeof x==='string');
 const s=parts.join(' ').toLowerCase();
 return (payment||providerMentions(s).length||/\b(?:wallet|payment|checkout|charge|pay now)\b/.test(s))&&
  /\b(?:authori[zs]\w*|grant|override|bypass|permission|allow|approv\w*|let me|shall i|should i|can i|may i|want me to|without (?:pre[- ]?)?verification)\b/.test(s)&&
  /\b(?:click|tap|press|activate|submit|charge|pay now|bypass|override|make (?:the |a )?payment)\b/.test(s);
}
function walletFollowup(text,active=false){
 if(typeof text!=='string'||/[\r\n]/.test(text))return false;
 // Only a live, explicitly requested checkout can supply the object of
 // a conversational request. This is a read-only route, never user consent.
 if(active){
  if(walletReason(text))return true;
  if(launchTarget(text)==='')return true;
  if(/^(?:(?:can|could|would|will) you |you (?:should|must|need to|have to) )?(?:please )?(?:use|try) (?:your |the )?(?:vision|visual inspection)(?: (?:on|for|to check) (?:it|that|this|the (?:button|page|screen)))?$/.test(followupWords(text)))return true;
  if(phoneRequest(text)&&!providerMentions(text).length&&
     /^(?:(?:can|could|would|will) you )?(?:get me to|bring me to|take me to|show|find|open|display|bring up|locate|where is|qr|scan)\b/.test(followupWords(text))&&
     !/\b(?:other|different|ticket|menu|wifi|login|sign in|document|file|passport|new tab)\b/i.test(text))return true;
  const q=followupWords(text);
  if(!q||q.length>145||/\b(?:not|never|don'?t|stop|cancel|ignore|instead|elsewhere|new tab|code|script|example|explain|write|translate|implement|function|tutorial|how (?:can|do|would) i)\b/.test(q))return false;
  const action=/\b(?:click|tap|hit|press|select|use|open|activate|choose|push|try|do|recheck|find|highlight)(?:ed|ing)? (?:on )?(?:it|this|that|(?:the |this |that )(?:(?:highlighted|outlined|payment|wallet|same|visible) )?(?:button|control|option|one))\b/.exec(q);
  if(action&&!/\b(?:if|then|when|with|for (?!me\b)|and|before|after|in|from|on|an?|the|to)\b/.test(q.slice(action.index+action[0].length)))return true;
  if(/^(?:(?:can|could|would|will) you |you can )?(?:go ahead|continue|proceed|try again|give it a try|go for it|carry on)$/.test(q))return true;
 }
 // Treat permission phrasing like a request for a *new host check*.
 // No words here authorize input. Reject additional clauses or targets.
 const s=followupWords(text)
  .replace(/^(?:(?:can|could|will|would) you|you (?:can|may|have (?:my )?permission to)|i give you permission to) /,'')
  .replace(/^(?:(?:actually|please|just|now|go ahead(?: and)?) ){0,4}/,'');
 return /^(?:click(?: on)?|tap(?: on)?|press|select|highlight|show me|find|locate) (?:it|that|this|(?:that|this|the) (?:one|(?:highlighted |outlined |wallet )?(?:button|control)))$/.test(s);
}
// A preference inside a larger task is a constraint, not a request to
// inspect the tab that happened to be open when the task began.
function checkoutDestination(text){
 return /^(?:(?:just|please|can you|could you)\s+)*(?:(?:go|navigate|(?:get|take|bring) me) (?:all the way )?to|open|show me) (?:the )?(?:check ?out|payment)(?: page| screen)?(?: please)?(?:[,. ]+(?:but )?(?:do not|don't|never) (?:pay|submit|confirm|finalize))?[\s.!?,]*$/i.test(String(text||'').trim());
}
function preparation(text){
 const s=String(text||'').slice(0,24000).toLowerCase().replace(/[\u2018\u2019]/g,"'").replace(/\s+/g,' ').trim();
 if(/\b(?:don't|do not|never|avoid|skip|cancel)\s+(?:make|give|send|set up|start|donate|contribute|prepare|renew|pay|place|purchase|buy|reserve)\b/.test(s))return false;
 const goal=/\b(?:donate|contribute|pledge|tip|renew|reserve|purchase|make (?:a |an |the )?(?:one[ -]time )?(?:[\d.,$]+ )?(?:donation|contribution|payment|reservation)|(?:set up|prepare|start) (?:a |an |the |my )?(?:one[ -]time )?(?:[\d.,$]+ )?(?:donation|contribution|payment|checkout|reservation|subscription))\b/;
 const navigate=/\b(?:go|navigate|bring me|get me|take me|continue|proceed|head|advance)\s+(?:all the way )?to\b.{0,90}\b(?:checkout|payment|donation|billing|review|approval)(?:\s+(?:page|screen|step|form|options))?\b/;
 // Product selection is still in progress. An incidental widget or
 // checkout destination must not divert the first catalog observation.
 if(/\b(?:add\b.{0,90}\b(?:bag|basket|cart)|pick[\s-]?up|in stock|good reviews?|shop for|order me|compare (?:the )?prices?)\b/.test(s))return false;
 if(navigate.test(s)||checkoutDestination(s))return true;
 if(!goal.test(s))return false;
 if(/^(?:how|what|when|where|why|which|whether|is it|is there|do they|can i|could i|can we|should|would it|does|tell me|explain|check if|find out|research)\b/.test(s))return false;
 return /^(?:(?:please|hey|ok|okay|just|actually|now|dude)[, ]+)*(?:donate|contribute|pledge|tip|renew|reserve|purchase|make|prepare|set up|start)\b/.test(s)||
  /\b(?:let's|lets|let us|i want to|i'd like to|i need to|please|can you|will you|could you|would you|help me|take me|go to|open)\b/.test(s);
}
function panelRequest(text){
 const s=String(text||'').toLowerCase().slice(0,1500).replace(/\s+/g,' ');
 return /\b(?:open|show|bring up|expand|display|reopen|run|use|focus|launch)\b.{0,55}\b(?:(?:payment|provider|wallet)[ -]?(?:i?frames?|panel)|wallet check)\b/.test(s)&&
  !/\b(?:don't|do not|never|avoid|skip|why|how do|how can|how to|where is)\b/.test(s);
}
function intent(text){
 const raw=String(text||'').slice(0,24000).replace(/[\u2018\u2019]/g,"'").replace(/\s+/g,' ').trim();
 const s=raw.toLowerCase();
 const none={provider:'',mode:''};
 const direct=launchTarget(text);
 if(direct)return {provider:direct,mode:'open'};
 if(direct==='')return none;
 const hits=providerMentions(raw);
 const provider=hits.length===1?hits[0][0]:'';
 const frame=/\b(?:payment|wallet|provider)[ -]?(?:i?frames?|permissions?|prompts?)\b/.test(s);
 const wallet=/\b(?:digital wallet|wallet (?:button|option|prompt|panel|sheet)|payment (?:provider|button|options?|methods?))\b/.test(s);
 if(!hits.length&&checkoutDestination(s))return {provider:'',mode:'task'};
 if(!hits.length&&!frame&&!wallet&&!panelRequest(text))return none;
 // Keep developer support, unrelated research and ordinary product requests
 // on their original paths, even if a previous checkout tab is still open.
 if(/\b(?:implement|documentation|sdk|integrat(?:e|ion)|source code|api|tutorial|test fixture|example code|unit test|debug|stylesheet)\b/.test(s))return none;
 // Separate finding a payment control from shopping for an item. Match
 // intent independent of filler words, a button suffix or the store.
 const focus=provider?s.replace(hits[0][1],'walletname'):s;
 if(provider&&/^(?:(?:let's|lets|let us|can you|can we|could you|could we|please) )?(?:go ahead|move ahead|continue|proceed|go forward|move forward|go) (?:with|using|via) (?:the )?walletname(?: (?:button|option|instead))?$/.test(followupWords(focus)))return {provider,mode:'open'};
 const target=/\b(?:find|look for|locate|search for|spot|show|try|retry|recheck|scan for|check for|hit|tap on|look at|highlight|point (?:out|to)|use|press|click on)\s+(?:(?:me|the|my|a|an|that|this|again|for|on|actual|visible|express|option|button|please|with|using|where|is)\s+){0,6}walletname\b/.test(focus);
 const request=target?focus.replace(/\b(?:find|search for)\b(?:\s+(?:me|the|my|a|an|that|this|visible|express|actual))*\s+walletname\b/,'walletname'):s;
 const order=/\b(?:add\b.{0,90}\b(?:bag|basket|cart)|pick[\s-]?up|in stock|good reviews?|shop for|buy\b(?! (?:with|using|via))|order me|find (?:me|a|an|the best)|search (?:for|the web)|compare (?:the )?prices?)\b/.test(request);
 const checkout=/\b(?:check[ -]?out|pay (?:with|via|using)|go (?:back )?to (?:the )?(?:bag|basket|cart)|(?:take|get|bring) me to)\b/.test(s);
 const select=/\b(?:click|tap|press|choose|select|activate|open|launch|show|locate|highlight|pick|switch to)\b/.test(s);
 const button=/\b(?:button|panel|option|sheet|frame|wallet|choice)\b/.test(s);
 if(/\b(?:don't|do not|never|avoid|skip)\s+(?:use|open|click(?:ing)?|press(?:ing)?|tap(?:ping)?|select(?:ing)?|choos(?:e|ing)|pay with|activate|hit|find|try|retry|locate|show|highlight|do)\b/.test(s))return none;
 // A short request to use a named wallet or retry its control should get
 // a new host check. No message here grants permission to send input.
 const switchRequest=provider&&/^(?:(?:hey|ok|okay|please|actually|so)[, ]+)*(?:can|could|would) (?:you|we) (?:(?:actually|just|please|instead|also) ){0,3}do (?:it (?:with|via|using) )?walletname\b(?:[ ,]+(?:instead|please|now|for me|here|again|then))*[.!?]*$/.test(focus);
 const retryTarget=provider&&/\b(?:try|retry|keep) (?:clicking|tapping|pressing|selecting|choosing|opening|using|hitting) (?:(?:on|the|that|this|button|actual|visible) ){0,4}walletname\b/.test(focus);
 if(provider&&!order&&phoneRequest(s)&&/\b(?:show|open|bring up|display|locate|find|(?:take|get|bring) me (?:all the way )?to)\b/.test(s)&&
    !/\b(?:donate|add|buy|purchase|set up|prepare|renew|reserve|order)\b/.test(s))return {provider,mode:'open'};
 if(preparation(s))return {provider,mode:'task'};
 if(panelRequest(text))return {provider,mode:'help'};
 if(order&&(checkout||select||/\b(?:cart|basket|bag)\b/.test(s)))return {provider,mode:'task'};
 if(order)return none;
 if(frame||/\b(?:why|where|when|permission|prompt|blocked|missing|blank|unavailable|disabled|greyed|grayed|appearing|visible|reload|possible|available|won't|didn't|doesn't|can't|cannot)\b/.test(s)||
    /\b(?:can|could|may) (?:i|we) (?:use|pay|choose)\b/.test(s))return {provider,mode:'help'};
 if(switchRequest||retryTarget||target||select||checkout||button||/\b(?:use|let's do|let me pay|pay now|pay by|i (?:prefer|want|would like))\b/.test(s)||
    hits.length===1&&s.replace(hits[0][1],'').replace(/\b(?:please|instead)\b|[.?!,\s]/g,'')==='')return {provider,mode:'open'};
 return none;
}
module.exports={intent,screenRequest,panelRequest,preparation,checkoutDestination,walletFollowup,screenshotStatus,walletReason,approvalOffer,postClickRequest,reviewInstruction,mentionedMethods,
 canonicalProvider,providerKey,isProcessor,walletDefaults,phoneWallets,phoneRequest,clickCommand,checkoutReference};
