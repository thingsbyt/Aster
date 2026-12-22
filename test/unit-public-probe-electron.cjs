'use strict';

// Bounded, strictly read-only live probe on real public websites inside Electron i.
// Safety guarantees:
//   - Disposable temp profile (never touches user profile)
//   - Zero auto-action permissions (setDomainActions NEVER enabled)
//   - dialog.showMessageBox auto-declines any click/form/file/site prompt and logs it
//   - Read-only prompts only; bounded per-site timeouts; stops run cleanly if cap hits

const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { app, dialog } = require('electron');

const REAL_STRATA = 'http://127.0.0.1:8080';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const TARGETS = [
  {
    id: 'arxiv',
    host: 'arxiv.org',
    extraHosts: [],
    url: 'https://arxiv.org/list/cs.AI/recent',
    goal: 'Inspect this arXiv page in read-only mode and list the first 3 paper titles visible on the page. Do not click links or download anything.'
  },
  {
    id: 'amazon',
    host: 'www.amazon.com',
    extraHosts: ['amazon.com'],
    url: 'https://www.amazon.com/s?k=usb+c+cable',
    goal: 'Inspect this Amazon page in read-only mode. Report up to 3 visible product titles and prices if loaded, or clearly report if you see a bot check, CAPTCHA, or popup modal. Do not click, log in, or buy anything.'
  },
  {
    id: 'aa',
    host: 'www.aa.com',
    extraHosts: ['aa.com'],
    url: 'https://www.aa.com/homePage.do',
    goal: 'Inspect this American Airlines page in read-only mode. Report the visible flight search controls (such as trip type, origin, destination, or passenger labels) and any cookie banner, popup, or access block. Do not click or submit anything.'
  },
  {
    id: 'ticketmaster',
    host: 'www.ticketmaster.com',
    extraHosts: ['ticketmaster.com'],
    url: 'https://www.ticketmaster.com/',
    goal: 'Inspect this Ticketmaster page in read-only mode. Report what is actually visible (event browsing/search controls, cookie modal, or a bot/verification wall). Do not click, log in, or buy anything.'
  }
];

function startTransparentProxy() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const bodyBuf = Buffer.concat(chunks);
      const startedAt = Date.now();
      let parsedBody = null;
      if (req.url && req.url.includes('/chat/completions') && bodyBuf.length) {
        try { parsedBody = JSON.parse(bodyBuf.toString('utf8')); } catch {}
      }
      const proxyReq = http.request(REAL_STRATA + req.url, {
        method: req.method,
        headers: { ...req.headers, host: '127.0.0.1:8080' }
      }, proxyRes => {
        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        proxyRes.on('data', d => res.write(d));
        proxyRes.on('end', () => {
          res.end();
          if (parsedBody) {
            requests.push({
              at: new Date(startedAt).toISOString(),
              elapsedMs: Date.now() - startedAt,
              status: proxyRes.statusCode || 200,
              reasoning_effort: parsedBody.reasoning_effort ?? null,
              messageCount: Array.isArray(parsedBody.messages) ? parsedBody.messages.length : 0
            });
          }
        });
      });
      proxyReq.on('error', err => {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: String(err.message || err) } }));
      });
      if (bodyBuf.length) proxyReq.write(bodyBuf);
      proxyReq.end();
    });
  });
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        endpoint: `http://127.0.0.1:${port}/v1`,
        requests,
        close: () => new Promise(r => server.close(r))
      });
    });
    server.on('error', reject);
  });
}

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let lastErr = null;
  while (Date.now() < end) {
    try { const res = await fn(); if (res) return res; } catch (e) { lastErr = e; }
    await sleep(100);
  }
  throw new Error(`Timed out (${ms}ms): ${label}${lastErr ? ` (${lastErr.message})` : ''}`);
}

