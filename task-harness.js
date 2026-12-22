const actionRequest=/\b(?:create|build|make|write|edit|fix|improve|research|investigate|find|search|test|save|update|analy[sz]e|summari[sz]e)\b/i;
const proposedWork=/\b(?:i(?:'ll| will| can| am going to)|let me|i plan to|i(?:'m| am) (?:going to|about to))\s+(?:first\s+|now\s+|go ahead and\s+)?(?:create|build|make|write|edit|fix|improve|research|investigate|find|search|test|save|update|analy[sz]e|summari[sz]e|preview|open|check|read|inspect)\b/i;
const {unverifiedLinks}=require('./evidence-audit');
const SKILL_MANAGEMENT_RE=/\b(?:create|build|make|edit|update|review|audit|read|delete|remove|submit|propose|list|export)\b[^.\n]{0,45}\bskills?\b/i;
const PROMPT_ENHANCEMENT_RE=/(?:\b(?:enhance|rewrite|improve|refine|optimi[sz]e|upgrade|polish|expand|tighten|strengthen|rework)\s+(?:this|the\s+following|my|a|an)?\s*(?:rough\s+|raw\s+|initial\s+|draft\s+)?prompts?\b|\bturn\s+(?:this|the\s+following|my)\s+(?:idea|one-?liner|request|draft|rough\s+prompt|prompt)\s+into\s+(?:a\s+|an\s+)?(?:better|stronger|enhanced|structured|detailed|full|clean|3-?part|three-?part)?\s*prompts?\b|\b(?:write|draft|craft|generate|give\s+me|prepare)\s+(?:a\s+|an\s+|the\s+)?(?:(?:better|stronger|enhanced|structured|detailed|full|good|great|clean|new|3-?part|three-?part|revised|improved|rewritten)\s+){0,3}prompts?\b(?:\s+(?:for|to|about|that|from)\b|\s*:)|\b(?:use|run|apply|test)\s+(?:your\s+|the\s+|my\s+)?prompt[- ]?enhancer\b|\bprompt[- ]?enhancer\b\s*(?:on|for|:)|\bshakedown\s+(?:run|test)\b[^.\n]{0,60}\bprompt\b)/i;
const BUILD_OR_FILE_TOOLS=new Set(['draft_start','draft_start_new','draft_edit','draft_preview','draft_save','sandbox_preview','sandbox_save_draft','sandbox_write_file','sandbox_run_python','run_python','run_python_file','create_file','edit_file','save_attached_edit','create_document','process_text','preview_errors','preview_click','preview_key','preview_test_click','preview_test_key','preview_evaluate','preview_scenario','test_draft_independently']);
const PROSE_DELIVERABLE_RE=/\b(?:write|draft|create|make|prepare|outline|give\s+me)\s+(?:a\s+|an\s+|the\s+|my\s+)?(?:[a-z0-9'-]+\s+){0,4}(?:checklist|rubric|template|guide|readme|outline|email|message|letter|essay|blog\s+post|article|policy|spec(?:ification)?|sop|playbook|runbook|faq|bio|proposal|memo|notes?|summary|talking\s+points|questions?)\b/i;
const NO_FILES_REQUEST_RE=/\b(?:without\s+(?:creating|making|saving|writing|editing)\s+(?:any\s+)?files?|do\s+not\s+(?:create|save|write)\s+(?:any\s+)?files?|don't\s+(?:create|save|write)\s+(?:any\s+)?files?|no\s+files?\s+(?:needed|required|please)|in\s+chat\s+only|reply\s+in\s+chat\s+only)\b/i;
const EXPLICIT_SAVE_FILE_RE=/\b(?:save|export|write)\s+(?:(?:it|this|the\s+\w+)\s+)?(?:as|to|into)\s+(?:(?:a\s+)?(?:file|pdf|docx?|markdown|md|txt|csv|xlsx?|json|html|sandbox)\b|[\w.-]+\.(?:md|txt|html?|json|csv|pdf|docx?|xlsx?|py|js|ts|css|svg)\b)/i;
const EXPLICIT_CODE_BUILD_RE=/\b(?:build|implement|code|develop|edit|fix)\s+(?:a\s+|an\s+|the\s+)?(?:(?:attached|interactive|3d|playable|offline|standalone|html|python|web|learning)\s+){0,3}(?:game|app|application|simulator|dashboard|tool|website|program|html\s+file|script|agent|exhibit|prototype)\b/i;

function isPromptEnhancementRequest(request){
 const text=String(request||'').trim();
 if(!text)return false;
 if(SKILL_MANAGEMENT_RE.test(text)&&!/\b(?:run|use|apply|test)\s+(?:your\s+|the\s+|my\s+)?prompt[- ]?enhancer\s+(?:on|for)\b/i.test(text))return false;
 const head=text.slice(0,500);
 const tail=text.length>500?text.slice(-260):'';
 return require('./director-brief').promptOnly(text)||PROMPT_ENHANCEMENT_RE.test(head)||(Boolean(tail)&&PROMPT_ENHANCEMENT_RE.test(tail));
}
function isPureProseWritingRequest(request,actions=[]){
 const text=String(request||'').trim();
 if(!text)return false;
 if(Array.isArray(actions)&&actions.some(a=>a&&BUILD_OR_FILE_TOOLS.has(a.name)))return false;
 if(isPromptEnhancementRequest(text))return true;
 const head=text.slice(0,500);
 if(EXPLICIT_CODE_BUILD_RE.test(head)||EXPLICIT_SAVE_FILE_RE.test(head))return false;
 if(NO_FILES_REQUEST_RE.test(head))return true;
 return PROSE_DELIVERABLE_RE.test(head);
}
function needsResearchFirst(request,actions,hasAttachments=false){
 const text=String(request||'');
 if(hasAttachments||isPromptEnhancementRequest(text)||! /\b(?:research|investigate|study|read)\b[\s\S]{0,600}\b(?:then|before)\b[\s\S]{0,180}\b(?:build|create|make|implement|develop|write)\b/i.test(text))return false;
 const sourceActions=new Set(['open_site','click_link','open_collected_source','read_page','read_article','read_web_pdf']);
 return !actions.some(a=>sourceActions.has(a.name)&&((a.ok&&a.observedPage)||!a.ok));
}
function continuationReason({request,answer,actions,attempts,finishReason}){
 if(attempts>=2)return null;
 if(finishReason==='length')return 'The model response was cut short. Continue from the partial response and complete the request.';
 if(typeof answer!=='string'||!answer.trim())return 'Your previous response was empty. Continue the task with a concrete action or provide a clear, truthful answer.';
 if(isPureProseWritingRequest(request,actions)){
  const text=answer||'';
  const requiresFile=/\b(?:save\s+(?:it|this|the\s+prompt|to\s+a?\s*file)|export\s+to\s+(?:a\s+)?file)\b/i.test(String(request||'').slice(0,500))&&!/\b(?:do not|don't|without)\s+(?:save|saving|creating|files?)\b/i.test(request);
  const doneClaim=/^\s*(?:done|finished|completed)\b/i.test(text)&&!/\b(?:cannot|can't|unable|could not|not saved|not completed|not finished|needs approval)\b/i.test(text);
  const saveDeclined=(actions||[]).some(a=>!a.ok&&['sandbox_save_draft','draft_save','save_attached_edit'].includes(a.name));
  if(requiresFile&&doneClaim&&!saveDeclined&&!(actions||[]).some(a=>a.ok&&(['draft_save','save_attached_edit','create_file','edit_file','create_document','process_text','sandbox_save_draft'].includes(a.name)||(a.name==='sandbox_run_python'&&a.saved))))return 'The user requested a file, but no successful save action was recorded. Save through the review tool, or explain clearly that the file was not saved and why.';
  return null;
 }
 if(attempts===0&&/\b(?:find|research|investigate|read)\b/i.test(request)&&/\b(?:paper|article|study)\b/i.test(request)&&!actions.some(a=>a.ok&&a.source)&&unverifiedLinks(answer,[]).length&&!/\b(?:cannot|can't|could not|unable|blocked|unverified|not opened)\b/i.test(answer))return 'A paper was cited but no source page was recorded as opened. Open a relevant numbered result and inspect its abstract before presenting details as verified. If opening fails, clearly say that the paper was not opened.';
 if(attempts===0&&/\b(?:create|build|make|write|edit|fix|save)\b/i.test(request)){
  const text=answer||'';
  const saveClaim=/\b(?:i (?:have |successfully )?(?:saved|created|wrote)|(?:file|game|document|project|output) (?:is|was|has been) (?:saved|created|written))\b/i.test(text);
  const requiresFile=/\b(?:save|file)\b/i.test(request)&&!/\b(?:do not|don't|without)\s+(?:save|saving)\b/i.test(request);
  const doneClaim=/^\s*(?:done|finished|completed)\b/i.test(text)&&!/\b(?:cannot|can't|unable|could not|not saved|not completed|not finished|needs approval)\b/i.test(text);
  const saveDeclined=actions.some(a=>!a.ok&&['sandbox_save_draft','draft_save','save_attached_edit'].includes(a.name));
  if(requiresFile&&doneClaim&&!saveDeclined&&!actions.some(a=>a.ok&&(['draft_save','save_attached_edit','create_file','edit_file','create_document','process_text','sandbox_save_draft'].includes(a.name)||(a.name==='sandbox_run_python'&&a.saved))))return 'The user requested a file, but no successful save action was recorded. Save through the review tool, or explain clearly that the file was not saved and why.';

  if(saveClaim&&!actions.some(a=>a.ok&&(['draft_save','save_attached_edit','create_file','edit_file','create_document','process_text','sandbox_save_draft'].includes(a.name)||(a.name==='sandbox_run_python'&&a.saved))))return 'Your answer claims a file was saved or created, but no successful save or create action was recorded. Use the review and save tools if appropriate; otherwise report clearly that no file was saved. Never claim a file exists without a successful action.';
  const lastEdit=Math.max(-1,...actions.map((a,i)=>a.ok&&(['draft_start','draft_start_new','draft_edit','edit_file'].includes(a.name)||(a.name==='sandbox_run_python'&&a.saved))?i:-1));
  if(/\b(?:no|without|zero)\s+(?:runtime |console )?(?:errors|console errors)\b/i.test(text)&&!actions.some((a,i)=>i>lastEdit&&a.ok&&(a.name==='preview_errors'||((a.name==='draft_preview'||a.name==='sandbox_preview')&&a.consoleChecked===true))))return 'Your answer claims there were no runtime or console errors, but the console was not checked after the last edit. Inspect the current preview console if possible, or qualify the claim. Startup checks alone do not prove the entire run was error-free.';
  const testClaim=/\bi (?:have |successfully )?(?:tested|played|ran|verified)\b/i.test(text);
  if(testClaim&&!actions.some((a,i)=>i>lastEdit&&a.ok&&['preview_key','preview_test_click','preview_test_key','preview_click','preview_evaluate','click_control','run_python','run_python_file','sandbox_run_python','test_draft_independently'].includes(a.name)))return 'Your answer claims you tested or ran the project, but no relevant test action was recorded after the latest edit. Test the current version if possible or correct the report; distinguish previewing from interacting and verifying results.';
 }

 if(attempts===0&&/\b(?:buy|shop|shopping|product|blower|purchase)\b/i.test(request)&&actions.some(a=>a.ok&&['search_site','search_web'].includes(a.name))&&!actions.some(a=>a.ok&&a.source&&['click_link','open_collected_source','read_page','read_article'].includes(a.name))&&!/\b(?:cannot|can't|unable to|blocked|not available)\b/i.test(answer||''))return 'You have only inspected search results. If a relevant product page is accessible, open at least one product page and check the price and included items before recommending it; include the actual product link. If you cannot, say the details are unverified. Do not invent product details.';
 if(attempts===0&&/\b(?:research|investigate|search|find)\b/i.test(request)&&actions.some(a=>a.ok&&['search_web','search_site'].includes(a.name))&&/\b(?:arxiv|wikipedia|the (?:site|database|archive))\b[^.\n]{0,100}\b(?:has|contains|hosts|includes)\s+no\s+(?:papers?|articles?|sources?|results?)\b/i.test(answer||''))return 'Searches do not establish that a whole site or archive contains no relevant work. Try relevant alternative terms within the allowed sites if useful, and phrase any absence as what you did not find rather than a definitive claim about the entire archive.';
 if(attempts===0&&/\b(?:research|investigate|in.depth)\b/i.test(request)&&actions.some(a=>a.ok&&['search_web','search_site','research_team'].includes(a.name))&&!/\b(?:cannot|can't|could not|unable to|blocked|only (?:one|a single) source|insufficient (?:sources|evidence)|limited evidence)\b/i.test(answer||'')){
  const sources=new Set(actions.filter(a=>a.ok&&a.source).map(a=>a.source));
  if(sources.size<2)return 'For this research, fewer than two distinct source pages were recorded. If possible, inspect another relevant original source within the user’s approved sites and compare evidence or disagreements. If unavailable, explicitly say the research is limited. Do not request excluded sites or invent sources.';
 }
 if(attempts===0&&/\b(?:learn(?:ing|s)?|train(?:ing|ed)?|adaptive)\b/i.test(request)&&/\b(?:build|create|make|develop|implement)\b/i.test(request)&&/\b(?:learns|trained|intelligen(?:ce|t)|improves|learning)\b/i.test(answer||'')&&!/\b(?:not (?:yet )?(?:tested|verified|measured)|unverified|could not (?:test|verify)|not evidence)\b/i.test(answer||'')&&!actions.some(a=>a.ok&&['preview_test_click','preview_test_key','preview_evaluate','run_python','run_python_file','sandbox_run_python','test_draft_independently'].includes(a.name)))return 'The result claims adaptive or learning behavior, but no relevant behavioral observation was recorded. If possible, compare before and after training on held-out cases and report the metric and trials; otherwise clearly state that learning was not verified. A visualization alone is not evidence.';
 if(!actionRequest.test(request)||!proposedWork.test(answer||''))return null;
 if(/\b(?:cannot|can't|unable to|need you to|please (?:attach|provide|choose|select)|which (?:file|folder|option)|user (?:declined|rejected))\b/i.test(answer))return null;
 const editing=/\b(?:create|build|make|write|edit|fix|improve|save|update)\b/i.test(request);
 const meaningful=new Set(editing?['create_file','edit_file','save_attached_edit','draft_save','create_document','process_text','sandbox_save_draft','sandbox_run_python']:['search_web','search_site','read_page','read_article','read_attached_file','read_file','preview_attached_edit','preview_project','run_python','run_python_file','sandbox_run_python','test_draft_independently','open_site','click_link','read_web_pdf']);
 if(actions.some(a=>a.ok&&meaningful.has(a.name)))return null;
 return 'Your response describes future work, but the recorded actions do not show it was performed. Continue using the available tools. If a write needs approval, invoke the actual review tool; if genuinely blocked, explain the specific blocker. Do not claim an action happened without its result.';
}
function repeatedCycle(actions){for(const width of [2,3]){if(actions.length<width*3)continue;const tail=actions.slice(-width*3),first=tail.slice(0,width).join('\n');if(first===tail.slice(width,width*2).join('\n')&&first===tail.slice(width*2).join('\n'))return true;}return false;}
function completionAddendum({request,answer,actions,sources}){
 const text=String(answer||''),parts=[];
 const liveSaved=new Map();
 for(const a of (actions||[])){
  if(!a||!a.ok)continue;
  if(a.name==='sandbox_save_draft'&&typeof a.savedName==='string'&&a.savedName.trim()){
   const clean=a.savedName.trim();if(/^(?:undefined|null)$/i.test(clean))continue;
   liveSaved.set(clean.toLowerCase(),clean);
  }else if(a.name==='sandbox_delete'&&typeof a.deletedName==='string'&&a.deletedName.trim()){
   liveSaved.delete(a.deletedName.trim().toLowerCase());
  }
 }
 const saved=[...liveSaved.values()].filter(name=>!text.toLowerCase().includes(name.toLowerCase()));
 if(saved.length)parts.push('Saved in this chat’s sandbox: '+saved.join(', ')+'. Open Sources & files to view or export.');
 if(/\b(?:research|investigate|study|read|source|paper)\b/i.test(String(request||''))){const opened=(sources||[]).filter(s=>s&&typeof s.url==='string'&&!text.includes(s.url)).slice(-4);if(opened.length)parts.push('Sources opened during this task:\n'+opened.map(s=>'- '+s.url).join('\n'));}
 return parts.join('\n\n');
}
function finalVerificationWarnings({request,answer,actions}){
 const text=String(answer||'');
 const warnings=[];
 if(isPureProseWritingRequest(request,actions))return warnings;
 if(!/\b(?:create|build|make|write|edit|fix|save|test|improve)\b/i.test(request))return warnings;
 const saveClaim=/\b(?:i (?:have |successfully )?(?:saved|created|wrote)|(?:file|game|document|project|output) (?:is|was|has been) (?:saved|created|written))\b/i.test(text);
 const saved=actions.some(a=>a.ok&&(['draft_save','save_attached_edit','create_file','edit_file','create_document','process_text','sandbox_save_draft'].includes(a.name)||(a.name==='sandbox_run_python'&&a.saved)));
 if(saveClaim&&!saved)warnings.push('A save or file creation was claimed, but this task has no recorded successful save or creation. Check the actual files before relying on that claim.');
 const lastEdit=Math.max(-1,...actions.map((a,i)=>a.ok&&(['draft_start','draft_start_new','draft_edit','edit_file'].includes(a.name)||(a.name==='sandbox_run_python'&&a.saved))?i:-1));
 if(/\bi (?:have |successfully )?(?:tested|played|ran|verified)\b/i.test(text)&&!actions.some((a,i)=>i>lastEdit&&a.ok&&['preview_key','preview_test_click','preview_test_key','preview_click','preview_evaluate','click_control','run_python','run_python_file','sandbox_run_python','test_draft_independently'].includes(a.name)))warnings.push('Testing was claimed, but no successful test action was recorded after the latest edit. The finished version has not been verified by the harness.');
 const lastInteraction=Math.max(lastEdit,...actions.map((a,i)=>a.ok&&['preview_key','preview_test_click','preview_test_key','preview_click','visual_pointer','preview_scenario','preview_evaluate'].includes(a.name)?i:-1));
 if(/\b(?:no|without|zero)\s+(?:runtime |console )?(?:errors|console errors)\b/i.test(text)&&!actions.some((a,i)=>i>lastInteraction&&a.ok&&(a.name==='preview_errors'||((a.name==='draft_preview'||a.name==='sandbox_preview')&&a.consoleChecked===true))))warnings.push('A clean console was claimed, but the console was not checked after the latest test or edit.');
 if(actions.some(a=>a.ok&&a.name==='preview_scenario')&&/\b(?:test(?:ed|ing)?|verif(?:ied|y)|check(?:ed|s)?|play(?:ed)?)\b/i.test(text)&&!/\b(?:simulat(?:ed|ion)|controlled scenario|artificial(?:ly)?|programmatic(?:ally)?)\b/i.test(text))warnings.push('Some checks used controlled simulation, which changes or advances preview state; they do not establish that the same behavior was exercised through normal controls.');
 return warnings;
}
module.exports={continuationReason,repeatedCycle,finalVerificationWarnings,needsResearchFirst,completionAddendum,isPromptEnhancementRequest,isPureProseWritingRequest};
