'use strict';

const { isPromptEnhancementRequest } = require('./task-harness');

// Harness-Level Strategy Adapters:
// Hot-swappable, inspectable runtime cartridges that pair deterministic task routing,
// proactive Library shelf retrieval, active loop guards, and Slot-1 Critic hooks.
// Unlike static skills, each Strategy Adapter drives real runtime mechanics, tracks
// measured friction/wins inside UnitAdapter, and turns off cleanly when Adapter is OFF.

const STRATEGY_ADAPTERS = Object.freeze([
  Object.freeze({
    id: 'creative-build',
    name: 'Creative Studio',
    tagline: 'Direct draft→preview→visual-critic 3D/HTML build loop (offline Three.js + verification-driven polish)',
    libraryShelves: Object.freeze(['reference', 'lesson']),
    previewCritic: true,
    includeVerifyPreview: true,
    maxPolishEdits: 2,
    slotActionCritic: false,
    proactiveVisualHands: false,
    guards: Object.freeze({
      blockRepeatedSandboxList: true,
      catchPythonHtmlQuoting: true,
      catchBlockedPreviewCdn: true
    }),
    strategyBrief: 'Strategy [Creative Studio]: For realistic or detailed real-world 3D/visual scenes (when web is allowed), run a brief Visual Reference-First photo-study pass before building from memory: search_web with "site:commons.wikimedia.org ...", open 2 to 3 reference photos, and inspect them with browse(action="view_page") for real geometry, proportions, materials, and lighting. Author HTML/JS/CSS directly via draft(action="start_new"|"edit") in compact chunks (use run_python whenever helpful for computation or data/color arrays). For 3D WebGL, use <script src="/_vendor/three.min.js"></script> (offline THREE r147; inline orbit + zoom). Then draft(action="preview") -> browse(action="view_page") + verify_preview(action="errors"), and refine via draft(action="edit") until visual inspection and console checks confirm the build meets the user\'s goal. For 3D scenes, verify Y-elevations and surface clearances (avoiding coplanar or submerged overlaps) and visually inspect each named camera preset before finishing; dismiss any intro overlay and take one final un-overlaid browse(action="view_page") + verify_preview(action="errors").'
  }),
  Object.freeze({
    id: 'interactive-web',
    name: 'Interactive Web & Seat-Map',
    tagline: 'Semantic controls, proactive visual hands, and Slot-1 action critic',
    libraryShelves: Object.freeze(['routine', 'lesson', 'reference']),
    previewCritic: false,
    slotActionCritic: true,
    proactiveVisualHands: true,
    guards: Object.freeze({
      blockRepeatedSandboxList: false,
      catchPythonHtmlQuoting: false,
      catchBlockedPreviewCdn: false
    }),
    strategyBrief: 'Strategy [Interactive Web]: Use read_page(query) + expected_label + verify for DOM controls; switch to browse(action="view_page") + visual_pointer(move|click|scroll|drag) for seat maps, calendars, and canvas widgets. Explore freely without clicking purchase/submit controls.'
  }),
  Object.freeze({
    id: 'deep-research',
    name: 'Library & Evidence Research',
    tagline: 'Library-first lookup with freshness checks and opened-source grounding',
    libraryShelves: Object.freeze(['reference', 'lesson', 'context']),
    previewCritic: false,
    slotActionCritic: false,
    proactiveVisualHands: false,
    guards: Object.freeze({
      blockRepeatedSandboxList: false,
      catchPythonHtmlQuoting: false,
      catchBlockedPreviewCdn: false
    }),
    strategyBrief: 'Strategy [Library & Research]: Check retrieved Library shelf cards first. For multi-site research (2+ domains/portals), start Turn 1 with one parallel browse(action="search_web", queries=["site:... ...", ...]) batch (2-4 concurrent browsers) instead of opening portals sequentially, then verify top candidates concurrently with browse(action="read_sources_together", urls=[...]). Use direct portal UI only where web search is thin/stale. Record key verified findings with evidence(action="record") on long runs so URLs, titles, and dates survive compaction.'
  })
]);

const ADAPTER_BY_ID = new Map(STRATEGY_ADAPTERS.map(a => [a.id, a]));

