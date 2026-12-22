'use strict';

const MAX_SHARED_VISUALS_PER_RUN = 3;
const MAX_SANDBOX_IMAGE_BYTES = 4 * 1024 * 1024;
const SANDBOX_IMAGE_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
});

const UNSAFE_SVG_RE = /<script\b|<foreignObject\b|<iframe\b|<object\b|<embed\b|\bon[a-z]+\s*=|javascript\s*:|data\s*:\s*text\/html|(?:\bhref|\bxlink:href)\s*=\s*["']\s*(?:https?:|\/\/|file:)/i;

function safeSandboxImageName(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return null;
  if (/^sandbox:/i.test(s)) s = s.slice('sandbox:'.length).trim();
  if (!s || s.length > 200) return null;
  if (/[\u0000-\u001f\u007f\\:]/.test(s) || s.startsWith('/')) return null;
  const parts = s.split('/');
  if (parts.some(p => !p || p === '.' || p === '..')) return null;
  const dot = s.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = s.slice(dot).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(SANDBOX_IMAGE_MIME, ext)) return null;
  return s;
}

function sandboxImageMime(name) {
  const clean = safeSandboxImageName(name);
  if (!clean) return null;
  const ext = clean.slice(clean.lastIndexOf('.')).toLowerCase();
  return SANDBOX_IMAGE_MIME[ext] || null;
}

function isSafeSvgBuffer(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length || buf.length > MAX_SANDBOX_IMAGE_BYTES) return false;
  const text = buf.toString('utf8');
  if (!/<svg\b/i.test(text)) return false;
  if (UNSAFE_SVG_RE.test(text)) return false;
  return true;
}

function encodeSandboxImageFile(entry) {
  if (!entry || typeof entry.name !== 'string' || typeof entry.data !== 'string') {
    throw new Error('Sandbox image file is missing or invalid.');
  }
  const cleanName = safeSandboxImageName(entry.name);
  if (!cleanName) throw new Error('Unsupported sandbox image format. Allowed: PNG, JPG, WebP, SVG.');
  const mime = sandboxImageMime(cleanName);
  const buf = Buffer.from(entry.data, 'base64');
  if (!buf.length || buf.toString('base64') !== entry.data) {
    throw new Error('Invalid sandbox image encoding.');
  }
  if (buf.length > MAX_SANDBOX_IMAGE_BYTES) {
    throw new Error('Sandbox image exceeds the 4 MB display limit.');
  }
  if (mime === 'image/svg+xml' && !isSafeSvgBuffer(buf)) {
    throw new Error('SVG visual contains disallowed scripts, event handlers, or external references.');
  }
  return {
    name: cleanName,
    mime,
    bytes: buf.length,
    buffer: buf,
    data: `data:${mime};base64,${entry.data}`
  };
}

function buildSharedVisualCaption({ caption = '', title = '', url = '', isPreview = false } = {}) {
  const clean = s => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const explicit = clean(caption).slice(0, 140);
  if (explicit) return explicit;
  const cleanTitle = clean(title).slice(0, 100);
  if (isPreview) return cleanTitle ? `Preview snapshot: ${cleanTitle}` : 'Preview snapshot';
  let host = '';
  try { host = new URL(String(url || '')).hostname.replace(/^www\./i, ''); } catch {}
  if (cleanTitle && host) return `${cleanTitle} (${host})`.slice(0, 140);
  if (cleanTitle) return cleanTitle;
  return host ? `Page snapshot (${host})` : 'Page snapshot';
}

function slugPart(raw, fallback = 'visual') {
  const slug = String(raw || '')
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || fallback;
}

class SharedVisualBudget {
  constructor(max = MAX_SHARED_VISUALS_PER_RUN) {
    this.max = Math.max(1, Math.min(10, Number(max) || MAX_SHARED_VISUALS_PER_RUN));
    this.items = [];
  }
  get count() { return this.items.length; }
  get remaining() { return Math.max(0, this.max - this.items.length); }
  canShare() { return this.items.length < this.max; }
  nextFilename({ isPreview = false, caption = '', url = '' } = {}) {
    const idx = this.items.length + 1;
    let base = isPreview ? 'preview' : 'page';
    if (!isPreview && url) {
      try { base = slugPart(new URL(url).hostname, 'page'); } catch {}
    } else if (caption) {
      base = slugPart(caption, base);
    }
    return `visual-${idx}-${base}.png`;
  }
  record(name, caption = '') {
    if (!this.canShare()) return false;
    this.items.push({ name: String(name || ''), caption: String(caption || ''), at: new Date().toISOString() });
    return true;
  }
  reset() { this.items = []; }
}

function escapeHtmlAttr(raw) {
  return String(raw == null ? '' : raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildSandboxImagePreviewHtml(imageName) {
  const clean = safeSandboxImageName(imageName);
  if (!clean) throw new Error('Unsupported sandbox image format. Allowed: PNG, JPG, WebP, SVG.');
  const encodedSrc = clean.split('/').map(encodeURIComponent).join('/');
  const label = escapeHtmlAttr(clean);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${label}</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #0d111a; color: #dbe2f0; font-family: system-ui, -apple-system, sans-serif; overflow: hidden; }
  .bar { height: 34px; padding: 0 14px; display: flex; align-items: center; justify-content: space-between; font-size: 12px; background: #141a26; border-bottom: 1px solid #263044; box-sizing: border-box; }
  .stage { width: 100%; height: calc(100vh - 34px); display: flex; align-items: center; justify-content: center; padding: 14px; box-sizing: border-box; }
  img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; background: #ffffff; border-radius: 6px; box-shadow: 0 8px 28px rgba(0,0,0,0.45); }
</style>
</head>
<body>
  <div class="bar"><span>Sandbox image preview: <strong>${label}</strong></span><span id="dims">Loading...</span></div>
  <div class="stage"><img id="preview-img" src="${encodedSrc}" alt="${label}"></div>
  <script>
    const img = document.getElementById('preview-img');
    const dims = document.getElementById('dims');
    const update = () => { if (img.naturalWidth && img.naturalHeight) dims.textContent = img.naturalWidth + ' x ' + img.naturalHeight + ' px'; };
    img.addEventListener('load', update);
    if (img.complete) update();
  </script>
</body>
</html>`;
}

module.exports = {
  MAX_SHARED_VISUALS_PER_RUN,
  MAX_SANDBOX_IMAGE_BYTES,
  SANDBOX_IMAGE_MIME,
  safeSandboxImageName,
  sandboxImageMime,
  isSafeSvgBuffer,
  encodeSandboxImageFile,
  buildSharedVisualCaption,
  buildSandboxImagePreviewHtml,
  SharedVisualBudget
};
