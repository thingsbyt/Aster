'use strict';

// Offline CDN-block verification + Live Caveling-IQ3S 3D Christmas Village build through real Electron i.
// Captures real elapsed time, Strategy Adapter activation, Library hits, Slot-1 Visual Critic verdict,
// tool sequence, console/blocked counts, live preview PNG screenshot, and the exact built HTML artifact.

const assert = require('node:assert/strict');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { dialog } = require('electron');
const { inlineVendorAssets } = require('../preview');

const REAL_STRATA = 'http://127.0.0.1:8080';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let traceLogFile = null;
const logStep = msg => {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
  console.log(line);
  if (traceLogFile) { try { fsSync.appendFileSync(traceLogFile, line + '\n', 'utf8'); } catch {} }
};

const VILLAGE_GOAL = [
  'Create a beautiful, interactive 3D Christmas village in a single self-contained HTML file.',
  'Include cozy snow-covered cottages with warm glowing windows and chimneys, snow-dusted pine trees,',
  'a tall decorated central Christmas tree with twinkling lights, gently falling snow, a starry night sky,',
  'smooth mouse drag to orbit and scroll to zoom, and a compact HUD with Snow Speed and Lights controls.',
  'Preview it live, inspect it visually, check for any console or blocked-request errors, and polish if needed.'
].join(' ');

async function until(fn, label, ms = 180000) {
  const end = Date.now() + ms;
  let lastErr = null;
  while (Date.now() < end) {
    try { const res = await fn(); if (res) return res; } catch (e) { lastErr = e; }
    await sleep(120);
  }
  throw new Error(`Timed out (${ms}ms): ${label}${lastErr ? ` (${lastErr.message})` : ''}`);
}

