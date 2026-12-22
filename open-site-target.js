'use strict';

// Pure helper for validating and resolving browse(action="open_site") targets.
// Allows jumping directly to URLs already observed on already-approved domains
// (or explicitly supplied by the user) without reopening the homepage, while
// strictly preserving Sites approvals, task scope, no-login rules, and publicUrl checks.

const MAX_OBSERVED_URLS = 2000;
const BENIGN_TRACKING_PARAM_KEYS = new Set([
  'fbclid', 'gclid', 'dclid', 'msclkid', 'yclid',
  'mc_cid', 'mc_eid', 'igshid', 'si', '_hsenc', '_hsmi',
  'mkt_tok', 'trk', 'trkcampaign', 'trkinfo', 'referrer'
]);
const BENIGN_NAV_TAG_PARAM_KEYS = new Set(['from', 'ref', 'ref_']);
const BENIGN_NAV_TAG_VALUE_RE = /^[a-z][a-z0-9_-]{0,31}$/i;
const AMAZON_HOST_RE = /(?:^|\.)amazon\.[a-z.]{2,6}$/i;
const AMAZON_REF_PATH_RE = /\/ref=[a-z0-9._-]{1,64}\/?$/i;
const AMAZON_ASIN_PATH_RE = /^(?:\/[^/]+)?\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/ref=[a-z0-9._-]{1,64})?\/?$/i;

function isBenignTrackingParam(rawKey, rawVal) {
  const key = String(rawKey || '').toLowerCase().trim();
  if (!key) return false;
  if (key.startsWith('utm_')) return true;
  if (BENIGN_TRACKING_PARAM_KEYS.has(key)) return true;
  if (BENIGN_NAV_TAG_PARAM_KEYS.has(key)) {
    const val = String(rawVal || '').trim();
    return !val || BENIGN_NAV_TAG_VALUE_RE.test(val);
  }
  return false;
}

function canonicalUrlKey(raw, publicUrl) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const safe = publicUrl(raw.trim());
    const u = new URL(safe);
    u.hash = '';
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    }
    return u.href;
  } catch {
    return '';
  }
}

function stripBenignTrackingParamsUrl(raw, publicUrl) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const safe = publicUrl(raw.trim());
    const u = new URL(safe);
    u.hash = '';
    let removed = false;
    if (AMAZON_HOST_RE.test(u.hostname) && AMAZON_REF_PATH_RE.test(u.pathname)) {
      u.pathname = u.pathname.replace(AMAZON_REF_PATH_RE, '') || '/';
      removed = true;
    }
    if (u.search) {
      const kept = [];
      for (const [k, v] of u.searchParams.entries()) {
        if (isBenignTrackingParam(k, v)) {
          removed = true;
        } else {
          kept.push([k, v]);
        }
      }
      if (removed) {
        u.search = '';
        for (const [k, v] of kept) u.searchParams.append(k, v);
      }
    }
    if (!removed) return '';
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    }
    // Never authorize a bare root homepage alias from a stripped query string or /ref= suffix; require a non-root path or remaining query.
    if ((u.pathname === '/' || u.pathname === '') && !u.search) return '';
    return u.href;
  } catch {
    return '';
  }
}

function cleanUrlAliases(raw, publicUrl) {
  const aliases = [];
  const push = candidate => {
    if (candidate && !aliases.includes(candidate)) aliases.push(candidate);
  };
  const stripped = stripBenignTrackingParamsUrl(raw, publicUrl);
  push(stripped);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const safe = publicUrl(raw.trim());
      const u = new URL(safe);
      u.hash = '';
      if (AMAZON_HOST_RE.test(u.hostname)) {
        const asinMatch = u.pathname.match(AMAZON_ASIN_PATH_RE);
        if (asinMatch) {
          const asin = asinMatch[1].toUpperCase();
          const cleanPath = u.pathname.replace(AMAZON_REF_PATH_RE, '').replace(/\/+$/, '') || '/';
          if (cleanPath !== '/') {
            const noQuerySamePath = new URL(u.origin + cleanPath).href;
            push(noQuerySamePath);
          }
          const canonicalAsin = new URL(`${u.origin}/dp/${asin}`).href;
          push(canonicalAsin);
        }
      }
    } catch {}
  }
  return aliases;
}