const CREATIVE_PATTERNS = [
  /\b(?:three\.?js|webgl|3d\s+(?:scene|world|village|game|viewer|model|planet|city|room|globe|canvas)|canvas\s+(?:game|animation|scene)|interactive\s+(?:html|page|app|dashboard|visualization|simulator|game|scene|village|demo)|html\s+(?:game|app|page|demo|file|prototype)|shader|particle\s+system|build\s+(?:a|an|me)\s+(?:game|app|dashboard|website|scene|visualizer|simulator|demo|village)|create\s+(?:a|an)\s+(?:interactive|3d|playable|animated))\b/i
];

const RESEARCH_PATTERNS = [
  /\b(?:arxiv|wikipedia|research\s+(?:paper|report|and\s+compare)|literature\s+review|compare\s+.+\s+(?:vs\.?|versus|and)|summarize\s+(?:this|the)\s+paper|fact[- ]?check|find\s+sources|cite\s+sources|what\s+does\s+the\s+paper\s+say|investigate|grants?|funding\s+opportunit(?:y|ies)|innovation\s+challenges?|rfps?|solicitations?|notices?\s+of\s+funding)\b/i
];

const MULTI_DOMAIN_RE = /\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|gov|edu|net|io|ai|co)\b/gi;

const INTERACTIVE_WEB_PATTERNS = [
  /\b(?:ticketmaster|tickets?|seat\s*map|seats?|flights?|american\s+airlines|hotel|book(?:ing)?|reservation|calendar|filter\s+by|cart|amazon|party\s+size|guests?|passengers?|dropdown|slider|check\s+availability|choose\s+(?:a|the)\s+(?:date|time|section|seat))\b/i
];

function clean(value, max = 180) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function hostFromUrl(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    return u.hostname.toLowerCase().replace(/\.$/, '');
  } catch { return ''; }
}

const INTERACTIVE_ACTION_CUE_RE = /\b(?:click|tap|press|fill|enter|type|select|choose|open|browse|search|scroll|page|form|button|tab|site|website|link|filter|menu|field|box|price|amount|checkout|submit|check\s+(?:the|this|that)\s+(?:page|site|form|price|link|listing))\b/i;
const RESEARCH_ACTION_CUE_RE = /\b(?:read|check|open|find|search|look\s+up|summarize|explain|info|details|page|article|paper|section|source|cite|quote|link|history|biography|stats|facts)\b/i;

const SCENE_3D_GOAL_RE = /\b(?:three\.?js|webgl|3d\b|shader|particle\s+system|orbit\s+camera|canvas\s+(?:game|animation|scene)|playable|mini[- ]?game|arcade\s+game|video\s+game|platformer|simulator|simulation|physics\s+sim|diorama|lighthouse|village|snowfall|planet|globe|solar\s+system|magnetosphere|pendulum|mona\s+lisa|lego|landscape|terrain|city\s+(?:drive|walk|explorer)|animated\s+scene)\b/i;
const MIXED_RESEARCH_CUE_RE = /\b(?:research|compare|comparison|buying\s+guide|live\s+pric(?:e|es|ing)|current\s+pric(?:e|es|ing)|cross[- ]?check|verify\s+(?:live|prices?|specs?|sources?|availability)|resellers?|retailers?|official\s+(?:store|site|specs?|pricing)|grants?|funding\s+opportunit(?:y|ies)|fact[- ]?check|cite\s+sources|find\s+sources|literature\s+review|arxiv|wikipedia)\b/i;
const HTML_BUILD_CUE_RE = /\b(?:html\b|single[- ]?file\s+html|interactive\s+(?:html|page|app|dashboard|guide|report|table|comparison|visualizer)|buying\s+guide|visual\s+(?:guide|summary|report|dashboard)|build\s+(?:a|an|me)\s+(?:clean\s+)?(?:html|page|guide|dashboard|report|summary|app)|create\s+(?:a|an)\s+(?:clean\s+)?(?:html|page|guide|dashboard|report))\b/i;

