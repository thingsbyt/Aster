const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const {
  TRACKER_DOMAINS,
  TRACKER_DOMAIN_SET,
  AD_COSMETIC_CSS,
  matchesTrackerDomain,
  isSiteAdblockPaused,
  blocksTracker
} = require('../tracker-blocking');
const { Store } = require('../store');

const req = (url, opts = {}) => ({
  url,
  resourceType: 'script',
  initiatorOrigin: 'https://news.example.com',
  ...opts
});

test('expanded curated ad/tracker list has ~200 unique domains and avoids core CDNs, auth, and payments', () => {
  assert.ok(TRACKER_DOMAINS.length >= 190, `Expected >= 190 domains, got ${TRACKER_DOMAINS.length}`);
  assert.equal(TRACKER_DOMAINS.length, TRACKER_DOMAIN_SET.size, 'TRACKER_DOMAINS must not contain duplicates');

  // Representative ad networks, SSPs, header bidding, and session replay trackers
  const blocked = [
    'securepubads.g.doubleclick.net',
    'hbopenbid.pubmatic.com',
    'fastlane.rubiconproject.com',
    'ib.adnxs.com',
    'cdn.taboola.com',
    'widgets.outbrain.com',
    'static.criteo.net',
    'static.hotjar.com',
    'www.clarity.ms',
    'edge.fullstory.com',
    'scripts.mediavine.com',
    'ads.adthrive.com',
    'snap.licdn.com',
    'bat.bing.com',
    'analytics.tiktok.com',
    'events.reddit.com'
  ];
  for (const host of blocked) {
    assert.equal(matchesTrackerDomain(host), true, `Expected ${host} to be blocked`);
  }

  // Must never block critical CDNs, payments, auth, or ordinary sites
  const allowed = [
    'js.stripe.com',
    'www.paypal.com',
    'checkout.adyen.com',
    'cdn.jsdelivr.net',
    'cdnjs.cloudflare.com',
    'unpkg.com',
    'github.com',
    'en.wikipedia.org',
    'sam.gov',
    'simpler.grants.gov',
    'nasa.gov',
    'www.google.com',
    'fonts.gstatic.com'
  ];
  for (const host of allowed) {
    assert.equal(matchesTrackerDomain(host), false, `Expected ${host} to stay allowed`);
  }
});

test('blocks third-party ad-path patterns while preserving first-party scripts, stylesheets, and mainFrame', () => {
  // Third-party ad script/frame paths are blocked
  assert.equal(blocksTracker(req('https://cdn.partner-ads.example/pagead/js/adsbygoogle.js')), true);
  assert.equal(blocksTracker(req('https://bidder.example.net/dist/prebid.min.js')), true);
  assert.equal(blocksTracker(req('https://assets.example.org/adserver/banner.html', { resourceType: 'subFrame' })), true);
  assert.equal(blocksTracker(req('https://metrics.example.org/gtm/js?id=GTM-123')), true);

  // First-party same-origin or subdomain requests are never blocked
  assert.equal(blocksTracker(req('https://news.example.com/pagead/js/adsbygoogle.js', { initiatorOrigin: 'https://news.example.com' })), false);
  assert.equal(blocksTracker(req('https://static.news.example.com/dist/prebid.js', { initiatorOrigin: 'https://news.example.com' })), false);

  // Stylesheets and mainFrame navigation are never blocked by path rules
  assert.equal(blocksTracker(req('https://assets.example.org/adserver/theme.css', { resourceType: 'stylesheet' })), false);
  assert.equal(blocksTracker(req('https://pubmatic.com/', { resourceType: 'mainFrame' })), false);
});

test('per-site adblockPaused persists cleanly in Store and exempts exact or wildcard-subdomain pages', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-adblock-pause-'));
  try {
    const s = await new Store(dir).load();
    await s.addDomain('nytimes.com', { mode: 'browse', subdomains: true });
    await s.addDomain('exact.example', { mode: 'input', subdomains: false });

    // Default keeps adblock active and omits adblockPaused property
    assert.equal(s.list().sitePermissions['nytimes.com'].adblockPaused, undefined);
    assert.equal(isSiteAdblockPaused('https://www.nytimes.com/article', s.list().sitePermissions, s.list().domains), false);

    // Pause on nytimes.com (with subdomains: true)
    await s.setDomainPermission('nytimes.com', { adblockPaused: true });
    const reloaded = await new Store(dir).load();
    assert.equal(reloaded.list().sitePermissions['nytimes.com'].adblockPaused, true);

    const opts = {
      enabled: true,
      sitePermissions: reloaded.list().sitePermissions,
      domains: reloaded.list().domains
    };
    assert.equal(
      blocksTracker(req('https://securepubads.g.doubleclick.net/tag/js/gpt.js', { initiatorOrigin: 'https://cooking.nytimes.com' }), opts),
      false
    );
    // Unpaused site still blocks the same ad request
    assert.equal(
      blocksTracker(req('https://securepubads.g.doubleclick.net/tag/js/gpt.js', { initiatorOrigin: 'https://exact.example' }), opts),
      true
    );

    // Resume blocking removes adblockPaused cleanly
    await reloaded.setDomainPermission('nytimes.com', { adblockPaused: false });
    assert.equal(reloaded.list().sitePermissions['nytimes.com'].adblockPaused, undefined);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('AD_COSMETIC_CSS stays conservative and main/renderer wire per-site pause and CSS sync', async () => {
  assert.match(AD_COSMETIC_CSS, /ins\.adsbygoogle/);
  assert.match(AD_COSMETIC_CSS, /div-gpt-ad-/);
  assert.match(AD_COSMETIC_CSS, /pointer-events:\s*none\s*!important/);
  // Must never include risky broad [class*="ad"] wildcard selectors
  assert.doesNotMatch(AD_COSMETIC_CSS, /\[class\*=["']?ad/i);

  const mainJs = await fs.readFile(path.join(__dirname, '..', 'main.js'), 'utf8');
  const rendererJs = await fs.readFile(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  assert.match(mainJs, /AD_COSMETIC_CSS/);
  assert.match(mainJs, /syncAdCosmeticCss/);
  assert.match(mainJs, /trackerBlockOptionsFor/);
  assert.match(mainJs, /blockedTrackersTotal/);
  assert.match(rendererJs, /adblockPaused/);
  assert.match(rendererJs, /Ads paused/);
  assert.match(rendererJs, /Ad & tracker shield ON/);
});
