const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const {
  SITE_STARTER_PACKS,
  parseBulkDomains,
  findMatchingSitePolicy,
  modeAllowsAction
} = require('../site-permissions');
const { autoApproveSiteAction } = require('../site-actions');
const { SiteGate } = require('../site-gate');
const { Store } = require('../store');

test('parseBulkDomains parses mixed URLs, wildcards, commas, spaces, and skips invalid entries', () => {
  const raw = `
    https://www.NASA.gov/missions?ref=1, *.noaa.gov
    en.wikipedia.org; [Grants](https://simpler.grants.gov/search)
    noaa.gov
    localhost http://127.0.0.1:8080 not-a-domain https://example.com:8443/x
  `;
  const res = parseBulkDomains(raw, false);
  assert.deepEqual(res.entries, [
    { domain: 'en.wikipedia.org', subdomains: false },
    { domain: 'nasa.gov', subdomains: false },
    { domain: 'noaa.gov', subdomains: true },
    { domain: 'simpler.grants.gov', subdomains: false }
  ]);
  assert.equal(res.invalid.includes('localhost'), true);
  assert.equal(res.invalid.includes('not-a-domain'), true);
  assert.equal(res.invalid.length, 4);
});

test('Store migrates legacy autoActionDomains and supports atomic bulk add, permission update, and removal', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-site-perms-'));
  try {
    // Seed a legacy memory file without sitePermissions
    await fs.writeFile(
      path.join(dir, 'fieldwork-memory.json'),
      JSON.stringify({ domains: ['example.com', 'legacy.org'], autoActionDomains: ['example.com'] }),
      'utf8'
    );
    const s = await new Store(dir).load();
    assert.deepEqual(s.list().sitePermissions['example.com'], { mode: 'interactive', subdomains: false });
    assert.deepEqual(s.list().sitePermissions['legacy.org'], { mode: 'browse', subdomains: false });

    const bulk = await s.addDomainsBulk(
      [
        { domain: 'noaa.gov', subdomains: true },
        { domain: 'nasa.gov', subdomains: true },
        { domain: 'arxiv.org', subdomains: false }
      ],
      { mode: 'input', subdomains: false }
    );
    assert.equal(bulk.added, 3);
    assert.deepEqual(s.list().sitePermissions['noaa.gov'], { mode: 'input', subdomains: true });
    assert.equal(s.list().autoActionDomains.includes('noaa.gov'), false);

    // Bulk elevate to interactive and reload from disk
    await s.setDomainsPermissionBulk(['noaa.gov', 'arxiv.org'], { mode: 'interactive' });
    const reloaded = await new Store(dir).load();
    assert.equal(reloaded.list().sitePermissions['noaa.gov'].mode, 'interactive');
    assert.equal(reloaded.list().sitePermissions['noaa.gov'].subdomains, true);
    assert.equal(reloaded.list().autoActionDomains.includes('noaa.gov'), true);
    assert.equal(reloaded.list().autoActionDomains.includes('arxiv.org'), true);

    // Bulk remove
    const rem = await reloaded.removeDomainsBulk(['legacy.org', 'arxiv.org']);
    assert.equal(rem.removed, 2);
    assert.equal(reloaded.list().domains.includes('arxiv.org'), false);
    assert.equal(reloaded.list().autoActionDomains.includes('arxiv.org'), false);
    assert.equal(reloaded.list().sitePermissions['arxiv.org'], undefined);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('SiteGate honors explicit subdomains permission without opening unlisted sibling domains', () => {
  const domains = ['noaa.gov', 'example.com'];
  const perms = {
    'noaa.gov': { mode: 'browse', subdomains: true },
    'example.com': { mode: 'browse', subdomains: false }
  };
  const gate = new SiteGate({
    list: () => domains,
    permissions: () => perms,
    add: async () => {},
    ask: async () => false
  });
  assert.equal(gate.allowed('https://noaa.gov/'), true);
  assert.equal(gate.allowed('https://swpc.noaa.gov/products/3-day-geomagnetic-forecast'), true);
  assert.equal(gate.allowed('https://oceanservice.noaa.gov/'), true);
  assert.equal(gate.allowed('https://notnoaa.gov/'), false);
  assert.equal(gate.allowed('https://example.com/'), true);
  assert.equal(gate.allowed('https://www.example.com/'), true);
  assert.equal(gate.allowed('https://sub.example.com/'), false);
});

test('autoApproveSiteAction enforces Read only, Search & Fill, Full Interactive, and subdomain policy', () => {
  const policy = {
    domains: ['read.example', 'search.example', 'full.example', 'noaa.gov'],
    autoActionDomains: ['full.example', 'noaa.gov'],
    sitePermissions: {
      'read.example': { mode: 'browse', subdomains: false },
      'search.example': { mode: 'input', subdomains: true },
      'full.example': { mode: 'interactive', subdomains: false },
      'noaa.gov': { mode: 'interactive', subdomains: true }
    }
  };
  // Read only blocks all automatic actions
  assert.equal(autoApproveSiteAction('https://read.example/', policy, null, 'input'), false);
  assert.equal(autoApproveSiteAction('https://read.example/', policy, null, 'select'), false);
  assert.equal(autoApproveSiteAction('https://read.example/', policy, null, 'click'), false);

  // Search & Fill allows input and select (including subdomains when enabled), blocks clicks
  assert.equal(autoApproveSiteAction('https://search.example/', policy, null, 'input'), true);
  assert.equal(autoApproveSiteAction('https://app.search.example/', policy, null, 'select'), true);
  assert.equal(autoApproveSiteAction('https://search.example/', policy, null, 'click'), false);
  assert.equal(autoApproveSiteAction('https://search.example/', policy, null, 'any'), false);

  // Full Interactive allows clicks, inputs, selects; respects subdomains flag & same-origin formTarget
  assert.equal(autoApproveSiteAction('https://full.example/', policy, '/ok', 'click'), true);
  assert.equal(autoApproveSiteAction('https://sub.full.example/', policy, null, 'click'), false);
  assert.equal(autoApproveSiteAction('https://full.example/', policy, 'https://evil.example/post', 'click'), false);
  assert.equal(autoApproveSiteAction('https://swpc.noaa.gov/', policy, null, 'click'), true);
  assert.equal(autoApproveSiteAction('http://swpc.noaa.gov/', policy, null, 'click'), false);
});

test('Starter packs and full-window Sites Studio DOM hooks are valid and wired', async () => {
  assert.ok(SITE_STARTER_PACKS.length >= 4);
  for (const pack of SITE_STARTER_PACKS) {
    const parsed = parseBulkDomains(pack.entries, pack.defaultSubdomains);
    assert.equal(parsed.invalid.length, 0, `Starter pack ${pack.id} has invalid entries`);
    assert.ok(parsed.entries.length >= 4);
  }
  assert.equal(modeAllowsAction('input', 'input'), true);
  assert.equal(modeAllowsAction('input', 'click'), false);
  assert.equal(findMatchingSitePolicy('swpc.noaa.gov', ['noaa.gov'], { 'noaa.gov': { mode: 'input', subdomains: true } })?.mode, 'input');

  const html = await fs.readFile(path.join(__dirname, '..', 'index.html'), 'utf8');
  const renderer = await fs.readFile(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  const css = await fs.readFile(path.join(__dirname, '..', 'style.css'), 'utf8');
  const mainJs = await fs.readFile(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(html, /id="sites-modal"/);
  assert.match(renderer, /openSitesModal\(panel,'Sites and approvals'\)/);
  assert.match(renderer, /openSitesModal\(panel,'Project checkpoint and workspace'\)/);
  assert.match(renderer, /openSitesModal\(panel,'Saved memory and skills'\)/);
  assert.match(renderer, /addDomainsBulk/);
  assert.match(renderer, /setDomainsPermissionBulk/);
  assert.match(renderer, /setOverlayOpen/);
  assert.match(css, /#sites-modal>#domain-panel,#sites-modal>#project-panel,#sites-modal>#saved-panel/);
  assert.match(mainJs, /#preferences-toggle'\)\.click\(\)/);
});
