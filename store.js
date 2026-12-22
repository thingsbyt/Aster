const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {localEndpoint,DEFAULT_LOCAL_ENDPOINT}=require('./policy');
const {BUDGETS}=require('./reasoning-settings');
const {DEFAULT_APPROVAL_TIMEOUT_SEC,normalizeApprovalTimeoutSec,isValidApprovalTimeoutSec}=require('./approval-timer');
const {normalizeSitePermission,normalizeSiteMode}=require('./site-permissions');
const {emptyTokenUsage,normalizeTokenUsage,addTokenUsage}=require('./unit-meter');
const {normalizeSkillLineage,recordSkillFitnessOutcome,containsSecretLike}=require('./unit-specialists');
const WORKING_STYLE_ENUMS=Object.freeze({
  brevity:['concise','balanced','detailed'],
  candor:['supportive','balanced','candid'],
  clarify:['ask_early','only_when_costly','assume_and_note'],
  rigor:['fast_first','balanced','verify_everything']
});
const DEFAULT_WORKING_STYLE=Object.freeze({
  brevity:'balanced',
  candor:'balanced',
  clarify:'only_when_costly',
  rigor:'balanced',
  guardrails:Object.freeze({
    endSummary:false,
    noEmDashes:false,
    listCaveats:false
  })
});
function normalizeWorkingStyle(raw){
  const src=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
  const g=src.guardrails&&typeof src.guardrails==='object'&&!Array.isArray(src.guardrails)?src.guardrails:{};
  return {
    brevity:WORKING_STYLE_ENUMS.brevity.includes(src.brevity)?src.brevity:DEFAULT_WORKING_STYLE.brevity,
    candor:WORKING_STYLE_ENUMS.candor.includes(src.candor)?src.candor:DEFAULT_WORKING_STYLE.candor,
    clarify:WORKING_STYLE_ENUMS.clarify.includes(src.clarify)?src.clarify:DEFAULT_WORKING_STYLE.clarify,
    rigor:WORKING_STYLE_ENUMS.rigor.includes(src.rigor)?src.rigor:DEFAULT_WORKING_STYLE.rigor,
    guardrails:{
      endSummary:g.endSummary===true,
      noEmDashes:g.noEmDashes===true,
      listCaveats:g.listCaveats===true
    }
  };
}
function isDefaultWorkingStyle(raw){
  const s=normalizeWorkingStyle(raw);
  return s.brevity===DEFAULT_WORKING_STYLE.brevity
    && s.candor===DEFAULT_WORKING_STYLE.candor
    && s.clarify===DEFAULT_WORKING_STYLE.clarify
    && s.rigor===DEFAULT_WORKING_STYLE.rigor
    && !s.guardrails.endSummary
    && !s.guardrails.noEmDashes
    && !s.guardrails.listCaveats;
}
function formatWorkingStyleBlock(raw){
  const s=normalizeWorkingStyle(raw);
  if(isDefaultWorkingStyle(s))return '';
  const parts=[];
  if(s.brevity==='concise')parts.push('Output length: concise replies (do not skip tool verification or required facts).');
  else if(s.brevity==='detailed')parts.push('Output length: detailed, thorough explanations.');
  if(s.candor==='candid')parts.push('Tone: candid strategic advisor; surface risks and push back plainly when warranted.');
  else if(s.candor==='supportive')parts.push('Tone: warm, encouraging, collaborative.');
  if(s.clarify==='ask_early')parts.push('Clarifications: ask early when requirements are ambiguous.');
  else if(s.clarify==='assume_and_note')parts.push('Clarifications: make reasonable assumptions, state them briefly, and keep moving.');
  if(s.rigor==='fast_first')parts.push('Verification rigor: deliver a quick verified first pass before deeper polish.');
  else if(s.rigor==='verify_everything')parts.push('Verification rigor: verify every key number, source, and artifact claim directly.');
  const rules=[];
  if(s.guardrails.endSummary)rules.push('end with a short summary');
  if(s.guardrails.noEmDashes)rules.push('avoid em dashes');
  if(s.guardrails.listCaveats)rules.push('state caveats explicitly');
  if(rules.length)parts.push(`Guardrails: ${rules.join('; ')}.`);
  return parts.join(' ');
}
const defaults = [
  {
    id: 'builtin-research',
    name: 'Deep research and structured web collection',
    description: 'Investigate questions or collect repeated web listings across sites with verified evidence and coverage notes.',
    instructions: 'Identify the exact question, row fields, location, date, and constraints; keep a project checkpoint via evidence(action="update_project"). For multiple approved sites, start with parallel browse(action="search_web", queries=[...]) and read top sources concurrently with browse(action="read_sources_together", urls=[...]). Open primary sources, government records, or full papers (browse(action="read_web_pdf") or read_page), not just snippets or abstracts. Clip key verbatim passages with evidence(action="record", start_text, end_text, note) or contains/excerpt. Track pagination or coverage, keep a direct source URL per row or claim, distinguish missing data from negative results, and separate verified findings from inference.',
    builtin: true
  },
  {
    id: 'builtin-paper-reading',
    name: 'Read and evaluate a scientific paper',
    description: 'Read full papers in sections, assess methods and limitations, and connect evidence to a project.',
    instructions: 'Start with the abstract to select relevant work, not as a substitute for the paper. Open the full PDF with browse(action="read_web_pdf") or accessible HTML with browse(action="read_page"), then paginate with offset until every required section is read. Track the paper title, source URL, sections read, and remaining offsets. Identify the research question, methods, assumptions, results, limitations, and whether claims are theoretical, simulated, or experimentally verified. Clip exact supporting excerpts via evidence(action="record", source="document"|"page"). Distinguish author claims from independent validation, never claim you read the whole paper from one chunk, and disclose any inaccessible section plainly.',
    builtin: true
  },
  {
    id: 'builtin-trip-planning',
    name: 'Travel and event planning',
    description: 'Compare realistic trips and events while verifying dates, venues, and full-party bookable prices.',
    instructions: 'Identify destination, purpose, travel party, departure airport, dates, trip length, budget, and seating or travel preferences. Group material missing details (such as trip length, budget, or whether child/infant fares apply) into one concise ask_user question instead of guessing. First inspect the official event page to confirm the exact year, dates, and venue before searching flights; never treat an old memory or homepage as proof. Clip confirmed date passages via evidence(action="record"). Check airline fares and event tickets for the complete party and compatible dates on actual results pages, including taxes and fees. Distinguish estimates from bookable offers, state when inventory is unavailable, and present tradeoffs without booking.',
    builtin: true
  },
  {
    id: 'builtin-learning',
    name: 'Learning systems and experiments',
    description: 'Build transparent learning demos and test honestly whether learning improves held-out outcomes.',
    instructions: 'Identify the research ideas used and cite actual sources; separate interpretations from established claims. Specify the environment, observations, actions, feedback, learning rule, memory, and what adapts. Build a clean working baseline before extensions. Compare untrained vs trained agents on held-out tasks using identical metrics, seeds, trials, and controls, and expose results transparently in the UI or report. Verify via sandbox(action="run_python") or verify_preview that tool actions genuinely change environment state and that learned state can be reset. Never hardcode rules, lookahead cheats, or infer intelligence from a visual animation alone.',
    builtin: true
  },
  {
    id: 'builtin-clear-writing',
    name: 'Clear natural writing',
    description: 'Draft specific, readable prose in the requested voice without filler or invented facts.',
    instructions: 'Follow the user\u2019s requested tone and working style preferences. Lead with the main point, ground claims in concrete verified details, and choose paragraphs or lists to fit the material. Vary sentence length and cut filler, repetition, and generic slogans. Never invent facts, numbers, or quotes. Present drafts for user review and respect communication permissions.',
    builtin: true
  },
  {
    id: 'builtin-ui',
    name: 'Website and interface review',
    description: 'Review interface usability, visual layout, structure, and accessibility.',
    instructions: 'Inspect the visible page with browse(action="view_page") and run browse(action="audit_page") for accessibility and structure heuristics (also inspect any user-provided screenshots). Identify concrete visual, layout, contrast, or navigation issues, explain their user impact, and propose targeted fixes. State plainly that automated heuristics are incomplete and note any interactive states, viewports, or devices not tested.',
    builtin: true
  },
  {
    id: 'builtin-skill',
    name: 'Create a skill',
    description: 'Draft, dry-run, and propose a reusable text-only workflow skill for user approval.',
    instructions: 'Draft concise, task-specific workflow instructions using current Unit kernel tool names. Run a no-tools dry run first with memory_skill(action="test_skill", instructions=..., example=...), inspect the simulated output and gaps, then submit for user approval via memory_skill(action="propose_skill", name=..., description=..., instructions=...). A dry run is not an independent evaluation, and skills never grant permissions or execute code.',
    builtin: true
  }
];
class Store {
  constructor(folder,codec=null){this.codec=codec;this.folder=folder;this.file=path.join(folder,'fieldwork-memory.json');this.data={memories:[],skills:structuredClone(defaults),domains:[],autoActionDomains:[],sitePermissions:{},tokenUsage:{...emptyTokenUsage(),runs:0,updatedAt:null},settings:{thinking:'auto',progressSeconds:60,reasoningBudget:8192,researchBudget:'auto',researchExtension:'auto',outputTokens:8192,preferences:'',workingStyle:normalizeWorkingStyle(null),endpoint:DEFAULT_LOCAL_ENDPOINT,trackerBlocking:true,privacySignals:true,autoMemory:true,harnessMode:'unit',approvalTimeoutSec:DEFAULT_APPROVAL_TIMEOUT_SEC,theme:'dark'}};this.saveQueue=Promise.resolve();}
  _syncAutoActions(){
    const perms=this.data.sitePermissions||{};
    const nextPerms={};
    const auto=[];
    for(const domain of this.data.domains){
      const p=normalizeSitePermission(perms[domain],(this.data.autoActionDomains||[]).includes(domain));
      nextPerms[domain]=p;
      if(p.mode==='interactive')auto.push(domain);
    }
    this.data.sitePermissions=nextPerms;
    this.data.autoActionDomains=auto;
  }
  async load(){await fs.mkdir(this.folder,{recursive:true});try{const d=(this.codec?this.codec.decode:JSON.parse)(await fs.readFile(this.file,'utf8'));const domains=Array.isArray(d.domains)?[...new Set(d.domains)].sort():[];const legacyAuto=Array.isArray(d.autoActionDomains)?d.autoActionDomains.filter(x=>domains.includes(x)):[];const rawPerms=d.sitePermissions&&typeof d.sitePermissions==='object'?d.sitePermissions:{};const sitePermissions={};const autoActionDomains=[];for(const domain of domains){const p=normalizeSitePermission(rawPerms[domain],legacyAuto.includes(domain));sitePermissions[domain]=p;if(p.mode==='interactive')autoActionDomains.push(domain);}const thinking=d.settings?.reasoningBudget===undefined?'auto':(['auto','none','low','medium','high','xhigh'].includes(d.settings?.thinking)?d.settings.thinking:'auto');const outputTokens=[4096,8192,16384,32768].includes(d.settings?.outputTokens)?d.settings.outputTokens:8192;const preferences=typeof d.settings?.preferences==='string'?d.settings.preferences.slice(0,4000):'';const workingStyle=normalizeWorkingStyle(d.settings?.workingStyle);let endpoint=DEFAULT_LOCAL_ENDPOINT;try{if(d.settings?.endpoint)endpoint=localEndpoint(d.settings.endpoint);}catch{}const reasoningBudget=BUDGETS.has(d.settings?.reasoningBudget)?d.settings.reasoningBudget:8192;const harnessMode=['legacy','unit'].includes(d.settings?.harnessMode)?d.settings.harnessMode:'unit';const approvalTimeoutSec=normalizeApprovalTimeoutSec(d.settings?.approvalTimeoutSec);const theme=['dark','light'].includes(d.settings?.theme)?d.settings.theme:'dark';const rawTok=d.tokenUsage&&typeof d.tokenUsage==='object'?d.tokenUsage:{};const tokenUsage={...normalizeTokenUsage(rawTok),runs:Math.max(0,Math.round(Number(rawTok.runs)||0)),updatedAt:typeof rawTok.updatedAt==='string'?rawTok.updatedAt:null};this.data={memories:Array.isArray(d.memories)?d.memories:[],skills:[...defaults,...(Array.isArray(d.skills)?d.skills.filter(x=>!x.builtin).map(x=>({...x,...(x.lineage?{lineage:normalizeSkillLineage(x.lineage)}:{})})):[])],domains,autoActionDomains,sitePermissions,tokenUsage,settings:{thinking,progressSeconds:require('./task-progress').progressSeconds(d.settings?.progressSeconds),reasoningBudget,researchBudget:['auto','quick','focused','deep','long'].includes(d.settings?.researchBudget)?d.settings.researchBudget:'auto',researchExtension:'auto',outputTokens,preferences,workingStyle,endpoint,trackerBlocking:d.settings?.trackerBlocking!==false,privacySignals:d.settings?.privacySignals!==false,autoMemory:d.settings?.autoMemory!==false,harnessMode,approvalTimeoutSec,theme}};}catch(e){if(e.code!=='ENOENT')throw e;}return this;}
  async save(){
    const snapshot=JSON.stringify(this.data,null,2);
    const operation=this.saveQueue.then(()=>require('./atomic-write').atomic(this.file,this.codec?this.codec.encode(snapshot):snapshot));
    this.saveQueue=operation.catch(()=>{});return operation;
  }
  list(){return structuredClone(this.data);}
  async add(kind,item){if(!['memories','skills'].includes(kind))throw new Error('Unknown item type.');const result={id:randomUUID(),...item,created:new Date().toISOString()};this.data[kind].push(result);await this.save();return result;}
  async upsertSkill(item){
    const cleanName=String(item?.name||'').trim();
    if(!cleanName)throw new Error('Skill name is required.');
    const key=cleanName.toLowerCase();
    const existing=this.data.skills.find(x=>!x.builtin&&String(x.name||'').trim().toLowerCase()===key);
    if(existing){
      existing.name=cleanName;
      existing.description=String(item?.description||'').trim();
      existing.instructions=String(item?.instructions||'').trim();
      existing.updated=new Date().toISOString();
      await this.save();
      return {skill:existing,updated:true};
    }
    const created=await this.add('skills',{...item,name:cleanName,description:String(item?.description||'').trim(),instructions:String(item?.instructions||'').trim(),builtin:false});
    return {skill:created,updated:false};
  }
  async remove(kind,id){if(!['memories','skills'].includes(kind))throw new Error('Unknown item type.');const target=this.data[kind].find(x=>x.id===id);if(!target||target.builtin)throw new Error('This item cannot be deleted.');this.data[kind]=this.data[kind].filter(x=>x.id!==id);await this.save();}
  async addDomain(domain,options=null){const existed=this.data.domains.includes(domain);if(!existed){this.data.domains.push(domain);this.data.domains.sort();}if(options&&typeof options==='object'){const cur=normalizeSitePermission(this.data.sitePermissions?.[domain],this.data.autoActionDomains.includes(domain));this.data.sitePermissions[domain]=normalizeSitePermission({mode:options.mode!==undefined?normalizeSiteMode(options.mode,cur.mode):cur.mode,subdomains:options.subdomains!==undefined?!!options.subdomains:cur.subdomains,adblockPaused:options.adblockPaused!==undefined?!!options.adblockPaused:!!cur.adblockPaused});}else if(!this.data.sitePermissions[domain]){this.data.sitePermissions[domain]={mode:'browse',subdomains:false};}this._syncAutoActions();if(!existed||options)await this.save();}
  async removeDomain(domain){this.data.domains=this.data.domains.filter(x=>x!==domain);delete this.data.sitePermissions[domain];this._syncAutoActions();await this.save();}
  async setDomainActions(domain,enabled){if(!this.data.domains.includes(domain))throw new Error('Approve the site first.');const cur=normalizeSitePermission(this.data.sitePermissions?.[domain],this.data.autoActionDomains.includes(domain));this.data.sitePermissions[domain]={...cur,mode:enabled?'interactive':'browse'};this._syncAutoActions();await this.save();}
  async setDomainPermission(domain,patch){if(!this.data.domains.includes(domain))throw new Error('Approve the site first.');const cur=normalizeSitePermission(this.data.sitePermissions?.[domain],this.data.autoActionDomains.includes(domain));this.data.sitePermissions[domain]=normalizeSitePermission({mode:patch?.mode!==undefined?normalizeSiteMode(patch.mode,cur.mode):cur.mode,subdomains:patch?.subdomains!==undefined?!!patch.subdomains:cur.subdomains,adblockPaused:patch?.adblockPaused!==undefined?!!patch.adblockPaused:!!cur.adblockPaused});this._syncAutoActions();await this.save();}
  async addDomainsBulk(entries,defaults={}){
    const mode=normalizeSiteMode(defaults?.mode,'browse');
    const defaultSub=!!defaults?.subdomains;
    let added=0,updated=0;
    for(const item of entries||[]){
      const domain=typeof item==='string'?item:item?.domain;
      if(!domain)continue;
      const sub=typeof item==='object'&&item!==null&&item.subdomains!==undefined?!!item.subdomains:defaultSub;
      const existed=this.data.domains.includes(domain);
      if(!existed){this.data.domains.push(domain);added++;}
      const prev=normalizeSitePermission(this.data.sitePermissions?.[domain],this.data.autoActionDomains.includes(domain));
      const next=normalizeSitePermission({mode,subdomains:sub||defaultSub||(existed&&prev.subdomains&&defaults?.overwriteSubdomains!==true),adblockPaused:!!prev.adblockPaused});
      if(existed&&(prev.mode!==next.mode||prev.subdomains!==next.subdomains||!!prev.adblockPaused!==!!next.adblockPaused))updated++;
      this.data.sitePermissions[domain]=next;
    }
    this.data.domains=[...new Set(this.data.domains)].sort();
    this._syncAutoActions();
    if(added||updated)await this.save();
    return {added,updated,total:this.data.domains.length};
  }
  async setDomainsPermissionBulk(domains,patch={}){
    let changed=0;
    for(const domain of domains||[]){
      if(!this.data.domains.includes(domain))continue;
      const cur=normalizeSitePermission(this.data.sitePermissions?.[domain],this.data.autoActionDomains.includes(domain));
      const next=normalizeSitePermission({
        mode:patch?.mode!==undefined?normalizeSiteMode(patch.mode,cur.mode):cur.mode,
        subdomains:patch?.subdomains!==undefined?!!patch.subdomains:cur.subdomains,
        adblockPaused:patch?.adblockPaused!==undefined?!!patch.adblockPaused:!!cur.adblockPaused
      });
      if(cur.mode!==next.mode||cur.subdomains!==next.subdomains||!!cur.adblockPaused!==!!next.adblockPaused){
        this.data.sitePermissions[domain]=next;
        changed++;
      }
    }
    this._syncAutoActions();
    if(changed)await this.save();
    return {changed};
  }
  async removeDomainsBulk(domains){
    const drop=new Set(domains||[]);
    const before=this.data.domains.length;
    this.data.domains=this.data.domains.filter(d=>!drop.has(d));
    for(const d of drop)delete this.data.sitePermissions[d];
    this._syncAutoActions();
    const removed=before-this.data.domains.length;
    if(removed)await this.save();
    return {removed,total:this.data.domains.length};
  }
  async setAutoMemory(value){if(typeof value!=='boolean')throw new Error('Invalid memory setting.');this.data.settings.autoMemory=value;await this.save();}
  async setTrackerBlocking(value){if(typeof value!=='boolean')throw new Error('Invalid tracker setting.');this.data.settings.trackerBlocking=value;await this.save();}
  async setEndpoint(value){const endpoint=localEndpoint(value);if(this.data.settings.endpoint!==endpoint){this.data.settings.endpoint=endpoint;await this.save();}}
  async setPreferences(value){if(typeof value!=='string'||value.length>4000||value.includes('\0'))throw new Error('Preferences must be text under 4,000 characters.');this.data.settings.preferences=value.trim();await this.save();}
  async setWorkingStyle(value){if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Working style must be an object.');this.data.settings.workingStyle=normalizeWorkingStyle(value);await this.save();return structuredClone(this.data.settings.workingStyle);}
  async setOutputTokens(value){if(![4096,8192,16384,32768].includes(value))throw new Error('Choose a valid response limit.');this.data.settings.outputTokens=value;await this.save();}
  async setResearchExtension(value){if(!['auto','ask'].includes(value))throw new Error('Unknown extension policy.');this.data.settings.researchExtension=value;await this.save();}
  async setResearchBudget(value){if(!['auto','quick','focused','deep','long'].includes(value))throw new Error('Unknown research budget.');this.data.settings.researchBudget=value;await this.save();}
  async setPrivacySignals(value){if(typeof value!=='boolean')throw new Error('Invalid privacy signal setting.');this.data.settings.privacySignals=value;await this.save();}
  async setReasoningBudget(value){if(!BUDGETS.has(value))throw new Error('Unknown reasoning budget.');this.data.settings.reasoningBudget=value;await this.save();}
  async setProgressSeconds(value){
    if(value!==require('./task-progress').progressSeconds(value))throw new Error('Unknown update interval.');
    const previous=this.data.settings.progressSeconds;
    this.data.settings.progressSeconds=value;
    try{await this.save();}catch(error){this.data.settings.progressSeconds=previous;throw error;}
  }
  async setThinking(value){if(!['auto','none','low','medium','high','xhigh'].includes(value))throw new Error('Unknown thinking level.');this.data.settings.thinking=value;await this.save();}
  async setHarnessMode(value){if(!['legacy','unit'].includes(value))throw new Error('Unknown harness mode.');this.data.settings.harnessMode=value;await this.save();}
  async setApprovalTimeoutSec(value){const num=Number(value);if(!isValidApprovalTimeoutSec(num))throw new Error('Choose a valid approval timeout (0, 30, 60, or 120 seconds).');this.data.settings.approvalTimeoutSec=num;await this.save();}
  async setTheme(value){if(!['dark','light'].includes(value))throw new Error('Choose dark or light theme.');this.data.settings.theme=value;await this.save();}
  getTokenUsage(){return structuredClone({...normalizeTokenUsage(this.data.tokenUsage),runs:Math.max(0,Math.round(Number(this.data.tokenUsage?.runs)||0)),updatedAt:this.data.tokenUsage?.updatedAt||null});}
  async addTokenUsage(delta){const inc=normalizeTokenUsage(delta);if(inc.total<=0&&inc.requests<=0)return this.getTokenUsage();const prev=this.getTokenUsage();const next={...addTokenUsage(prev,inc),runs:prev.runs+1,updatedAt:new Date().toISOString()};this.data.tokenUsage=next;await this.save();return structuredClone(next);}
  async updateMemory(id,patch){const memory=this.data.memories.find(x=>x.id===id);if(!memory)throw new Error('Memory not found.');if(!patch||typeof patch.text!=='string'||!patch.text.trim()||patch.text.length>1000||typeof (patch.source??'')!=='string'||(patch.source||'').length>1000||(patch.category!==undefined&&!['person','project','preference','interest','fact'].includes(patch.category)))throw new Error('Invalid memory.');memory.text=patch.text.trim();memory.source=(patch.source||'').trim();memory.category=patch.category||memory.category||'fact';memory.updated=new Date().toISOString();await this.save();return structuredClone(memory);}
  async updateSkill(id,patch){const skill=this.data.skills.find(x=>x.id===id);if(!skill||skill.builtin)throw new Error('Skill cannot be modified.');if(!patch||typeof patch.name!=='string'||!patch.name.trim()||patch.name.length>100||typeof (patch.description??'')!=='string'||(patch.description||'').length>300||typeof patch.instructions!=='string'||!patch.instructions.trim()||patch.instructions.length>3000)throw new Error('Invalid skill.');if(containsSecretLike(patch.name)||containsSecretLike(patch.description)||containsSecretLike(patch.instructions))throw new Error('Skill text appears to contain secret or credential material.');skill.name=patch.name.trim();skill.description=(patch.description||'').trim();skill.instructions=patch.instructions.trim();if(patch.lineage!==undefined)skill.lineage=normalizeSkillLineage(patch.lineage);skill.updated=new Date().toISOString();await this.save();return structuredClone(skill);}
  async recordSkillOutcome(id,{verifiedWin=false,regressed=false}={}){const skill=this.data.skills.find(x=>x.id===id);if(!skill||skill.builtin)return null;skill.lineage=recordSkillFitnessOutcome(skill.lineage,{verifiedWin,regressed});skill.updated=new Date().toISOString();await this.save();return structuredClone(skill);}
}
module.exports={Store,DEFAULT_WORKING_STYLE,WORKING_STYLE_ENUMS,normalizeWorkingStyle,isDefaultWorkingStyle,formatWorkingStyleBlock};