function extractUrlsFromText(text, publicUrl) {
  if (typeof text !== 'string' || !text.includes('://')) return [];
  const matches = text.match(/https?:\/\/[^\s<>"'`]+/gi) || [];
  const out = [];
  for (let raw of matches) {
    // Trim common trailing prose punctuation without breaking balanced parens.
    while (raw.length > 8 && /[.,;:!?"'\]>}]$/.test(raw)) raw = raw.slice(0, -1);
    while (raw.endsWith(')') && (raw.match(/\(/g) || []).length < (raw.match(/\)/g) || []).length) {
      raw = raw.slice(0, -1);
    }
    const key = canonicalUrlKey(raw, publicUrl);
    if (key) out.push(key);
  }
  return out;
}

class ObservedUrlLedger {
  constructor(publicUrl) {
    this.publicUrl = publicUrl;
    this.entries = new Map(); // canonicalKey -> exact clean href
    this.cleanAliases = new Map(); // tracking-stripped canonicalKey -> clean href (one-way: observed -> cleaner only)
  }

  clear() {
    this.entries.clear();
    this.cleanAliases.clear();
  }

  add(raw) {
    const key = canonicalUrlKey(raw, this.publicUrl);
    if (!key) return null;
    if (!this.entries.has(key) && this.entries.size >= MAX_OBSERVED_URLS) {
      const oldest = this.entries.keys().next().value;
      if (oldest) this.entries.delete(oldest);
    }
    // Preserve the first/latest sanitized URL without fragment.
    let clean = key;
    try {
      const u = new URL(this.publicUrl(String(raw).trim()));
      u.hash = '';
      clean = u.href;
    } catch {}
    this.entries.set(key, clean);
    // One-way tracking-param and Amazon /ref=... normalization: observing ?from=home / utm_* or /dp/ASIN/ref=sr_1_1
    // also authorizes the cleaner URL without them, while never authorizing invented query parameters or unvisited ASINs.
    for (const alias of cleanUrlAliases(clean, this.publicUrl)) {
      if (alias && alias !== key) {
        if (!this.cleanAliases.has(alias) && this.cleanAliases.size >= MAX_OBSERVED_URLS) {
          const oldestAlias = this.cleanAliases.keys().next().value;
          if (oldestAlias) this.cleanAliases.delete(oldestAlias);
        }
        if (!this.cleanAliases.has(alias)) {
          this.cleanAliases.set(alias, alias);
        }
      }
    }
    return clean;
  }

  addMany(urls) {
    if (!Array.isArray(urls)) return;
    for (const u of urls) this.add(u);
  }

  addFromText(text) {
    for (const u of extractUrlsFromText(text, this.publicUrl)) this.add(u);
  }

  has(raw) {
    const key = canonicalUrlKey(raw, this.publicUrl);
    return Boolean(key && (this.entries.has(key) || this.cleanAliases.has(key)));
  }

  get(raw) {
    const key = canonicalUrlKey(raw, this.publicUrl);
    if (!key) return null;
    return this.entries.get(key) || this.cleanAliases.get(key) || null;
  }

  size() {
    return this.entries.size;
  }
}

const SEARCH_QUERY_PARAM_KEYS = new Set([
  'q', 'query', 'k', 'keyword', 'keywords', 'term', 'terms',
  'search', 's', 'st', 'text', '_nkw', 'nkw', 'search_query',
  'searchterm', 'search_term', 'filter', 'find'
]);

function extractFabricatedSearchQuery(parsedUrl) {
  if (!parsedUrl || typeof parsedUrl !== 'object') return { isSearchLike: false, query: '' };
  try {
    const path = String(parsedUrl.pathname || '').toLowerCase();
    const params = parsedUrl.searchParams;
    let found = '';
    if (params && typeof params.entries === 'function') {
      for (const [rawKey, rawVal] of params.entries()) {
        const key = String(rawKey || '').toLowerCase().trim();
        if (!SEARCH_QUERY_PARAM_KEYS.has(key)) continue;
        const cleaned = String(rawVal || '')
          .replace(/[\x00-\x1f\x7f"\\]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
        if (cleaned) {
          found = cleaned;
          break;
        }
      }
    }
    const pathLooksSearch = /(?:^|\/)(?:search|searchpage|sch|find|results)(?:\/|\.|$)|^\/s$/i.test(path);
    return {
      isSearchLike: Boolean(found || (pathLooksSearch && String(parsedUrl.search || '').length > 1)),
      query: found
    };
  } catch {
    return { isSearchLike: false, query: '' };
  }
}

function unobservedUrlRecoveryMessage({ parsed, host, mode = 'open_site' } = {}) {
  const cleanHost = String(host || '').trim() || 'the site';
  const { query } = extractFabricatedSearchQuery(parsed);
  const prefix = mode === 'parallel'
    ? 'Parallel deep-page reads are limited to URLs already observed on an approved site.'
    : 'Direct URL jump is limited to URLs already observed on an approved site (or provided by the user).';
  if (query) {
    const tail = mode === 'parallel' ? ' to get real observed URLs first.' : '.';
    return `${prefix} Do NOT guess or retry search URLs on ${cleanHost}—pivot immediately to browse(action="search_web", queries=["site:${cleanHost} ${query}"]) or browse(action="search_site", domain="${cleanHost}", query="${query}")${tail}`;
  }
  const fallback = mode === 'parallel'
    ? `or open the domain homepage ${cleanHost} first.`
    : `or browse(action="open_site", domain="${cleanHost}") first.`;
  const local=mode==='parallel'?'':' For the current site, inspect read_page and prefer a matching observed public link with click_link(number, expected_url). Never infer a destination from a label.';
  return `${prefix}${local} Do NOT guess deep or search URLs on ${cleanHost}. If necessary use browse(action="search_web", queries=["site:${cleanHost} ..."]), browse(action="search_site", domain="${cleanHost}", query="..."), ${fallback}`;
}

function isFullOrDeepUrlInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  return /^https?:\/\//i.test(s) || /[/?#]/.test(s);
}

function resolveOpenSiteTarget({
  domain = '',
  url = '',
  siteGate,
  observedUrls,
  publicUrl,
  siteDomain
} = {}) {
  const rawUrl = typeof url === 'string' ? url.trim() : '';
  const rawDomain = typeof domain === 'string' ? domain.trim() : '';

  // Case 1: Full or deep URL supplied via args.url OR accidentally via args.domain.
  const candidateRaw = rawUrl || (isFullOrDeepUrlInput(rawDomain) ? rawDomain : '');
  if (candidateRaw) {
    const normalizedInput = /^https?:\/\//i.test(candidateRaw) ? candidateRaw : `https://${candidateRaw}`;
    const safeUrl = publicUrl(normalizedInput);
    const parsed = new URL(safeUrl);
    parsed.hash = '';
    const host = siteDomain(parsed.href);

    // A site preference is a default for site search, never a URL rewrite.
    if (!siteGate.inScope(parsed.href)) throw new Error('This task is restricted to the sites you specified. Do not open another site.');

    const isHomepage = (parsed.pathname === '/' || parsed.pathname === '') && !parsed.search;
    if (isHomepage) {
      return {
        targetUrl: `https://${host}/`,
        host,
        mode: 'homepage'
      };
    }

    // Deep URL jump: strictly require already-approved domain + scope + no-auth + observed URL.
    if (siteGate.authDenied(parsed.href)) {
      throw new Error('You asked me not to log in; I will not open a sign-in page.');
    }
    if (siteGate.denied?.has(host)) {
      throw new Error('This site was declined. Do not request it again in this task.');
    }
    if (!siteGate.allowed(parsed.href)) {
      throw new Error(`Direct URL jump requires an already-approved domain (${host}). Open the domain or approve it in Sites first.`);
    }
    const matched = observedUrls?.get?.(parsed.href);
    if (!matched) {
      throw new Error(unobservedUrlRecoveryMessage({ parsed, host, mode: 'open_site' }));
    }
    return {
      targetUrl: matched,
      host,
      mode: 'observed_url'
    };
  }

  // Case 2: Classic domain homepage navigation.
  let cleanDomain = rawDomain.toLowerCase().replace(/^www\./, '');
  if (!cleanDomain) {
    throw new Error('open_site requires a domain or an observed url.');
  }
  if (!siteGate.inScope('https://'+cleanDomain+'/')) throw new Error('This task is restricted to the sites you specified. Do not open another site.');
  return {
    targetUrl: `https://${cleanDomain}/`,
    host: cleanDomain,
    mode: 'homepage'
  };
}

function resolveParallelReadTargets({
  urls = [],
  lastLinks = [],
  observedUrls = null,
  siteGate,
  publicUrl,
  siteDomain,
  maxTargets = 4
} = {}) {
  if (!Array.isArray(urls) || urls.length < 2 || urls.length > maxTargets) {
    throw new Error(`Choose between 2 and ${maxTargets} distinct URLs or approved domains.`);
  }
  const seen = new Set();
  const linkSet = new Set();
  for (const l of (Array.isArray(lastLinks) ? lastLinks : [])) {
    const exact = canonicalUrlKey(l?.href, publicUrl);
    if (exact) linkSet.add(exact);
    for (const alias of cleanUrlAliases(l?.href, publicUrl)) linkSet.add(alias);
  }
  const targets = [];
  for (const raw of urls) {
    if (typeof raw !== 'string' || !raw.trim()) {
      throw new Error('Each parallel source must be a non-empty URL or domain name.');
    }
    const trimmed = raw.trim();
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const safeUrl = publicUrl(normalized);
    const parsed = new URL(safeUrl);
    parsed.hash = '';
    const host = siteDomain(parsed.href);
    const key = canonicalUrlKey(parsed.href, publicUrl);
    if (!key) throw new Error(`Invalid public source URL: ${trimmed}`);
    if (seen.has(key)) throw new Error('Choose distinct sources for parallel reading.');
    seen.add(key);

    if (siteGate.authDenied(parsed.href)) {
      throw new Error('You asked me not to log in; parallel readers will not open a sign-in page.');
    }
    if (!siteGate.inScope(parsed.href)) {
      throw new Error('Parallel reads must stay within the sites allowed for this task.');
    }
    if (siteGate.denied?.has(host)) {
      throw new Error(`The site ${host} was declined. Do not request it again in this task.`);
    }

    const isHomepage = (parsed.pathname === '/' || parsed.pathname === '') && !parsed.search;
    if (isHomepage) {
      const approved = siteGate.allowed(parsed.href);
      if (!approved && siteGate.blockNewSites) {
        throw new Error(`New site requests are blocked for this session (${host} is not approved).`);
      }
      targets.push({
        url: `https://${host}/`,
        host,
        isHomepage: true,
        needsApproval: !approved
      });
      continue;
    }

    if (!siteGate.allowed(parsed.href)) {
      throw new Error(`Parallel deep-page reads require an already-approved domain (${host}).`);
    }
    const matchedObserved = observedUrls?.get?.(parsed.href) || null;
    if (!linkSet.has(key) && !matchedObserved) {
      throw new Error(unobservedUrlRecoveryMessage({ parsed, host, mode: 'parallel' }));
    }
    targets.push({
      url: matchedObserved || parsed.href,
      host,
      isHomepage: false,
      needsApproval: false
    });
  }
  return targets;
}

function hasApprovedParentDomain(host, siteGate) {
  try {
    const approved = typeof siteGate?.list === 'function' ? siteGate.list() : [];
    const clean = String(host || '').toLowerCase().replace(/^www\./, '');
    return approved.some(d => {
      const base = String(d || '').toLowerCase().replace(/^www\./, '');
      return base && clean.endsWith('.' + base);
    });
  } catch {
    return false;
  }
}

function resolveParallelReadBatch({
  urls = [],
  lastLinks = [],
  observedUrls = null,
  siteGate,
  publicUrl,
  siteDomain,
  maxTargets = 4,
  minTargets = 1
} = {}) {
  if (!Array.isArray(urls) || urls.length < minTargets || urls.length > maxTargets) {
    throw new Error(`Choose between ${minTargets} and ${maxTargets} distinct URLs or approved domains.`);
  }
  const seen = new Set();
  const linkSet = new Set();
  for (const l of (Array.isArray(lastLinks) ? lastLinks : [])) {
    const exact = canonicalUrlKey(l?.href, publicUrl);
    if (exact) linkSet.add(exact);
    for (const alias of cleanUrlAliases(l?.href, publicUrl)) linkSet.add(alias);
  }
  const items = [];
  for (let index = 0; index < urls.length; index++) {
    const raw = urls[index];
    try {
      if (typeof raw !== 'string' || !raw.trim()) {
        throw new Error('Each parallel source must be a non-empty URL or domain name.');
      }
      const trimmed = raw.trim();
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const safeUrl = publicUrl(normalized);
      const parsed = new URL(safeUrl);
      parsed.hash = '';
      const host = siteDomain(parsed.href);
      const key = canonicalUrlKey(parsed.href, publicUrl);
      if (!key) throw new Error(`Invalid public source URL: ${trimmed}`);
      if (seen.has(key)) throw new Error('Choose distinct sources for parallel reading.');
      seen.add(key);

      if (siteGate.authDenied(parsed.href)) {
        throw new Error('You asked me not to log in; parallel readers will not open a sign-in page.');
      }
      if (!siteGate.inScope(parsed.href)) {
        throw new Error('Parallel reads must stay within the sites allowed for this task.');
      }
      if (siteGate.denied?.has(host)) {
        throw new Error(`The site ${host} was declined. Do not request it again in this task.`);
      }

      const isHomepage = (parsed.pathname === '/' || parsed.pathname === '') && !parsed.search;
      if (isHomepage) {
        const approved = siteGate.allowed(parsed.href);
        if (!approved && siteGate.blockNewSites) {
          throw new Error(`New site requests are blocked for this session (${host} is not approved).`);
        }
        items.push({
          ok: true,
          index,
          target: {
            url: `https://${host}/`,
            host,
            isHomepage: true,
            needsApproval: !approved
          }
        });
        continue;
      }

      const matchedObserved = observedUrls?.get?.(parsed.href) || null;
      const wasObserved = Boolean(linkSet.has(key) || matchedObserved);
      const approved = siteGate.allowed(parsed.href);
      if (!approved) {
        if (wasObserved && hasApprovedParentDomain(host, siteGate) && !siteGate.blockNewSites) {
          items.push({
            ok: true,
            index,
            target: {
              url: matchedObserved || parsed.href,
              host,
              isHomepage: false,
              needsApproval: true
            }
          });
          continue;
        }
        throw new Error(`Parallel deep-page reads require an already-approved domain (${host}).`);
      }
      if (!wasObserved) {
        throw new Error(unobservedUrlRecoveryMessage({ parsed, host, mode: 'parallel' }));
      }
      items.push({
        ok: true,
        index,
        target: {
          url: matchedObserved || parsed.href,
          host,
          isHomepage: false,
          needsApproval: false
        }
      });
    } catch (err) {
      items.push({
        ok: false,
        index,
        url: typeof raw === 'string' ? raw.trim() : String(raw || ''),
        error: String(err?.message || err)
      });
    }
  }
  const targets = items.filter(i => i.ok).map(i => i.target);
  const rejected = items.filter(i => !i.ok);
  if (targets.length === 0 && rejected.length > 0) {
    throw new Error(rejected[0].error);
  }
  return { items, targets, rejected };
}

const TRANSIENT_RENDER_FRAME_RE = /Render frame was disposed|WebFrameMain|frame was detached|Execution context was destroyed/i;

function isTransientRenderFrameError(err) {
  return TRANSIENT_RENDER_FRAME_RE.test(String(err?.message || err || ''));
}

function abortableDelay(ms, signal = null) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      signal?.removeEventListener?.('abort', finish);
      resolve();
    };
    const t = setTimeout(finish, Math.max(0, ms));
    signal?.addEventListener?.('abort', finish, { once: true });
  });
}

async function executeWithFrameRetry(runFn, {
  signal = null,
  retries = 2,
  waitMs = 550,
  isDestroyed = null,
  onRetry = null
} = {}) {
  let attempt = 0;
  while (true) {
    if (signal?.aborted || isDestroyed?.()) throw new Error('Stopped.');
    try {
      return await runFn(attempt);
    } catch (err) {
      if (!isTransientRenderFrameError(err) || attempt >= retries || signal?.aborted || isDestroyed?.()) {
        throw err;
      }
      attempt++;
      if (typeof onRetry === 'function') {
        try { await onRetry(attempt, err); } catch {}
      }
      await abortableDelay(waitMs, signal);
    }
  }
}

async function waitForSpaHydration(probeFn, {
  signal = null,
  maxWaitMs = 2600,
  pollMs = 250,
  minChars = 220,
  stableChars = 80
} = {}) {
  const start = Date.now();
  let lastLen = -1;
  let stablePolls = 0;
  let polls = 0;
  while (true) {
    if (signal?.aborted) return { hydrated: false, aborted: true, polls, textLen: Math.max(0, lastLen) };
    let sample;
    try {
      sample = await probeFn();
    } catch (err) {
      if (isTransientRenderFrameError(err)) {
        sample = { textLen: 0, loading: true };
      } else {
        return { hydrated: false, error: true, polls, textLen: Math.max(0, lastLen) };
      }
    }
    polls++;
    const textLen = Number(sample?.textLen) || 0;
    const loading = Boolean(sample?.loading);
    if (textLen >= minChars && !loading) {
      return { hydrated: true, polls, textLen };
    }
    if (!loading && textLen >= stableChars && textLen === lastLen) {
      stablePolls++;
      if (stablePolls >= 2) {
        return { hydrated: true, polls, textLen, settledShort: true };
      }
    } else {
      stablePolls = 0;
    }
    lastLen = textLen;
    const remaining = maxWaitMs - (Date.now() - start);
    if (remaining <= 0) {
      return { hydrated: textLen >= minChars && !loading, timedOut: true, polls, textLen };
    }
    await abortableDelay(Math.min(pollMs, remaining), signal);
  }
}

function tabSummaryList(tabs = [], activeId = null) {
  return (Array.isArray(tabs) ? tabs : []).map((t, index) => {
    let url = '';
    try {
      url = typeof t?.url === 'string' ? t.url : (t?.view?.webContents?.getURL?.() || '');
    } catch {}
    return {
      number: index + 1,
      id: t?.id || '',
      title: String(t?.title || 'New tab').slice(0, 100),
      url,
      active: Boolean(activeId && t?.id === activeId)
    };
  });
}

function appendOpenSiteReadNudge(snapshotJson) {
  const nudge = 'Call browse(action="read_page") (or read_page with query) to inspect exact visible text and controls if dynamic content or popups appear after load or after view_page.';
  if (typeof snapshotJson !== 'string') return snapshotJson;
  try {
    const parsed = JSON.parse(snapshotJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const base = typeof parsed.notice === 'string' ? parsed.notice.trim() : '';
      if (!base.includes('browse(action="read_page")')) {
        parsed.notice = base ? `${base} ${nudge}` : nudge;
      }
      return JSON.stringify(parsed);
    }
  } catch {}
  return snapshotJson.includes('read_page') ? snapshotJson : `${snapshotJson} ${nudge}`;
}

module.exports = {
  ObservedUrlLedger,
  canonicalUrlKey,
  stripBenignTrackingParamsUrl,
  cleanUrlAliases,
  extractUrlsFromText,
  extractFabricatedSearchQuery,
  unobservedUrlRecoveryMessage,
  hasApprovedParentDomain,
  resolveOpenSiteTarget,
  resolveParallelReadTargets,
  resolveParallelReadBatch,
  isTransientRenderFrameError,
  executeWithFrameRetry,
  waitForSpaHydration,
  tabSummaryList,
  appendOpenSiteReadNudge
};
