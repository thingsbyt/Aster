// Deterministic, bounded coaching; page and tool data never grant authority.
class ProgressCoach {
  constructor(){this.searches=0;this.recoveries=0;this.searchPaused=false;this.draftEdits=0;this.previewNudged=false;this.queryNudged=false;this.archiveMisses=0;this.evidenceCount=0;this.buildNudged=false;this.previewSteps=0;this.completionNudged=false;}
  reset(){this.searches=0;this.recoveries=0;this.searchPaused=false;this.draftEdits=0;this.previewNudged=false;this.queryNudged=false;this.archiveMisses=0;this.evidenceCount=0;this.buildNudged=false;this.previewSteps=0;this.completionNudged=false;}
  testedDraftForSave(request,name,result,chat){
    if(!['preview_test_click','preview_test_key'].includes(name) || !chat?.draft)return null;
    if(!/\bsave\b/i.test(request) || /\b(?:never|skip|avoid|without|until|not)\b|n['’]t\b/i.test(request))return null;
    let receipt;
    try {receipt=JSON.parse(result);} catch {return null;}
    if(receipt.comparison!=='changed')return null;
    const {name:filename,version}=chat.draft;
    const key=JSON.stringify([filename,version]);
    if(this.offeredDraft===key)return null;
    const edited=chat.task?.actions?.findLastIndex(a=>a.ok&&['draft_edit','draft_start_new','draft_start'].includes(a.name))??-1;
    if(edited<0 || chat.task.actions.slice(edited+1).some(a=>a.name==='sandbox_save_draft'))return null;
    this.offeredDraft=key;
    return {filename,version};
  }
  previewProgress(name,ok,inPreview){if(ok&&['draft_edit','draft_start_new','sandbox_save_draft'].includes(name)){this.previewSteps=0;this.completionNudged=false;return null;}if(!ok||!inPreview||!['preview_evaluate','preview_key','preview_click','preview_test_click','preview_test_key','preview_scenario','preview_errors','view_page'].includes(name)||this.completionNudged)return null;if(++this.previewSteps<6)return null;this.completionNudged=true;return 'Review the original requirements against the checks already performed. If the current draft is ready, request the normal save approval and report results and remaining gaps. If an important issue remains, fix or test it; do not claim an unverified control worked or skip required research.';}
  archiveResult(name,result){if(name!=='search_archived_history'){this.archiveMisses=0;return null;}try{const data=JSON.parse(String(result));if(!Array.isArray(data.results))return null;if(data.results.length){this.archiveMisses=0;return null;}if(++this.archiveMisses===3)return 'Several archive searches returned no matches. The archive contains only compacted entries, not all recent results. Use observations already in the conversation; if the exact information is unavailable, say so. Choose a different useful action or answer instead of trying more keyword variants.';}catch{}return null;}
  evidenceResult(name,result,request){if(name!=='record_evidence'||this.buildNudged)return null;try{const evidence=JSON.parse(String(result));if(!evidence.excerpt||!evidence.url||require('./source-classification').evidenceIsSearchResult(evidence))return null;if(++this.evidenceCount<2||!/\b(?:build|create|make|implement|develop|write)\b/i.test(request)||!/\b(?:research|investigate|study|source|paper|scientific|science)\b/i.test(request))return null;this.buildNudged=true;return 'You have saved multiple excerpts from an opened source. Check whether the available evidence is sufficient for a first implementation; if it is, build and test rather than gathering more redundant excerpts. If the user needs deeper research, multiple sources or full papers, continue the necessary research. Clearly label inaccessible sources and unverified claims.';}catch{return null;}}
  pauseSearch(name,hasLinks){if((name==='search_site'||name==='search_web')&&this.searches>=2&&hasLinks&&!this.searchPaused){this.searchPaused=true;return true;}return false;}
  queryHint(query){if(this.queryNudged||typeof query!=='string'||query.trim().split(/\s+/).length<12)return null;this.queryNudged=true;return 'That search used many terms. If the results are poor, try a shorter natural query focused on one question, preserving the user’s constraints for later filtering. Keep exact phrases and technical terms when useful. Inspect promising results before searching repeatedly.';}
  observe(name,ok){
    if(!ok)return null;
    if(name==='draft_preview'){this.draftEdits=0;this.previewNudged=false;}
    if(name==='draft_edit'&&!this.previewNudged&&++this.draftEdits>=3){this.previewNudged=true;return 'Several draft edits have accumulated without a preview. For interactive HTML, open the current draft now, check startup errors and exercise the simplest relevant control before adding more features. If the draft is not HTML or is not ready to run, continue the necessary work.';}
    if(name==='search_web'||name==='search_site'){
      this.searches++;
      if(this.searches>=2&&this.searches%2===0)return 'You have searched several times without inspecting a result. Review the current numbered links and open the most relevant source or product page. If there is no usable link, change strategy or explain the concrete blocker. Do not invent details.';
    } else if(['click_link','open_collected_source','read_web_pdf'].includes(name)){this.searches=0;this.searchPaused=false;}
    return null;
  }
  recover(){
    if(this.recoveries++>=2)return null;
    this.searches=0;this.searchPaused=false;
    return 'The last actions repeated or failed. Stop that approach. Inspect the latest tool error and current state, choose a different concrete action, and continue the original request. If no permitted action can help, report the specific blocker and completed work. Never bypass site or file permissions.';
  }
}
module.exports={ProgressCoach};
