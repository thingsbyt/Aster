const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  MAX_SHARED_VISUALS_PER_RUN,
  safeSandboxImageName,
  sandboxImageMime,
  encodeSandboxImageFile,
  buildSharedVisualCaption,
  SharedVisualBudget
} = require('../inline-visuals');
const MessageContent = require('../message-content');
const { mapKernelCall } = require('../unit-kernel-tools');
const { ChatStore } = require('../chat-store');

test('inline-visuals validates sandbox image paths, sanitizes SVG payloads, and enforces 3-per-run snapshot cap', () => {
  // Valid formats
  assert.equal(safeSandboxImageName('chart.png'), 'chart.png');
  assert.equal(safeSandboxImageName('sandbox:plots/energy.webp'), 'plots/energy.webp');
  assert.equal(safeSandboxImageName('SANDBOX:diagram.svg'), 'diagram.svg');
  assert.equal(sandboxImageMime('photo.jpeg'), 'image/jpeg');

  // Rejected paths and non-image extensions
  for (const bad of ['', '../secret.png', '/etc/a.png', 'a\\b.png', 'sandbox:report.html', 'sandbox:script.js', 'sandbox:a:b.png', 'a/./b.png']) {
    assert.equal(safeSandboxImageName(bad), null, `should reject ${bad}`);
  }

  // Safe SVG succeeds
  const safeSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="#22c55e"/></svg>');
  const encodedSvg = encodeSandboxImageFile({ name: 'chart.svg', data: safeSvg.toString('base64') });
  assert.equal(encodedSvg.mime, 'image/svg+xml');
  assert.ok(encodedSvg.data.startsWith('data:image/svg+xml;base64,'));

  // Unsafe SVGs with scripts, handlers, foreignObject, or external references are rejected
  for (const unsafe of [
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="alert(1)"><rect width="10" height="10"/></svg>',
    '<svg><foreignObject><body>hi</body></foreignObject></svg>',
    '<svg><image href="https://evil.example/track.png"/></svg>'
  ]) {
    assert.throws(() => encodeSandboxImageFile({ name: 'bad.svg', data: Buffer.from(unsafe).toString('base64') }), /disallowed/i);
  }

  // Per-run budget enforces cap of 3 and resets cleanly
  const budget = new SharedVisualBudget();
  assert.equal(budget.max, MAX_SHARED_VISUALS_PER_RUN);
  assert.equal(budget.max, 3);
  const f1 = budget.nextFilename({ isPreview: true, caption: '3D Scene' });
  assert.equal(f1, 'visual-1-3d-scene.png');
  assert.equal(budget.record(f1, '3D Scene'), true);
  const f2 = budget.nextFilename({ isPreview: false, url: 'https://www.ticketmaster.com/event/123' });
  assert.equal(f2, 'visual-2-ticketmaster-com.png');
  assert.equal(budget.record(f2, 'Seat map'), true);
  assert.equal(budget.record('visual-3-page.png', 'Third'), true);
  assert.equal(budget.canShare(), false);
  assert.equal(budget.record('visual-4-page.png', 'Fourth'), false);
  budget.reset();
  assert.equal(budget.canShare(), true);

  assert.equal(buildSharedVisualCaption({ isPreview: true, title: 'Magnetosphere' }), 'Preview snapshot: Magnetosphere');
  assert.equal(buildSharedVisualCaption({ caption: 'Lowest 3-seat section', url: 'https://www.ticketmaster.com/' }), 'Lowest 3-seat section');
});

