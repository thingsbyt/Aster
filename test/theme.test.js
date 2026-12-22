const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../store');

const ROOT = path.join(__dirname, '..');

test('Store defaults theme to dark, persists light/dark, and rejects unknown themes', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-theme-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  let store = await new Store(dir).load();
  assert.equal(store.list().settings.theme, 'dark');

  await store.setTheme('light');
  store = await new Store(dir).load();
  assert.equal(store.list().settings.theme, 'light');

  await store.setTheme('dark');
  store = await new Store(dir).load();
  assert.equal(store.list().settings.theme, 'dark');

  await assert.rejects(store.setTheme('sepia'), /dark or light/i);
  assert.equal((await new Store(dir).load()).list().settings.theme, 'dark');
});

test('Store falls back to dark theme when loading legacy profiles without settings.theme', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-theme-legacy-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  await fs.writeFile(
    path.join(dir, 'fieldwork-memory.json'),
    JSON.stringify({ memories: [], skills: [], domains: ['example.com'], settings: { thinking: 'auto' } }),
    'utf8'
  );
  const store = await new Store(dir).load();
  assert.equal(store.list().settings.theme, 'dark');
});

test('all Aster HTML entrypoints default to data-theme="dark" to prevent white startup flash', async () => {
  for (const file of ['index.html', 'review.html', 'artifacts.html', 'monitor.html']) {
    const html = await fs.readFile(path.join(ROOT, file), 'utf8');
    assert.match(html, /<html[^>]+data-theme="dark"/i, `${file} should default to data-theme="dark"`);
  }
  const indexHtml = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(indexHtml, /id="theme-toggle"/, 'index.html should expose quick theme toggle');
  assert.match(indexHtml, /id="theme-select"/, 'index.html should expose Appearance select in Settings');
});

test('all stylesheets define cohesive :root[data-theme="dark"] palettes and IPC wiring is complete', async () => {
  for (const cssFile of ['style.css', 'review.css', 'artifacts.css', 'monitor.css']) {
    const css = await fs.readFile(path.join(ROOT, cssFile), 'utf8');
    assert.match(css, /:root\[data-theme="dark"\]\{[^}]*color-scheme:dark/, `${cssFile} must set dark color-scheme`);
  }
  const styleCss = await fs.readFile(path.join(ROOT, 'style.css'), 'utf8');
  for (const selector of [
    ':root[data-theme="dark"] #messages>.message.assistant',
    ':root[data-theme="dark"] .message-content.is-markdown .md-table',
    ':root[data-theme="dark"] .composer',
    ':root[data-theme="dark"] .unit-cockpit',
    ':root[data-theme="dark"] .unit-pip-drive',
    ':root[data-theme="dark"] #sites-modal>#domain-panel'
  ]) {
    assert.ok(styleCss.includes(selector), `style.css missing dark rule for ${selector}`);
  }

  const [preload, mainJs, renderer] = await Promise.all([
    fs.readFile(path.join(ROOT, 'preload.js'), 'utf8'),
    fs.readFile(path.join(ROOT, 'main.js'), 'utf8'),
    fs.readFile(path.join(ROOT, 'renderer.js'), 'utf8')
  ]);
  assert.match(preload, /setTheme:\s*value\s*=>\s*ipcRenderer\.invoke\('set-theme'/);
  assert.match(mainJs, /ipcMain\.handle\('set-theme'/);
  assert.match(mainJs, /nativeTheme\.themeSource/);
  assert.match(renderer, /function applyTheme\(/);
  assert.match(renderer, /window\.fieldwork\.setTheme\(/);
});
