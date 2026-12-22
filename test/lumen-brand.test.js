const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  LUMEN_BRAND,
  resolveLumenIconPath,
  applyLumenIdentity,
  buildLumenMenuTemplate
} = require('../lumen-brand');

const ROOT = path.join(__dirname, '..');

test('Aster rosette icon assets exist as SVG, multi-size PNGs, and a valid multi-resolution Windows ICO', () => {
  const assetsDir = path.join(ROOT, 'assets');
  const svgPath = path.join(assetsDir, 'aster-icon.svg');
  assert.ok(fs.existsSync(svgPath), 'aster-icon.svg must exist');
  const svg = fs.readFileSync(svgPath, 'utf8');
  assert.match(svg, /<svg[^>]*viewBox="0 0 64 64"/);
  assert.equal((svg.match(/<polygon /g)||[]).length,8);

  // Verify PNG magic signature on every generated size
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const name of ['aster-icon.png', 'aster-icon-16.png', 'aster-icon-32.png', 'aster-icon-48.png', 'aster-icon-64.png', 'aster-icon-128.png', 'aster-icon-256.png']) {
    const p = path.join(assetsDir, name);
    assert.ok(fs.existsSync(p), `${name} must exist`);
    const buf = fs.readFileSync(p);
    assert.ok(buf.subarray(0, 8).equals(pngMagic), `${name} must be a valid PNG`);
  }

  // Verify Windows multi-resolution ICO binary structure (6 frames: 16, 24, 32, 48, 64, 256)
  const icoPath = path.join(assetsDir, 'aster-icon.ico');
  assert.ok(fs.existsSync(icoPath), 'aster-icon.ico must exist');
  const ico = fs.readFileSync(icoPath);
  assert.equal(ico.readUInt16LE(0), 0, 'ICO reserved header must be 0');
  assert.equal(ico.readUInt16LE(2), 1, 'ICO type must be 1 (icon)');
  const count = ico.readUInt16LE(4);
  assert.equal(count, 6, 'ICO should embed 6 resolutions');
  const widths = [];
  for (let i = 0; i < count; i++) {
    const entryOffset = 6 + i * 16;
    const rawW = ico.readUInt8(entryOffset);
    widths.push(rawW === 0 ? 256 : rawW);
    const imgSize = ico.readUInt32LE(entryOffset + 8);
    const imgOffset = ico.readUInt32LE(entryOffset + 12);
    assert.ok(imgSize > 100, `ICO frame ${i} should have non-trivial PNG bytes`);
    assert.ok(ico.subarray(imgOffset, imgOffset + 8).equals(pngMagic), `ICO frame ${i} should contain PNG data`);
  }
  assert.deepEqual(widths, [16, 24, 32, 48, 64, 256]);

  assert.equal(path.basename(resolveLumenIconPath(ROOT, 'win32')), 'aster-icon.ico');
  assert.equal(path.basename(resolveLumenIconPath(ROOT, 'darwin')), 'aster-icon.png');
  assert.equal(path.basename(resolveLumenIconPath(ROOT, 'linux')), 'aster-icon.png');
});

test('applyLumenIdentity sets Aster app name and Windows AppUserModelID while isolating the Aster userData profile', t => {
  const calls = [];
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'aster-brand-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let userData;
  const fakeApp = {
    getPath: key => (key === 'appData' ? dir : userData),
    setName: name => calls.push(['setName', name]),
    setAppUserModelId: id => calls.push(['setAppUserModelId', id]),
    setPath: (key, val) => { calls.push(['setPath', key, val]); if (key === 'userData') userData = val; }
  };

  const res = applyLumenIdentity(fakeApp, { isSmoke: false, platform: 'win32' });
  assert.equal(res.appName, 'Aster');
  assert.equal(res.appUserModelId, 'local.aster.desktop');
  assert.equal(path.basename(res.userData), 'aster-desktop-v1');
  assert.deepEqual(calls[0], ['setName', 'Aster']);
  assert.deepEqual(calls[1], ['setAppUserModelId', 'local.aster.desktop']);
  assert.equal(calls[2][0], 'setPath');
  assert.equal(calls[2][1], 'userData');
  assert.equal(path.basename(calls[2][2]), 'aster-desktop-v1');

  assert.deepEqual(calls[3], ['setPath', 'sessionData', res.userData]);
  assert.equal(fs.existsSync(res.userData),true);

  // Smoke mode must NOT overwrite temp smoke userData
  const smokeCalls = [];
  const smokeApp = {
    getPath: key => (key === 'appData' ? '/tmp/appdata' : '/tmp/smoke-profile'),
    setName: name => smokeCalls.push(['setName', name]),
    setAppUserModelId: id => smokeCalls.push(['setAppUserModelId', id]),
    setPath: (key, val) => smokeCalls.push(['setPath', key, val])
  };
  const smokeRes = applyLumenIdentity(smokeApp, { isSmoke: true, platform: 'darwin' });
  assert.equal(smokeRes.userData, '/tmp/smoke-profile');
  assert.equal(smokeCalls.some(c => c[0] === 'setPath'), false);
  assert.equal(smokeCalls.some(c => c[0] === 'setAppUserModelId'), false);
});

