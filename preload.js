const { contextBridge, ipcRenderer, webUtils } = require('electron');
// Only a direct user click may answer a restricted choice, request
// merchant pixels, switch browsers or turn on wallet access.
// This one-use capability only lasts for the trusted button's click event.
let snapshotGesture=null,browserGesture=null,paymentGesture=null,choiceGesture=null;
if(typeof document!=='undefined'&&document.addEventListener){
 document.addEventListener('click',e=>{
  snapshotGesture=browserGesture=paymentGesture=choiceGesture=null;
  const choice=e.target;
  if(e.isTrusted&&choice?.matches?.('#messages .question-options button[data-choice-index]')&&
     !choice.disabled&&!choice.hidden&&choice.getClientRects().length&&choice.dataset.questionId){
   choiceGesture={event:e,id:choice.dataset.questionId,index:choice.dataset.choiceIndex,text:choice.innerText};
   setTimeout(()=>{if(choiceGesture?.event===e)choiceGesture=null;},0);
   return;
  }
  const payment=document.getElementById('ss-payment');
  if(payment&&e.target===payment&&e.isTrusted&&payment.checked&&!payment.disabled&&
     payment.getClientRects().length&&!document.getElementById('session-settings-popover').hidden){
   // Bind this click to the amount and scope the user actually saw.
   const field=document.getElementById('ss-cap'),scope=document.getElementById('ss-cap-scope');
   if(!field||field.disabled||!field.getClientRects().length||!scope||!scope.getClientRects().length)return;
   const value=field.value;
   if(value.length>32)return;
   const match=/^0*(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value);
   if(value&&(!match||scope.disabled||!['session','checkout'].includes(scope.value)))return;
   const amount=match?match[1]+'.'+(match[2]||'').padEnd(2,'0'):'';
   if(amount==='0.00')return;
   paymentGesture={event:e,amount,scope:value?scope.value:'checkout'};
   setTimeout(()=>{if(paymentGesture?.event===e)paymentGesture=null;},0);
   return;
  }
  const open=document.getElementById('wallet-browser');
  if(open&&e.target===open&&e.isTrusted&&!open.disabled&&!open.hidden&&open.dataset.panelId){
   browserGesture={event:e,id:open.dataset.panelId};
   setTimeout(()=>{if(browserGesture?.event===e)browserGesture=null;},0);
   return;
  }
  const button=document.getElementById('wallet-snapshot');
  if(!button||e.target!==button||!e.isTrusted||button.disabled||!button.dataset.panelId)return;
  snapshotGesture={event:e,id:button.dataset.panelId};
  setTimeout(()=>{if(snapshotGesture?.event===e)snapshotGesture=null},0);
 },true);
}
function answerQuestion(id,text,index){
 if(index===undefined)return ipcRenderer.invoke('answer-question',id,text);
 const gesture=choiceGesture;
 choiceGesture=null;
 if(!gesture?.event.eventPhase||gesture.id!==id||gesture.text!==text||
    !Number.isInteger(index)||gesture.index!==String(index))
  return Promise.reject(Error('Choose a button on the open question card.'));
 return ipcRenderer.invoke('answer-question',id,text,index);
}
function privateTabPreview(id){
 const gesture=snapshotGesture;
 snapshotGesture=null;
 if(!gesture||!gesture.event.eventPhase||!id||id!==gesture.id)return Promise.reject(Error('Choose View snapshot in the wallet panel.'));
 return ipcRenderer.invoke('private-tab-preview',id);
}
const MAX_DROPPED_INLINE_BYTES = 20 * 1024 * 1024;
async function prepareDroppedFiles(files) {
  const list = Array.from(files || []);
  const paths = [];
  const buffers = [];
  const errors = [];
  for (const file of list) {
    if (!file) continue;
    let filePath = '';
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        filePath = String(webUtils.getPathForFile(file) || '').trim();
      } else if (typeof file.path === 'string') {
        filePath = file.path.trim();
      }
    } catch {}
    if (filePath) {
      paths.push(filePath);
      continue;
    }
    const name = String(file.name || '').trim() || 'pasted-file';
    if (typeof file.size === 'number' && file.size > MAX_DROPPED_INLINE_BYTES) {
      errors.push(`${name}: Files must be 20 MB or smaller.`);
      continue;
    }
    if (typeof file.arrayBuffer === 'function') {
      try {
        const ab = await file.arrayBuffer();
        buffers.push({ name, data: new Uint8Array(ab) });
      } catch {
        errors.push(`${name}: Could not read dropped file.`);
      }
    } else {
      errors.push(`${name}: Could not read dropped file path.`);
    }
  }
  if (!paths.length && !buffers.length) return { attached: [], errors };
  const result = await ipcRenderer.invoke('attach-dropped-files', { paths, buffers });
  return {
    attached: Array.isArray(result?.attached) ? result.attached : [],
    errors: [...errors, ...(Array.isArray(result?.errors) ? result.errors : [])]
  };
}
contextBridge.exposeInMainWorld('fieldwork', {
  profileSummary:()=>ipcRenderer.invoke('profile-summary'),
  editProfile:()=>ipcRenderer.invoke('profile-edit'),
  transferStatus:()=>ipcRenderer.invoke('profile-transfer-status'),
  transferProfile:action=>ipcRenderer.invoke('profile-transfer',action),
  deskCover:value=>ipcRenderer.invoke('desk-cover',value),
  privacyExample:text=>ipcRenderer.invoke('privacy-example',text),
  privacyFeedback:(ticket,choice)=>ipcRenderer.invoke('privacy-feedback',ticket,choice),
  privacyLearning:action=>ipcRenderer.invoke('privacy-learning',action),
  openPrivateEntry:()=>ipcRenderer.invoke('private-entry-open'),
  sendPrivateOnce:(text,onceId)=>ipcRenderer.invoke('private-send-once',text,onceId),
  cancelPrivateOnce:onceId=>ipcRenderer.invoke('private-cancel-once',onceId),
  chatPreflight:(text,ids)=>ipcRenderer.invoke('chat-preflight',text,ids),
  splitPanels: id => ipcRenderer.invoke('panel-open', id),
  checkModel: () => ipcRenderer.invoke('model-check'),
  cancelModelCheck: () => ipcRenderer.invoke('model-check-cancel'),
  discoverModels: address => ipcRenderer.invoke('model-discover',address),
  asterControls: (action,param) => ipcRenderer.invoke('aster-controls',action,param),
  guideStatus: () => ipcRenderer.invoke('guide-status'),
  asterStatus: () => ipcRenderer.invoke('aster-status'),
  labUpdate: (action,value) => ipcRenderer.invoke('lab-update',action,value),
  runBenchmark: (count,suite) => ipcRenderer.invoke('aster-benchmark',count,suite),
  stopManaged: which => ipcRenderer.invoke('aster-managed-stop',which),
  stopBenchmark: () => ipcRenderer.invoke('aster-benchmark-stop'),
  connect: (address,automatic=false) => ipcRenderer.invoke('connect', address, automatic===true),
  setResearchExtension: value => ipcRenderer.invoke('set-research-extension',value),
  setResearchBudget: value => ipcRenderer.invoke('set-research-budget',value),
  modelMetrics: () => ipcRenderer.invoke('model-metrics'),
  choosePreview: () => ipcRenderer.invoke('preview-choose'),
  refreshPreview: () => ipcRenderer.invoke('preview-refresh'),
  stopPreview: () => ipcRenderer.invoke('preview-stop'),
  returnPreview: () => ipcRenderer.invoke('preview-return'),
  resizePanes: sizes => ipcRenderer.invoke('resize-panes', sizes),
  openArtifacts: () => ipcRenderer.invoke('artifacts-open'),
  openPipArcade: () => ipcRenderer.invoke('pip-arcade-open'),
  openMonitor: label => ipcRenderer.invoke('monitor-open',label),
  browse: url => ipcRenderer.invoke('browse', url),
  setProgressSeconds: value=>ipcRenderer.invoke('set-progress-seconds',value),
  evidenceList: request=>ipcRenderer.invoke('evidence-list',request),
  evidenceImage: request=>ipcRenderer.invoke('evidence-image',request),
  evidenceReport: request=>ipcRenderer.invoke('evidence-report',request),
  openMessageLink: url => ipcRenderer.invoke('open-message-link',url),
  openExternalUrl: url => ipcRenderer.invoke('open-external-url',url),
  openSandboxInBrowser: name => ipcRenderer.invoke('open-sandbox-in-browser',name),
  saveSandboxCopy: name => ipcRenderer.invoke('save-sandbox-copy',name),
  humanCheckChoice: payload => ipcRenderer.invoke('human-check-choice',payload),
  walletAction: payload => {
    if(payload?.action==='browser'){
      const gesture=browserGesture;
      browserGesture=null;
      if(!gesture||!gesture.event.eventPhase||!payload.id||payload.id!==gesture.id)
        return Promise.reject(Error('Choose Open in browser in the wallet panel.'));
    }
    return ipcRenderer.invoke('wallet-action',payload);
  },
  walletPanelShown: payload => ipcRenderer.invoke('wallet-panel-shown',payload),
  privateTabPreview,
  allowPaymentFrame: payload => ipcRenderer.invoke('allow-payment-frame',payload),
  loadMessageImage: url => ipcRenderer.invoke('load-message-image',url),
  loadSandboxImage: name => ipcRenderer.invoke('load-sandbox-image',name),
  browserTabs: () => ipcRenderer.invoke('browser-tabs'),
  newBrowserTab: () => ipcRenderer.invoke('browser-tab-new'),
  selectBrowserTab: id => ipcRenderer.invoke('browser-tab-select',id),
  closeBrowserTab: id => ipcRenderer.invoke('browser-tab-close',id),
  navigation: action => ipcRenderer.invoke('navigation', action),
  ask: (text,ids,available,scope,options) => ipcRenderer.invoke('ask', text, ids, available, scope, options),
  pipStudio: () => ipcRenderer.invoke('pip-studio'),
  chooseAttachments: () => ipcRenderer.invoke('choose-attachments'),
  attachDroppedFiles: files => prepareDroppedFiles(files),
  removeAttachment: id => ipcRenderer.invoke('remove-attachment',id),
  stop: () => ipcRenderer.invoke('stop'),
  emergencyStop: () => ipcRenderer.invoke('emergency-stop'),
  revokeSandboxSession: () => ipcRenderer.invoke('sandbox-session-revoke'),
  sandboxSessionStatus: () => ipcRenderer.invoke('sandbox-session-status'),
  getSessionSettings: () => ipcRenderer.invoke('get-session-settings'),
  enablePaymentSession: options => {
    const gesture=paymentGesture;
    paymentGesture=null;
    if(!gesture?.event?.eventPhase||!navigator.userActivation?.isActive||
       gesture.amount!==options?.amount||gesture.scope!==options?.scope)
      return Promise.reject(Error('Choose Preapprove wallet access in Session.'));
    return ipcRenderer.invoke('enable-payment-session',{amount:gesture.amount,scope:gesture.scope});
  },
  revokePaymentSession: () => ipcRenderer.invoke('revoke-payment-session'),
  setSessionSettings: patch => ipcRenderer.invoke('set-session-settings', patch),
  resetSessionSettings: () => ipcRenderer.invoke('reset-session-settings'),
  getHostFolders: () => ipcRenderer.invoke('get-host-folders'),
  chooseHostFolder: () => ipcRenderer.invoke('choose-host-folder'),
  revokeHostFolder: id => ipcRenderer.invoke('revoke-host-folder', id),
  revokeAllHostFolders: () => ipcRenderer.invoke('revoke-all-host-folders'),
  mcpListServers: () => ipcRenderer.invoke('mcp-list-servers'),
  mcpGetPresets: () => ipcRenderer.invoke('mcp-get-presets'),
  mcpSaveServer: payload => ipcRenderer.invoke('mcp-save-server', payload),
  mcpDeleteServer: id => ipcRenderer.invoke('mcp-delete-server', id),
  mcpSetSecret: id => ipcRenderer.invoke('mcp-set-secret', id),
  defenderCutLinks: () => ipcRenderer.invoke('defender-cut-links'),
  mcpDeleteSecret: id => ipcRenderer.invoke('mcp-delete-secret', id),
  mcpToggleSession: (id, enabled) => ipcRenderer.invoke('mcp-toggle-session', id, enabled),
  mcpTestServer: id => ipcRenderer.invoke('mcp-test-server', id),
  voteMemoryProposal: payload => ipcRenderer.invoke('vote-memory-proposal', payload),
  unitDecisionLog: opts => ipcRenderer.invoke('unit-decision-log', opts),
  unitDecisionLogClear: () => ipcRenderer.invoke('unit-decision-log-clear'),
  unitDecisionLogExportCsv: opts => ipcRenderer.invoke('unit-decision-log-export-csv', opts),
  steer: text => ipcRenderer.invoke('steer', text),
  answerQuestion,
  workspace: () => ipcRenderer.invoke('workspace'),
  copy: text => ipcRenderer.invoke('copy', text),
  heldResponses: (id,countOnly=false) => ipcRenderer.invoke('held-responses',id,countOnly===true),
  clearHeldResponses: id => ipcRenderer.invoke('clear-held-responses',id),
  copyRun: (id,items,restored) => ipcRenderer.invoke('copy-full-run',id,items,restored),
  newChat: () => ipcRenderer.invoke('new-chat'),
  rangeLearningStatus:()=>ipcRenderer.invoke('range-learning-status'),
  forgetRangeLearning:()=>ipcRenderer.invoke('range-learning-forget'),
  listChats: () => ipcRenderer.invoke('list-chats'),
  peekChat: id => ipcRenderer.invoke('peek-chat',id),
  getChat: id => ipcRenderer.invoke('get-chat',id),
  deleteChat: id => ipcRenderer.invoke('delete-chat',id),
  recordChat: (id,kind,text) => ipcRenderer.invoke('record-chat',id,kind,text),
  rateMessage: (chatId,entryId,rating,note) => ipcRenderer.invoke('rate-message',chatId,entryId,rating,note),
  getProject: () => ipcRenderer.invoke('get-project'),
  readSandboxFile: name => ipcRenderer.invoke('sandbox-read-ui',name),
  previewSandboxFile: name => ipcRenderer.invoke('sandbox-preview-ui',name),
  readDraftFile: name => ipcRenderer.invoke('draft-read-ui',name),
  previewDraftFile: name => ipcRenderer.invoke('draft-preview-ui',name),
  exportProjectFiles: opts => ipcRenderer.invoke('export-project-files',opts),
  getEvidence: opts => ipcRenderer.invoke('get-evidence',opts),
  searchEvidence: opts => ipcRenderer.invoke('search-evidence',opts),
  updateEvidenceNote: payload => ipcRenderer.invoke('update-evidence-note',payload),
  addUserEvidence: payload => ipcRenderer.invoke('add-user-evidence',payload),
  removeEvidence: arg => ipcRenderer.invoke('remove-evidence',arg),
  exportEvidence: opts => ipcRenderer.invoke('export-evidence',opts),
  saveProject: patch => ipcRenderer.invoke('save-project',patch),
  savedItems: () => ipcRenderer.invoke('saved-items'),
  setPreferences: value => ipcRenderer.invoke('set-preferences',value),
  setWorkingStyle: value => ipcRenderer.invoke('set-working-style',value),
  setOutputTokens: value => ipcRenderer.invoke('set-output-tokens',value),
  setThinking: value => ipcRenderer.invoke('set-thinking',value),
  setHarnessMode: value => ipcRenderer.invoke('set-harness-mode',value),
  setApprovalTimeout: value => ipcRenderer.invoke('set-approval-timeout',value),
  setTheme: value => ipcRenderer.invoke('set-theme',value),
  unitMetrics: () => ipcRenderer.invoke('unit-metrics'),
  unitWorkbench: () => ipcRenderer.invoke('unit-workbench'),
  unitCurate: payload => ipcRenderer.invoke('unit-curate',payload),
  unitNudge: (text,opts) => ipcRenderer.invoke('unit-nudge',text,opts),
  wikiView: opts => ipcRenderer.invoke('wiki-view',opts),
  unitLibraryList: opts => ipcRenderer.invoke('unit-library-list',opts),
  unitLibrarySearch: opts => ipcRenderer.invoke('unit-library-search',opts),
  unitLibraryShelve: entry => ipcRenderer.invoke('unit-library-shelve',entry),
  unitLibraryDelete: id => ipcRenderer.invoke('unit-library-delete',id),
  unitLibraryFlagStale: (id,reason) => ipcRenderer.invoke('unit-library-flag-stale',id,reason),
  unitAdapterStatus: () => ipcRenderer.invoke('unit-adapter-status'),
  unitAdapterToggle: enabled => ipcRenderer.invoke('unit-adapter-toggle',enabled),
  unitAdapterStrategyToggle: (id,enabled) => ipcRenderer.invoke('unit-adapter-strategy-toggle',id,enabled),
  unitAdapterPropose: payload => ipcRenderer.invoke('unit-adapter-propose',payload),
  unitAdapterRollback: (id,reason) => ipcRenderer.invoke('unit-adapter-rollback',id,reason),
  unitAdapterRetire: (id,reason) => ipcRenderer.invoke('unit-adapter-retire',id,reason),
  unitAdapterExport: () => ipcRenderer.invoke('unit-adapter-export'),
  unitAdapterImport: raw => ipcRenderer.invoke('unit-adapter-import',raw),
  unitPipStatus: () => ipcRenderer.invoke('unit-pip-status'),
  genesis: (action='status',value) => ipcRenderer.invoke('genesis',action,value),
  companion: (action='status',value) => ipcRenderer.invoke('companion',action,value),
  inspectSite: () => ipcRenderer.invoke('site-inspector'),
  ecologyGuide: goal => ipcRenderer.invoke('ecology-guide',goal),
  ecologyStatus: () => ipcRenderer.invoke('ecology-status'),
  ecologyPause: state => ipcRenderer.invoke('ecology-pause',state),
  ecologyForget: () => ipcRenderer.invoke('ecology-forget'),
  unitPipMode: mode => ipcRenderer.invoke('unit-pip-mode',mode),
  unitPipFork: () => ipcRenderer.invoke('unit-pip-fork'),
  unitPipDismissGraduation: () => ipcRenderer.invoke('unit-pip-dismiss-graduation'),
  unitPipResolveQuarantine: () => ipcRenderer.invoke('unit-pip-resolve-quarantine'),
  unitPipShelveCuriosity: () => ipcRenderer.invoke('unit-pip-shelve-curiosity'),
  unitPipDismissCuriosity: () => ipcRenderer.invoke('unit-pip-dismiss-curiosity'),
  unitPipPartridgeRunLab: () => ipcRenderer.invoke('unit-pip-partridge-run-lab'),
  unitPipPartridgeApprove: () => ipcRenderer.invoke('unit-pip-partridge-approve'),
  unitPipPartridgeReject: () => ipcRenderer.invoke('unit-pip-partridge-reject'),
  unitPipPartridgeRollback: () => ipcRenderer.invoke('unit-pip-partridge-rollback'),
  unitPipPartridgeExport: opts => ipcRenderer.invoke('unit-pip-partridge-export',opts),
  unitPipPartridgeImport: () => ipcRenderer.invoke('unit-pip-partridge-import'),
  unitPipPartridgeDuelPick: () => ipcRenderer.invoke('unit-pip-partridge-duel-pick'),
  unitPipPartridgeDuelAdopt: payload => ipcRenderer.invoke('unit-pip-partridge-duel-adopt',payload),
  unitPipDojoSpar: () => ipcRenderer.invoke('unit-pip-dojo-spar'),
  unitPipDojoAdopt: payload => ipcRenderer.invoke('unit-pip-dojo-adopt',payload),
  unitPipDirectorResetBucket: bucketKey => ipcRenderer.invoke('unit-pip-director-reset-bucket',bucketKey),
  unitHoneytokenRotate: () => ipcRenderer.invoke('unit-honeytoken-rotate'),
  setReasoningBudget: value => ipcRenderer.invoke('set-reasoning-budget',value),
  setPrivacySignals: value => ipcRenderer.invoke('set-privacy-signals',value),
  clearBrowserData: () => ipcRenderer.invoke('clear-browser-data'),
  setTrackerBlocking: value => ipcRenderer.invoke('set-tracker-blocking',value),
  feedList: ()=>ipcRenderer.invoke('feeds-list'),
  followFeed: (id,on)=>ipcRenderer.invoke('feeds-follow',id,on),
  readFeed: id=>ipcRenderer.invoke('feeds-read',id),
  pendingInterests: ()=>ipcRenderer.invoke('pending-interests'),
  addInterest: text=>ipcRenderer.invoke('add-interest',text),
  setAutoMemory: value => ipcRenderer.invoke('set-auto-memory',value),
  removeSaved: (kind,id) => ipcRenderer.invoke('remove-saved',kind,id),
  updateMemory: (id,patch) => ipcRenderer.invoke('update-memory',id,patch),
  updateSkill: (id,patch) => ipcRenderer.invoke('update-skill',id,patch),
  voteSpecialist: payload => ipcRenderer.invoke('vote-specialist',payload),
  addDomain: domain => ipcRenderer.invoke('add-domain',domain),
  removeDomain: domain => ipcRenderer.invoke('remove-domain',domain),
  setDomainActions: (domain,enabled) => ipcRenderer.invoke('set-domain-actions',domain,enabled),
  setBlockNewSites: enabled => ipcRenderer.invoke('set-block-new-sites',enabled),
  addDomainsBulk: (text,options) => ipcRenderer.invoke('add-domains-bulk',text,options),
  removeDomainsBulk: domains => ipcRenderer.invoke('remove-domains-bulk',domains),
  setDomainPermission: (domain,patch) => ipcRenderer.invoke('set-domain-permission',domain,patch),
  setDomainsPermissionBulk: (domains,patch) => ipcRenderer.invoke('set-domains-permission-bulk',domains,patch),
  setOverlayOpen: open => ipcRenderer.invoke('set-overlay-open',open),
  onEvent: fn => ipcRenderer.on('event', (_event, data) => fn(data)),
});


