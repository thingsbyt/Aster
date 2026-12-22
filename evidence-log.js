'use strict';

const { randomUUID, createHash } = require('node:crypto');
const { matchSourceExcerpt, matchPageEvidence } = require('./source-excerpt');
const { containsSecret } = require('./unit-library');

const MAX_EXCERPT_CHARS = 1500;
const MIN_EXCERPT_CHARS = 8;
const MAX_NOTE_CHARS = 1200;
const MAX_PROJECT_NAME_CHARS = 120;
const MAX_SECTION_CHARS = 200;
const MAX_TITLE_CHARS = 300;
const MAX_EVIDENCE_PER_CHAT = 500;

const SENSITIVE_QUERY_PARAM_RE = /^(?:token|access_token|id_token|refresh_token|auth|auth_token|api_?key|key|secret|password|passwd|pwd|session|session_?id|sid|sig|signature|code|oauth|jwt|bearer|credential|cookie)$/i;
const TRACKING_QUERY_PARAM_RE = /^(?:utm_[a-z0-9_]+|fbclid|gclid|msclkid|mc_cid|mc_eid|ref_src|ref_url)$/i;
const SENSITIVE_EVIDENCE_PATH_RE = /(?:^|\/)(?:login|log-in|signin|sign-in|signup|sign-up|register|oauth|sso|authorize|auth|checkout|payment|billing|cart\/checkout|password|reset-password|forgot-password|account\/security|2fa|mfa|verify-identity)(?:\/|$)/i;

function normalizeTextForFingerprint(text) {
  return String(text || '')
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function sanitizeEvidenceUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return '';
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return '';
  if (parsed.username || parsed.password) {
    parsed.username = '';
    parsed.password = '';
  }
  const kept = new URLSearchParams();
  for (const [k, v] of parsed.searchParams.entries()) {
    if (SENSITIVE_QUERY_PARAM_RE.test(k)) continue;
    kept.append(k, v);
  }
  parsed.search = kept.toString() ? `?${kept.toString()}` : '';
  return parsed.href;
}

function canonicalizeEvidenceUrl(rawUrl) {
  const clean = sanitizeEvidenceUrl(rawUrl);
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    const kept = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      if (TRACKING_QUERY_PARAM_RE.test(k) || SENSITIVE_QUERY_PARAM_RE.test(k)) continue;
      kept.push([k, v]);
    }
    kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const sp = new URLSearchParams(kept);
    parsed.search = sp.toString() ? `?${sp.toString()}` : '';
    return parsed.href;
  } catch {
    return clean.toLowerCase();
  }
}

function isSensitiveEvidenceUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return true;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return true;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return true;
  if (parsed.username || parsed.password) return true;
  if (SENSITIVE_EVIDENCE_PATH_RE.test(parsed.pathname)) return true;
  return false;
}

function computeEvidenceFingerprint(url, excerpt) {
  const canonUrl = canonicalizeEvidenceUrl(url);
  const normText = normalizeTextForFingerprint(excerpt);
  return createHash('sha256').update(`${canonUrl}\n${normText}`).digest('hex').slice(0, 24);
}

function formatEvidenceRef(index) {
  const n = Math.max(1, Number(index) || 1);
  return `EV-${String(n).padStart(2, '0')}`;
}