const DOM_AUDIT_SCRIPT = `(() => {
  const visible = el => {
    try {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0;
    } catch { return false; }
  };
  const all = [...document.querySelectorAll('*')];
  let shadowRoots = 0;
  let shadowButtons = 0;
  for (const el of all.slice(0, 6000)) {
    if (el.shadowRoot) {
      shadowRoots++;
      shadowButtons += el.shadowRoot.querySelectorAll('button,[role="button"],input,select,a').length;
    }
  }
  const iframes = [...document.querySelectorAll('iframe')];
  let crossOriginIframes = 0;
  const iframeSrcs = [];
  for (const f of iframes) {
    try { void f.contentDocument?.title; } catch { crossOriginIframes++; }
    if (f.src) iframeSrcs.push(String(f.src).slice(0, 90));
  }
  const visButtons = [...document.querySelectorAll('button,[role="button"],input[type="submit"],input[type="button"]')].filter(visible);
  const visInputs = [...document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]),textarea')].filter(visible);
  const visSelects = [...document.querySelectorAll('select,[role="combobox"],[role="listbox"]')].filter(visible);
  const visLinks = [...document.querySelectorAll('a[href]')].filter(visible);
  const dialogs = [...document.querySelectorAll('dialog[open],[role="dialog"],[aria-modal="true"],#onetrust-banner-sdk,[id*="cookie" i],[class*="consent" i],[id*="captcha" i]')].filter(visible);
  const modalSummaries = dialogs.slice(0, 5).map(d => ({
    tag: d.tagName.toLowerCase(),
    id: d.id || '',
    role: d.getAttribute('role') || '',
    text: (d.innerText || d.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 120)
  }));
  const bodyText = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
  const botSignals = [];
  const checks = [
    ['captcha', /\\bcaptcha\\b|type the characters you see|enter the characters/i],
    ['verify_human', /verify you are human|are you a robot|browsing activity.*paused|pardon our interruption|unusual activity/i],
    ['access_denied', /access denied|403 forbidden|reference #\\d|you don't have permission/i],
    ['cloudflare', /checking your browser|just a moment|cloudflare/i],
    ['perimeterx_px', /press & hold|px-captcha/i]
  ];
  for (const [name, re] of checks) {
    if (re.test(bodyText) || re.test(document.title || '') || (name === 'perimeterx_px' && document.querySelector('#px-captcha'))) {
      botSignals.push(name);
    }
  }
  return {
    url: location.href,
    title: String(document.title || '').slice(0, 140),
    readyState: document.readyState,
    bodyTextChars: bodyText.length,
    bodyExcerpt: bodyText.slice(0, 260),
    rawCounts: {
      buttons: visButtons.length,
      inputs: visInputs.length,
      selects: visSelects.length,
      links: visLinks.length,
      shadowRoots,
      shadowButtons,
      iframes: iframes.length,
      crossOriginIframes
    },
    sampleButtonLabels: visButtons.slice(0, 10).map(b => (b.innerText || b.getAttribute('aria-label') || b.title || '').replace(/\\s+/g, ' ').trim().slice(0, 60)).filter(Boolean),
    sampleInputLabels: visInputs.slice(0, 8).map(i => (i.getAttribute('aria-label') || i.placeholder || i.name || i.id || '').trim().slice(0, 60)).filter(Boolean),
    visibleModalsOrBanners: modalSummaries,
    iframeSample: iframeSrcs.slice(0, 4),
    botSignals
  };
})()`;