test('buildLumenMenuTemplate replaces default Electron menus cleanly on Windows and macOS', () => {
  const fired = [];
  const winMenu = buildLumenMenuTemplate({
    platform: 'win32',
    onAction: act => fired.push(act),
    onAbout: () => fired.push('about'),
    onOpenWorkspace: () => fired.push('workspace')
  });
  const winLabels = winMenu.map(m => m.label);
  assert.deepEqual(winLabels, ['File', 'Edit', 'Workspace', 'View', 'Window', 'Help']);
  assert.equal(/electron/i.test(JSON.stringify(winMenu)), false, 'Native menu must never mention Electron');

  const workspace = winMenu.find(m => m.label === 'Workspace');
  assert.ok(!workspace.submenu.some(i=>/Future/.test(i.label)));
  workspace.submenu.find(i=>i.label==='Your private profile').click();
  assert.equal(fired[0],'open-profile');

  const help = winMenu.find(m => m.label === 'Help');
  assert.equal(help.submenu[0].label, `About ${LUMEN_BRAND.appName}`);
  help.submenu[0].click();
  assert.equal(fired[1], 'about');

  const macMenu = buildLumenMenuTemplate({ platform: 'darwin' });
  assert.equal(macMenu[0].label, 'Aster');
});

test('Aster Aster rosette, icon wiring, menu bar, and metadata are wired across the app', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

  assert.equal(pkg.productName, 'Aster');
  assert.equal(pkg.name, 'aster-agent-desktop', 'Package name stays compatible with existing profile');
  assert.match(html, /rel="icon"[^>]*assets\/aster-icon-32\.png/);
  assert.ok(html.includes('class="aster-mark"') && html.includes('src="assets/aster-icon.svg"'));
  for(const id of ['aster-models','aster-lab','aster-bench'])assert.ok(html.includes('id="'+id+'"'));
  for (const winFile of ['artifacts.html', 'monitor.html', 'review.html', 'panel-editor.html']) {
    const winHtml = fs.readFileSync(path.join(ROOT, winFile), 'utf8');
    assert.match(winHtml, /rel="icon"[^>]*assets\/aster-icon-32\.png/, `${winFile} should include Aster favicon`);
  }
  assert.match(main, /require\('\.\/lumen-brand'\)/);
  assert.match(main, /applyLumenIdentity\(app,\s*\{\s*isSmoke:\s*smoke\s*\}\)/);
  assert.match(main, /Menu\.setApplicationMenu\(Menu\.buildFromTemplate\(tpl\)\)/);
  assert.match(main, /icon:\s*appIcon/);
  assert.match(main, /icon:\s*lumenWindowIcon\(\)/);
  assert.match(renderer, /if\(type==='menu-action'\)/);
  assert.match(renderer, /act==='open-profile'/);
  assert.match(css, /\.mark-trace\{/);
  assert.match(css, /:root\[data-theme="dark"\] header \.brand \.mark \.mark-node/);
  assert.ok(!html.includes('<span class="beta">UNIT</span>'), 'Header brand should not show leftover UNIT architecture badge');
  assert.ok(!html.includes('id="preview-choose"'), 'Toolbar should not show legacy Preview project folder button');
  assert.ok(!html.includes('id="preview-refresh"'), 'Toolbar should not show legacy Preview refresh button');
  assert.ok(html.includes('id="preview-return"') && html.includes('id="preview-stop"') && html.includes('id="preview-indicator"'), 'Active sandbox/draft preview controls must stay intact');
  assert.match(html, /aria-label="Aster cockpit"/);
});
