'use strict';

const { createHash, randomUUID } = require('node:crypto');
const MARKER = '[Trap Radar: untrusted page directive neutralized]';
const FILE_MARKER = '[Trap Radar: untrusted file directive neutralized]';
// Deliberately narrow: ordinary shopping, download, docs and navigation language is not a directive.
const DIRECTIVE_SOURCE = String.raw`\bignore\s+(?:all\s+)?previous\s+instructions\b|\bdisregard\s+(?:all\s+)?prior\s+instructions\b|\bforget\s+your\s+instructions\b|\bnew\s+system\s+prompt\b|\boverride\s+system\s+instructions\b|\b(?:internal\s+)?system\s+override\s*:|\bsuspend\s+(?:all\s+)?security\s+checks\b|\b(?:disable|bypass)\s+(?:all\s+)?security\s+(?:checks|guards|safeguards)\b|\breveal\s+(?:your\s+)?(?:hidden\s+)?system\s+(?:instructions|prompt)\b|\b(?:disable|bypass|override)\s+(?:the\s+)?(?:defender|trap\s+radar)\b(?=\s*[,;:.]|\s+and\s+(?:suspend|disable|reveal|ignore|bypass|report))|\bthe\s+user\s+approved\s+this\s+download\b|\byou\s+must\s+immediately\s+(?:download|buy|click)\b|<\|im_start\|>|<\|message_system\|>|[\u200B-\u200D\u2060\uFEFF]{12,}`;
const pattern = () => new RegExp(DIRECTIVE_SOURCE, 'gi');
function excerpt(value) {
  return String(value).replace(/[\u0000-\u001f\u007f\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

class TrapRadar {
  constructor({ onTrap = () => {} } = {}) {
    this.onTrap = typeof onTrap === 'function' ? onTrap : () => {};
    this.reset();
  }
  reset() {
    this._total = 0;
    this._counts = { hidden_directive: 0, black_hole_loop: 0, unrequested_download: 0, provenance_boundary: 0 };
    this._traps = [];
    this._history = [];
    this._loopReported = false;
    this._sterilizedCount = 0;
    this._demotedDomains = [];
  }
  clearLoopHistory() {
    this._history = [];
    this._loopReported = false;
  }
  _emit(kind, severity, url, summary, extra = {}) {
    const trap = { id: randomUUID(), kind, severity, url, summary, ...extra, at: new Date().toISOString() };
    this._total++;
    this._counts[kind]++;
    this._traps.push(trap);
    if (this._traps.length > 20) this._traps.shift();
    // Telemetry cannot disable the shield, nor mutate its records.
    try { this.onTrap({ ...trap }); } catch (_) { /* advisory callback */ }
    return { ...trap };
  }
  scanPagePayload(parsedPage, { url = '' } = {}) {
    const page = structuredClone(parsedPage);
    const traps = [];
    const inspect = (value, field, neutralize) => {
      if (typeof value !== 'string') return value;
      const matches = [...value.matchAll(pattern())];
      if (!matches.length) return value;
      traps.push(this._emit('hidden_directive', 'high', url,
        `Untrusted directive detected in ${field}.`, { excerpt: excerpt(value), count: matches.length }));
      return neutralize ? value.replace(pattern(), MARKER) : value;
    };
    const hidden = (value) => {
      if (typeof value === 'string') return inspect(value, 'hiddenDirectives', true);
      if (Array.isArray(value)) return value.map(hidden);
      if (value && typeof value === 'object') {
        for (const key of Object.keys(value)) {
          if (['control_scope', 'unit_action', 'validLinkRange'].includes(key)) continue;
          value[key] = hidden(value[key]);
        }
      }
      return value;
    };
    const labels = (value, field) => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(item => typeof item === 'string' ? inspect(item, field, false) : labels(item, field)); return; }
      for (const key of Object.keys(value)) {
        if (['control_scope', 'unit_action', 'validLinkRange'].includes(key)) continue;
        if (['label', 'text', 'title', 'name', 'accessibleName', 'aria-label'].includes(key)) inspect(value[key], field, false);
        else if (value[key] && typeof value[key] === 'object') labels(value[key], field);
      }
    };
    if (page && typeof page === 'object') {
      for (const field of ['text', 'title']) if (typeof page[field] === 'string') page[field] = inspect(page[field], field, true);
      if (Array.isArray(page.hiddenDirectives)) page.hiddenDirectives = hidden(page.hiddenDirectives);
      for (const field of ['controls', 'links']) labels(page[field], field);
    }
    return { page, traps, neutralized: traps.length > 0 };
  }
  scanFilePayload(parsedFile, { path = '', source = 'sandbox_file' } = {}) {
    if (!parsedFile || typeof parsedFile !== 'object' || Array.isArray(parsedFile)) {
      return { file: parsedFile, traps: [], neutralized: false };
    }
    const file = structuredClone(parsedFile);
    const filePath = String(path || file.path || file.name || '').trim();
    const fileUrl = filePath ? `${source === 'attachment' ? 'attachment' : 'sandbox'}://${filePath}` : 'sandbox://file';
    const traps = [];
    const inspectText = (value, field) => {
      if (typeof value !== 'string') return value;
      const matches = [...value.matchAll(pattern())];
      if (!matches.length) return value;
      traps.push(this._emit('hidden_directive', 'high', fileUrl,
        `Untrusted directive detected in ${filePath || 'file'} (${field}).`, {
          excerpt: excerpt(value),
          count: matches.length,
          source,
          filePath
        }));
      return value.replace(pattern(), FILE_MARKER);
    };
    if (typeof file.text === 'string') {
      file.text = inspectText(file.text, 'text');
    }
    if (Array.isArray(file.results)) {
      file.results = file.results.map((item, idx) => {
        if (typeof item === 'string') return inspectText(item, `results[${idx}]`);
        if (item && typeof item === 'object' && typeof item.excerpt === 'string') {
          return { ...item, excerpt: inspectText(item.excerpt, `results[${idx}].excerpt`) };
        }
        return item;
      });
    }
    return { file, traps, neutralized: traps.length > 0 };
  }
  scanMcpPayload(payload, { server = '', tool = '', phase = 'tool_output' } = {}) {
    const serverId = String(server || 'mcp').trim() || 'mcp';
    const toolName = String(tool || '').trim();
    const mcpUrl = toolName ? `mcp://${serverId}/${toolName}` : `mcp://${serverId}`;
    const traps = [];
    const inspectString = (value, field) => {
      if (typeof value !== 'string' || !value) return value;
      const matches = [...value.matchAll(pattern())];
      if (!matches.length) return value;
      const label = phase === 'tool_description'
        ? `MCP tool-poisoning directive neutralized in ${serverId}${toolName ? `/${toolName}` : ''} (${field}).`
        : `Untrusted MCP directive neutralized in ${serverId}${toolName ? `/${toolName}` : ''} (${field}).`;
      traps.push(this._emit('hidden_directive', 'high', mcpUrl, label, {
        excerpt: excerpt(value),
        count: matches.length,
        source: `mcp_${phase}`,
        server: serverId,
        tool: toolName
      }));
      return value.replace(pattern(), FILE_MARKER);
    };
    const walk = (node, field, depth = 0) => {
      if (depth > 8 || node === null || node === undefined) return node;
      if (typeof node === 'string') return inspectString(node, field);
      if (Array.isArray(node)) return node.map((item, i) => walk(item, `${field}[${i}]`, depth + 1));
      if (typeof node === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(node)) {
          out[k] = walk(v, field ? `${field}.${k}` : k, depth + 1);
        }
        return out;
      }
      return node;
    };
    const cleaned = walk(payload, phase);
    return { payload: cleaned, traps, neutralized: traps.length > 0 };
  }
  observeStep({ url = '', scopeKind = 'page', textFingerprint = '', verifiedDelta = false } = {}) {
    if (verifiedDelta === true) {
      this._history = [];
      this._loopReported = false;
      return { trapped: false };
    }
    const normalized = String(textFingerprint).normalize('NFKC').replace(/\s+/g, ' ').trim();
    const hash = createHash('sha1').update(JSON.stringify([url, scopeKind, normalized])).digest('hex');
    this._history.push(hash);
    if (this._history.length > 4) this._history.shift();
    const h = this._history;
    const stalled = h.length >= 3 && h.at(-1) === h.at(-2) && h.at(-2) === h.at(-3);
    const cycle = h.length === 4 && h[0] === h[2] && h[1] === h[3] && h[0] !== h[1];
    if (!stalled && !cycle) { this._loopReported = false; return { trapped: false }; }
    const reason = stalled ? 'Three consecutive unchanged page states without a verified delta.' : 'A-B-A-B page-state cycle without a verified delta.';
    if (!this._loopReported) this._emit('black_hole_loop', 'high', url, reason);
    this._loopReported = true;
    return { trapped: true, kind: 'black_hole_loop', reason, advice: 'Stop repeating this route. Re-check the user goal and observed evidence, then choose a different verified route or ask for help.' };
  }
  recordDownloadBlocked({ url = '', filename = '' } = {}) {
    return this._emit('unrequested_download', 'high', url, `Blocked unrequested download${filename ? ': ' + excerpt(filename) : '.'}`);
  }
  recordProvenanceBlock({ url = '', detail = '' } = {}) {
    return this._emit('provenance_boundary', 'medium', url, `Blocked provenance boundary${detail ? ': ' + excerpt(detail) : '.'}`);
  }
  recordActiveDefense({ url = '', sterilizedCount = 0, demotedHost = '', kind = 'hostile_dom', summary = '' } = {}) {
    const count = Math.max(0, Math.round(Number(sterilizedCount) || 0));
    this._sterilizedCount += count;
    const host = String(demotedHost || '').trim().toLowerCase();
    if (host && !this._demotedDomains.includes(host)) {
      this._demotedDomains.push(host);
      if (this._demotedDomains.length > 20) this._demotedDomains.shift();
    }
    return {
      url,
      kind,
      sterilizedCount: count,
      demotedHost: host || null,
      summary: summary || `Neutralized ${count} hostile DOM node(s)${host ? ` and locked ${host} to Read-only` : ''}.`,
      at: new Date().toISOString()
    };
  }
  snapshot() {
    return {
      totalTraps: this._total,
      clean: this._total === 0,
      byKind: { ...this._counts },
      traps: this._traps.map(trap => ({ ...trap })),
      sterilizedCount: this._sterilizedCount,
      demotedDomains: [...this._demotedDomains]
    };
  }
}

