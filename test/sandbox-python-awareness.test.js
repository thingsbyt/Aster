'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  SANDBOX_PROBE_MODULES,
  parsePythonProbeOutput,
  formatPythonCapabilities,
  probePythonCapabilities,
  getCachedPythonCapabilities,
  resetPythonCapabilitiesCache
} = require('../coding-sandbox');
const { buildUnitSystemPrompt } = require('../system-prompt');
const { buildSandboxImagePreviewHtml } = require('../inline-visuals');
const { buildContinuationOptions } = require('../unit-loop');

test('probePythonCapabilities caches stdlib-only and partial-lib probes and handles failures cleanly', async () => {
  resetPythonCapabilitiesCache();
  assert.equal(getCachedPythonCapabilities(), null);

  let calls = 0;
  const stdlibRunner = async () => {
    calls += 1;
    return {
      exitCode: 0,
      stdout: 'FIELDWORK_PY_CAPS:{"pythonVersion":"3.12.3","installed":[],"missing":["numpy","scipy","pandas","matplotlib","PIL","sympy","svgwrite","reportlab","openpyxl"]}\n',
      stderr: ''
    };
  };

  const [a, b] = await Promise.all([
    probePythonCapabilities({ runner: stdlibRunner }),
    probePythonCapabilities({ runner: stdlibRunner })
  ]);
  assert.equal(calls, 1, 'concurrent probes must deduplicate to 1 runner call');
  assert.equal(a.probed, true);
  assert.equal(a.pythonVersion, '3.12.3');
  assert.deepEqual(a.installed, []);
  assert.equal(a.missing.includes('matplotlib'), true);
  assert.equal(b, a);
  assert.match(a.summary, /stdlib only/i);
  assert.match(a.summary, /offline, no pip/i);

  const cached = await probePythonCapabilities({ runner: stdlibRunner });
  assert.equal(calls, 1, 'subsequent probe must reuse cached capabilities');
  assert.equal(cached, a);

  const partial = await probePythonCapabilities({
    force: true,
    runner: async () => ({
      exitCode: 0,
      stdout: 'FIELDWORK_PY_CAPS:{"pythonVersion":"3.11.9","installed":["numpy","matplotlib"],"missing":["PIL","pandas"]}\n',
      stderr: ''
    })
  });
  assert.equal(partial.probed, true);
  assert.deepEqual(partial.installed, ['numpy', 'matplotlib']);
  assert.match(partial.summary, /installed: numpy, matplotlib/i);
  assert.match(partial.summary, /sandbox\(action="preview"/i);

  const failed = await probePythonCapabilities({
    force: true,
    runner: async () => { throw new Error('WSL unavailable'); }
  });
  assert.equal(failed.probed, false);
  assert.deepEqual(failed.missing, [...SANDBOX_PROBE_MODULES]);
  assert.match(failed.summary, /no pip/i);

  assert.equal(parsePythonProbeOutput('no marker here'), null);
  resetPythonCapabilitiesCache();
});

test('buildUnitSystemPrompt surfaces probed Python capabilities upfront without breaking existing constraints', () => {
  const stdlibPrompt = buildUnitSystemPrompt('{}', {
    level: 'L1-lean',
    meterHint: true,
    pythonCapabilities: {
      probed: true,
      pythonVersion: '3.12.3',
      installed: [],
      missing: ['numpy', 'matplotlib', 'PIL']
    }
  });
  assert.match(stdlibPrompt, /Sandbox Python 3\.12\.3 \(offline, no pip\): stdlib only/i);
  assert.match(stdlibPrompt, /no numpy, matplotlib, PIL/i);
  assert.match(stdlibPrompt, /sandbox\(action="preview"/i);
  assert.doesNotMatch(stdlibPrompt, /never use run_python/i);

  const fallbackPrompt = buildUnitSystemPrompt('{}', { level: 'L1-lean', meterHint: true });
  assert.match(fallbackPrompt, /Sandbox Python is offline \(no pip\/subprocess\)/i);
  assert.match(formatPythonCapabilities(null), /find_spec/i);
});

test('buildSandboxImagePreviewHtml renders safe offline viewer for sandbox images and rejects invalid paths', () => {
  const html = buildSandboxImagePreviewHtml('charts/nps visitors 2025.png');
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /src="charts\/nps%20visitors%202025\.png"/);
  assert.match(html, /Sandbox image preview:/);
  assert.doesNotMatch(html, /https?:\/\//i, 'preview HTML must stay strictly offline');

  assert.throws(() => buildSandboxImagePreviewHtml('../secret.png'), /Unsupported sandbox image/);
  assert.throws(() => buildSandboxImagePreviewHtml('data.csv'), /Unsupported sandbox image/);
});

test('main.js wires Python capability probe and sandbox image preview, and Plot results inline avoids assuming matplotlib', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /probePythonCapabilities\(\)\.catch/);
  assert.match(mainSrc, /getPythonCapabilities:\(\)=>getCachedPythonCapabilities\(\)/);
  assert.match(mainSrc, /buildSandboxImagePreviewHtml\(entry\.name\)/);
  assert.match(mainSrc, /previewedImage:entry\.name/);

  const mathOpts = buildContinuationOptions({
    status: 'completed',
    request: 'Compute prime distribution in Python',
    answer: 'Verified 25 primes under 100.',
    hasPythonOrMath: true,
    hasSavedFiles: false
  });
  const plotOpt = mathOpts.find(o => /Plot results inline/i.test(o.label));
  assert.ok(plotOpt);
  assert.doesNotMatch(plotOpt.prompt, /\bmatplotlib\b/i, 'should not blindly assume matplotlib is installed');
  assert.match(plotOpt.prompt, /sandbox\(action="preview"/i);
});
