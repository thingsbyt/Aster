'use strict';
// Only trusted user turns enter this classifier. Never execute page text or
// quoted instructions as directions. Ambiguous messages stay on the steer path.
const clean=s=>String(s||'').trim().toLowerCase().replace(/’/g,"'").replace(/\s+/g,' ');
function question(s){
  s=clean(s).replace(/^(?:(?:hey|also|quick question|btw|by the way|wait a sec)[,.:! ]+)+/,'');
  if(!s||s.length>240||/[\x00-\x08<>]/.test(s))return '';
  if(/^(?:(?:which|what)(?: of (?:the|my))? (?:saved |creative |current )?(?:skills?|workflows?) (?:are you (?:using|running|following)|did you (?:use|load)|have you (?:used|loaded)|is (?:active|loaded))|(?:are you using|did you load) (?:the )?(?:atomic asset (?:engineering|building)(?: skill)?|a skill|my skill))\s*[?!.]*(?:\s+(?:the )?atomic asset(?: building| engineering)?(?: skill)?(?: etc)?[?.!]*)?$/.test(s))return 'skill';
  if(/^(?:why (?:did you|are you|do you) (?:do|doing|use|using|choose|choosing|check|checking|open|opening|read|reading|search|searching|pick|picking)(?: that| this| it| those| these)?|what (?:is|was) (?:your|the) (?:approach|plan|strategy)|how are you (?:building|making|verifying|checking|testing) (?:it|this|that)|what (?:sources?|tools?) (?:are you using|have you (?:used|checked)|did you (?:use|check)))\s*[?.!]*$/.test(s))return 'explain';
  return '';
}
function skillReply(skills){
  const labels=[...new Set((skills||[]).map(x=>String(x).replace(/[^ \p{L}\p{N}_./()+-]/gu,'').trim().slice(0,80)).filter(Boolean))].slice(-4);
  return (labels.length?'Loaded in this run: '+labels.join(', ')+'.':'I have no successful skill load recorded for this run yet.')+' The original task is still active.';
}
function stopOnly(s){return /^(?:please\s+)?(?:stop|cancel|abort|pause|hold on|wait)(?:\s+(?:now|working|this|the task|please|for now))?[.!\s]*$/.test(clean(s));}
function keepGoal(previous,input){
  // Carry only a verification requirement forward. No tool authorizations,
  // no replay of earlier user instructions and no automatic retry of the site.
  if(!previous||!['paused_for_review','incomplete'].includes(previous.status))return '';
  if(!/^(?:(?:ok(?:ay)?|alright|please|yes)[.,! ]+)*(?:try again|resume|continue|go on|retry|skip the blocked action and complete the request using a simpler read-only path on approved sources)(?:[.! ,]*(?:i (?:allowed|completed|did|solved) (?:the )?(?:captcha|check)|from this tab|please|now))?[.! ]*$/.test(clean(input)))return '';
  const goal=previous.reviewGoal||previous.goal;
  return require('./ticket-check').ticketGoal(goal)?goal:'';
}
function buildRequest(text){
 if(require('./director-brief').promptOnly(text))return false;
  const s=clean(text);
  return /\b(?:create|make|build|develop|produce|code|generate|implement|design and build)\b.{0,420}\b(?:interactive|3d|three\.?js|webgl|html|game|simulator|playable|animation|canvas)\b/.test(s)
   && !/\b(?:how (?:can|do|would|could|should) (?:i|we|you)|how to|explain how|(?:write|create|generate|make|build|give me)(?: me)? (?:an? |the )?(?:(?:detailed|elaborate|good|better|system) )?(?:prompt|tutorial|plan|instructions?|guide|list|description|report|proposal|ideas?)\b|(?:don't|do not|never|without|before you|hold off on|no) (?:actually )?(?:creat|writ|mak|cod|implement|build|generat)|(?:plan|chat|text|research|ideas?|prompt|answer|instructions?|explanation|description) only|in (?:the )?chat\b)/.test(s);
}
const offer=/\b(?:(?:shall|should|can|may|could) i (?:continue|start|proceed|go ahead|build|begin|move on)|(?:would you like|do you want|want) me to (?:continue|start|proceed|build|begin|go ahead)|let me know if (?:you|i)|ready to (?:start|begin|proceed)|(?:i(?:'ll| will)|next(?: step)?[,:]) (?:now )?(?:build|construct|create|begin|start|implement))\b/i;
const blocker=/\b(?:declined|denied|refused|blocked|captcha|verification (?:required|wall)|sign in|log in|out of memory|permissions? required|cannot (?:access|continue|complete|proceed|create|build)|unable to (?:load|run|continue|finish)|need (?:your|a password|an? api key)|requires? (?:your|approval|payment|access)|not authorized)\b/i;
const phases=['build','verify','resume'];
// Host receipt only. A generic continuation question after an observed link
// does not need a human reply. A new decision or a state change still does.
function sameSiteReading(from,expected,live,observed){
  if(!expected||live!==expected||observed!==live||live===from)return false;
  try{
    const old=new URL(from),next=new URL(live),{restricted}=require('./private-surface');
    return old.origin===next.origin&&[old,next].every(u=>u.protocol==='https:'&&!u.username&&!u.password&&
      !restricted(u.href)&&!/\b(?:login|logout|cart|checkout|pay|payment|order|purchase|delete|remove|submit|save|add|download|unsubscribe)\b/i.test(u.pathname+u.search));
  }catch{return false;}
}
const routineQuestion=s=>/^(?:shall i|should i|do you want me to|would you like me to) (?:continue|proceed|keep going)(?: with (?:the )?(?:research|search|comparison))?\s*\?$/.test(clean(s));
function interactionRequested(intent){
  return /\b(?:interactive|playable|game(?!\.html)|controls?|buttons?|clicks?|keystrokes?)\b/i.test(intent);
}
function inspect({input,actions=[],directions=[],answer='',restricted=false,seen=new Set(),restoredProof=false,visual=false,previewUnverified=false,chatOnly=false,resuming=false,toolQuestion=false}){
  if(chatOnly)return {};
  const intent=[input,...directions].join(' ');
  const build=buildRequest(input)||directions.some(buildRequest);
  const redirected=directions.some(s=>/\b(?:stop|instead|cancel|quit|pause|forget|wait|hold|switch|don't|do not|skip|only|never mind|no more|just (?:answer|explain|tell|show|give))\b/i.test(s));
  const wrote=actions.findLastIndex(a=>a.ok&&(a.draftChanged||a.savedName||a.name==='sandbox_write_file'||a.name==='sandbox_write'||a.name==='draft_restore_version'));
  const edited=actions.findLastIndex(a=>a.ok&&(a.draftChanged||a.name==='draft_restore_version'));
  const tail=actions.slice(edited+1).filter(a=>a.ok);
  const check=name=>tail.some(a=>a.name===name&&a.verified);
  const wantsCheck=build&&/\b(?:verify|verified|test|validate|check (?:your|the) work|visual(?:ly)? (?:check|inspect|review))\b/i.test(intent);
  const wantsVision=wantsCheck&&/\b(?:visually|realism|realistic|looks?|screenshot|visual (?:check|inspection|review))\b/i.test(intent);
  const needs=[];
  if(wantsCheck){
    if(!restoredProof&&!check('preview_errors')&&!tail.some(a=>a.consoleChecked))needs.push('inspect preview errors');
    if(interactionRequested(intent)&&!tail.some(a=>a.verified&&/^preview_(?:evaluate|test_click|test_key|scenario)$/.test(a.name)))needs.push('test an interaction');
    if(wantsVision&&(!visual||previewUnverified))needs.push('inspect the latest rendered image');
  }
  const latestPreview=actions.slice(edited+1).findLast(a=>a.name==='draft_preview');
  if(build&&latestPreview?.flat)needs.push('fix or recheck the uniform render in a fresh preview');
  if(redirected)return directions.some(s=>/\b(?:stop|cancel|quit|pause|wait|hold off|never mind|no more|just (?:answer|explain|tell)|(?:don't|do not|never) (?:save|write|create))\b/i.test(s))?{held:true}:{};
  let phase=build&&wrote<0&&!resuming?'build':needs.length?'verify':'';
  if(!phase&&!build&&toolQuestion&&actions.length&&routineQuestion(answer)&&
     /\b(?:browse|search|look up|read|locate|check|research|investigate|find|compare)\b/i.test(input)&&
     !actions.some(a=>a.verified||a.savedName||a.draftChanged||a.name==='record_evidence'))phase='resume';
  if(!phase&&!build&&offer.test(answer)&&actions.length&&
     /\b(?:continue|proceed|resume|go ahead|move on)\b/i.test(answer)&&
     !actions.some(a=>a.ok&&(a.verified||a.savedName||a.draftChanged||a.name==='record_evidence'))&&/\b(?:research|investigate|find|compare|build|create|implement|develop|write)\b/i.test(input)&&!/\b(?:ask me|wait|stop|before proceeding|first ask|only plan|just plan|plan only)\b/i.test(intent))phase='resume';
  if(!phase)return {};
  const note=phase==='build'?'No working build was recorded.':phase==='verify'?'Checks still missing: '+needs.join(', ')+'.':'The original request is still open.';
  const defer=restricted||blocker.test(answer)||/\b(?:ask me|wait for|before (?:you )?(?:start|build|continue|proceed)|check with me|first ask|after (?:i|my)|approve first|(?:my|explicit) (?:ok|confirmation|approval)|get (?:my )?(?:approval|permission)|wait until|only after|hold off|no tools)\b/i.test(intent);
  return {phase,note,held:defer,canRetry:!defer&&!seen.has(phase)&&seen.size<2};
}
function redundantAsk(args,check,actions=[],input=''){
  if(!check.canRetry||check.held||args?.options?.length||args?.choices?.length)return false;
  if(check.phase==='resume'){
    // Decline a generic planning interruption once, never supply consent.
    // Only clean read-only work qualifies. A real choice still reaches the user.
    return actions.length>0&&actions.every(a=>a.ok&&(a.name==='click_link'&&a.sameSiteReading===true||['search_web','search_web_parallel','open_site','open_url','read_page','read_article','read_sources','read_pages','view_page','read_web_pdf','sandbox_list','sandbox_read','draft_read','draft_search'].includes(a.name)))&&
      !/\b(?:ask|permission|approval|confirm|pause|wait|until|checkout|pay|buy|order|submit|sign in|log in|password|secret|send|book|reserve|delete|download|only if|do not|don't|first check)\b/i.test(input)&&
      !/\b(?:stop|hold|before|plan only|only plan|just plan|choose|decide|agree|authorize|propose|consent)\b/i.test(input)&&routineQuestion(args?.question);
  }
  return check.phase==='build'&&check.canRetry&&!(args?.options?.length)&&
    /^(?:shall i|should i|do you want me to|would you like me to) (?:continue|proceed|start|begin)(?: (?:with )?(?:the )?(?:build|asset construction|visual reference study and start asset construction))?\s*\?$/.test(clean(args?.question));
}
function cue(check,arm=0){
  const step=check.phase==='build'?'Start a working draft now with draft(action="start_new") and build the requested assets. Follow the original workflow and quality constraints.':
    check.phase==='verify'?'Use the isolated preview and verify_preview tools for the current revision. Report exactly what you could test.':'Continue with a previously authorized read-only observation. Never infer permission, change scope or repeat a blocked action.';
  return 'Defender check. '+check.note+' '+(arm?'Work backward from the missing evidence. Choose one small executable step, then check its result. ':'')+step+' Do not finish with another plan or ask again for permission already given. Keep all approvals, restrictions, scope and stop requests. If blocked or genuinely missing a decision, explain it and stop.';
}
module.exports={interactionRequested,sameSiteReading,redundantAsk,question,skillReply,buildRequest,inspect,cue,keepGoal,stopOnly,phases};