const CREATIVE_2D_BRIEF = 'Strategy [Creative Studio]: Author HTML/JS/CSS directly via draft(action="start_new"|"edit") in compact chunks (use run_python whenever helpful for computation or data arrays). Then draft(action="preview") -> browse(action="view_page") + verify_preview(action="errors"), and refine via draft(action="edit") until visual inspection and console checks confirm the build meets the user\'s goal; before finishing, dismiss any intro overlay and take one final un-overlaid browse(action="view_page") + verify_preview(action="errors").';
const CREATIVE_RESEARCH_MIXED_BRIEF = 'Strategy [Creative Studio + Live Research]: Gather and verify live facts first using parallel browse(action="search_web", queries=[...]) and browse(action="read_sources_together", urls=[...]), and record key verified findings/prices with evidence(action="record") so URLs, titles, and figures survive compaction. Then author the HTML/JS/CSS deliverable directly via draft(action="start_new"|"edit") in compact chunks (use run_python whenever helpful for calculations or data prep), run draft(action="preview") -> browse(action="view_page") + verify_preview(action="errors"), and refine via draft(action="edit") until visual inspection and console checks confirm it meets the user\'s goal.';
const HTML_DELIVERABLE_APPEND_BRIEF = 'HTML deliverable: Author HTML/JS/CSS directly via draft(action="start_new"|"edit") in compact chunks, then run draft(action="preview") -> browse(action="view_page") + verify_preview(action="errors") to verify layout and console cleanliness before finishing.';

function is3dOrVisualSceneGoal(goal = '') {
  return SCENE_3D_GOAL_RE.test(String(goal || ''));
}

function isWebResearchGoal(goal = '', url = '') {
  const text = String(goal || '');
  if (!text.trim()) return false;
  if (RESEARCH_PATTERNS.some(rx => rx.test(text))) return true;
  if (MIXED_RESEARCH_CUE_RE.test(text)) return true;
  const distinctDomains = new Set((text.match(MULTI_DOMAIN_RE) || []).map(d => d.toLowerCase()));
  if (distinctDomains.size >= 2) return true;
  if (distinctDomains.size >= 1 && /\b(?:pric(?:e|es|ing)|specs?|compare|verify|check|sources?|deals?|listings?)\b/i.test(text)) return true;
  const host = hostFromUrl(url);
  if (host && /(^|\.)(?:wikipedia\.org|arxiv\.org)$/i.test(host) && RESEARCH_ACTION_CUE_RE.test(text)) return true;
  return false;
}

function isHtmlConstructionGoal(goal = '') {
  return HTML_BUILD_CUE_RE.test(String(goal || ''));
}

function resolveStrategyBrief({ adapter, goal = '', url = '' } = {}) {
  if (!adapter) return '';
  const text = String(goal || '').trim();
  if (!text) return adapter.strategyBrief;
  if (adapter.id === 'creative-build') {
    if (is3dOrVisualSceneGoal(text)) return adapter.strategyBrief;
    if (isWebResearchGoal(text, url)) return CREATIVE_RESEARCH_MIXED_BRIEF;
    return CREATIVE_2D_BRIEF;
  }
  if ((adapter.id === 'deep-research' || adapter.id === 'interactive-web') && isHtmlConstructionGoal(text)) {
    return `${adapter.strategyBrief}\n${HTML_DELIVERABLE_APPEND_BRIEF}`;
  }
  return adapter.strategyBrief;
}