function startTelemetryProxy() {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const bodyBuf = Buffer.concat(chunks);
      const startedAt = Date.now();
      let parsed = null;
      if (req.url && req.url.includes('/chat/completions') && bodyBuf.length) {
        try {
          parsed = JSON.parse(bodyBuf.toString('utf8'));
          logStep(`proxy START slot=${parsed.id_slot ?? 0} effort=${parsed.reasoning_effort ?? 'none'} msgs=${(parsed.messages||[]).length}`);
        } catch {}
      }
      const target = new URL(req.url || '/', REAL_STRATA);
      const proxyReq = http.request({
        hostname: target.hostname,
        port: target.port,
        path: target.pathname + target.search,
        method: req.method,
        headers: { ...req.headers, host: target.host }
      }, proxyRes => {
        const resChunks = [];
        let streamedBytes = 0;
        let nextMark = 4096;
        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        proxyRes.on('data', c => {
          resChunks.push(c);
          streamedBytes += c.length;
          if (parsed && streamedBytes >= nextMark) {
            logStep(`proxy STREAM slot=${parsed.id_slot ?? 0} ${Math.round(streamedBytes / 1024)}KB (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
            nextMark += 8192;
          }
          res.write(c);
        });
        proxyRes.on('end', () => {
          res.end();
          if (parsed) {
            const entry = {
              id_slot: parsed.id_slot ?? 0,
              reasoning_effort: parsed.reasoning_effort ?? null,
              stream: !!parsed.stream,
              hasImage: (parsed.messages || []).some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url')),
              ms: Date.now() - startedAt
            };
            calls.push(entry);
            logStep(`proxy DONE slot=${entry.id_slot} effort=${entry.reasoning_effort} img=${entry.hasImage} ${(entry.ms / 1000).toFixed(1)}s`);
          }
        });
      });
      proxyReq.on('error', err => {
        if (!res.headersSent) res.writeHead(502);
        res.end(String(err.message || err));
      });
      if (bodyBuf.length) proxyReq.write(bodyBuf);
      proxyReq.end();
    });
  });
  return {
    calls,
    async listen() {
      await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).on('error', reject));
      const { port } = server.address();
      return { endpoint: `http://127.0.0.1:${port}/v1` };
    },
    async close() {
      await new Promise(resolve => server.close(resolve));
    }
  };
}

async function prepare({ store, chats, unitLibrary, unitAdapter }) {
  const proxy = startTelemetryProxy();
  const { endpoint } = await proxy.listen();
  await store.setEndpoint(endpoint);
  await store.setHarnessMode('unit');
  await store.setThinking('auto');
  await unitAdapter.load();
  await unitAdapter.setEnabled(true);
  await unitAdapter.setStrategyEnabled('creative-build', true);

  // Seed one concise Library reference book so proactive Strategy Adapter retrieval is exercised live.
  await unitLibrary.load();
  await unitLibrary.shelve({
    shelf: 'reference',
    title: 'Offline Three.js 3D Village Craft',
    content: 'In fieldwork-preview://project/, load the built-in air-gapped Three.js bundle with <script src="/_vendor/three.min.js"></script> (global THREE r147, zero internet access). Write compact inline pointer-drag yaw/pitch orbit + wheel zoom, warm glowing cottage windows, snow-dusted cone pine trees, decorated central tree with twinkling lights, and Points snowfall.',
    stability: 'stable',
    sourceType: 'user',
    provenance: 'user',
    tags: ['3d', 'christmas', 'village', 'three', 'webgl', 'camera']
  });

  const origDialog = dialog.showMessageBox.bind(dialog);
  dialog.showMessageBox = async () => ({ response: 1 });
  return { proxy, endpoint, restoreDialog: () => { dialog.showMessageBox = origDialog; } };
}

async function verify({ win, chats, runTool, owner, getPreviewView, unitAdapter, f }) {
  const outArg = process.argv.find(a => a.startsWith('--creative-out='));
  const outDir = outArg ? outArg.slice('--creative-out='.length) : process.cwd();
  await fs.mkdir(outDir, { recursive: true });
  traceLogFile = path.join(outDir, 'creative-live-trace.log');
  fsSync.writeFileSync(traceLogFile, '', 'utf8');
  logStep('verify() started');

  // Wait for UI ready + model discovery
  await until(async () => {
    return await win.webContents.executeJavaScript(`(() => {
      const s = document.querySelector('#send');
      return !!s && !s.disabled;
    })()`);
  }, 'UI connected to local Strata', 25000);
  logStep('UI connected to local Strata');

  // --- PART A: Offline Electron CDN-blocking check ---
  await chats.startNewDraft(owner(), 'cdn-test.html',
    '<!doctype html><title>CDN Check</title><script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script><script>console.error("THREE:" + typeof THREE);</script>'
  );
  const cdnPreview = JSON.parse(await runTool('draft_preview', {}));
  assert.ok(Array.isArray(cdnPreview.blockedRequests) && cdnPreview.blockedRequests.length >= 1, 'draft_preview must surface blocked CDN requests');
  assert.match(cdnPreview.blockedRequests[0].url, /cdnjs\.cloudflare\.com/);
  assert.match(cdnPreview.notice, /Blocked 1 external network request/i);
  await win.webContents.executeJavaScript(`window.fieldwork.stopPreview()`);
  await sleep(150);

  // Part A2: Verify built-in air-gapped /_vendor/three.min.js loads with 0 blocked requests and 0 errors
  await win.webContents.executeJavaScript(`document.querySelector('#new-chat').click(); true`);
  await sleep(250);
  await chats.startNewDraft(owner(), 'vendor-three-test.html',
    '<!doctype html><html><body><script src="/_vendor/three.min.js"></script><script>window.__threeRev = typeof THREE === "object" ? THREE.REVISION : null;</script></body></html>');
  const vendorPreview = JSON.parse(await runTool('draft_preview', {}));
  assert.equal((vendorPreview.blockedRequests || []).length, 0, 'air-gapped _vendor/three.min.js must not trigger blockedRequests');
  assert.equal((vendorPreview.consoleErrors || []).length, 0, 'air-gapped _vendor/three.min.js must load with 0 console errors');
  const vendorPv = getPreviewView();
  const threeRev = vendorPv ? await vendorPv.webContents.executeJavaScript('window.__threeRev') : null;
  assert.equal(String(threeRev), '147', 'air-gapped _vendor/three.min.js must expose global THREE r147');
  await win.webContents.executeJavaScript(`window.fieldwork.stopPreview()`);
  await sleep(150);
  logStep('Part A CDN-block + air-gapped _vendor/three.min.js check PASSED (THREE r' + threeRev + ')');

  // --- PART B: Live Caveling-IQ3S 3D Christmas Village Build ---
  await win.webContents.executeJavaScript(`document.querySelector('#new-chat').click(); true`);
  await sleep(300);
  const liveChatId = owner();
  logStep('Part B new chat created: ' + liveChatId);

  // Check Strategies tab in Adapter panel before sending
  const strategiesUi = await win.webContents.executeJavaScript(`(async () => {
    const btn = document.querySelector('#unit-adapter-toggle');
    if (btn && btn.getAttribute('aria-expanded') !== 'true') btn.click();
    await new Promise(r => setTimeout(r, 150));
    const tab = document.querySelector('[data-adapter-tab="strategies"]');
    if (tab) tab.click();
    await new Promise(r => setTimeout(r, 100));
    const cards = [...document.querySelectorAll('#unit-adapter-strategies .unit-book-card')].map(c => c.dataset.strategyId);
    if (btn && btn.getAttribute('aria-expanded') === 'true') btn.click();
    return { cards };
  })()`);
  assert.deepEqual(strategiesUi.cards, ['creative-build', 'interactive-web', 'deep-research']);
  logStep('Strategies UI verified: ' + strategiesUi.cards.join(', '));

  const t0 = Date.now();
  await win.webContents.executeJavaScript(`(() => {
    const input = document.querySelector('#prompt');
    input.value = ${JSON.stringify(VILLAGE_GOAL)};
    document.querySelector('#send').click();
  })()`);
  logStep('Prompt sent to Caveling-IQ3S');

  // Wait for run to begin and finish
  await until(async () => {
    return await win.webContents.executeJavaScript(`document.querySelector('#stop') && !document.querySelector('#stop').hidden`);
  }, 'run started', 15000).catch(() => {});

  let timedOut = false;
  try {
    await until(async () => {
      return await win.webContents.executeJavaScript(`(() => {
        const stop = document.querySelector('#stop');
        const send = document.querySelector('#send');
        const msgs = document.querySelectorAll('.message.assistant').length;
        return msgs >= 1 && (!stop || stop.hidden) && send && !send.disabled;
      })()`);
    }, 'live Christmas village build finished', 480000);
  } catch (err) {
    timedOut = true;
    logStep('WAIT TIMED OUT (exporting partial/current draft anyway): ' + err.message);
    await win.webContents.executeJavaScript(`document.querySelector('#stop')?.click(); true`).catch(() => {});
    await sleep(600);
  }

  const elapsedMs = Date.now() - t0;
  const chatState = await chats.get(liveChatId);
  const draft = chatState?.draft || null;
  const sandboxHtml = (chatState?.sandboxFiles || []).find(x => /\.html?$/i.test(x.name));
  const finalHtml = draft?.text || (sandboxHtml ? Buffer.from(sandboxHtml.data, 'base64').toString('utf8') : '');
  const htmlName = draft?.name || sandboxHtml?.name || 'christmas-village.html';

  // Ensure preview is open so we can capture a real visual screenshot of what i built!
  let previewShotPath = null;
  let finalPreviewErrors = [];
  let finalBlockedRequests = [];
  let canvasStats = null;
  if (finalHtml) {
    const savedHtmlPath = path.join(outDir, 'christmas-village-by-i.html');
    const standaloneHtml = inlineVendorAssets(finalHtml);
    await fs.writeFile(savedHtmlPath, standaloneHtml, 'utf8');
    if (!getPreviewView()) {
      await runTool('draft_preview', {}).catch(() => {});
    }
    await sleep(600);
    const pv = getPreviewView();
    if (pv && !pv.webContents.isDestroyed()) {
      try {
        canvasStats = await pv.webContents.executeJavaScript(`(() => {
          const c = document.querySelector('canvas');
          const r = c ? c.getBoundingClientRect() : null;
          const controls = document.querySelectorAll('input,button,select').length;
          return {
            hasCanvas: !!c,
            hasThree: typeof THREE === 'object',
            threeRevision: typeof THREE === 'object' ? THREE.REVISION : null,
            width: r ? Math.round(r.width) : 0,
            height: r ? Math.round(r.height) : 0,
            controls,
            title: document.title
          };
        })()`);
      } catch {}
      try {
        const logs = JSON.parse(await runTool('preview_errors', {}));
        finalPreviewErrors = logs.filter(x => x.type === 'console' && String(x.level).toLowerCase() === 'error');
        finalBlockedRequests = logs.filter(x => x.type === 'blocked request');
      } catch {}
      try {
        const img = await pv.webContents.capturePage();
        if (img && !img.isEmpty()) {
          previewShotPath = path.join(outDir, 'christmas-village-preview.png');
          await fs.writeFile(previewShotPath, img.toPNG());
        }
      } catch {}
    }
  }

  const uiSummary = await win.webContents.executeJavaScript(`(() => {
    const activities = [...document.querySelectorAll('.message.activity')].map(x => x.textContent.trim());
    const answers = [...document.querySelectorAll('.message.assistant')].map(x => x.textContent.trim());
    return {
      adapterBtn: document.querySelector('#unit-adapter-toggle')?.textContent?.trim() || '',
      criticBadge: document.querySelector('#unit-critic-badge')?.textContent?.trim() || '',
      activities: activities.slice(-25),
      lastAnswer: answers.at(-1) || ''
    };
  })()`);

  const actions = (chatState?.task?.actions || []).map(a => ({ name: a.name, ok: a.ok }));
  const adapterSnap = unitAdapter.snapshot();
  const creativeStrategy = adapterSnap.strategies.find(s => s.id === 'creative-build');

  const report = {
    cdnCheck: {
      blockedCount: cdnPreview.blockedRequests.length,
      blockedUrl: cdnPreview.blockedRequests[0]?.url || ''
    },
    liveBuild: {
      timedOut,
      elapsedSec: Number((elapsedMs / 1000).toFixed(1)),
      htmlName,
      htmlBytes: Buffer.byteLength(finalHtml, 'utf8'),
      htmlPath: finalHtml ? path.join(outDir, 'christmas-village-by-i.html') : null,
      previewShotPath,
      canvasStats,
      consoleErrorCount: finalPreviewErrors.length,
      blockedRequestCount: finalBlockedRequests.length,
      actions,
      sandboxListCount: actions.filter(a => a.name === 'sandbox_list').length,
      pythonRunCount: actions.filter(a => a.name === 'sandbox_run_python' || a.name === 'run_python').length,
      slot0Calls: f.proxy.calls.filter(c => c.id_slot === 0).length,
      slot1CriticCalls: f.proxy.calls.filter(c => c.id_slot === 1).length,
      creativeStrategyStats: creativeStrategy,
      adapterBtn: uiSummary.adapterBtn,
      criticBadge: uiSummary.criticBadge,
      activities: uiSummary.activities,
      lastAnswer: uiSummary.lastAnswer.slice(0, 700)
    }
  };
  await fs.writeFile(path.join(outDir, 'creative-live-report.json'), JSON.stringify(report, null, 2), 'utf8');
  logStep('verify() DONE in ' + report.liveBuild.elapsedSec + 's');
  return report;
}

module.exports = { prepare, verify };