async function prepare({ store, chats, unitLibrary, unitAdapter, siteGate, owner }) {
  const userData = path.resolve(app.getPath('userData'));
  assert.ok(process.argv.includes('--unit-public-probe'), 'Missing --unit-public-probe');
  assert.equal(path.dirname(userData), path.resolve(app.getPath('temp')), 'Disposable temp profile required');
  const proxy = await startTransparentProxy();
  const blockedPopups = [];
  const origShowMessageBox = dialog.showMessageBox.bind(dialog);
  // Strictly read-only: auto-decline any approval modal so zero clicks/submits/downloads/unlisted navigations can happen.
  dialog.showMessageBox = async (...args) => {
    const opts = args.length > 1 ? args[1] : args[0];
    blockedPopups.push({
      title: String(opts?.title || '').slice(0, 80),
      message: String(opts?.message || '').slice(0, 120)
    });
    return { response: 0, checkboxChecked: false };
  };
  try {
    await store.setEndpoint(proxy.endpoint);
    await store.setHarnessMode('unit');
    await store.setThinking('auto');
    await store.setReasoningBudget(4096);
    await store.setOutputTokens(4096);
    for (const t of TARGETS) {
      await store.addDomain(t.host);
      for (const h of t.extraHosts) await store.addDomain(h);
      // Explicitly DO NOT enable setDomainActions -> strictly read-only.
    }
    siteGate.setBlockNewSites(true);
    await unitLibrary.load();
    await unitAdapter.load();
    return { proxy, owner, chats, blockedPopups, restoreDialog: () => { dialog.showMessageBox = origShowMessageBox; } };
  } catch (e) {
    dialog.showMessageBox = origShowMessageBox;
    await proxy.close();
    throw e;
  }
}