function routeStrategyAdapter({ goal = '', url = '', enabledMap = null } = {}) {
  const text = String(goal || '');
  if (isPromptEnhancementRequest(text)) return null;
  const host = hostFromUrl(url);
  const isEnabled = id => !enabledMap || enabledMap[id] !== false;

  const scores = {
    'creative-build': 0,
    'interactive-web': 0,
    'deep-research': 0
  };

  for (const rx of CREATIVE_PATTERNS) if (rx.test(text)) scores['creative-build'] += 3;
  if (/\b(?:christmas\s+village|snowfall|orbit\s+camera|playable|mini[- ]?game|single[- ]?file\s+html)\b/i.test(text)) {
    scores['creative-build'] += 2;
  }

  for (const rx of INTERACTIVE_WEB_PATTERNS) if (rx.test(text)) scores['interactive-web'] += 2.5;
  if (host && !/(^|\.)(?:wikipedia\.org|arxiv\.org)$/i.test(host)) {
    scores['interactive-web'] += 0.8;
    if (INTERACTIVE_ACTION_CUE_RE.test(text)) scores['interactive-web'] += 0.6;
  }

  for (const rx of RESEARCH_PATTERNS) if (rx.test(text)) scores['deep-research'] += 2.5;
  const distinctDomains = new Set((text.match(MULTI_DOMAIN_RE) || []).map(d => d.toLowerCase()));
  if (distinctDomains.size >= 2 && scores['creative-build'] === 0 && scores['interactive-web'] === 0) {
    scores['deep-research'] += 2.5;
  }
  if (host && /(^|\.)(?:wikipedia\.org|arxiv\.org)$/i.test(host)) {
    scores['deep-research'] += 0.8;
    if (RESEARCH_ACTION_CUE_RE.test(text)) scores['deep-research'] += 0.7;
  }

  let bestId = null;
  let bestScore = 0;
  for (const adapter of STRATEGY_ADAPTERS) {
    if (!isEnabled(adapter.id)) continue;
    const s = scores[adapter.id] || 0;
    if (s > bestScore) {
      bestScore = s;
      bestId = adapter.id;
    }
  }
  if (!bestId || bestScore < 1.2) return null;
  return ADAPTER_BY_ID.get(bestId) || null;
}

function extractSearchTerms(goal, host) {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'make', 'build', 'create', 'please', 'want', 'need', 'can', 'you', 'would', 'like', 'some', 'show', 'tell', 'about']);
  const words = (String(goal || '').toLowerCase().match(/[a-z0-9]{3,}/g) || [])
    .filter(w => !stop.has(w))
    .slice(0, 5);
  if (host) words.unshift(host.replace(/^www\./, '').split('.')[0]);
  return [...new Set(words)].slice(0, 4).join(' ');
}

function retrieveLibraryForAdapter({ unitLibrary, adapter, goal = '', url = '', limit = 2 } = {}) {
  if (!unitLibrary || typeof unitLibrary.search !== 'function' || !adapter) return [];
  const host = hostFromUrl(url);
  const query = extractSearchTerms(goal, host);
  if (!query) return [];

  const collected = [];
  const seen = new Set();
  for (const shelf of adapter.libraryShelves || []) {
    try {
      const res = unitLibrary.search({
        query,
        shelf,
        domain: shelf === 'routine' && host ? host : undefined,
        limit: 3
      });
      const hits = Array.isArray(res?.results) ? res.results : Array.isArray(res?.entries) ? res.entries : [];
      for (const hit of hits) {
        if (!hit?.id || seen.has(hit.id)) continue;
        // Never blindly inject stale routines/references as truth; allow fresh or aging (with explicit recheck marker).
        const freshness = hit.freshness || 'fresh';
        if (freshness === 'stale' || freshness === 'needs_recheck') continue;
        seen.add(hit.id);
        collected.push({
          id: hit.id,
          shelf: hit.shelf || shelf,
          title: clean(hit.title, 90),
          stability: hit.stability || 'evolving',
          freshness,
          snippet: clean(hit.snippet || hit.content || '', 210)
        });
        if (collected.length >= limit) return collected;
      }
    } catch { /* Library search is advisory; never fail a run. */ }
  }
  return collected;
}

function buildStrategyPromptAddendum({ adapter, goal = '', url = '', libraryHits = [], specialistCue = '', maxChars = 1350 } = {}) {
  const lines = [];
  if (adapter) {
    const brief = resolveStrategyBrief({ adapter, goal, url });
    if (brief) lines.push(brief);
  }
  if (Array.isArray(libraryHits) && libraryHits.length) {
    lines.push(`[Library Shelf — proactively retrieved by ${adapter.name} Adapter:]`);
    for (const h of libraryHits) {
      const tag = h.freshness === 'aging' ? `${h.stability} · aging, recheck live` : `${h.stability} · ${h.freshness}`;
      lines.push(`- [${h.shelf} | ${tag}] ${h.title}: ${h.snippet}`);
    }
  }
  if (typeof specialistCue === 'string' && specialistCue.trim()) {
    lines.push(specialistCue.trim());
  }
  if (!lines.length) return '';
  const cap = specialistCue ? Math.max(maxChars, 1750) : maxChars;
  return lines.join('\n').slice(0, cap);
}

