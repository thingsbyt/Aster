const EMPIRICAL_TOOLS = new Set([
  'calculate_quantities',
  'sandbox_run_python',
  'run_python',
  'preview_evaluate',
  'preview_test_key',
  'preview_test_click',
  'preview_scenario',
  'preview_errors',
  'preview_audio'
]);

const HESITATION_RE = /\b(?:wait|maybe|actually|perhaps|hmm|unsure|not sure|recalculate|double[- ]check|probably|might be|assuming|let me check|let me think)\b/gi;
const REVERSAL_RE = /\b(?:wait|actually|maybe|perhaps|hmm|on second thought|or maybe|instead|never mind|hold on|not sure|unsure|double[- ]check|recalculate)\b/gi;
const DOUBT_QUESTION_RE = /(?:\?\s*(?:or|no|hmm|wait|actually|maybe|but)\b|\bor\s+#[0-9a-f]{3,8}\b|\b(?:wait|maybe|actually|hmm)\b[^.\n]{0,35}\?)/gi;
const CALC_SIGNAL_RE = /\b(?:calculat\w*|formula|equation|ratio|percent\w*|compound|interest|integral|derivative|conver\w*|velocity|acceleration|energy|joule|watt|newton|pressure|stress|torque|margin|total|sum|average|median|variance|standard deviation|probability|matrix|eigen\w*|units?|meters?|feet|kilograms?|mph|km\/h)\b|[0-9]+(?:\.[0-9]+)?\s*(?:[*\/+\-^=]|%)\s*[0-9]+/gi;
const PREVIEW_SIGNAL_RE = /\b(?:preview|render\w*|canvas|webgl|three\.js|shader|collision|hitbox|layout|css|overflow|z-index|frame rate|fps|animation|key\s*press|click|console error|viewport|bounding box|scroll|button|hud|minimap|dom)\b/gi;
const CODE_EXPERIMENT_RE = /\b(?:python|script|regex|regular expression|parse|parsing|json|csv|algorithm|edge case|off-by-one|sort\w*|filter\w*|transform\w*|data\s*set|schema|function|loop|recursion|assert\w*|unit test|test case|simulate|simulation|verify programmatically)\b/gi;

const INFO_GAIN_STOPWORDS = new Set([
  'that', 'this', 'with', 'from', 'have', 'will', 'would', 'could', 'should', 'about',
  'there', 'their', 'these', 'those', 'which', 'where', 'when', 'what', 'then', 'than',
  'them', 'they', 'into', 'onto', 'over', 'under', 'just', 'also', 'more', 'most',
  'some', 'only', 'very', 'much', 'many', 'each', 'other', 'such', 'even', 'still',
  'here', 'well', 'need', 'make', 'like', 'good', 'want', 'look', 'keep', 'using',
  'used', 'does', 'doing', 'done', 'been', 'being', 'were', 'cant', 'dont', 'wont',
  'lets', 'right', 'okay', 'fine', 'sure', 'true', 'false', 'null', 'undefined',
  'wait', 'maybe', 'actually', 'perhaps', 'hmm', 'think', 'check', 'probably', 'might',
  'unsure', 'double', 'recheck'
]);

function extractInfoGainChunk(chunk) {
  const concepts = new Set();
  const candidates = [];
  const hexes = chunk.match(/#[0-9a-f]{3,8}\b/gi) || [];
  for (const hex of hexes) {
    const normalized = hex.toLowerCase();
    concepts.add(normalized);
    candidates.push(normalized);
  }
  const nums = chunk.match(/\b\d+(?:\.\d+)?(?:px|ms|hz|fps|%|ft|m)?\b/gi) || [];
  for (const num of nums) {
    if (num.length >= 2 || num.includes('.')) {
      const token = 'num:' + num.toLowerCase();
      concepts.add(token);
      candidates.push(token);
    }
  }
  const words = chunk.toLowerCase().replace(/[^a-z0-9_]+/g, ' ').split(' ');
  for (const word of words) {
    if (word.length < 4 || INFO_GAIN_STOPWORDS.has(word) || /^\d+$/.test(word)) continue;
    concepts.add(word);
  }
  return { concepts, candidates };
}

/**
 * Deterministic, zero-token Information Gain Monitor for reasoning traces.
 * Measures marginal concept novelty across consecutive 500-character chunks
 * paired with active oscillation/option-churn so circular indecisiveness is
 * caught early while long, high-novelty engineering plans stay untouched.
 */
function measureReasoningInfoGain(text, options = {}) {
  const reasoningChars = typeof text === 'string' ? text.length : 0;
  const empty = {
    chunks: 0,
    reasoningChars,
    headNovelty: 1,
    tailNovelty: 1,
    gainDrop: 0,
    tailReversals: 0,
    totalReversals: 0,
    tailDoubtQs: 0,
    optionChurn: 0,
    lowGain: false,
    circular: false,
    abortWorthy: false
  };
  if (typeof text !== 'string' || reasoningChars < 1800) return empty;

  const CHUNK_SIZE = 500;
  const tail = text.slice(-24000);
  const chunks = [];
  for (let i = 0; i < tail.length; i += CHUNK_SIZE) {
    const slice = tail.slice(i, i + CHUNK_SIZE);
    if (slice.length >= 250) chunks.push(slice);
  }
  if (chunks.length < 4) return { ...empty, chunks: chunks.length };

  const seenConcepts = new Set();
  const novelties = [];
  const reversals = [];
  const doubtQs = [];
  const chunkCandidates = [];

  for (const chunk of chunks) {
    const { concepts, candidates } = extractInfoGainChunk(chunk);
    let fresh = 0;
    for (const concept of concepts) {
      if (!seenConcepts.has(concept)) fresh++;
    }
    novelties.push(concepts.size >= 4 ? fresh / concepts.size : 0.5);
    for (const concept of concepts) seenConcepts.add(concept);
    reversals.push((chunk.match(REVERSAL_RE) || []).length);
    doubtQs.push((chunk.match(DOUBT_QUESTION_RE) || []).length);
    chunkCandidates.push(candidates);
  }

  const headSlice = novelties.slice(1, Math.min(4, novelties.length));
  const headNovelty = headSlice.reduce((sum, v) => sum + v, 0) / Math.max(1, headSlice.length);
  const tailSlice = novelties.slice(-3);
  const tailNovelty = tailSlice.reduce((sum, v) => sum + v, 0) / tailSlice.length;
  const tailReversals = reversals.slice(-4).reduce((sum, v) => sum + v, 0);
  const totalReversals = reversals.reduce((sum, v) => sum + v, 0);
  const tailDoubtQs = doubtQs.slice(-4).reduce((sum, v) => sum + v, 0);

  const tailCandCounts = new Map();
  for (const cands of chunkCandidates.slice(-6)) {
    for (const cand of new Set(cands)) {
      tailCandCounts.set(cand, (tailCandCounts.get(cand) || 0) + 1);
    }
  }
  let optionChurn = 0;
  for (const count of tailCandCounts.values()) {
    if (count >= 3) optionChurn++;
  }

  const lowGain = Boolean(
    reasoningChars >= 2200
    && tailNovelty < 0.27
    && tailReversals >= 4
  );

  const circular = Boolean(
    reasoningChars >= 3000
    && tailNovelty < 0.27
    && tailReversals >= 5
    && (optionChurn >= 3 || tailDoubtQs >= 2 || totalReversals >= 18)
  );

  const minAbortChars = options.highEffort ? 5500 : 4500;
  const abortWorthy = Boolean(
    reasoningChars >= minAbortChars
    && tailNovelty < 0.28
    && (
      (tailNovelty < 0.27 && tailReversals >= 5 && (optionChurn >= 4 || tailDoubtQs >= 3))
      || (tailNovelty < 0.20 && tailReversals >= 6 && totalReversals >= 18)
      || (reasoningChars >= 8500 && totalReversals >= 22 && tailReversals >= 5)
    )
  );

  return {
    chunks: chunks.length,
    reasoningChars,
    headNovelty: Number(headNovelty.toFixed(3)),
    tailNovelty: Number(tailNovelty.toFixed(3)),
    gainDrop: Number((headNovelty - tailNovelty).toFixed(3)),
    tailReversals,
    totalReversals,
    tailDoubtQs,
    optionChurn,
    lowGain,
    circular,
    abortWorthy
  };
}

function countRepeatedReasoningSentences(tail) {
  const sentences = tail
    .split(/[.!?\n]+/)
    .map(s => s.toLowerCase().replace(/[^a-z0-9_ ]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(s => s.length >= 45)
    .slice(-100);
  const sets = sentences.map(s => new Set(s.split(' ').filter(w => w.length > 3)));
  let maxRepeats = 0;
  for (let i = 0; i < sets.length; i++) {
    if (sets[i].size < 5) continue;
    let repeats = 0;
    for (let j = 0; j < i; j++) {
      let common = 0;
      for (const word of sets[i]) if (sets[j].has(word)) common++;
      const union = sets[i].size + sets[j].size - common;
      if (union && common / union >= 0.83) repeats++;
    }
    if (repeats > maxRepeats) maxRepeats = repeats;
  }
  return maxRepeats;
}

function reasoningLoop(text, options = {}) {
  if (typeof text !== 'string' || text.length < 4500) return false;
  const ig = measureReasoningInfoGain(text, options);
  if (ig.abortWorthy) return true;
  if (text.length < 6500 || ig.tailNovelty >= 0.35) return false;
  const tail = text.slice(-24000);
  return countRepeatedReasoningSentences(tail) >= 4;
}

/**
 * Detect when prolonged speculative reasoning could be resolved faster and more
 * reliably through a small, executable experiment (calculation, isolated Python,
 * or automated preview test) or by committing to a sensible default when
 * circular indecisiveness stops producing new information.
 */
function detectEmpiricalOpportunity(text, context = {}) {
  const reasoningChars = typeof text === 'string' ? text.length : 0;
  const infoGain = measureReasoningInfoGain(text, { highEffort: Boolean(context.highEffort) });
  const none = {
    detected: false,
    kind: null,
    severity: 0,
    hesitationCount: 0,
    repeatedSentences: 0,
    reasoningChars,
    fromReasoningLoop: Boolean(context.fromReasoningLoop),
    infoGain,
    recommendation: ''
  };
  if (context.usedEmpiricalTool === true) return none;
  const crossTurnLowGain = Number(context.lowInfoGainStreak || 0) >= 2 && infoGain.lowGain;
  if (typeof text !== 'string' || (!context.fromReasoningLoop && !crossTurnLowGain && reasoningChars < 1800)) return none;

  const tail = text.slice(-18000);
  const hesitationCount = (tail.match(HESITATION_RE) || []).length;
  const repeatedSentences = countRepeatedReasoningSentences(tail);
  const speculativeEnough = Boolean(
    context.fromReasoningLoop
    || infoGain.circular
    || crossTurnLowGain
    || hesitationCount >= 6
    || repeatedSentences >= 2
    || (reasoningChars >= 3600 && hesitationCount >= 4)
  );
  if (!speculativeEnough) return none;

  const calcHits = (tail.match(CALC_SIGNAL_RE) || []).length;
  const previewHits = (tail.match(PREVIEW_SIGNAL_RE) || []).length;
  const codeHits = (tail.match(CODE_EXPERIMENT_RE) || []).length;
  const previewContext = Boolean(context.previewOpen || context.previewRecoverable || context.hasHtmlDraft);

  let kind = null;
  let recommendation = '';
  const skipCalc = Boolean(context.browserDiscoveryTurn === true && !context.fromReasoningLoop);
  const strongDecisionDeadlock = Boolean(
    (infoGain.circular || crossTurnLowGain)
    && (infoGain.optionChurn >= 3 || infoGain.tailDoubtQs >= 2)
    && calcHits < 4
    && codeHits < 3
    && (!previewContext || previewHits < 3)
  );

  if (strongDecisionDeadlock) {
    kind = 'decision_deadlock';
    recommendation = context.allowWeb === false
      ? 'Your reasoning stopped adding new information while weighing equivalent options. Pick one sensible documented default now and execute the next concrete step.'
      : 'Your reasoning stopped adding new information while weighing equivalent options. Pick one sensible documented default now (or run one quick check on an approved site) and execute the next concrete step.';
  } else if (previewContext && previewHits >= 3) {
    kind = 'preview_test';
    recommendation = 'Replace prolonged speculation about live app behavior with a quick automated check: run verify_preview(action="errors"), verify_preview(action="evaluate", expression=...), verify_preview(action="test_key"|"test_click"|"scenario"), or browse(action="view_page") to observe measurable results directly.';
  } else if (!skipCalc && calcHits >= 4 && calcHits >= codeHits) {
    kind = 'calculation';
    recommendation = 'Replace repeated mental arithmetic with a quick measurable calculation: call sandbox(action="calculate", steps=[...]) (or a short isolated sandbox(action="run_python") check) to verify the exact numbers directly.';
  } else if (codeHits >= 3 || (!skipCalc && calcHits >= 2 && context.fromReasoningLoop)) {
    kind = 'code_experiment';
    recommendation = 'Replace prolonged speculation with one small test. Run sandbox(action="run_python") with a short isolated script and its purpose. Never use Python to quote HTML/JS/CSS.';
  } else if (previewHits >= 4 && context.fromReasoningLoop) {
    kind = 'preview_test';
    recommendation = 'Stop speculating about rendering or interaction behavior. Preview the draft and run verify_preview(action="errors"|"evaluate"|"test_key"|"scenario") or browse(action="view_page") to test it directly.';
  } else if (infoGain.circular || crossTurnLowGain) {
    kind = 'decision_deadlock';
    recommendation = context.allowWeb === false
      ? 'Your reasoning stopped adding new information while circling over the same options. Pick one sensible documented default now and execute the next concrete step.'
      : 'Your reasoning stopped adding new information while circling over the same options. Pick one sensible documented default now (or run one quick check on an approved site) and execute the next concrete step.';
  } else {
    return { ...none, hesitationCount, repeatedSentences };
  }

  const infoGainBoost = infoGain.circular
    ? 0.25
    : (crossTurnLowGain ? 0.20 : 0);
  const severity = Math.min(1, Number((
    (context.fromReasoningLoop ? 0.55 : 0)
    + infoGainBoost
    + Math.min(0.45, hesitationCount / 20)
    + Math.min(0.35, repeatedSentences / 4)
    + Math.min(0.20, Math.max(0, reasoningChars - 1800) / 8000)
  ).toFixed(3)));

  return {
    detected: true,
    kind,
    severity,
    hesitationCount,
    repeatedSentences,
    reasoningChars,
    fromReasoningLoop: Boolean(context.fromReasoningLoop),
    infoGain,
    recommendation
  };
}

module.exports = {
  reasoningLoop,
  measureReasoningInfoGain,
  detectEmpiricalOpportunity,
  EMPIRICAL_TOOLS
};
