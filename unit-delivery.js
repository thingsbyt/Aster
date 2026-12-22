'use strict';
// Only explicit user requests and observed edits establish file intent. A preview, a
// file-shaped word from a web page, or the model's claim can never create a receipt.
function asksForFile(input,directions=[]){
 const parts=[input,...directions].filter(x=>typeof x==='string').map(x=>x.replace(/’/g,"'").toLowerCase());
 if(parts.some(x=>/\b(?:no|not|never|without|skip|avoid|don't|instead of|before|wait|hold off)\b.{0,65}\b(?:sav(?:e|ing)|writ(?:e|ing)|creat(?:e|ing)|exports?|files?|deliver)/i.test(x)||/\b(?:draft|preview|code|chat|example|explanation)\s+only\b|\b(?:only|just)\s+(?:a |the |an? )?(?:draft|preview|explanation)\b|\b(?:in (?:the )?chat|how (?:to|do i|can i)|show me first)\b/i.test(x)))return false;
 return parts.some(x=>/\b(?:create|make|build|write|generate|produce|save|deliver|export)\b.{0,240}\b(?:files?\b|[\w-]+\.[a-z][\w]{0,7}\b)/is.test(x));
}
async function deliverFile({input,directions,actions,readDraft,review,current=()=>true}){
 if(!asksForFile(input,directions)||!actions.some(a=>a.ok&&a.draftChanged))return null;
 const draft=await readDraft();if(!draft||typeof draft.name!=='string'||!Number.isSafeInteger(draft.version)||draft.version<0)return null;
 if(draft.matchingCopies?.includes(draft.name))return {ok:true,attempted:false,name:draft.name,version:draft.version};
 if(actions.some(a=>a.name==='sandbox_save_draft'&&!a.ok))return {ok:false,attempted:false,note:'The file was not saved. No further save was requested.'};
 if(!current())return null;
 try{
  const receipt=String(await review({path:draft.name,version:draft.version}));
  if(!receipt.startsWith('Saved sandbox file:'))return {ok:false,attempted:true,note:'The working draft remains in this chat; the file was not saved.'};
  const saved=await readDraft();
  if(saved?.version!==draft.version||saved.name!==draft.name||!saved.matchingCopies?.includes(draft.name))return {ok:false,attempted:true,note:'The saved bytes could not be verified against the current draft.'};
  return {ok:true,attempted:true,name:draft.name,version:draft.version};
 }catch(e){return {ok:false,attempted:true,note:'Save review did not complete: '+String(e.message||e).slice(0,240)};}
}
module.exports={asksForFile,deliverFile};