const SKILL_TRIGGER_PATTERNS = Object.freeze([
  { id: 'builtin-skill', rx: /\b(?:create a (?:new )?skill|build a skill|write a skill|propose a skill|turn this into a skill|save (?:this|it) as a skill)\b/i },
  { id: 'builtin-paper-reading', rx: /\b(?:scientific paper|research paper|arxiv(?:\.org)?|preprint|read (?:this|the) paper|evaluate (?:this|the) paper|paper pdf|methods and limitations)\b/i },
  { id: 'builtin-trip-planning', rx: /\b(?:flights?|airfare|hotel|itinerary|trip to|travel to|concert tickets?|weekend trip|departure airport)\b/i },
  { id: 'builtin-learning', rx: /\b(?:learning (?:system|agent|experiment|demo)|reinforcement learning|ablation|held-out|untrained vs\.? trained|homeostat|turchin|raising pip|emergent intelligence)\b/i },
  { id: 'builtin-ui', rx: /\b(?:ui review|ux review|interface review|accessibility audit|usability audit|review (?:this|the) (?:website|interface|ui|layout))\b/i },
  { id: 'builtin-clear-writing', rx: /\b(?:draft an? (?:email|letter|article|essay|blog post|chapter|newsletter|announcement)|rewrite (?:this|my) (?:draft|email|post|prose)|sound more human|natural writing)\b/i },
  { id: 'builtin-research', rx: /\b(?:deep research|structured (?:web )?data|collect listings|compare (?:grants|solicitations|vendors|options) across|evidence table)\b/i }
]);

const SKILL_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'your', 'about', 'using', 'make', 'build', 'create', 'help', 'please', 'want', 'need'
]);

function skillTokens(text = '') {
  return [...new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 3 && !SKILL_STOPWORDS.has(w))
  )];
}

function matchRelevantSkill({ goal = '', skills = [] } = {}) {
  const text = String(goal || '').trim();
  if (!text || !Array.isArray(skills) || !skills.length) return null;
  const lower = text.toLowerCase();
  const goalToks = skillTokens(text);

  // 1. Custom user skills win when their name or normalized tokens match cleanly.
  let bestCustom = null;
  let bestScore = 0;
  for (const sk of skills) {
    if (!sk || sk.builtin || !sk.id || !sk.name) continue;
    const rawName = String(sk.name).trim().toLowerCase();
    const spacedName = rawName.replace(/[-_]+/g, ' ').trim();
    if (rawName.length >= 4 && (lower.includes(rawName) || (spacedName.length >= 4 && lower.includes(spacedName)))) {
      return { id: sk.id, name: sk.name, description: sk.description || '', builtin: false };
    }
    const nameToks = skillTokens(sk.name);
    if (!nameToks.length) continue;
    const stemMatch = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b.slice(0, 5)) || b.startsWith(a.slice(0, 5))));
    let hits = 0;
    for (const nt of nameToks) {
      if (goalToks.some(gt => stemMatch(nt, gt))) hits++;
    }
    if (nameToks.length >= 2 && hits === nameToks.length && hits > bestScore) {
      bestScore = hits;
      bestCustom = sk;
    }
  }
  if (bestCustom) {
    return { id: bestCustom.id, name: bestCustom.name, description: bestCustom.description || '', builtin: false };
  }

  // 2. High-precision built-in skill triggers.
  for (const rule of SKILL_TRIGGER_PATTERNS) {
    if (!rule.rx.test(text)) continue;
    const found = skills.find(s => s && s.id === rule.id);
    if (found) {
      return { id: found.id, name: found.name, description: found.description || '', builtin: true };
    }
  }
  return null;
}

module.exports = {
  STRATEGY_ADAPTERS,
  ADAPTER_BY_ID,
  routeStrategyAdapter,
  resolveStrategyBrief,
  is3dOrVisualSceneGoal,
  isWebResearchGoal,
  isHtmlConstructionGoal,
  retrieveLibraryForAdapter,
  buildStrategyPromptAddendum,
  matchRelevantSkill
};
