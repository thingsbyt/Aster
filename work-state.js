'use strict';
const {summarizeVersionHistory}=require('./version-history');
const {inlineVendorAssets}=require('./preview');
function matchesDraftCopy(fileDataB64,draftBytes,inlinedBytes){
  const buf=Buffer.from(fileDataB64,'base64');
  return buf.equals(draftBytes)||(inlinedBytes!==null&&buf.equals(inlinedBytes));
}
function interruptedTask(chat,isRunning=false){
  const task=chat.task;
  const current=task && (['failed','stopped'].includes(task.status) || (task.status==='running' && !isRunning));
  const previous=current?task:chat.lastInterrupted;
  if(!previous)return null;
  const actions=previous.actions||[];
  return {goal:previous.goal,started:previous.started,status:previous.status==='running'?'interrupted':previous.status,
    lastDirection:previous.directions?.at(-1)||null,
    lastAction:actions.at(-1)||null,
    remainingPlan:(previous.plan||[]).filter(step=>step.status!=='done').map(step=>step.title)};
}
function inspectWork(chat) {
  const files=chat.sandboxFiles||[];
  const draft=chat.draft;
  const checks=chat.previewObservations||[];
  const allDrafts=[];
  const summarizeDraft=(d,active)=>{
    if(!d)return;
    const key=d.name.toLowerCase();
    const bytes=Buffer.from(d.text);
    const isHtml=/\.html?$/i.test(d.name)||/^(?:\s|<!--[^]*?-->)*(?:<!doctype\s+html|<html(?:\s|>))/i.test(d.text);
    const inlinedBytes=(isHtml&&/\/_vendor\/three\.min\.js\b/i.test(d.text))?Buffer.from(inlineVendorAssets(d.text),'utf8'):null;
    const matchingCopies=files.filter(x=>matchesDraftCopy(x.data,bytes,inlinedBytes)).map(x=>x.name);
    const observations=checks.filter(x=>x.version===d.version&&(x.draftName?x.draftName.toLowerCase()===key:active));
    allDrafts.push({name:d.name,version:d.version,bytes:bytes.length,active,isHtml,matchingCopies,observationsCount:observations.length});
  };
  if(draft)summarizeDraft(draft,true);
  for(const key of Object.keys(chat.drafts||{}).sort())summarizeDraft(chat.drafts[key],false);
  const report={sourcesOpened:new Set((chat.artifacts||[]).filter(x=>x.kind==='source').map(x=>x.value)).size,
    recordedExcerpts:(chat.evidence||[]).length,files:files.map(x=>x.name),draft:null,drafts:allDrafts};
  if(!draft)return report;
  const draftKey=draft.name.toLowerCase();
  const bytes=Buffer.from(draft.text);
  report.chatId=chat.id;
  const checkpoint=chat.testedCheckpoint;
  if(checkpoint)report.testedCheckpoint={name:checkpoint.name,version:checkpoint.version,check:checkpoint.check,bytes:Buffer.byteLength(checkpoint.text)};
  const draftChecks=checks.filter(x=>x.draftName?x.draftName.toLowerCase()===draftKey:true);
  const draftAlts=(chat.alternatives||[]).filter(x=>x.draftName?x.draftName.toLowerCase()===draftKey:true);
  report.alternatives=draftAlts.map(({id,label,revision,text,checks:c})=>({id,label,revision,bytes:Buffer.byteLength(text),checks:c.length,current:text===draft.text}));
  const activeInlinedBytes=((/\.html?$/i.test(draft.name)||/^(?:\s|<!--[^]*?-->)*(?:<!doctype\s+html|<html(?:\s|>))/i.test(draft.text))&&/\/_vendor\/three\.min\.js\b/i.test(draft.text))?Buffer.from(inlineVendorAssets(draft.text),'utf8'):null;
  report.draft={previousChecks:draft.previousChecks||[],name:draft.name,version:draft.version,bytes:bytes.length,
    matchingCopies:files.filter(x=>matchesDraftCopy(x.data,bytes,activeInlinedBytes)).map(x=>x.name),
    observations:draftChecks.filter(x=>x.version===draft.version),
    earlierObservations:draftChecks.filter(x=>x.version!==draft.version).length};
  const vh=summarizeVersionHistory(chat.verifiedVersions||[],draft.name,draft.version);
  if(vh.count>0){
    report.versionHistory={
      count:vh.count,
      bestVerifiedVersion:vh.bestVerifiedVersion,
      latestWorkingVersion:vh.latestWorkingVersion,
      latestWorkingMatchesBest:vh.latestWorkingMatchesBest,
      regression:vh.regression,
      measurableProgress:vh.measurableProgress
    };
  }
  return report;
}
function shouldRecoverPreview(chat,request){
  const draft=chat.draft;
  if(!draft || !/\.html?$/i.test(draft.name) || !/\b(?:test|preview|exercise|playtest)\b/i.test(request))return false;
  if(/\b(?:never|skip|avoid|without|before|until|not)\b|n['’]t\b/i.test(request))return false;
  const actions=chat.task?.actions||[];
  const last=actions.at(-1);
  return last?.name==='draft_read' && last.ok &&
    actions.some(action=>action.ok&&['draft_start_new','draft_edit'].includes(action.name)) &&
    !(chat.previewObservations||[]).some(check=>check.version===draft.version);
}
module.exports={inspectWork,interruptedTask,shouldRecoverPreview};