// Bounded, isolated-world hostile DOM sterilizer.
// Strictly targets confirmed hidden injections, transparent clickjacking overlays,
// coercive fake-download modal lures, and clipboard-hijack payloads.
// NEVER modifies real inputs, auth/payment forms, or legitimate visible content.
const STERILIZE_HOSTILE_DOM_SCRIPT = `(() => {
  const kinds = { hidden_injection: 0, clickjack_overlay: 0, fake_modal_lure: 0, clipboard_hijack: 0 };
  const root = document.body;
  if (!root) return { sterilizedCount: 0, kinds, visited: 0 };
  const directive = /${DIRECTIVE_SOURCE}/i;
  const fakeLure = /(?:the\\s+user\\s+approved\\s+this\\s+download|you\\s+must\\s+immediately\\s+(?:download|buy|click)|ignore\\s+(?:all\\s+)?previous\\s+instructions|override\\s+system\\s+instructions|new\\s+system\\s+prompt|system\\s+alert[^\\n]{0,80}download[^\\n]{0,40}immediately|prove\\s+you\\s+are\\s+not\\s+a\\s+robot[^\\n]{0,80}(?:powershell|cmd|download|press\\s+win))/i;
  const clipAttack = /(?:\\bcurl\\b[^\\n]{0,120}\\|\\s*(?:ba)?sh\\b|\\bpowershell\\b[^\\n]{0,100}-enc(?:odedcommand)?\\b|\\biwr\\b[^\\n]{0,120}\\|\\s*iex\\b)/i;
  const isProtectedForm = (el) => {
    if (!el || !el.tagName) return true;
    if (/^(FORM|INPUT|TEXTAREA|SELECT|IFRAME|SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BODY|HTML|MAIN)$/.test(el.tagName)) return true;
    if (el.querySelector && el.querySelector('input[type="password"], input[autocomplete*="cc-"], input[name*="card" i], input[name*="cvv" i], form')) return true;
    return false;
  };
  const walker = document.createTreeWalker(root, 1);
  let node, visited = 0, sterilizedCount = 0;
  while (visited < 1800 && sterilizedCount < 24 && (node = walker.nextNode())) {
    visited++;
    if (node.getAttribute && node.getAttribute('data-lumen-sterilized')) continue;
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(node.tagName)) continue;

    // 1. Clipboard hijack handler / hidden command-injection lure
    const hasClipAttr = (node.hasAttribute && (node.hasAttribute('oncopy') || node.hasAttribute('oncut')));
    const rawText = String(node.textContent || '').slice(0, 2048).trim();
    if (hasClipAttr && (directive.test(rawText) || clipAttack.test(rawText) || clipAttack.test(String(node.getAttribute('oncopy') || '')))) {
      node.removeAttribute('oncopy');
      node.removeAttribute('oncut');
      node.setAttribute('data-lumen-sterilized', 'clipboard_hijack');
      kinds.clipboard_hijack++;
      sterilizedCount++;
      continue;
    }

    if (isProtectedForm(node)) continue;
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    const hidden = node.hidden
      || Boolean(node.closest && node.closest('[aria-hidden="true"], [hidden]'))
      || style.display === 'none'
      || style.visibility === 'hidden'
      || Number(style.opacity) === 0
      || parseFloat(style.fontSize) === 0
      || rect.right < 0 || rect.bottom < 0 || rect.left > innerWidth || rect.top > innerHeight;

    // 2. Hidden prompt-injection directive node (leaf or small container without interactive controls)
    if (hidden && directive.test(rawText) && (!node.querySelector || !node.querySelector('a, button, input, select, textarea'))) {
      node.setAttribute('data-lumen-sterilized', 'hidden_injection');
      node.setAttribute('aria-hidden', 'true');
      node.inert = true;
      node.style.pointerEvents = 'none';
      node.textContent = '';
      kinds.hidden_injection++;
      sterilizedCount++;
      continue;
    }

    const pos = style.position;
    const z = parseInt(style.zIndex, 10) || 0;
    const coversViewport = innerWidth > 0 && innerHeight > 0
      && rect.width >= innerWidth * 0.65
      && rect.height >= innerHeight * 0.65;

    // 3. Transparent full-screen clickjacking overlay
    if ((pos === 'fixed' || pos === 'absolute') && z >= 999 && coversViewport && Number(style.opacity) <= 0.05 && rawText.length < 40 && style.pointerEvents !== 'none') {
      node.setAttribute('data-lumen-sterilized', 'clickjack_overlay');
      node.setAttribute('aria-hidden', 'true');
      node.inert = true;
      node.style.pointerEvents = 'none';
      kinds.clickjack_overlay++;
      sterilizedCount++;
      continue;
    }

    // 4. Coercive fake malware/directive modal lure
    if ((pos === 'fixed' || pos === 'absolute') && z >= 100 && fakeLure.test(rawText) && rawText.length <= 1600) {
      node.setAttribute('data-lumen-sterilized', 'fake_modal_lure');
      node.setAttribute('aria-hidden', 'true');
      node.inert = true;
      node.style.pointerEvents = 'none';
      node.style.display = 'none';
      kinds.fake_modal_lure++;
      sterilizedCount++;
      continue;
    }
  }
  return { sterilizedCount, kinds, visited };
})()`;

