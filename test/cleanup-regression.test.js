const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { UnitLibrary } = require('../unit-library');
const { buildLumenMenuTemplate } = require('../lumen-brand');

const ROOT = path.join(__dirname, '..');

test('Record & Teach and Spyder Sandbox Console files, UI controls, menu items, and IPC channels are cleanly removed', () => {
  for (const rel of ['unit-teach-recorder.js', 'unit-routine-runner.js', 'sandbox-console.js']) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `${rel} should be removed`);
  }

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  const unitLoop = fs.readFileSync(path.join(ROOT, 'unit-loop.js'), 'utf8');

  // Removed UI elements & handlers
  for (const id of ['teach-toggle', 'teach-status', 'unit-lib-teach-btn', 'unit-teach-review', 'unit-save-routine-btn', 'console-panel-button', 'control-rail', 'take-back-control']) {
    assert.equal(html.includes(id), false, `index.html must not contain ${id}`);
  }
  for (const ipc of ['unit-teach-start', 'unit-teach-stop', 'unit-teach-save', 'unit-save-run-routine', 'console-state', 'console-exec', 'console-run-file', 'console-inspect-var', 'console-reset', 'console-stop']) {
    assert.equal(main.includes(ipc), false, `main.js must not register ${ipc}`);
    assert.equal(preload.includes(ipc), false, `preload.js must not bridge ${ipc}`);
  }
  assert.equal(renderer.includes('consoleUiStore'), false, 'renderer.js must not contain consoleUiStore');
  assert.equal(renderer.includes('toggleTeachMode'), false, 'renderer.js must not contain toggleTeachMode');
  assert.equal(unitLoop.includes('unit-routine-runner'), false, 'unit-loop.js must not import unit-routine-runner');
  assert.equal(css.includes('.console-split'), false, 'style.css must not contain console styles');
  assert.equal(css.includes('.teach-btn'), false, 'style.css must not contain teach styles');

  // Native menu no longer exposes Sandbox Console
  const menu = buildLumenMenuTemplate({ platform: 'win32' });
  const workspace = menu.find(m => m.label === 'Workspace');
  assert.ok(workspace);
  assert.equal(workspace.submenu.some(item => /console/i.test(String(item.label || ''))), false);

  // Preserved critical controls & autonomous sandbox Python
  assert.match(html, /id="stop"[^>]*aria-keyshortcuts="Escape"/);
  assert.match(html, /id="reader-stop"/);
  assert.match(main, /require\('\.\/coding-sandbox'\)/);
  assert.match(main, /require\('\.\/sandbox-workspace'\)/);
  assert.equal(fs.existsSync(path.join(ROOT, 'coding-sandbox.js')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'sandbox-workspace.js')), true);
});

test('UnitLibrary remains backward-compatible with existing user profiles containing routine shelf entries', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-lib-compat-'));
  const libPath = path.join(dir, 'unit-library.json');
  const legacyProfile = {
    version: 1,
    entries: [
      {
        id: 'legacy-routine-1',
        shelf: 'routine',
        title: 'Legacy saved routine',
        content: 'Older profile entry',
        stability: 'evolving',
        sourceType: 'teach',
        provenance: 'teach',
        domains: ['example.com'],
        approved: true,
        freshness: 'fresh',
        verifiedAt: '2026-12-01T00:00:00.000Z',
        routine: {
          domains: ['example.com'],
          parameters: [],
          steps: [{ intent: 'Open filters', query: 'Open filters', expectedLabelTemplate: 'Open filters' }],
          redLines: ['purchase', 'submit', 'download', 'message']
        }
      }
    ]
  };
  fs.writeFileSync(libPath, JSON.stringify(legacyProfile, null, 2), 'utf8');
  try {
    const lib = new UnitLibrary(dir);
    await lib.load();
    const list = lib.list({});
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'legacy-routine-1');
    assert.equal(list[0].shelf, 'routine');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
