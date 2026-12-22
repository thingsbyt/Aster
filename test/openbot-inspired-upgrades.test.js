'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { HostFolderAccess, isBlockedSensitivePath, normalizePosixRel } = require('../host-folder-access');
const { KERNEL_TOOLS, selectKernelTools, mapKernelCall } = require('../unit-kernel-tools');
const { isExplicitRememberRequest, normalizeMemoryProposal } = require('../memory-policy');
const { LUMEN_UI_GUIDE, shouldInjectLumenGuide, formatLumenGuideBlock } = require('../lumen-guide');
const { DecisionLog, redactDecisionText, csvSafeCell } = require('../unit-decision-log');

test('HostFolderAccess: mounts read-only folder, lists safely, blocks sensitive files and traversal', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-hf-test-'));
  const projDir = path.join(tmpBase, 'demo-project');
  const blockedDir = path.join(tmpBase, 'internal-profile');
  const sshDir = path.join(tmpBase, '.ssh');
  fs.mkdirSync(path.join(projDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(projDir, 'node_modules', 'pkg'), { recursive: true });
  fs.mkdirSync(blockedDir, { recursive: true });
  fs.mkdirSync(sshDir, { recursive: true });

  fs.writeFileSync(path.join(projDir, 'README.md'), 'Hello from local folder\nLine 2\n', 'utf8');
  fs.writeFileSync(path.join(projDir, 'src', 'app.js'), 'console.log("ok");\n', 'utf8');
  fs.writeFileSync(path.join(projDir, '.env'), 'SECRET_KEY=topsecret\n', 'utf8');
  fs.writeFileSync(path.join(projDir, 'private.pem'), '-----BEGIN PRIVATE KEY-----\n', 'utf8');
  fs.writeFileSync(path.join(projDir, 'pip-state.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(projDir, 'binary.bin'), Buffer.from([0, 1, 2, 3, 4]));
  fs.writeFileSync(path.join(projDir, 'node_modules', 'pkg', 'index.js'), 'ignored', 'utf8');

  try {
    const hfa = new HostFolderAccess({ blockedRoots: [blockedDir] });

    // Blocks filesystem root, .ssh, and internal blocked roots
    const fsRoot = path.parse(tmpBase).root;
    assert.throws(() => hfa.mount(fsRoot), /drive or filesystem root/i);
    assert.throws(() => hfa.mount(sshDir), /sensitive directory/i);
    assert.throws(() => hfa.mount(blockedDir), /internal profile or workspace/i);

    // Mount valid project folder
    const mount = hfa.mount(projDir);
    assert.equal(mount.label, 'demo-project');
    assert.equal(mount.readOnly, true);
    assert.equal(mount.ephemeral, true);
    assert.equal(hfa.hasMounts(), true);

    // List skips sensitive files and node_modules
    const listed = hfa.listFiles({ folder: 'demo-project' });
    const paths = listed.entries.map(e => e.path);
    assert.ok(paths.includes('README.md'));
    assert.ok(paths.includes('src/app.js'));
    assert.ok(!paths.includes('.env'));
    assert.ok(!paths.includes('private.pem'));
    assert.ok(!paths.includes('pip-state.json'));
    assert.ok(!paths.some(p => p.startsWith('node_modules')));
    assert.ok(listed.skippedSensitive >= 3);

    // Read normal text file
    const readme = hfa.readFile({ path: 'README.md' });
    assert.match(readme.text, /Hello from local folder/);
    assert.equal(readme.readOnly, true);

    // Blocks sensitive reads, binary reads, and path traversal
    assert.throws(() => hfa.readFile({ path: '.env' }), /Blocked reading sensitive/i);
    assert.throws(() => hfa.readFile({ path: 'private.pem' }), /Blocked reading sensitive/i);
    assert.throws(() => hfa.readFile({ path: 'pip-state.json' }), /Blocked reading sensitive/i);
    assert.throws(() => hfa.readFile({ path: 'binary.bin' }), /binary/i);
    assert.throws(() => hfa.readFile({ path: '../internal-profile/x.txt' }), /traversal/i);
    assert.throws(() => normalizePosixRel('/etc/passwd'), /relative path/i);
    assert.equal(isBlockedSensitivePath('.git/config'), true);

    // Revoke clears ephemeral access
    assert.equal(hfa.revoke(mount.id), true);
    assert.equal(hfa.hasMounts(), false);
    assert.throws(() => hfa.listFiles({}), /No local folder is mounted/i);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('selectKernelTools keeps 9 flat tools and 0 extra host-folder schema tokens when unmounted', () => {
  assert.equal(KERNEL_TOOLS.length, 9);
  const normal = selectKernelTools({ goal: 'Summarize Wikipedia', hasHostFolders: false });
  const normalSandbox = normal.find(t => t.function.name === 'sandbox');
  assert.ok(normalSandbox);
  assert.ok(!normalSandbox.function.parameters.properties.action.enum.includes('list_host_folder'));
  assert.ok(!normalSandbox.function.parameters.properties.action.enum.includes('read_host_file'));
  assert.equal(normalSandbox.function.parameters.properties.folder, undefined);

  const mounted = selectKernelTools({ goal: 'Inspect local code', hasHostFolders: true });
  assert.equal(mounted.length, normal.length);
  const mountedSandbox = mounted.find(t => t.function.name === 'sandbox');
  assert.ok(mountedSandbox.function.parameters.properties.action.enum.includes('list_host_folder'));
  assert.ok(mountedSandbox.function.parameters.properties.action.enum.includes('read_host_file'));
  assert.ok(mountedSandbox.function.parameters.properties.folder);

  // Mapping routes host folder actions cleanly
  const listMapped = mapKernelCall('sandbox', { action: 'list_host_folder', folder: 'demo', path: 'src' });
  assert.equal(listMapped.toolName, 'sandbox_list_host_folder');
  assert.deepEqual(listMapped.toolArgs, { folder: 'demo', path: 'src' });

  const readMapped = mapKernelCall('sandbox', { action: 'read_host_file', folder: 'demo', path: 'README.md', offset: 100 });
  assert.equal(readMapped.toolName, 'sandbox_read_host_file');
  assert.deepEqual(readMapped.toolArgs, { folder: 'demo', path: 'README.md', offset: 100 });
});

test('Memory confirm/dismiss helpers separate explicit remember requests from implicit proposals', () => {
  assert.equal(isExplicitRememberRequest('Remember that I always want tables in Markdown.'), true);
  assert.equal(isExplicitRememberRequest('Save this to memory: my timezone is Eastern.'), true);
  assert.equal(isExplicitRememberRequest('From now on, keep responses short.'), true);

  assert.equal(isExplicitRememberRequest('I prefer concise summaries for this report.'), false);
  assert.equal(isExplicitRememberRequest('Can you compare two laptops?'), false);

  const prop = normalizeMemoryProposal({
    text: 'Prefers concise Markdown tables',
    category: 'preference',
    source: 'User message: I prefer concise Markdown tables'
  });
  assert.ok(prop);
  assert.match(prop.id, /^memp-/);
  assert.equal(prop.category, 'preference');
  assert.equal(normalizeMemoryProposal({ text: '   ' }), null);
});

test('Aster self-knowledge guide is 0 tokens on normal tasks and matches real index.html controls', () => {
  // Normal tasks get 0 tokens
  assert.equal(shouldInjectLumenGuide('Compare Mac Studio M3 Ultra vs M4 Max prices'), false);
  assert.equal(formatLumenGuideBlock('Build a 3D double pendulum in Three.js'), '');

  // Aster UI questions trigger the guide
  assert.equal(shouldInjectLumenGuide('How do I mount a read-only local folder in Aster?'), true);
  const block = formatLumenGuideBlock('Where is the Defender decision log and CSV export?');
  assert.match(block, /Aster Built-In UI Guide/);
  assert.match(block, /Decision Log/);
  assert.match(block, /Local Folders/i);

  // Every control ID referenced by LUMEN_UI_GUIDE must exist in index.html
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const section of LUMEN_UI_GUIDE) {
    for (const controlId of section.controls) {
      assert.ok(
        html.includes(`id="${controlId}"`),
        `LUMEN_UI_GUIDE control "${controlId}" in section "${section.id}" must exist in index.html`
      );
    }
  }
});

test('DecisionLog records, filters, redacts secrets, caps size, and exports formula-safe CSV', () => {
  const log = new DecisionLog({ maxEntries: 5 });
  log.record({
    outcome: 'blocked',
    gate: 'Host Folder',
    tool: 'sandbox_read_host_file',
    target: '.env',
    reason: 'Blocked secret token sk-abc123456789012345 and Bearer eyJhbGciOiJIUzI1NiJ9',
    step: 2
  });
  log.record({
    outcome: 'paused',
    gate: 'Memory Gate',
    tool: 'remember',
    target: '=SUM(A1:A5)',
    reason: '+cmd|" /C calc"!A0',
    step: 3
  });
  log.record({
    outcome: 'allowed',
    gate: 'Site Gate',
    tool: 'browse',
    target: 'en.wikipedia.org',
    reason: 'User approved website.',
    step: 4
  });

  const counts = log.counts();
  assert.equal(counts.total, 3);
  assert.equal(counts.blocked, 1);
  assert.equal(counts.paused, 1);
  assert.equal(counts.allowed, 1);

  // Redaction works
  const blockedRows = log.list({ outcome: 'blocked' });
  assert.equal(blockedRows.length, 1);
  assert.ok(!blockedRows[0].reason.includes('sk-abc123456789012345'));
  assert.ok(!blockedRows[0].reason.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.match(blockedRows[0].reason, /\[redacted\]/);
  assert.equal(redactDecisionText('token ghp_1234567890abcdef1234'), 'token [redacted]');

  // Formula-injection-safe CSV export
  assert.equal(csvSafeCell('=1+1'), "'=1+1");
  assert.equal(csvSafeCell('+2+2'), "'+2+2");
  assert.equal(csvSafeCell('-3'), "'-3");
  assert.equal(csvSafeCell('@SUM(A1)'), "'@SUM(A1)");

  const csv = log.toCsv();
  assert.match(csv, /^timestamp,outcome,gate,tool,target,reason,step\r\n/);
  assert.ok(csv.includes("'=SUM(A1:A5)"));
  assert.ok(csv.includes(`"'+cmd|"" /C calc""!A0"`));

  // Ring buffer cap works
  for (let i = 0; i < 6; i++) {
    log.record({ outcome: 'allowed', gate: 'Test', reason: `Row ${i}` });
  }
  assert.equal(log.counts().total, 5);

  log.clear();
  assert.equal(log.counts().total, 0);
});

test('Deterministic standalone HTML export inlines Three.js on save_draft and matches compact draft in inspectWork', () => {
  const { inspectWork } = require('../work-state');
  const { inlineVendorAssets } = require('../preview');
  const compactHtml = '<!doctype html><html><head><script src="/_vendor/three.min.js"></script></head><body>ok</body></html>';
  const standaloneHtml = inlineVendorAssets(compactHtml);
  assert.notEqual(standaloneHtml, compactHtml);
  assert.ok(!standaloneHtml.includes('/_vendor/three.min.js'));

  const chat = {
    id: 'c1',
    draft: { name: 'primordial.html', version: 3, text: compactHtml },
    sandboxFiles: [{ name: 'primordial.html', data: Buffer.from(standaloneHtml, 'utf8').toString('base64') }],
    artifacts: [],
    evidence: [],
    previewObservations: []
  };
  const work = inspectWork(chat);
  assert.deepEqual(work.draft.matchingCopies, ['primordial.html']);
  assert.deepEqual(work.drafts[0].matchingCopies, ['primordial.html']);

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /ipcMain\.handle\('save-sandbox-copy'/);
  assert.match(mainSrc, /Standalone Three\.js was deterministically inlined into this saved sandbox file/);

  const rendererSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  assert.match(rendererSrc, /window\.fieldwork\.saveSandboxCopy\(data\.name\)/);
});

test('sandbox-workspace isolates Python TMPDIR and warns clearly when scripts write stray files to /tmp', () => {
  const { buildWorkspaceWrapper } = require('../sandbox-workspace');
  const wrapper = buildWorkspaceWrapper('open("/tmp/leak.json","w").write("{}")', []);
  assert.match(wrapper, /os\.makedirs\('\/tmp\/_pytmp',exist_ok=True\)/);
  assert.match(wrapper, /os\.environ\['TMPDIR'\]=os\.environ\['TEMP'\]=os\.environ\['TMP'\]='\/tmp\/_pytmp'/);
  assert.match(wrapper, /_stray_tmp=/);
  assert.match(wrapper, /File\(s\) written to \/tmp/);
});