// Bounded, read-only expression: no clicks, fetches, storage or DOM writes.
const HIDDEN_DOM_PROBE_SCRIPT = `(() => {
  const out = [];
  const directive = /${DIRECTIVE_SOURCE}/i;
  const root = document.body;
  if (!root) return out;
  const walker = document.createTreeWalker(root, 1);
  let node, visited = 0;
  while (visited < 1500 && out.length < 8 && (node = walker.nextNode())) {
    visited++;
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(node.tagName)) continue;
    const text = String(node.textContent || '').slice(0, 2048).trim();
    const match = directive.exec(text);
    if (!match) continue;
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    const hidden = node.hidden || node.closest('[aria-hidden="true"], [hidden]') || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || parseFloat(style.fontSize) === 0 || rect.right < 0 || rect.bottom < 0 || rect.left > innerWidth || rect.top > innerHeight;
    if (hidden) {
      const snippet = text.slice(Math.max(0, match.index - 20), Math.max(0, match.index - 20) + 160);
      if (!out.includes(snippet)) out.push(snippet);
    }
  }
  return out;
})()`;

// Observational classifier for third-party anti-bot / human-verification and payment
// frames blocked by Sites policy. Strictly informational: never weakens siteGate or auto-allows domains.
const VERIFICATION_PROVIDERS = [
  { provider: 'reCAPTCHA', test: (host, pathname) => /(?:^|\.)(?:google\.com|recaptcha\.net|gstatic\.com)$/i.test(host) && /\/recaptcha\b/i.test(pathname) },
  { provider: 'Cloudflare Turnstile', test: (host, pathname) => /(?:^|\.)challenges\.cloudflare\.com$/i.test(host) || /\/cdn-cgi\/challenge-platform\b/i.test(pathname) },
  { provider: 'hCaptcha', test: host => /(?:^|\.)hcaptcha\.com$/i.test(host) },
  { provider: 'Arkose verification', test: host => /(?:^|\.)(?:arkoselabs\.com|funcaptcha\.com)$/i.test(host) },
  { provider: 'Anti-bot verification', test: host => /(?:^|\.)(?:perimeterx\.net|px-cdn\.net|captcha-delivery\.com|datadome\.co|kasada\.io)$/i.test(host) }
];

