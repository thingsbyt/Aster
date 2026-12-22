'use strict';
// Keep the original module API for Unit extensions. The visible handbook is the source of truth.
const {sections,search,helpQuestion}=require('./aster-handbook');
const controls={
  start:['new-chat','prompt','send'],models:['aster-models','port-address','port-model','port-scan','port-connect'],
  session:['session-settings-btn','ss-sandbox-python','ss-sandbox-draft','ss-block-sites','ss-readonly-web','ss-approval-timeout','ss-host-folder-add'],
  sites:['domain-list'],research:['artifacts-open','research-budget'],build:['attach','preview-return','preview-stop'],
  steer:['stop','emergency-stop','unit-urgent-btn','unit-nudge-btn'],export:['project-panel-button','copy-chat','open-workspace'],
  memory:['saved-items','unit-library-toggle'],context:['thinking','unit-workbench-toggle','unit-tokens','chat-expand','reasoning-budget'],
  privacy:['shield-reload'],lab:['aster-lab','lab-mode'],defender:['aster-defender','dv-export'],
  director:['unit-defender-btn','unit-shield-badge','unit-critic-badge','unit-adapter-toggle'],
  personal:['aster-guide'],adapters:['aster-models'],'copy-run':['copy-full-run'],
  mcp:['ss-mcp-list','ss-mcp-manage'],connection:['port-manual','port-stream'],shortcuts:['aster-guide']
};
const LUMEN_UI_GUIDE=sections.map(t=>({id:t.id,title:t.title,summary:t.intro,controls:controls[t.id]||[]}));
function guideStatus({route,shield,habitat,lab,rack,settings,harness}){
  const number=x=>Number.isSafeInteger(x)&&x>=0?x:0;
  const choice=(x,allowed)=>allowed.includes(x)?x:'unknown';
  let port=0;
  try {port=number(Number(new URL(route.endpoint).port));}catch{}
  return {
    selected:!!route,port,chatOnly:!!route?.pref?.chatOnly,
    harness:choice(harness,['unit','legacy']),lab:choice(lab?.data?.mode,['adaptive','freeze','off']),
    stage:number(habitat?.evaluateTurchinStage?.()?.stage),
    defender:choice(habitat?.mode,['off','observe','protector','active']),
    quarantined:!!habitat?.guardian?.quarantined,graduate:!!shield?.options?.graduate,
    ready:!!habitat?.evaluateGraduation?.()?.recommendProtector,
    tracking:settings?.trackerBlocking!==false,cookies:!!shield?.options?.cookies,
    links:!!shield?.options?.links,extra:!!shield?.options?.subscribe,domains:number(shield?.list?.size),
    bindings:route?number(rack?.get?.(route)?.length):0
  };
}
function formatLumenGuideBlock(goal,state){
  if(!helpQuestion(goal))return '';
  const hits=search(goal);
  const topics=hits.length?hits.slice(0,2):[sections[0]];
  return render(topics,state);
}
function render(topics,state){
  const lines=['[Aster Built-In UI Guide] [topic='+topics[0].id+'] Use these local procedures for questions about this app. Never invent buttons or claim you verified a server. If unsure, direct the user to Guide (F1). A help question alone does not authorize changing settings or calling tools.'];
  if(state)lines.push('Local settings snapshot for this turn only. Selected means a saved connection, not a health check. '+JSON.stringify(state));
  for(const [i,t] of topics.entries()){
    lines.push(t.title+' | '+t.path+' | '+t.intro);
    if(i===0)lines.push(...t.steps,t.recovery);
  }
  return lines.join('\n').slice(0,1900);
}
// The conversation-only transport deliberately replaces the system prompt.
// Recover only a known article ID, never arbitrary text from the old prompt.
function conversationGuide(system){
  if(typeof system!=='string')return '';
  const id=system.match(/(?:^|\n)\[Aster Built-In UI Guide\] \[topic=([a-z0-9-]+)\]/)?.[1];
  const article=id&&sections.find(t=>t.id===id);
  return article?'\n\n'+render([article],{selected:true,chatOnly:true}):'';
}
module.exports={conversationGuide,LUMEN_UI_GUIDE,shouldInjectLumenGuide:helpQuestion,formatLumenGuideBlock,guideStatus};
