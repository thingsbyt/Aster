'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('auto-expanding collapsible composer markup, CSS, and renderer hooks are wired cleanly', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');

  for (const id of ['composer', 'composer-grip', 'composer-tools', 'composer-char-count', 'composer-tall-btn', 'composer-shrink-btn', 'prompt']) {
    assert.ok(html.includes(`id="${id}"`), `index.html must include id="${id}"`);
  }
  assert.match(css, /\.composer-grip\b/);
  assert.match(css, /\.composer-tools\b/);
  assert.match(css, /\.composer-size-btn\b/);
  assert.match(css, /\.composer textarea#prompt\b/);
  assert.match(js, /const composerSizing=/);
  assert.match(js, /composerSizing\.init\(\)/);
  assert.match(js, /composerSizing\.reset\(\)/);
  assert.match(js, /composerSizing\.sync\(\)/);
});
