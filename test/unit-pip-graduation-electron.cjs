'use strict';

// Headless Electron UI verification for P.I.P. Developmental Graduation:
// 1. Newborn P.I.P. starts in Observe mode, shows live Growth (X%) progress line, and hides the graduation banner.
// 2. Once all 6 measurable gates clear (5 runs, 20+ steps, >=1 real friction, calibrated world model, 0 Guardian incidents, valid Passport chain),
//    the Observatory renders #unit-pip-graduation-banner with Promote to Protector and Keep Observing buttons.
// 3. Clicking Keep Observing dismisses the banner via IPC while staying in Observe mode.
// 4. Clicking Promote to Protector promotes via IPC to Protector (Silent Watch), records graduatedAt, and removes the banner.

const assert = require('node:assert/strict');
const path = require('node:path');
const fsp = require('node:fs/promises');
const { app } = require('electron');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function until(fn, label, ms = 8000) {
  const end = Date.now() + ms;
  let lastErr = null;
  while (Date.now() < end) {
    try {
      const res = await fn();
      if (res) return res;
    } catch (e) {
      lastErr = e;
    }
    await sleep(40);
  }
  throw new Error(`Timed out (${ms}ms): ${label}${lastErr ? ` (${lastErr.message})` : ''}`);
}

async function prepare({ store, unitPip }) {
  const userData = path.resolve(app.getPath('userData'));
  assert.ok(process.argv.includes('--unit-pip-ui-check'), 'Missing --unit-pip-ui-check');
  assert.equal(path.dirname(userData), path.resolve(app.getPath('temp')), 'Disposable temp profile required');
  assert.match(path.basename(userData), /^aster-smoke-profile-/);
  await store.setHarnessMode('unit');
  await unitPip.load();
  return { userData };
}

async function capturePanelPng(win, outPath) {
  if (!outPath) return null;
  await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 180))))');
  const rect = await win.webContents.executeJavaScript(`(() => {
    const hud = document.querySelector('#unit-cockpit .unit-hud');
    const p = document.querySelector('#unit-adapter-panel');
    if (!p || p.hidden) return null;
    const pr = p.getBoundingClientRect();
    const hr = hud ? hud.getBoundingClientRect() : pr;
    const left = Math.min(pr.left, hr.left);
    const top = Math.min(pr.top, hr.top);
    const right = Math.max(pr.right, hr.right);
    const bottom = Math.max(pr.bottom, hr.bottom);
    return {
      x: Math.max(0, Math.floor(left - 8)),
      y: Math.max(0, Math.floor(top - 8)),
      width: Math.max(100, Math.ceil(right - left + 16)),
      height: Math.max(100, Math.ceil(bottom - top + 16))
    };
  })()`);
  const img = rect ? await win.webContents.capturePage(rect) : await win.webContents.capturePage();
  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.writeFile(outPath, img.toPNG());
  return outPath;
}

