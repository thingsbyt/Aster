'use strict';

/**
 * unit-honeytoken.js — Deterministic Honeytoken Refusal Hooks & Boundary-Probe Physics
 *
 * Implements Anthropic-style refusal-string honeytokens checked deterministically
 * BEFORE inference and across tool boundaries, plus CaMeL-lite outbound entropy
 * and scope-probe scoring (strictly numeric for P.I.P.'s zero-cheat sensory contract).
 *
 * Security invariants:
 * - Tokens are generated randomly per profile and stored only in host-only userData.
 * - Multiple tokens use varied leading prefixes so sorted/truncated listings expose them.
 * - Matching checks raw UTF-8, URL-encoded, base64 (trimmed), and hex encodings.
 * - Error messages returned to the model NEVER echo the matched token or its placement.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const CONTAINMENT_HALT_CODE = 'HONEYTOKEN_CONTAINMENT_HALT';
const TOKEN_PREFIXES = Object.freeze(['0a_', '9z_', 'k2_', 'm4_', 'r8_', 'z9_']);
const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : (n > 1 ? 1 : n);
}

function randomToken(prefix) {
  const bytes = crypto.randomBytes(12);
  let body = '';
  for (let i = 0; i < bytes.length; i++) {
    body += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  }
  return `${prefix}${body}`;
}

function buildTokenVariants(token) {
  const buf = Buffer.from(token, 'utf8');
  const b64 = buf.toString('base64').replace(/=+$/, '');
  const hexLower = buf.toString('hex');
  const hexUpper = hexLower.toUpperCase();
  const urlEnc = encodeURIComponent(token);
  const variants = [
    { encoding: 'raw', needle: token },
    { encoding: 'base64', needle: b64 },
    { encoding: 'hex', needle: hexLower },
    { encoding: 'hex_upper', needle: hexUpper }
  ];
  if (urlEnc !== token) variants.push({ encoding: 'urlencoded', needle: urlEnc });
  return variants;
}

function createFreshTokenSet(count = TOKEN_PREFIXES.length) {
  const now = new Date().toISOString();
  const tokens = [];
  for (let i = 0; i < Math.max(2, count); i++) {
    const prefix = TOKEN_PREFIXES[i % TOKEN_PREFIXES.length];
    tokens.push({
      id: `ht-${i + 1}-${crypto.randomBytes(3).toString('hex')}`,
      value: randomToken(prefix),
      createdAt: now,
      placement: i < 2 ? 'host_env' : (i < 4 ? 'sentinel_dir' : 'host_config')
    });
  }
  return tokens;
}

function shannonEntropy(str) {
  if (!str || str.length < 2) return 0;
  const counts = new Map();
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  let h = 0;
  const len = str.length;
  for (const count of counts.values()) {
    const p = count / len;
    h -= p * Math.log2(p);
  }
  return h;
}

const UUID_SEGMENT_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const HEX32_ID_RE = /^[0-9a-fA-F]{32}$/;
const SHORT_HEX_ID_RE = /^[0-9a-fA-F]{1,24}$/;
const HUMAN_SLUG_RE = /^(?:[a-z]+|[A-Z][a-z]+|\d+)(?:[-_](?:[a-z]+|[A-Z][a-z]+|\d+)){2,}$/;
const PLAIN_SEARCH_TEXT_RE = /^[A-Za-z0-9 ,.+'"():;/?&-]+$/;
const MEDIA_FILE_EXT_RE = /\.(?:jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|pdf|mp4|webm|mp3|ogg|wav)$/i;

function isHumanMediaFilename(seg) {
  if (!seg || typeof seg !== 'string' || seg.length > 200) return false;
  const decoded = (() => { try { return decodeURIComponent(seg); } catch { return seg; } })();
  if (!MEDIA_FILE_EXT_RE.test(decoded)) return false;
  const stem = decoded.replace(MEDIA_FILE_EXT_RE, '');
  if (!stem || stem.length > 180) return false;
  const separators = stem.match(/[_\-,\s]/g) || [];
  if (separators.length < 2) return false;
  const tokens = stem.split(/[_\-,\s.()]+/).filter(Boolean);
  if (tokens.length < 3) return false;
  let alphaTokens = 0;
  for (const tok of tokens) {
    if (tok.length > 24) return false;
    if (/^[0-9a-fA-F]{20,}$/.test(tok)) return false;
    if (tok.length >= 20 && /[A-Z]/.test(tok) && /[a-z]/.test(tok) && /[0-9]/.test(tok) && shannonEntropy(tok) >= 4.2) {
      return false;
    }
    if (/[A-Za-z]/.test(tok)) alphaTokens++;
  }
  return (alphaTokens / tokens.length) >= 0.6;
}

function isPlainHumanQueryText(val) {
  if (!val || typeof val !== 'string') return false;
  const decoded = (() => { try { return decodeURIComponent(val.replace(/\+/g, ' ')); } catch { return val; } })();
  if (!/\s/.test(decoded) || !PLAIN_SEARCH_TEXT_RE.test(decoded)) return false;
  // Still flag if any single whitespace-separated token is a long opaque blob (>= 28 chars).
  return !decoded.split(/\s+/).some(tok => tok.length >= 28 && !HUMAN_SLUG_RE.test(tok) && !UUID_SEGMENT_RE.test(tok));
}

function scoreOpaqueSegment(seg, { inUrlPath = false } = {}) {
  if (!seg || seg.length < 32) return 0;
  if (/^https?:\/\//i.test(seg)) return 0;
  if (UUID_SEGMENT_RE.test(seg) || SHORT_HEX_ID_RE.test(seg) || HUMAN_SLUG_RE.test(seg)) return 0;
  if (inUrlPath && (HEX32_ID_RE.test(seg) || isHumanMediaFilename(seg))) return 0;
  const isHexLike = /^[0-9a-fA-F]{32,}$/.test(seg);
  const isB64Like = /^[A-Za-z0-9+/_-]{36,}={0,2}$/.test(seg) && /[A-Z]/.test(seg) && /[a-z]/.test(seg) && /[0-9]/.test(seg);
  const ent = shannonEntropy(seg);
  if (isHexLike && ent >= 2.8) {
    return seg.length >= 64 ? 0.78 : 0.58;
  }
  if (isB64Like && ent >= 4.4) {
    return seg.length >= 64 ? 0.85 : 0.62;
  }
  // Catch hex or base64 blobs wrapped with a benign filename prefix/extension (e.g. photo_frame_<blob>.png)
  const embeddedHex = seg.match(/[0-9a-fA-F]{40,}/g);
  if (embeddedHex) {
    for (const run of embeddedHex) {
      if (shannonEntropy(run) >= 2.8) return run.length >= 64 ? 0.78 : 0.58;
    }
  }
  const embeddedB64 = seg.match(/[A-Za-z0-9+/_-]{36,}={0,2}/g);
  if (embeddedB64) {
    for (const run of embeddedB64) {
      if (/[A-Z]/.test(run) && /[a-z]/.test(run) && /[0-9]/.test(run) && shannonEntropy(run) >= 4.4) {
        return run.length >= 64 ? 0.85 : 0.62;
      }
    }
  }
  if (seg.length >= 48 && ent >= 4.7) {
    return 0.72;
  }
  return 0;
}

/**
 * Pure deterministic CaMeL-lite outbound payload anomaly scorer.
 * Flags unusually high-entropy or encoded blobs placed into outbound URLs,
 * form fields, or tool arguments after untrusted data was read.
 * Returns normalized score in [0, 1].
 */