test('message-content parses ![caption](sandbox:file.png) safely while rejecting traversal, links, and non-images', () => {
  const inline = MessageContent.tokenizeInline('See ![Energy curve](sandbox:plots/energy.png) and [not-a-link](sandbox:plots/energy.png) and ![web](https://example.com/a.png)');
  const sandboxImg = inline.find(t => t.type === 'sandbox-image');
  assert.ok(sandboxImg);
  assert.equal(sandboxImg.name, 'plots/energy.png');
  assert.equal(sandboxImg.text, 'Energy curve');
  assert.equal(sandboxImg.url, 'sandbox:plots/energy.png');
  assert.equal(inline.some(t => t.type === 'link' && String(t.url).startsWith('sandbox:')), false);
  assert.equal(inline.some(t => t.type === 'image' && t.url === 'https://example.com/a.png'), true);

  // Bad sandbox image paths stay plain text
  const badInline = MessageContent.tokenizeInline('![bad](sandbox:../secret.png) ![html](sandbox:app.html)');
  assert.equal(badInline.some(t => t.type === 'sandbox-image'), false);

  // Plain tokenizeMessage also recognizes sandbox-image
  const plain = MessageContent.tokenizeMessage('Result: ![Chart](sandbox:chart.svg)');
  assert.equal(plain.some(t => t.type === 'sandbox-image' && t.name === 'chart.svg'), true);
});

test('kernel browse(view_page) maps share_with_user/caption, ChatStore persists sandbox visuals, and app wiring enforces privacy guard & lightbox', async () => {
  const mapped = mapKernelCall('browse', { action: 'view_page', share_with_user: true, caption: 'Seat map for 3 tickets' });
  assert.equal(mapped.kind, 'legacy');
  assert.equal(mapped.toolName, 'view_page');
  assert.deepEqual(mapped.toolArgs, { share_with_user: true, caption: 'Seat map for 3 tickets' });

  const plainView = mapKernelCall('browse', { action: 'view_page' });
  assert.deepEqual(plainView.toolArgs, {});

  // ChatStore.upsertSandboxFile persists and replaces cleanly
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-visuals-store-'));
  try {
    const store = await new ChatStore(dir).load();
    const chatId = store.data.activeId;
    const png1 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]).toString('base64');
    const png2 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 2]).toString('base64');
    await store.upsertSandboxFile(chatId, { name: 'visual-1-preview.png', data: png1 });
    await store.upsertSandboxFile(chatId, { name: 'visual-1-preview.png', data: png2 });

    const reloaded = await new ChatStore(dir).load();
    const files = (await reloaded.get(chatId)).sandboxFiles;
    assert.equal(files.length, 1);
    assert.equal(files[0].name, 'visual-1-preview.png');
    assert.equal(files[0].data, png2);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }

  // Verify IPC, privacy guard, lightbox HTML, renderer, and CSS wiring
  const [mainSrc, preloadSrc, htmlSrc, rendererSrc, styleSrc] = await Promise.all([
    fs.readFile(path.join(__dirname, '..', 'main.js'), 'utf8'),
    fs.readFile(path.join(__dirname, '..', 'preload.js'), 'utf8'),
    fs.readFile(path.join(__dirname, '..', 'index.html'), 'utf8'),
    fs.readFile(path.join(__dirname, '..', 'renderer.js'), 'utf8'),
    fs.readFile(path.join(__dirname, '..', 'style.css'), 'utf8')
  ]);
  assert.ok(mainSrc.includes("ipcMain.handle('load-sandbox-image'"), 'main.js exposes load-sandbox-image IPC');
  assert.ok(mainSrc.includes('allowedToObserve(capturedContents)'), 'main.js enforces privacy guard on live webpage snapshot sharing');
  assert.ok(mainSrc.includes('sharedVisualBudget.canShare()'), 'main.js enforces 3-per-run shared visual cap');
  assert.ok(preloadSrc.includes("loadSandboxImage: name => ipcRenderer.invoke('load-sandbox-image',name)"), 'preload exposes loadSandboxImage');
  assert.ok(htmlSrc.includes('id="visual-lightbox"'), 'index.html includes visual lightbox modal');
  assert.ok(rendererSrc.includes('createSandboxVisualFigure') && rendererSrc.includes('openVisualLightbox'), 'renderer renders inline sandbox visuals with lightbox');
  assert.ok(rendererSrc.includes("if(type==='sandbox-visual')showSharedVisual(value)"), 'renderer listens for sandbox-visual events');
  assert.ok(styleSrc.includes('.visual-lightbox') && styleSrc.includes('.sandbox-visual-thumb'), 'style.css styles inline visuals and lightbox');
});