function nextEvidenceRef(existing = []) {
  let maxNum = 0;
  for (const item of Array.isArray(existing) ? existing : []) {
    const m = /^EV-(\d+)$/i.exec(String(item?.ref || ''));
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return formatEvidenceRef(Math.max(maxNum, (existing || []).length) + 1);
}

function cleanSingleLine(val, maxLen) {
  return String(val ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function checkNoSecrets(fields) {
  for (const [label, value] of Object.entries(fields || {})) {
    if (typeof value !== 'string' || !value.trim()) continue;
    if (containsSecret(value)) {
      throw new Error(`Refused to save evidence: ${label} looks like a secret or credential.`);
    }
  }
}

function normalizeEvidenceRecord(raw, { chatId = null, chatTitle = '', defaultProjectName = '', fallbackIndex = 1 } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const originalEvidence = String(raw.originalEvidence ?? raw.excerpt ?? '');
  const whyCollected = String(raw.whyCollected ?? raw.note ?? '');
  const pageTitle = String(raw.pageTitle ?? raw.title ?? '').slice(0, MAX_TITLE_CHARS);
  const collectedAt = String(raw.collectedAt ?? raw.recorded ?? new Date().toISOString());
  const projectName = cleanSingleLine(
    raw.projectName || defaultProjectName || chatTitle || 'Untitled Project',
    MAX_PROJECT_NAME_CHARS
  ) || 'Untitled Project';
  const url = String(raw.url || '');
  const ref = /^EV-\d+$/i.test(String(raw.ref || '')) ? String(raw.ref).toUpperCase() : formatEvidenceRef(fallbackIndex);
  const fingerprint = typeof raw.fingerprint === 'string' && raw.fingerprint
    ? raw.fingerprint
    : computeEvidenceFingerprint(url, originalEvidence);
  return {
    id: String(raw.id || randomUUID()),
    ref,
    chatId: raw.chatId || chatId || null,
    projectName,
    originalEvidence,
    excerpt: originalEvidence,
    url,
    pageTitle,
    title: pageTitle,
    collectedAt,
    recorded: collectedAt,
    whyCollected,
    note: whyCollected,
    section: String(raw.section || '').slice(0, MAX_SECTION_CHARS),
    offset: Number.isInteger(raw.offset) ? raw.offset : null,
    sourceType: String(raw.sourceType || 'source_page'),
    capturedBy: raw.capturedBy === 'user' ? 'user' : 'agent',
    ...(raw.updatedAt ? { updatedAt: String(raw.updatedAt) } : {}),
    fingerprint
  };
}

function buildEvidenceRecord(input, { existing = [], chatId = null, chatTitle = '', defaultProjectName = '' } = {}) {
  if (!input || typeof input !== 'object') throw new Error('Invalid evidence.');
  const rawUrl = typeof input.url === 'string' ? input.url.trim() : '';
  if (!rawUrl) throw new Error('Invalid evidence.');
  if (isSensitiveEvidenceUrl(rawUrl)) {
    throw new Error('Refused to save evidence from a sensitive authentication, account-security, or payment/checkout URL.');
  }
  const url = sanitizeEvidenceUrl(rawUrl) || rawUrl;
  const originalEvidence = String(input.originalEvidence ?? input.excerpt ?? '').trim();
  const whyCollected = String(input.whyCollected ?? input.note ?? '').trim();
  if (!originalEvidence || originalEvidence.length > MAX_EXCERPT_CHARS) {
    throw new Error(`Invalid evidence: original excerpt must be 1–${MAX_EXCERPT_CHARS} characters.`);
  }
  if (typeof (input.whyCollected ?? input.note ?? '') !== 'string' || whyCollected.length > MAX_NOTE_CHARS) {
    throw new Error(`Invalid evidence: note must be under ${MAX_NOTE_CHARS} characters.`);
  }
  const pageTitle = cleanSingleLine(input.pageTitle ?? input.title ?? '', MAX_TITLE_CHARS);
  const section = cleanSingleLine(input.section ?? '', MAX_SECTION_CHARS);
  const projectName = cleanSingleLine(
    input.projectName || defaultProjectName || chatTitle || 'Untitled Project',
    MAX_PROJECT_NAME_CHARS
  ) || 'Untitled Project';

  checkNoSecrets({
    excerpt: originalEvidence,
    note: whyCollected,
    title: pageTitle,
    section,
    projectName
  });

  const now = new Date().toISOString();
  const fingerprint = computeEvidenceFingerprint(url, originalEvidence);
  const dup = (Array.isArray(existing) ? existing : []).find(e => {
    const fp = e?.fingerprint || computeEvidenceFingerprint(e?.url || '', e?.originalEvidence ?? e?.excerpt ?? '');
    return fp === fingerprint;
  });
  if (dup) {
    const normalized = normalizeEvidenceRecord(dup, { chatId, chatTitle, defaultProjectName });
    let noteUpdated = false;
    if (whyCollected) {
      const prevNorm = normalizeTextForFingerprint(normalized.whyCollected);
      const nextNorm = normalizeTextForFingerprint(whyCollected);
      if (nextNorm && !prevNorm.includes(nextNorm)) {
        const merged = normalized.whyCollected
          ? `${normalized.whyCollected} | ${whyCollected}`.slice(0, MAX_NOTE_CHARS)
          : whyCollected;
        normalized.whyCollected = merged;
        normalized.note = merged;
        normalized.updatedAt = now;
        noteUpdated = true;
      }
    }
    return { record: normalized, duplicate: true, noteUpdated, existingId: dup.id };
  }

  const record = {
    id: randomUUID(),
    ref: nextEvidenceRef(existing),
    ...(chatId ? { chatId } : {}),
    projectName,
    originalEvidence,
    excerpt: originalEvidence,
    url,
    pageTitle,
    title: pageTitle,
    collectedAt: now,
    recorded: now,
    whyCollected,
    note: whyCollected,
    section,
    offset: Number.isInteger(input.offset) ? input.offset : null,
    sourceType: String(input.sourceType || 'source_page'),
    capturedBy: input.capturedBy === 'user' ? 'user' : 'agent',
    fingerprint
  };
  return { record, duplicate: false, noteUpdated: false, existingId: null };
}

/**
 * Host-assisted copy-paste clipper:
 * 1) Exact / normalized substring (`excerpt`)
 * 2) Anchor span (`start_text` + `end_text`) — slices verbatim text from start_text through end_text
 * 3) Passage clip (`contains`) — finds the verbatim sentence/line/paragraph containing a short phrase
 */
function clipFromSourceText(sourceText, { excerpt, startText, endText, contains, maxChars = MAX_EXCERPT_CHARS } = {}) {
  if (typeof sourceText !== 'string' || !sourceText.trim()) return null;
  const cap = Math.max(MIN_EXCERPT_CHARS, Math.min(MAX_EXCERPT_CHARS, Number(maxChars) || MAX_EXCERPT_CHARS));

  // Mode 1: Direct excerpt match
  if (typeof excerpt === 'string' && excerpt.trim()) {
    const m = matchSourceExcerpt(sourceText, excerpt);
    if (!m) return null;
    if (m.excerpt.length > cap) return { error: `The matched passage is ${m.excerpt.length} characters (limit ${cap}); clip a shorter range.` };
    return { excerpt: m.excerpt, offset: m.offset, mode: 'excerpt' };
  }

  // Mode 2: Anchor span (start_text .. end_text)
  if (typeof startText === 'string' && startText.trim() && typeof endText === 'string' && endText.trim()) {
    const startMatch = matchSourceExcerpt(sourceText, startText);
    if (!startMatch) return null;
    const afterStart = sourceText.slice(startMatch.offset);
    const endMatch = matchSourceExcerpt(afterStart, endText);
    if (!endMatch) return null;
    const endPos = startMatch.offset + endMatch.offset + endMatch.excerpt.length;
    const clipped = sourceText.slice(startMatch.offset, endPos).trim();
    if (!clipped) return null;
    if (clipped.length > cap) {
      return { error: `The span from "${startText.slice(0, 40)}" to "${endText.slice(0, 40)}" is ${clipped.length} characters (limit ${cap}); choose closer anchors.` };
    }
    return { excerpt: clipped, offset: startMatch.offset, mode: 'span' };
  }

  // Mode 3: Passage around a distinctive phrase (`contains`)
  if (typeof contains === 'string' && contains.trim().length >= 3) {
    const hit = matchSourceExcerpt(sourceText, contains);
    if (!hit) return null;
    const hitStart = hit.offset;
    const hitEnd = hit.offset + hit.excerpt.length;
    const targetWindow = Math.min(cap, 650);

    // Expand to enclosing paragraph/line boundaries if reasonably sized
    let left = sourceText.lastIndexOf('\n', hitStart - 1);
    left = left < 0 ? 0 : left + 1;
    let right = sourceText.indexOf('\n', hitEnd);
    right = right < 0 ? sourceText.length : right;

    if (right - left > targetWindow) {
      // Narrow to sentence boundaries around hit
      const half = Math.floor((targetWindow - hit.excerpt.length) / 2);
      left = Math.max(0, hitStart - Math.max(80, half));
      right = Math.min(sourceText.length, hitEnd + Math.max(80, half));
      // Snap cleanly to whitespace so we don't slice words
      if (left > 0) {
        const ws = sourceText.indexOf(' ', left);
        if (ws > 0 && ws < hitStart) left = ws + 1;
      }
      if (right < sourceText.length) {
        const ws = sourceText.lastIndexOf(' ', right);
        if (ws > hitEnd) right = ws;
      }
    }
    const clipped = sourceText.slice(left, right).trim();
    if (!clipped || clipped.length > cap) return null;
    return { excerpt: clipped, offset: left, mode: 'contains' };
  }

  return null;
}

function clipFromPage(page, spec = {}) {
  if (!page || typeof page !== 'object') return null;
  if (typeof spec.excerpt === 'string' && spec.excerpt.trim()) {
    const direct = matchPageEvidence(page, spec.excerpt);
    if (direct) return { ...direct, mode: 'excerpt' };
  }
  const bodyClip = clipFromSourceText(page.text || '', spec);
  if (bodyClip) return bodyClip;
  if (Array.isArray(page.controlLabels) && (spec.contains || (spec.startText && spec.endText))) {
    for (const label of page.controlLabels) {
      const m = clipFromSourceText(label, spec);
      if (m && !m.error) return { ...m, sourceField: 'control_label' };
    }
  }
  if (page.title && (spec.excerpt || spec.contains)) {
    const m = clipFromSourceText(page.title, spec);
    if (m && !m.error) return { ...m, sourceField: 'title' };
  }
  return null;
}

function searchEvidenceRecords(records, { query = '', project = '', domain = '', ref = '', limit = 25 } = {}) {
  const list = Array.isArray(records) ? records : [];
  const cleanRef = String(ref || '').trim().toUpperCase();
  const cleanProject = String(project || '').trim().toLowerCase();
  const cleanDomain = String(domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  const cleanQuery = String(query || '').trim().toLowerCase();
  const tokens = cleanQuery ? [...new Set(cleanQuery.split(/[\s,;:()[\]{}]+/).filter(t => t.length >= 2))] : [];
  const cap = Math.max(1, Math.min(100, Number(limit) || 25));

  const scored = [];
  for (const item of list) {
    if (!item) continue;
    if (cleanRef && String(item.ref || '').toUpperCase() !== cleanRef && String(item.id || '').toUpperCase() !== cleanRef) {
      continue;
    }
    if (cleanProject && !String(item.projectName || '').toLowerCase().includes(cleanProject)) {
      continue;
    }
    if (cleanDomain) {
      let host = '';
      try { host = new URL(item.url).hostname.toLowerCase().replace(/^www\./, ''); } catch {}
      if (!host || (host !== cleanDomain && !host.endsWith(`.${cleanDomain}`))) continue;
    }

    if (!cleanQuery) {
      scored.push({ item, score: 1 });
      continue;
    }

    const refStr = String(item.ref || '').toLowerCase();
    const orig = String(item.originalEvidence ?? item.excerpt ?? '').toLowerCase();
    const why = String(item.whyCollected ?? item.note ?? '').toLowerCase();
    const title = String(item.pageTitle ?? item.title ?? '').toLowerCase();
    const proj = String(item.projectName || '').toLowerCase();
    const url = String(item.url || '').toLowerCase();
    const sec = String(item.section || '').toLowerCase();
    const haystack = `${refStr}\n${proj}\n${title}\n${sec}\n${orig}\n${why}\n${url}`;

    let score = 0;
    if (refStr === cleanQuery) score += 20;
    if (orig.includes(cleanQuery)) score += 10;
    if (why.includes(cleanQuery)) score += 7;
    if (title.includes(cleanQuery) || proj.includes(cleanQuery)) score += 6;
    if (url.includes(cleanQuery) || sec.includes(cleanQuery)) score += 4;

    let tokenHits = 0;
    for (const tok of tokens) {
      if (haystack.includes(tok)) {
        tokenHits++;
        score += orig.includes(tok) ? 3 : (why.includes(tok) || title.includes(tok) ? 2 : 1);
      }
    }
    if (score > 0 && (!tokens.length || tokenHits >= Math.ceil(tokens.length * 0.5) || haystack.includes(cleanQuery))) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || String(b.item.collectedAt || b.item.recorded || '').localeCompare(String(a.item.collectedAt || a.item.recorded || '')));
  return {
    total: scored.length,
    returned: Math.min(cap, scored.length),
    records: scored.slice(0, cap).map(x => x.item)
  };
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function exportEvidence(records, format = 'markdown', { title = 'Aster Evidence Log', exportedAt = new Date().toISOString() } = {}) {
  const fmt = String(format || 'markdown').toLowerCase();
  const list = Array.isArray(records) ? records : [];

  if (fmt === 'json') {
    return {
      ext: 'json',
      mime: 'application/json',
      content: JSON.stringify({
        title,
        exportedAt,
        count: list.length,
        evidence: list.map(r => ({
          ref: r.ref,
          id: r.id,
          projectName: r.projectName,
          originalEvidence: r.originalEvidence ?? r.excerpt ?? '',
          whyCollected: r.whyCollected ?? r.note ?? '',
          url: r.url,
          pageTitle: r.pageTitle ?? r.title ?? '',
          section: r.section || '',
          collectedAt: r.collectedAt ?? r.recorded ?? '',
          sourceType: r.sourceType || 'source_page',
          capturedBy: r.capturedBy || 'agent'
        }))
      }, null, 2)
    };
  }

  if (fmt === 'csv') {
    const header = ['Ref', 'Project', 'Original Evidence', 'Why Collected', 'Source URL', 'Page Title', 'Section', 'Collected At', 'Source Type', 'Captured By'];
    const rows = [header.map(escapeCsvCell).join(',')];
    for (const r of list) {
      rows.push([
        r.ref || '',
        r.projectName || '',
        r.originalEvidence ?? r.excerpt ?? '',
        r.whyCollected ?? r.note ?? '',
        r.url || '',
        r.pageTitle ?? r.title ?? '',
        r.section || '',
        r.collectedAt ?? r.recorded ?? '',
        r.sourceType || 'source_page',
        r.capturedBy || 'agent'
      ].map(escapeCsvCell).join(','));
    }
    return { ext: 'csv', mime: 'text/csv', content: rows.join('\r\n') + '\r\n' };
  }

  if (fmt === 'markdown' || fmt === 'md') {
    const lines = [
      `# ${title}`,
      '',
      `- Exported: ${exportedAt}`,
      `- Records: ${list.length}`,
      ''
    ];
    if (!list.length) {
      lines.push('_No recorded evidence._', '');
    } else {
      for (const r of list) {
        const heading = `## [${r.ref || 'EV'}] ${r.pageTitle || r.title || r.url || 'Untitled source'}`;
        lines.push(heading);
        lines.push(`- **Project:** ${r.projectName || 'Untitled Project'}`);
        lines.push(`- **Source:** ${r.url || '(none)'}`);
        if (r.section) lines.push(`- **Section:** ${r.section}`);
        lines.push(`- **Collected:** ${r.collectedAt || r.recorded || ''} (${r.capturedBy === 'user' ? 'User clip' : 'Agent clip'} · ${r.sourceType || 'source_page'})`);
        lines.push('');
        lines.push('**Original Evidence (verbatim):**');
        const quoteLines = String(r.originalEvidence ?? r.excerpt ?? '').split(/\r?\n/);
        for (const ql of quoteLines) lines.push(`> ${ql}`);
        lines.push('');
        lines.push(`**Why Collected / Interpretation:** ${r.whyCollected || r.note || '_(none)_'}`);
        lines.push('');
      }
    }
    return { ext: 'md', mime: 'text/markdown', content: lines.join('\n') };
  }

  throw new Error('Choose markdown, csv, or json export format.');
}

module.exports = {
  MAX_EXCERPT_CHARS,
  MIN_EXCERPT_CHARS,
  MAX_NOTE_CHARS,
  MAX_PROJECT_NAME_CHARS,
  MAX_SECTION_CHARS,
  MAX_TITLE_CHARS,
  MAX_EVIDENCE_PER_CHAT,
  normalizeTextForFingerprint,
  sanitizeEvidenceUrl,
  canonicalizeEvidenceUrl,
  isSensitiveEvidenceUrl,
  computeEvidenceFingerprint,
  formatEvidenceRef,
  nextEvidenceRef,
  normalizeEvidenceRecord,
  buildEvidenceRecord,
  clipFromSourceText,
  clipFromPage,
  searchEvidenceRecords,
  exportEvidence
};