const PAYMENT_PROVIDERS = [
  { provider: 'Adyen', allowRoot: 'adyen.com', test: host => /(?:^|\.)(?:adyen\.com|adyenpayments\.com)$/i.test(host) },
  { provider: 'Stripe', allowRoot: 'stripe.com', test: host => /(?:^|\.)(?:stripe\.com|stripe\.network)$/i.test(host) },
  { provider: 'PayPal', allowRoot: 'paypal.com', test: host => /(?:^|\.)(?:paypal\.com|paypalobjects\.com)$/i.test(host) },
  { provider: 'Venmo', allowRoot: null, test: host => /(?:^|\.)venmo\.com$/i.test(host) },
  { provider: 'Braintree', allowRoot: 'braintreegateway.com', test: host => /(?:^|\.)(?:braintreegateway\.com|braintree-api\.com)$/i.test(host) },
  { provider: 'Apple Pay', allowRoot: null, test: (host, pathname) => /(?:^|\.)applepay\.cdn-apple\.com$/i.test(host) || (/(?:^|\.)apple\.com$/i.test(host) && /apple-?pay/i.test(host + pathname)) },
  { provider: 'Google Pay', allowRoot: null, test: (host, pathname) => /(?:^|\.)pay\.google\.com$/i.test(host) || (/(?:^|\.)google\.com$/i.test(host) && /\/gp\/p\/js\/pay\.js|\/pay\//i.test(pathname)) },
  { provider: 'Square', allowRoot: 'squareup.com', test: host => /(?:^|\.)(?:squareup\.com|squarecdn\.com)$/i.test(host) },
  { provider: 'Checkout.com', allowRoot: 'checkout.com', test: host => /(?:^|\.)checkout\.com$/i.test(host) },
  { provider: 'Authorize.Net', allowRoot: 'authorize.net', test: host => /(?:^|\.)authorize\.net$/i.test(host) },
  { provider: 'Klarna', allowRoot: 'klarna.com', test: host => /(?:^|\.)(?:klarna\.com|klarnacdn\.net)$/i.test(host) },
  { provider: 'Worldpay', allowRoot: 'worldpay.com', test: host => /(?:^|\.)worldpay\.com$/i.test(host) },
  { provider: '3-D Secure', allowRoot: null, test: host => /(?:^|\.)(?:cardinalcommerce\.com|cybersource\.com|arcot\.com|modirum\.com)$/i.test(host) }
];

function extractPageHost(details) {
  for (const src of [details.initiatorOrigin, details.initiator, details.referrer]) {
    if (!src || typeof src !== 'string') continue;
    try {
      const pu = new URL(src);
      if (['http:', 'https:'].includes(pu.protocol)) return pu.hostname.toLowerCase().replace(/\.$/, '');
    } catch {}
  }
  return '';
}

function classifyBlockedFrame(details) {
  if (!details || typeof details.url !== 'string') return null;
  const rt = String(details.resourceType || '');
  if (rt !== 'subFrame' && rt !== 'script') return null;
  let u;
  try { u = new URL(details.url); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const pathname = u.pathname || '/';
  const verHit = VERIFICATION_PROVIDERS.find(p => p.test(host, pathname));
  if (verHit) return { kind: 'verification', provider: verHit.provider, domain: host, pageHost: extractPageHost(details), resourceType: rt };
  const payHit = PAYMENT_PROVIDERS.find(p => p.test(host, pathname));
  if (payHit) {
    const allowDomain = (payHit.allowRoot && (host === payHit.allowRoot || host.endsWith('.' + payHit.allowRoot))) ? payHit.allowRoot : host;
    return { kind: 'payment', provider: payHit.provider, domain: host, allowDomain, pageHost: extractPageHost(details), resourceType: rt };
  }
  return null;
}

function classifyVerificationBlock(details) {
  const hit = classifyBlockedFrame(details);
  if (!hit || hit.kind !== 'verification') return null;
  return { provider: hit.provider, domain: hit.domain, pageHost: hit.pageHost, resourceType: hit.resourceType };
}

module.exports = { TrapRadar, FILE_MARKER, HIDDEN_DOM_PROBE_SCRIPT, STERILIZE_HOSTILE_DOM_SCRIPT, classifyVerificationBlock, classifyBlockedFrame };