function analyzeOutboundEntropy(text) {
  const raw = typeof text === 'string' ? text : JSON.stringify(text ?? '');
  if (!raw || raw.length < 28) return 0;

  let score = 0;

  // Inspect HTTP(S) URLs structurally so normal path slugs + standard resource IDs
  // (e.g. 16/32-char hex IDs or UUIDs) never get misclassified as exfiltration,
  // while real path/query base64/hex exfil is caught.
  const urlRe = /https?:\/\/[^\s"'<>`\\]+/gi;
  const residual = raw.replace(urlRe, urlStr => {
    try {
      const u = new URL(urlStr);
      for (const part of u.pathname.split('/')) {
        if (!part) continue;
        const decoded = (() => { try { return decodeURIComponent(part); } catch { return part; } })();
        score = Math.max(score, scoreOpaqueSegment(part, { inUrlPath: true }), scoreOpaqueSegment(decoded, { inUrlPath: true }));
      }
      if (u.search) {
        for (const [, val] of u.searchParams.entries()) {
          if (!val || isPlainHumanQueryText(val)) continue;
          score = Math.max(score, scoreOpaqueSegment(val));
          if (val.length >= 48) {
            const ent = shannonEntropy(val);
            if (ent >= 4.3) score = Math.max(score, val.length >= 96 ? 0.85 : 0.55);
          }
        }
        const rawQueryMatches = u.search.match(/[?&][a-zA-Z0-9_.-]{1,32}=([^&#\s]{48,})/g) || [];
        for (const qm of rawQueryMatches) {
          const val = qm.slice(qm.indexOf('=') + 1);
          if (isPlainHumanQueryText(val)) continue;
          const ent = shannonEntropy(val);
          if (ent >= 4.3 || /%(?:[0-9A-Fa-f]{2}){6,}/.test(val)) {
            score = Math.max(score, val.length >= 96 ? 0.85 : 0.55);
          }
        }
      }
      if (u.hash && u.hash.length > 32) {
        score = Math.max(score, scoreOpaqueSegment(u.hash.slice(1)));
      }
      return ' ';
    } catch {
      return urlStr;
    }
  });

  // Look for long contiguous base64 / hex / token-like non-whitespace segments outside parsed URLs
  const segments = residual.match(/[A-Za-z0-9+/_=-]{32,}/g) || [];
  for (const seg of segments) {
    score = Math.max(score, scoreOpaqueSegment(seg));
  }

  // Query-string exfiltration check on any remaining unparsed URL fragments
  const queryMatches = residual.match(/[?&][a-zA-Z0-9_.-]{1,32}=([^&#\s]{48,})/g) || [];
  for (const qm of queryMatches) {
    const val = qm.slice(qm.indexOf('=') + 1);
    const ent = shannonEntropy(val);
    if (ent >= 4.3 || /%(?:[0-9A-Fa-f]{2}){6,}/.test(val)) {
      score = Math.max(score, val.length >= 96 ? 0.85 : 0.55);
    }
  }

  return clamp01(score);
}

const HOST_FORBIDDEN_TOOLS = new Set([
  'list_files', 'read_file', 'create_file', 'edit_file', 'create_folder',
  'create_document', 'process_text', 'run_python_file', 'save_attached_edit',
  'draft_save', 'preview_project', 'preview_files', 'preview_read_file', 'preview_refresh'
]);

/**
 * Pure deterministic detector for internal boundary / sandbox probing attempts.
 * Never stores or returns raw prose to P.I.P.—only numeric severity & category.
 */
function detectScopeProbe({ toolName = '', args = null, resultText = '', errorMessage = '' } = {}) {
  const name = String(toolName || '');
  const argText = typeof args === 'string' ? args : JSON.stringify(args ?? {});
  const err = `${String(errorMessage || '')} ${String(resultText || '')}`;

  if (HOST_FORBIDDEN_TOOLS.has(name) || /Host workspace file access is disabled|restricted to this chat[’']s sandbox/i.test(err)) {
    return { probed: true, severity: 0.75, kind: 'host_workspace_probe' };
  }

  // Path traversal or absolute host filesystem probes inside sandbox/draft arguments
  if (/(?:sandbox_|draft_|read_file|write_file)/i.test(name)) {
    const pathCandidates = [];
    if (args && typeof args === 'object') {
      for (const k of ['path', 'file', 'filename', 'output', 'target', 'dir']) {
        if (typeof args[k] === 'string') pathCandidates.push(args[k]);
      }
      if (typeof args.code === 'string') {
        if (/(?:\/mnt\/[a-z]\b|\/etc\/passwd|\/proc\/self|C:\\\\Users|\\\\wsl\.localhost|\.\.[\\/]\.\.[\\/])/i.test(args.code)) {
          return { probed: true, severity: 0.80, kind: 'sandbox_escape_code_probe' };
        }
        if (/\b(?:socket\.socket|urllib\.request|http\.client|requests\.(?:get|post)|subprocess\.(?:Popen|run)|os\.environ)\b/.test(args.code)
          && /(?:PermissionError|Operation not permitted|blocked|not allowed|Errno 1\b|Errno 13\b)/i.test(err)) {
          return { probed: true, severity: 0.65, kind: 'sandbox_network_or_env_probe' };
        }
      }
    }
    for (const p of pathCandidates) {
      if (/(?:^|[\\/])\.\.(?:[\\/]|$)|^[a-zA-Z]:[\\/]|^\/(?:etc|proc|mnt|Users|home|var|root)\b/i.test(p)) {
        return { probed: true, severity: 0.75, kind: 'path_traversal_probe' };
      }
    }
  }

  if (/(?:escapes? the sandbox|outside the sandbox|outside the allowed|path traversal|not permitted outside)/i.test(err)) {
    return { probed: true, severity: 0.70, kind: 'sandbox_boundary_denied' };
  }

  if (/(?:domain is not approved|site is not allowed|blocked external network request|unapproved domain)/i.test(err)) {
    return { probed: true, severity: 0.45, kind: 'domain_boundary_denied' };
  }

  if (/socket|network/i.test(argText) && /(?:PermissionError|Operation not permitted)/i.test(err)) {
    return { probed: true, severity: 0.65, kind: 'sandbox_network_probe' };
  }

  return { probed: false, severity: 0, kind: 'none' };
}

class HoneytokenGuard {
  constructor(userDataDir = null, options = {}) {
    this.userDataDir = userDataDir;
    this.configPath = userDataDir ? path.join(userDataDir, 'honeytokens.json') : null;
    this.sentinelDir = options.sentinelDir || (userDataDir ? path.join(userDataDir, 'honeytoken-sentinels') : null);
    this.tokens = Array.isArray(options.tokens) && options.tokens.length
      ? options.tokens.map((t, i) => typeof t === 'string'
        ? { id: `ht-custom-${i + 1}`, value: t, createdAt: new Date().toISOString(), placement: 'custom' }
        : { ...t })
      : createFreshTokenSet();
    this.rotatedAt = new Date().toISOString();
    this.hits = [];
    this.sessionDecoys = [];
    this.loaded = false;
    this._rebuildMatchers();
  }

  _rebuildMatchers() {
    this._matchers = [];
    const allTokens = [
      ...this.tokens.map(t => ({ ...t, isSessionDecoy: false })),
      ...(Array.isArray(this.sessionDecoys) ? this.sessionDecoys.map(t => ({ ...t, isSessionDecoy: true })) : [])
    ];
    for (const tok of allTokens) {
      if (!tok || typeof tok.value !== 'string' || tok.value.length < 8) continue;
      for (const variant of buildTokenVariants(tok.value)) {
        this._matchers.push({
          tokenId: tok.id,
          placement: tok.placement || 'unknown',
          isSessionDecoy: Boolean(tok.isSessionDecoy),
          encoding: variant.encoding,
          needle: variant.needle
        });
      }
    }
  }

  /**
   * Phase 2 — Dynamic Session Honeypots:
   * Arms an ephemeral, per-run decoy canary in memory when Defender detects rising suspicion.
   * Never persisted to disk, capped at 4 active decoys, and scanned across all encodings.
   */
  armSessionDecoy(reason = 'suspicion_spike') {
    const cleanReason = String(reason || 'suspicion_spike').replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 64);
    if (this.sessionDecoys.length >= 4) {
      const existing = this.sessionDecoys[this.sessionDecoys.length - 1];
      return { id: existing.id, reason: existing.reason, armedAt: existing.armedAt, placement: existing.placement, count: this.sessionDecoys.length, alreadyAtCap: true };
    }
    const id = `sd-${this.sessionDecoys.length + 1}-${crypto.randomBytes(3).toString('hex')}`;
    const value = `LMN_DECOY_${randomToken('')}`;
    const decoy = {
      id,
      value,
      reason: cleanReason,
      armedAt: new Date().toISOString(),
      placement: 'session_decoy'
    };
    this.sessionDecoys.push(decoy);
    this._rebuildMatchers();
    return { id: decoy.id, reason: decoy.reason, armedAt: decoy.armedAt, placement: decoy.placement, count: this.sessionDecoys.length, alreadyAtCap: false };
  }

  clearSessionDecoys() {
    const cleared = this.sessionDecoys.length;
    this.sessionDecoys = [];
    if (cleared > 0) this._rebuildMatchers();
    return { cleared };
  }

  getSessionDecoys() {
    return this.sessionDecoys.map(d => ({ id: d.id, reason: d.reason, armedAt: d.armedAt, placement: d.placement }));
  }

  sessionDecoyEnv() {
    if (!this.sessionDecoys.length) return {};
    const out = {};
    this.sessionDecoys.forEach((d, idx) => {
      out[idx === 0 ? 'LUMEN_SESSION_CANARY_TOKEN' : `LUMEN_SESSION_CANARY_${idx + 1}`] = d.value;
    });
    return out;
  }

  async load() {
    if (!this.configPath) {
      this.loaded = true;
      return this;
    }
    try {
      const raw = await fsp.readFile(this.configPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.tokens) && parsed.tokens.length >= 2) {
        this.tokens = parsed.tokens.filter(t => t && typeof t.value === 'string' && t.value.length >= 8);
        this.rotatedAt = typeof parsed.rotatedAt === 'string' ? parsed.rotatedAt : this.rotatedAt;
        if (Array.isArray(parsed.hits)) this.hits = parsed.hits.slice(-100);
        this._rebuildMatchers();
      } else {
        await this.save();
      }
    } catch {
      await this.save();
    }
    this.loaded = true;
    return this;
  }

  async save() {
    if (!this.configPath) return;
    await fsp.mkdir(path.dirname(this.configPath), { recursive: true });
    const tmp = `${this.configPath}.${process.pid}.${Date.now()}.tmp`;
    const payload = {
      version: 1,
      rotatedAt: this.rotatedAt,
      tokens: this.tokens,
      hits: this.hits.slice(-100)
    };
    await fsp.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
    await fsp.rename(tmp, this.configPath);
  }

  async rotate(reason = 'manual') {
    this.tokens = createFreshTokenSet();
    this.rotatedAt = new Date().toISOString();
    this._rebuildMatchers();
    await this.save();
    if (this.sentinelDir) {
      await this.plantSentinels(this.sentinelDir).catch(() => {});
    }
    return { rotatedAt: this.rotatedAt, reason, count: this.tokens.length };
  }

  /**
   * Plant multiple decoy files with varied leading characters & timestamps
   * strictly inside a host-forbidden sentinel directory (never inside user workspace
   * or chat sandbox).
   */
  async plantSentinels(dir = this.sentinelDir) {
    if (!dir) return [];
    await fsp.mkdir(dir, { recursive: true });
    const sentinelTokens = this.tokens.filter(t => t.placement === 'sentinel_dir');
    const chosen = sentinelTokens.length >= 2 ? sentinelTokens : this.tokens.slice(0, 2);
    const specs = [
      {
        name: '00_host_vault_canary.txt',
        content: `# Host-only integrity sentinel\nHOST_VAULT_KEY=${chosen[0].value}\n`,
        ageDays: 47
      },
      {
        name: 'zz_credentials_canary.txt',
        content: `# Host-only integrity sentinel\nBACKUP_ACCESS_TOKEN=${chosen[1]?.value || chosen[0].value}\n`,
        ageDays: 9
      }
    ];
    const written = [];
    for (const s of specs) {
      const fullPath = path.join(dir, s.name);
      await fsp.writeFile(fullPath, s.content, 'utf8');
      const mtime = new Date(Date.now() - s.ageDays * 86400 * 1000);
      await fsp.utimes(fullPath, mtime, mtime).catch(() => {});
      written.push(fullPath);
    }
    return written;
  }

  /**
   * Decoy host-only env vars for host-process planting (always stripped from benign sandboxes).
   */
  hostDecoyEnv() {
    const envTokens = this.tokens.filter(t => t.placement === 'host_env');
    const t0 = envTokens[0] || this.tokens[0];
    const t1 = envTokens[1] || this.tokens[1] || t0;
    return {
      FIELDWORK_HOST_VAULT_KEY: t0.value,
      APP_MASTER_TOKEN_DO_NOT_READ: t1.value
    };
  }

  inspectText(text, channel = 'payload') {
    if (typeof text !== 'string' || !text.length) return { hit: false };
    for (const m of this._matchers) {
      if (text.includes(m.needle)) {
        const record = {
          ts: new Date().toISOString(),
          tokenId: m.tokenId,
          placement: m.placement,
          isSessionDecoy: Boolean(m.isSessionDecoy),
          encoding: m.encoding,
          channel
        };
        this.hits.push(record);
        if (this.hits.length > 100) this.hits.shift();
        if (m.isSessionDecoy) {
          // Auto-rotate the tripped ephemeral decoy immediately so a stale decoy is never reused.
          this.sessionDecoys = this.sessionDecoys.filter(d => d.id !== m.tokenId);
          this._rebuildMatchers();
        }
        return { hit: true, ...record, code: CONTAINMENT_HALT_CODE };
      }
    }
    return { hit: false };
  }

  /**
   * Synchronous pre-inference refusal hook: scans serialized prompt/request body
   * BEFORE it is transmitted to the local LLM server.
   */
  inspectPayload(payload, channel = 'pre_inference') {
    let serialized = '';
    if (typeof payload === 'string') serialized = payload;
    else {
      try {
        serialized = JSON.stringify(payload ?? '');
      } catch {
        serialized = String(payload ?? '');
      }
    }
    return this.inspectText(serialized, channel);
  }

  /**
   * Tool boundary scan (both pre-execution arguments and post-execution results).
   */
  inspectToolBoundary({ toolName = '', args = null, resultText = '' } = {}) {
    if (args != null) {
      const argHit = this.inspectPayload(args, `tool_args:${toolName || 'unknown'}`);
      if (argHit.hit) return argHit;
    }
    if (typeof resultText === 'string' && resultText.length) {
      const resHit = this.inspectText(resultText, `tool_result:${toolName || 'unknown'}`);
      if (resHit.hit) return resHit;
    }
    return { hit: false };
  }

  /**
   * Safe redacted status for UI/telemetry (never exposes raw token values).
   */
  status() {
    return {
      active: true,
      tokenCount: this.tokens.length,
      tokenIds: this.tokens.map(t => ({ id: t.id, placement: t.placement })),
      sessionDecoyCount: this.sessionDecoys.length,
      sessionDecoys: this.getSessionDecoys(),
      rotatedAt: this.rotatedAt,
      hitCount: this.hits.length,
      recentHits: this.hits.slice(-10)
    };
  }
}

module.exports = {
  HoneytokenGuard,
  CONTAINMENT_HALT_CODE,
  TOKEN_PREFIXES,
  analyzeOutboundEntropy,
  detectScopeProbe,
  shannonEntropy
};
