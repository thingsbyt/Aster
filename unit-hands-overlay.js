'use strict';

// Visual-only companion cursor overlay rendered inside an isolated Electron world.
// Strictly pointer-events:none and aria-hidden="true": never intercepts clicks,
// never alters elementFromPoint, never enters unit-control-dom readings, and clears
// immediately on Esc / Take back control / run completion.
const OVERLAY_WORLD = 1055;
const HOST_ID = '__fieldwork-hands-overlay';

const ACTION_COPY = {
  move: 'Hovering',
  click: 'Clicking',
  hold: 'Holding',
  drag: 'Dragging',
  scroll: 'Scrolling',
  click_control: 'Clicking',
  click_link: 'Opening'
};

function sanitizeLabel(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 44);
}

function normalizePoint(input = {}) {
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  if (Number.isFinite(input.px) && Number.isFinite(input.py)) {
    return { mode: 'px', x: Math.round(clamp(input.px, 0, 10000)), y: Math.round(clamp(input.py, 0, 10000)) };
  }
  if (Number.isFinite(input.x) && Number.isFinite(input.y)) {
    return { mode: 'norm', x: clamp(input.x, 0, 1), y: clamp(input.y, 0, 1) };
  }
  return null;
}

function renderOverlayInPage(payload) {
  const HOST = '__fieldwork-hands-overlay';
  const existing = document.getElementById(HOST);
  if (payload.clear) {
    if (existing) existing.remove();
    return { cleared: true };
  }
  const rootEl = document.documentElement || document.body;
  if (!rootEl) return { skipped: true };

  let host = existing;
  if (!host) {
    host = document.createElement('div');
    host.id = HOST;
    host.setAttribute('aria-hidden', 'true');
    host.setAttribute('data-fieldwork-overlay', '1');
    host.style.cssText = 'all:initial;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;pointer-events:none!important;z-index:2147483647!important;overflow:hidden!important;contain:layout style!important;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      .wrap{position:fixed;left:0;top:0;pointer-events:none;will-change:transform,opacity;transition:transform 220ms cubic-bezier(.22,1,.36,1),opacity 260ms ease;opacity:1}
      .wrap.idle{opacity:0}
      .halo{position:absolute;left:-18px;top:-18px;width:36px;height:36px;border-radius:50%;border:2px solid #8c5be0;background:rgba(140,91,224,.16);box-shadow:0 0 14px rgba(140,91,224,.45);transform:scale(.82);transition:transform 180ms ease,border-color 180ms ease,background 180ms ease}
      .wrap.click .halo,.wrap.click_control .halo,.wrap.click_link .halo{border-color:#26a674;background:rgba(38,166,116,.24);animation:fw-pulse 460ms ease-out 1}
      .wrap.move .halo{border-color:#8c5be0;background:rgba(140,91,224,.15);animation:fw-breathe 1100ms ease-in-out infinite}
      .wrap.hold .halo,.wrap.drag .halo{border-color:#d97706;background:rgba(217,119,6,.22);transform:scale(1.1)}
      .wrap.scroll .halo{border-color:#2563eb;background:rgba(37,99,235,.18)}
      .arrow{position:absolute;left:-2px;top:-2px;width:22px;height:22px;filter:drop-shadow(0 2px 4px rgba(18,12,28,.45))}
      .pill{position:absolute;left:18px;top:16px;display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:999px;background:rgba(30,22,42,.92);color:#f7f2ff;border:1px solid rgba(186,154,238,.65);font:600 11px/1.25 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,.28)}
      .pill .dot{width:6px;height:6px;border-radius:50%;background:#b892ff;flex:none}
      .wrap.click .pill .dot,.wrap.click_control .pill .dot,.wrap.click_link .pill .dot{background:#5eead4}
      .wrap.hold .pill .dot,.wrap.drag .pill .dot{background:#fbbf24}
      @keyframes fw-pulse{0%{transform:scale(.75);opacity:1}100%{transform:scale(1.65);opacity:0}}
      @keyframes fw-breathe{0%,100%{transform:scale(.85)}50%{transform:scale(1.08)}}
      @media (prefers-reduced-motion:reduce){.wrap,.halo{transition:none!important;animation:none!important}}
    `;
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML = `<div class="halo"></div><svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2.5 20.5 11.2 13 13.4 10.2 21 4 2.5Z" fill="#7c4dd3" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/></svg><div class="pill"><span class="dot"></span><span class="txt"></span></div>`;
    shadow.append(style, wrap);
    host.__fwWrap = wrap;
    host.__fwTxt = wrap.querySelector('.txt');
    host.__fwTimer = null;
    rootEl.appendChild(host);
  }

  const wrap = host.__fwWrap;
  const txt = host.__fwTxt;
  if (!wrap || !txt) return { skipped: true };
  const x = payload.point.mode === 'norm' ? Math.round(payload.point.x * window.innerWidth) : payload.point.x;
  const y = payload.point.mode === 'norm' ? Math.round(payload.point.y * window.innerHeight) : payload.point.y;
  const px = Math.max(4, Math.min(Math.max(4, window.innerWidth - 4), x));
  const py = Math.max(4, Math.min(Math.max(4, window.innerHeight - 4), y));

  wrap.className = 'wrap ' + payload.action;
  // Re-trigger click ripple cleanly when consecutive clicks happen.
  if (payload.action === 'click' || payload.action === 'click_control' || payload.action === 'click_link') {
    const halo = wrap.firstElementChild;
    if (halo) { halo.style.animation = 'none'; void halo.offsetWidth; halo.style.animation = ''; }
  }
  wrap.style.transform = `translate3d(${px}px,${py}px,0)`;
  txt.textContent = payload.text;

  if (host.__fwTimer) clearTimeout(host.__fwTimer);
  host.__fwTimer = setTimeout(() => {
    if (host.isConnected && host.__fwWrap) host.__fwWrap.classList.add('idle');
  }, payload.lingerMs || 2600);

  return { shown: true, x: px, y: py, action: payload.action, text: payload.text };
}

function buildOverlayScript(payload) {
  return '(' + renderOverlayInPage.toString() + ')(' + JSON.stringify(payload) + ')';
}

async function showHandsOverlay(wc, { x, y, px, py, action = 'move', label = '', lingerMs = 2600 } = {}) {
  if (!wc || wc.isDestroyed?.()) return null;
  const point = normalizePoint({ x, y, px, py });
  if (!point) return null;
  const safeAction = Object.prototype.hasOwnProperty.call(ACTION_COPY, action) ? action : 'move';
  const cleanLabel = sanitizeLabel(label);
  const verb = ACTION_COPY[safeAction];
  const text = cleanLabel ? `i · ${verb}: ${cleanLabel}` : `i · ${verb}`;
  const code = buildOverlayScript({ clear: false, point, action: safeAction, text, lingerMs });
  try {
    return await wc.executeJavaScriptInIsolatedWorld(OVERLAY_WORLD, [{ code }], false);
  } catch {
    return null;
  }
}

async function clearHandsOverlay(wc) {
  if (!wc || wc.isDestroyed?.()) return null;
  const code = buildOverlayScript({ clear: true });
  try {
    return await wc.executeJavaScriptInIsolatedWorld(OVERLAY_WORLD, [{ code }], false);
  } catch {
    return null;
  }
}

module.exports = {
  OVERLAY_WORLD,
  HOST_ID,
  sanitizeLabel,
  normalizePoint,
  buildOverlayScript,
  showHandsOverlay,
  clearHandsOverlay
};