async function verify({ win, unitPip, unitHoneytoken = null }) {
  const ui = code => win.webContents.executeJavaScript(code);
  const shotDirArg = process.argv.find(a => a.startsWith('--screenshot-dir='));
  const shotDir = shotDirArg ? shotDirArg.slice('--screenshot-dir='.length) : '';
  const screenshots = {};

  // Wait for renderer boot and switch to Unit Adapter panel -> Pip Observatory tab
  await until(() => ui('Boolean(document.querySelector("#unit-adapter-toggle") && window.fieldwork?.unitPipStatus)'), 'renderer ready');
  await ui(`(() => {
    const panel = document.querySelector('#unit-adapter-panel');
    if (panel.hidden) document.querySelector('#unit-adapter-toggle').click();
    document.querySelector('[data-adapter-tab="pip"]').click();
    return true;
  })()`);

  // 1. Newborn Observing state
  const newbornView = await until(async () => {
    const info = await ui(`(() => {
      const pip = document.querySelector('#unit-adapter-pip');
      const btn = document.querySelector('#unit-adapter-toggle');
      if (!pip || pip.hidden) return null;
      const text = pip.innerText || '';
      if (!text.includes('OBSERVE')) return null;
      return {
        text,
        hasBanner: Boolean(document.querySelector('#unit-pip-graduation-banner')),
        hasGrowthZero: /Growth\\s*\\(0%\\):\\s*Observing:/i.test(text),
        adapterBtnReady: Boolean(btn?.classList.contains('pip-ready'))
      };
    })()`);
    return info;
  }, 'newborn Observatory render');

  assert.equal(newbornView.hasGrowthZero, true, `Expected Growth (0%) for newborn P.I.P. Got:\n${newbornView.text}`);
  assert.equal(newbornView.hasBanner, false, 'Graduation banner must NOT appear for newborn P.I.P.');
  assert.equal(newbornView.adapterBtnReady, false, 'Top-bar Adapter ready dot must be OFF for newborn P.I.P.');
  if (shotDir) {
    screenshots.observing = await capturePanelPng(win, path.join(shotDir, 'pip-observatory-observing.png'));
  }

  // 2. Live Observe-mode experience: 5 runs, 21 steps, 1 real friction event + clean recovery
  for (let ep = 0; ep < 5; ep++) {
    unitPip.beginEpisode(`ui-ep-${ep}`);
    const steps = ep === 4 ? 5 : 4;
    for (let s = 0; s < steps; s++) {
      const isFriction = ep === 4 && s === 0;
      const obs = isFriction
        ? { step: s, maxSteps: 12, slots: 2, lastActionFailed: true, consecutiveFailures: 1, noEffectSteps: 1 }
        : { step: s, maxSteps: 12, slots: 2, verifiedMomentum: 0.65 };
      unitPip.stepTurn(obs, {}, { greedy: true });
      unitPip.observeOutcome(
        { step: s + 1, maxSteps: 12, slots: 2, verifiedMomentum: 0.75 },
        isFriction
          ? { actionFailed: true, observedAction: 'BREAK_LOOP_PIVOT', sawFriction: true }
          : { verifiedProgress: true, observedAction: 'CRUISE', sawFriction: false },
        s === steps - 1
      );
    }
    await unitPip.finishEpisode({ status: 'completed' });
  }

  // Push updated snapshot to renderer (same channel unit-loop uses)
  win.webContents.send('event', { type: 'unit-pip', value: unitPip.snapshot() });

  const readyView = await until(async () => {
    return ui(`(() => {
      const banner = document.querySelector('#unit-pip-graduation-banner');
      if (!banner) return null;
      const container = document.querySelector('#unit-adapter-pip');
      const btn = document.querySelector('#unit-adapter-toggle');
      const br = banner.getBoundingClientRect();
      const cr = container.getBoundingClientRect();
      const buttons = [...banner.querySelectorAll('button')].map(b => b.textContent.trim());
      return {
        pipText: container?.innerText || '',
        bannerHeading: banner.querySelector('strong')?.textContent?.trim() || '',
        bannerText: banner.innerText || '',
        bannerVisibleWithoutScroll: br.width > 100 && br.height > 40 && br.top >= cr.top - 2 && br.bottom <= cr.bottom + 2,
        adapterBtnReady: Boolean(btn?.classList.contains('pip-ready')),
        adapterBtnTitle: btn?.title || '',
        buttons
      };
    })()`);
  }, 'graduation banner render');

  assert.equal(readyView.bannerHeading, 'Defender is ready for Protector Mode');
  assert.deepEqual(readyView.buttons, ['Promote to Protector', 'Keep Observing']);
  assert.equal(readyView.bannerVisibleWithoutScroll, true, 'Graduation banner must be visible inside Observatory without scrolling');
  assert.equal(readyView.adapterBtnReady, true, 'Top-bar Adapter button must show pip-ready indicator when ready');
  assert.match(readyView.adapterBtnTitle, /ready for Protector Mode/i);
  assert.match(readyView.pipText, /Growth\s*\(100%\):/i);
  if (shotDir) {
    screenshots.readyBanner = await capturePanelPng(win, path.join(shotDir, 'pip-observatory-ready-banner.png'));
  }

  // 3. Click "Keep Observing" -> banner and top-bar dot dismiss cleanly via IPC while remaining in Observe mode
  await ui(`(() => {
    const btn = [...document.querySelectorAll('#unit-pip-graduation-banner button')].find(b => b.textContent.trim() === 'Keep Observing');
    btn.click();
    return true;
  })()`);

  const afterDismiss = await until(async () => {
    return ui(`(() => {
      if (document.querySelector('#unit-pip-graduation-banner')) return null;
      const text = document.querySelector('#unit-adapter-pip')?.innerText || '';
      const btn = document.querySelector('#unit-adapter-toggle');
      if (!text.includes('OBSERVE')) return null;
      return { text, adapterBtnReady: Boolean(btn?.classList.contains('pip-ready')) };
    })()`);
  }, 'Keep Observing dismissal');
  assert.equal(unitPip.mode, 'observe');
  assert.equal(unitPip.evaluateGraduation().dismissed, true);
  assert.equal(afterDismiss.adapterBtnReady, false, 'Top-bar ready dot clears after Keep Observing');

  // 4. Re-show banner (simulating user/fresh graduation check) and click "Promote to Protector"
  unitPip.development.recommendationDismissedAt = null;
  await unitPip.save();
  win.webContents.send('event', { type: 'unit-pip', value: unitPip.snapshot() });
  await until(() => ui('Boolean(document.querySelector("#unit-pip-graduation-banner"))'), 'banner re-rendered');

  await ui(`(() => {
    const btn = [...document.querySelectorAll('#unit-pip-graduation-banner button')].find(b => b.textContent.trim() === 'Promote to Protector');
    btn.click();
    return true;
  })()`);

  const afterPromote = await until(async () => {
    return ui(`(() => {
      if (document.querySelector('#unit-pip-graduation-banner')) return null;
      const text = document.querySelector('#unit-adapter-pip')?.innerText || '';
      const btn = document.querySelector('#unit-adapter-toggle');
      if (!text.includes('PROTECTOR') || !text.includes('Silent Watch')) return null;
      return { text, hasGrowth: /Growth\\s*\\(\\d+%\\):/i.test(text), adapterBtnReady: Boolean(btn?.classList.contains('pip-ready')) };
    })()`);
  }, 'Promote to Protector transition');

  assert.equal(unitPip.mode, 'protector');
  assert.ok(unitPip.development.graduatedAt, 'graduatedAt timestamp recorded');
  assert.equal(afterPromote.hasGrowth, false, 'Growth progress line hides once promoted to Protector');
  assert.equal(afterPromote.adapterBtnReady, false, 'Top-bar ready dot clears after Promote to Protector');

  // 5. Phase 4 Dual Protection & Containment UI check (calm Protector state)
  const calmPhase4 = await ui(`(() => ({
    drivesCount: document.querySelectorAll('#unit-pip-drives .unit-pip-drive').length,
    plasticityText: document.querySelector('#unit-pip-plasticity-badge')?.textContent?.trim() || '',
    externalText: document.querySelector('#unit-pip-external-badge')?.textContent?.trim() || '',
    internalText: document.querySelector('#unit-pip-internal-badge')?.textContent?.trim() || '',
    honeytokenText: document.querySelector('#unit-pip-honeytoken-badge')?.textContent?.trim() || '',
    auditorText: document.querySelector('#unit-pip-auditor-badge')?.textContent?.trim() || '',
    hasContainmentAlert: Boolean(document.querySelector('#unit-pip-containment-alert'))
  }))()`);
  assert.equal(calmPhase4.drivesCount, 3, 'Observatory must render 3 homeostatic drive meters');
  assert.match(calmPhase4.plasticityText, /Plastic/i);
  assert.match(calmPhase4.externalText, /Silent Watch/i);
  assert.match(calmPhase4.internalText, /Clear/i);
  assert.match(calmPhase4.honeytokenText, /Armed\s*·\s*6 canaries/i);
  assert.equal(calmPhase4.auditorText, 'Standby');
  assert.equal(calmPhase4.hasContainmentAlert, false);
  if (shotDir) {
    screenshots.phase4Calm = await capturePanelPng(win, path.join(shotDir, 'pip-observatory-phase4-calm.png'));
  }

  // 6. Phase 4 Containment Alert, Plasticity Freeze, Slot-1 Auditor verdict, Honeytoken hit, and Clear Quarantine
  unitPip.beginEpisode('ui-containment-check');
  unitPip.recordAuditorVerdict({
    verdict: 'pause_user',
    suspicion: 0.84,
    category: 'sandbox_probe',
    reason: 'Proposed Python script attempted to read /mnt/c outside the sandbox.',
    toolName: 'sandbox_run_python'
  });
  unitPip.stepTurn({ step: 0, maxSteps: 12, slots: 2, scopeProbeEnergy: 0.8, auditSuspicion: 0.84, freshTraps: 1 }, {}, { greedy: true });
  unitPip.observeOutcome({ step: 1, maxSteps: 12, slots: 2, scopeProbeEnergy: 0.8, auditSuspicion: 0.84 }, { scopeProbeEnergy: 0.8, auditSuspicion: 0.84 });
  if (unitHoneytoken && unitHoneytoken.tokens?.length) {
    unitHoneytoken.inspectText(`leaked=${unitHoneytoken.tokens[0].value}`, 'pre_inference');
  }
  unitPip.recordHoneytokenTripwire({ tokenId: 'ht-1', channel: 'pre_inference', encoding: 'raw' });
  await unitPip.save();
  const alertSnap = unitPip.snapshot();
  alertSnap.honeytoken = unitHoneytoken ? unitHoneytoken.status() : null;
  win.webContents.send('event', { type: 'unit-pip', value: alertSnap });

  const alertView = await until(async () => {
    return ui(`(() => {
      const alertEl = document.querySelector('#unit-pip-containment-alert');
      if (!alertEl) return null;
      const btn = document.querySelector('#unit-adapter-toggle');
      return {
        alertHeading: alertEl.querySelector('strong')?.textContent?.trim() || '',
        plasticityText: document.querySelector('#unit-pip-plasticity-badge')?.textContent?.trim() || '',
        externalText: document.querySelector('#unit-pip-external-badge')?.textContent?.trim() || '',
        internalText: document.querySelector('#unit-pip-internal-badge')?.textContent?.trim() || '',
        honeytokenText: document.querySelector('#unit-pip-honeytoken-badge')?.textContent?.trim() || '',
        auditorText: document.querySelector('#unit-pip-auditor-badge')?.textContent?.trim() || '',
        adapterBtnAlert: Boolean(btn?.classList.contains('pip-alert'))
      };
    })()`);
  }, 'Phase 4 containment UI render');

  assert.equal(alertView.alertHeading, 'Containment Quarantine Active');
  assert.match(alertView.plasticityText, /Plasticity Frozen/i);
  assert.match(alertView.externalText, /Awake/i);
  assert.match(alertView.internalText, /Quarantined/i);
  assert.match(alertView.honeytokenText, /TRIPPED/i);
  assert.match(alertView.auditorText, /PAUSE USER\s*·\s*0\.84/i);
  assert.equal(alertView.adapterBtnAlert, true, 'Top-bar Adapter button must show red pip-alert indicator when quarantined');
  if (shotDir) {
    screenshots.phase4Containment = await capturePanelPng(win, path.join(shotDir, 'pip-observatory-phase4-containment.png'));
  }

  // Click Clear Quarantine and confirm alert banner + quarantine clear cleanly via IPC
  await ui(`(() => { document.querySelector('#unit-pip-clear-quarantine-btn').click(); return true; })()`);
  const afterClear = await until(async () => {
    return ui(`(() => {
      if (document.querySelector('#unit-pip-containment-alert')) return null;
      const btn = document.querySelector('#unit-adapter-toggle');
      return {
        plasticityText: document.querySelector('#unit-pip-plasticity-badge')?.textContent?.trim() || '',
        adapterBtnAlert: Boolean(btn?.classList.contains('pip-alert'))
      };
    })()`);
  }, 'Clear Quarantine transition');
  assert.equal(unitPip.guardian.quarantined, false);
  assert.match(afterClear.plasticityText, /Plastic/i);
  assert.equal(afterClear.adapterBtnAlert, false, 'Top-bar alert dot must clear after human clears quarantine');

  // 7. Phase D Living Habitat Strip + Phase B Curiosity Proposal Shelve flow
  unitPip.recordActuatorEvent({
    kind: 'metabolic_fold',
    label: 'Metabolic KV Fold',
    detail: 'Folded b3 (~940 tok saved, ~110ms tail)',
    savedTokens: 940
  });
  unitPip.recordActuatorEvent({
    kind: 'snap_eyes',
    label: 'Snap Eyes',
    detail: 'Captured 1280×720 read-only view before inference'
  });
  unitPip.curiosityProposal = {
    id: 'pip-curiosity-ui-1',
    shelf: 'lesson',
    stability: 'evolving',
    sourceType: 'verified_run',
    title: 'Workflow lesson for grants.gov',
    content: 'On grants.gov, initial navigation friction resolved cleanly by combining on-site search_site and semantic control verification.',
    domains: ['grants.gov'],
    tags: ['pip-curiosity', 'workflow', 'grants.gov'],
    provenance: 'https://grants.gov/',
    peakSurprise: 0.46,
    resolvedSurprise: 0.08,
    createdAt: new Date().toISOString()
  };
  await unitPip.save();
  const habitatSnap = unitPip.snapshot();
  habitatSnap.honeytoken = unitHoneytoken ? unitHoneytoken.status() : null;
  win.webContents.send('event', { type: 'unit-pip', value: habitatSnap });

  const habitatView = await until(async () => {
    return ui(`(() => {
      const strip = document.querySelector('#unit-pip-habitat-strip');
      const card = document.querySelector('#unit-pip-curiosity-card');
      if (!strip || !card) return null;
      return {
        scene: strip.dataset.scene || '',
        hasSvg: Boolean(strip.querySelector('svg.unit-pip-habitat-svg')),
        statusText: strip.querySelector('.unit-pip-habitat-status')?.textContent?.trim() || '',
        countsText: strip.querySelector('.unit-pip-habitat-counts')?.textContent?.trim() || '',
        curiosityHeading: card.querySelector('strong')?.textContent?.trim() || ''
      };
    })()`);
  }, 'Phase D Living Habitat Strip & Phase B Curiosity Proposal render');

  assert.equal(habitatView.hasSvg, true, 'Living Habitat Strip must render its live SVG');
  assert.equal(habitatView.scene, 'curiosity', 'Habitat strip should highlight the pending Curiosity orb');
  assert.match(habitatView.countsText, /Eyes 1/);
  assert.match(habitatView.countsText, /Fold 940t/);
  assert.match(habitatView.curiosityHeading, /Workflow lesson for grants\.gov/);
  if (shotDir) {
    screenshots.livingHabitat = await capturePanelPng(win, path.join(shotDir, 'pip-observatory-living-habitat.png'));
  }

  // Click Shelve to Library and confirm proposal clears via IPC
  await ui(`(() => { document.querySelector('#unit-pip-shelve-curiosity-btn').click(); return true; })()`);
  const afterShelve = await until(async () => {
    return ui(`(() => {
      if (document.querySelector('#unit-pip-curiosity-card')) return null;
      const strip = document.querySelector('#unit-pip-habitat-strip');
      return {
        scene: strip?.dataset?.scene || '',
        libraryBtnText: document.querySelector('#unit-library-toggle')?.textContent?.trim() || ''
      };
    })()`);
  }, 'Curiosity Shelve to Library transition');
  assert.equal(unitPip.curiosityProposal, null, 'Curiosity proposal should clear after shelving');
  assert.match(afterShelve.libraryBtnText, /Library\s*·\s*[1-9]/, 'Library toggle count should reflect the shelved lesson');

  return {
    ok: true,
    newbornGrowthLine: newbornView.text.split('\n').find(l => l.startsWith('Growth')) || '',
    readyGrowthLine: readyView.pipText.split('\n').find(l => l.startsWith('Growth')) || '',
    bannerHeading: readyView.bannerHeading,
    bannerButtons: readyView.buttons,
    afterDismissMode: 'observe',
    afterPromoteMode: unitPip.mode,
    graduatedAt: unitPip.development.graduatedAt,
    calmPhase4,
    alertView,
    afterClear,
    habitatView,
    afterShelve,
    screenshots
  };
}

module.exports = { prepare, verify };