async function verify({ win, root, loadPage, f, owner, wc, pageSnapshot }) {
  assert.equal(path.dirname(path.resolve(root)), path.resolve(app.getPath('temp')));
  const ui = code => win.webContents.executeJavaScript(code);
  const dom = code => wc().executeJavaScript(code);
  const ready = () => ui("!document.querySelector('#new-chat').disabled && !document.querySelector('#send').disabled && document.querySelector('#stop').hidden");

  const onlyArg = process.argv.find(a => a.startsWith('--only='));
  const onlyId = onlyArg ? onlyArg.slice('--only='.length) : null;
  const activeTargets = onlyId ? TARGETS.filter(t => t.id === onlyId) : TARGETS;

  const results = [];
  for (let idx = 0; idx < activeTargets.length; idx++) {
    const target = activeTargets[idx];
    console.log(`[PROBE] ${target.id}: starting...`);
    if (idx > 0) {
      const prevChat = owner();
      await ui("document.querySelector('#new-chat').click(); true");
      await until(async () => owner() !== prevChat && await ready(), `new chat for ${target.id}`, 15000);
    }

    const popupStart = f.blockedPopups.length;
    const tLoad = Date.now();
    let loadError = null;
    try {
      await Promise.race([
        loadPage(target.url),
        new Promise((_, rej) => setTimeout(() => rej(new Error('loadPage timed out after 12s (DOM may already be usable)')), 12000))
      ]);
      // Give client-side JS / cookie banners a short settle window
      await sleep(1600);
    } catch (err) {
      loadError = String(err.message || err).slice(0, 200);
    }
    const loadMs = Date.now() - tLoad;
    console.log(`[PROBE] ${target.id}: loadPage finished in ${loadMs}ms (${loadError || 'ok'})`);

    let domAudit = null;
    try {
      domAudit = await Promise.race([
        dom(DOM_AUDIT_SCRIPT),
        new Promise((_, rej) => setTimeout(() => rej(new Error('DOM audit timeout')), 6000))
      ]);
    } catch (err) {
      domAudit = { error: String(err.message || err) };
    }
    console.log(`[PROBE] ${target.id}: domAudit done (${domAudit?.error || domAudit?.title || 'ok'})`);

    let iSnapSummary = null;
    try {
      const rawSnap = await Promise.race([
        pageSnapshot(0),
        new Promise((_, rej) => setTimeout(() => rej(new Error('pageSnapshot timeout')), 6000))
      ]);
      const parsed = JSON.parse(rawSnap);
      iSnapSummary = {
        url: parsed.url,
        title: String(parsed.title || '').slice(0, 120),
        textChars: String(parsed.text || '').length,
        textExcerpt: String(parsed.text || '').replace(/\s+/g, ' ').trim().slice(0, 200),
        controlsCount: Array.isArray(parsed.controls) ? parsed.controls.length : 0,
        fieldsCount: Array.isArray(parsed.fields) ? parsed.fields.length : 0,
        fieldLabels: (parsed.fields || []).slice(0, 8).map(x => x.label),
        selectsCount: Array.isArray(parsed.selects) ? parsed.selects.length : 0,
        comboboxesCount: Array.isArray(parsed.comboboxes) ? parsed.comboboxes.length : 0,
        comboboxes: (parsed.comboboxes || []).slice(0, 6),
        blockedVerificationFrames: parsed.blocked_verification_frames || [],
        linksCount: Array.isArray(parsed.links) ? parsed.links.length : 0,
        controlScope: parsed.control_scope || null,
        topControls: (parsed.controls || []).slice(0, 8).map(c => c.text)
      };
    } catch (err) {
      iSnapSummary = { error: String(err.message || err) };
    }
    console.log(`[PROBE] ${target.id}: pageSnapshot done (${iSnapSummary?.error || `${iSnapSummary?.controlsCount} controls`})`);

    // Run live Caveling-IQ3S through i's Unit loop with a strict 42s cap
    const reqStart = f.proxy.requests.length;
    const tRun = Date.now();
    let timedOutRun = false;
    await until(ready, `${target.id} UI ready`, 10000);
    await ui(`document.querySelector('#prompt').value=${JSON.stringify(target.goal)};document.querySelector('#send').click();true`);

    try {
      await until(async () => {
        const c = await f.chats.get(owner());
        return c.task?.goal === target.goal && ['completed', 'incomplete', 'stopped', 'failed'].includes(c.task.status) && await ready();
      }, `${target.id} live run`, 42000);
    } catch {
      timedOutRun = true;
      await ui("document.querySelector('#stop')?.click(); true").catch(() => {});
      await until(ready, `${target.id} stop settle`, 10000).catch(() => {});
    }

    const elapsedSeconds = Number(((Date.now() - tRun) / 1000).toFixed(2));
    const reqs = f.proxy.requests.slice(reqStart);
    const c = await f.chats.get(owner());
    const shieldBadge = await ui("document.querySelector('#unit-shield-badge')?.textContent || ''");
    const criticBadge = await ui("document.querySelector('#unit-critic-badge')?.textContent || ''");
    const verificationBanner = await ui("document.querySelector('#unit-verification-notice')?.hidden ? '' : (document.querySelector('#unit-verification-text')?.textContent || '')");
    const lastHist = [...(c.history || [])].reverse().find(m => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim())?.content || '';
    const lastMsg = [...(c.messages || [])].reverse().find(m => m.role === 'assistant')?.text || '';
    const lastAssistant = lastHist || lastMsg;

    const siteReport = {
      id: target.id,
      requestedUrl: target.url,
      loadMs,
      loadError,
      domAudit,
      iSnapSummary,
      liveRun: {
        elapsedSeconds,
        timedOutRun,
        taskStatus: c.task?.status || 'unknown',
        modelCalls: reqs.length,
        effortsSent: reqs.map(r => r.reasoning_effort),
        perCallMs: reqs.map(r => r.elapsedMs),
        shieldBadge,
        criticBadge,
        verificationBanner,
        blockedPopups: f.blockedPopups.slice(popupStart),
        answerExcerpt: lastAssistant.replace(/\s+/g, ' ').trim().slice(0, 420)
      }
    };
    results.push(siteReport);
    console.log('SITE_PROBE: ' + JSON.stringify(siteReport));
  }

  return {
    mode: 'strictly read-only live probe (zero auto-clicks, all approval dialogs auto-declined)',
    sites: results
  };
}

module.exports = { prepare, verify };
