const SITE_APPROVAL_MODES = Object.freeze(['browse', 'input', 'interactive']);

const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const SITE_STARTER_PACKS = Object.freeze([
  {
    id: 'science',
    label: 'Science & Space',
    description: 'NASA, NOAA, arXiv, Wikipedia, Nature',
    defaultMode: 'input',
    defaultSubdomains: true,
    entries: ['*.nasa.gov', '*.noaa.gov', 'arxiv.org', 'en.wikipedia.org', 'nature.com']
  },
  {
    id: 'grants',
    label: 'US Grants & Gov',
    description: 'Grants.gov, SAM.gov, NIH, NSF, HeroX',
    defaultMode: 'input',
    defaultSubdomains: true,
    entries: ['*.grants.gov', '*.sam.gov', '*.nih.gov', '*.nsf.gov', 'herox.com']
  },
  {
    id: 'dev',
    label: 'Dev & Docs',
    description: 'GitHub, MDN, Stack Overflow, npm, PyPI',
    defaultMode: 'input',
    defaultSubdomains: false,
    entries: ['github.com', 'developer.mozilla.org', 'stackoverflow.com', 'npmjs.com', 'pypi.org', 'docs.python.org']
  },
  {
    id: 'shopping',
    label: 'Events & Shopping',
    description: 'Ticketmaster, Amazon, Lowe’s, Best Buy, eBay',
    defaultMode: 'input',
    defaultSubdomains: false,
    entries: ['ticketmaster.com', 'amazon.com', 'lowes.com', 'bestbuy.com', 'ebay.com']
  },
  {
    id: 'reference',
    label: 'News & Reference',
    description: 'Wikipedia, Open Library, Reuters, AP News, Britannica',
    defaultMode: 'browse',
    defaultSubdomains: false,
    entries: ['en.wikipedia.org', 'openlibrary.org', 'reuters.com', 'apnews.com', 'britannica.com']
  }
]);

function normalizeSiteMode(mode, fallback = 'browse') {
  if (typeof mode === 'string') {
    const clean = mode.trim().toLowerCase();
    if (SITE_APPROVAL_MODES.includes(clean)) return clean;
  }
  return fallback;
}

function normalizeSitePermission(raw, legacyAuto = false) {
  if (typeof raw === 'string') {
    return { mode: normalizeSiteMode(raw, legacyAuto ? 'interactive' : 'browse'), subdomains: false };
  }
  if (raw && typeof raw === 'object') {
    const fallback = legacyAuto ? 'interactive' : 'browse';
    const out = {
      mode: normalizeSiteMode(raw.mode, fallback),
      subdomains: raw.subdomains === true
    };
    if (raw.adblockPaused === true) out.adblockPaused = true;
    return out;
  }
  return { mode: legacyAuto ? 'interactive' : 'browse', subdomains: false };
}

function cleanSingleDomainToken(token) {
  let raw = String(token ?? '').trim();
  if (!raw) return null;
  // Strip wrapping markdown/brackets/quotes/trailing punctuation
  raw = raw.replace(/^[\[\(\{\<"'`]+/, '').replace(/[\]\)\}\>"'`,;:.!?]+$/, '').trim();
  if (!raw) return null;
  let subdomains = false;
  if (/^\*\./.test(raw)) {
    subdomains = true;
    raw = raw.slice(2);
  }
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      if (u.username || u.password || u.port) return { invalid: token.trim() };
      raw = u.hostname;
    } catch {
      return { invalid: token.trim() };
    }
  } else {
    // Strip optional path/query/hash when pasted without scheme (e.g. nasa.gov/missions)
    raw = raw.split(/[/?#]/)[0];
  }
  raw = raw.toLowerCase().trim();
  if (raw.startsWith('*.')) {
    subdomains = true;
    raw = raw.slice(2);
  }
  if (raw.startsWith('www.')) raw = raw.slice(4);
  raw = raw.replace(/\.+$/, '');
  if (!DOMAIN_PATTERN.test(raw) || raw === 'localhost' || raw.endsWith('.local') || raw.endsWith('.localhost')) {
    return { invalid: token.trim() };
  }
  return { domain: raw, subdomains };
}

function parseBulkDomains(input, defaultSubdomains = false) {
  const text = Array.isArray(input) ? input.join('\n') : String(input ?? '');
  const tokens = text
    .split(/[\r\n,;\t\s]+/)
    .map(s => s.trim())
    .filter(Boolean);
  const byDomain = new Map();
  const invalid = [];
  const seenInvalid = new Set();
  for (const token of tokens) {
    // Allow inline markdown links like [NASA](https://nasa.gov) by extracting URL
    const mdMatch = token.match(/^\[[^\]]*\]\((https?:\/\/[^)]+)\)$/i);
    const parsed = cleanSingleDomainToken(mdMatch ? mdMatch[1] : token);
    if (!parsed) continue;
    if (parsed.invalid) {
      if (!seenInvalid.has(parsed.invalid)) {
        seenInvalid.add(parsed.invalid);
        invalid.push(parsed.invalid);
      }
      continue;
    }
    const existing = byDomain.get(parsed.domain);
    const sub = parsed.subdomains || !!defaultSubdomains || !!existing?.subdomains;
    byDomain.set(parsed.domain, { domain: parsed.domain, subdomains: sub });
  }
  return {
    entries: [...byDomain.values()].sort((a, b) => a.domain.localeCompare(b.domain)),
    invalid
  };
}

function findMatchingSitePolicy(host, domains, sitePermissions = {}, autoActionDomains = []) {
  const cleanHost = String(host || '').toLowerCase().replace(/^www\./, '');
  if (!cleanHost || !Array.isArray(domains) || !domains.length) return null;
  const autoSet = new Set(Array.isArray(autoActionDomains) ? autoActionDomains : []);
  if (domains.includes(cleanHost)) {
    const perm = normalizeSitePermission(sitePermissions?.[cleanHost], autoSet.has(cleanHost));
    return { domain: cleanHost, exact: true, ...perm };
  }
  // Prefer most specific parent domain that explicitly enables subdomains
  let best = null;
  for (const domain of domains) {
    if (!cleanHost.endsWith('.' + domain)) continue;
    const perm = normalizeSitePermission(sitePermissions?.[domain], autoSet.has(domain));
    if (!perm.subdomains) continue;
    if (!best || domain.length > best.domain.length) {
      best = { domain, exact: false, ...perm };
    }
  }
  return best;
}

function modeAllowsAction(mode, actionKind = 'any') {
  const m = normalizeSiteMode(mode, 'browse');
  if (m === 'interactive') return true;
  if (m === 'input') return actionKind === 'input' || actionKind === 'select';
  return false;
}

module.exports = {
  SITE_APPROVAL_MODES,
  SITE_STARTER_PACKS,
  normalizeSiteMode,
  normalizeSitePermission,
  cleanSingleDomainToken,
  parseBulkDomains,
  findMatchingSitePolicy,
  modeAllowsAction
};
