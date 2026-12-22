// Curated local-only ad, header-bidding, and tracker shield.
// Blocks known third-party ad/tracker domains and unambiguous third-party ad script/frame paths
// without external list downloads, without touching first-party content or main-frame navigation,
// and while honoring per-site adblockPaused exceptions.

const { findMatchingSitePolicy } = require('./site-permissions');

const TRACKER_DOMAINS = Object.freeze([
  // Google Ads, DoubleClick, Tag Manager, Analytics, AMP ads
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'googletagservices.com',
  'adservice.google.com',
  'adtrafficquality.google',
  'fundingchoicesmessages.google.com',
  'app-measurement.com',
  '2mdn.net',
  'invitemedia.com',
  'admeld.com',
  'googleadsserving.cn',

  // Amazon Ads & attribution
  'amazon-adsystem.com',
  'assoc-amazon.com',
  'fls-na.amazon.com',
  'fls-eu.amazon.com',
  'unagi-na.amazon.com',
  'aax-us-east.amazon-adsystem.com',

  // Social ad networks & tracking pixels (never blocking main social login/content hosts)
  'connect.facebook.net',
  'pixel.facebook.com',
  'an.facebook.com',
  'ads-twitter.com',
  'ads-api.twitter.com',
  'analytics.twitter.com',
  'analytics.tiktok.com',
  'business-api.tiktok.com',
  'ads.tiktok.com',
  'log-va.tiktokv.com',
  'mon.byteoversea.com',
  'ads.linkedin.com',
  'px.ads.linkedin.com',
  'snap.licdn.com',
  'tr.snapchat.com',
  'sc-static.net',
  'ct.pinterest.com',
  'trk.pinterest.com',
  'analytics.pinterest.com',
  'events.reddit.com',
  'events.redditmedia.com',
  'alb.reddit.com',
  'bat.bing.com',
  'c.bing.com',
  'ads.yahoo.com',
  'analytics.yahoo.com',
  'advertising.com',
  'adtech.de',
  'adtechus.com',
  'ads.youtube.com',

  // Major programmatic SSPs, DSPs, header bidding & exchanges
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'adnxs.com',
  'adnxs-simple.com',
  'casalemedia.com',
  'indexww.com',
  '33across.com',
  '3lift.com',
  'triplelift.com',
  'sharethrough.com',
  'sovrn.com',
  'lijit.com',
  'yieldmo.com',
  'teads.tv',
  'gumgum.com',
  'sonobi.com',
  'spotxchange.com',
  'spotx.tv',
  'springserve.com',
  'smartadserver.com',
  'bidswitch.net',
  'bidr.io',
  'criteo.com',
  'criteo.net',
  'adsrvr.org',
  'mediamath.com',
  'mathtag.com',
  'turn.com',
  'adform.net',
  'adroll.com',
  'quantserve.com',
  'quantcount.com',
  'scorecardresearch.com',
  'imrworldwide.com',
  'exelator.com',
  'eyeota.net',
  'tapad.com',
  'liveramp.com',
  'rlcdn.com',
  'pippio.com',
  'liadm.com',
  'id5-sync.com',
  'krxd.net',
  'bluekai.com',
  'agkn.com',
  'narrative.io',
  'lotame.com',
  'crwdcntrl.net',
  'zeotap.com',
  'permutive.com',
  'permutive.app',
  'admixer.net',
  'adition.com',
  'adkernel.com',
  'admanmedia.com',
  'adrecover.com',
  'adriver.ru',
  'adskeeper.co.uk',
  'adsnative.com',
  'adswizz.com',
  'adthrive.com',
  'cafemedia.com',
  'mediavine.com',
  'ezoic.net',
  'ezodn.com',
  'nitropay.com',
  'freestar.com',
  'playwire.com',
  'venatusmedia.com',
  'snigelweb.com',
  'buysellads.com',
  'carbonads.com',
  'carbonads.net',
  'ethicalads.io',
  'propellerads.com',
  'popads.net',
  'popcash.net',
  'mgid.com',
  'revcontent.com',
  'zergnet.com',
  'taboola.com',
  'outbrain.com',
  'outbrainimg.com',
  'zemanta.com',
  'nativo.com',
  'dianomi.com',
  'connatix.com',
  'vidazoo.com',
  'aniview.com',
  'primis.tech',
  'jwpltx.com',
  'innovid.com',
  'iasds01.com',
  'adsafeprotected.com',
  'doubleverify.com',
  'moatads.com',
  'moatpixel.com',
  'flashtalking.com',
  'sizmek.com',
  'serving-sys.com',
  'celtra.com',
  'undertone.com',
  'kargo.com',
  'seedtag.com',
  'justpremium.com',
  'richaudience.com',
  'unruly.co',
  'unrulymedia.com',
  'vungle.com',
  'unityads.unity3d.com',
  'applovin.com',
  'ironsrc.com',
  'chartboost.com',
  'inmobi.com',
  'mopub.com',
  'fyber.com',
  'vidoomy.com',
  'stickyadstv.com',
  'freewheel.tv',
  'fwmrm.net',
  'tremorhub.com',
  'beachfront.com',
  'lkqd.net',
  'rhythmone.com',
  '1rx.io',
  'contextweb.com',
  'pulsepoint.com',
  'emxdgt.com',
  'districtm.io',
  'smilewanted.com',
  'improvedigital.com',
  'smartclip.net',
  'stroeerdigitalmedia.de',
  'yieldlab.net',
  'btloader.com',
  'blockthrough.com',
  'getadmiral.com',
  'confiant-integrations.net',
  'geoedge.be',
  'media.net',
  'bidtellect.com',
  'simpli.fi',
  'stackadapt.com',
  'adblade.com',
  'conversantmedia.com',
  'dotomi.com',
  'fastclick.net',
  'valueclick.net',
  'zedo.com',
  'adcolony.com',
  'tapjoy.com',
  'smaato.net',
  'verve.com',
  'pubnation.com',

  // Analytics, session replay, A/B testing & marketing beacons
  'hotjar.com',
  'hotjar.io',
  'clarity.ms',
  'fullstory.com',
  'mouseflow.com',
  'crazyegg.com',
  'luckyorange.com',
  'luckyorange.net',
  'inspectlet.com',
  'smartlook.com',
  'logrocket.io',
  'logrocket.com',
  'heapanalytics.com',
  'mixpanel.com',
  'mxpnl.com',
  'amplitude.com',
  'segment.io',
  'segment.com',
  'rudderlabs.com',
  'mparticle.com',
  'tealiumiq.com',
  'tiqcdn.com',
  'ensighten.com',
  'demdex.net',
  'omtrdc.net',
  '2o7.net',
  'everesttech.net',
  'adobedtm.com',
  'chartbeat.com',
  'chartbeat.net',
  'parsely.com',
  'parse.ly',
  'kissmetrics.com',
  'woopra.com',
  'clicktale.net',
  'contentsquare.net',
  'quantummetric.com',
  'glassboxdigital.io',
  'optimizely.com',
  'vwo.com',
  'visualwebsiteoptimizer.com',
  'ab-tasty.com',
  'abtasty.com',
  'kameleoon.eu',
  'branch.io',
  'adjust.com',
  'appsflyer.com',
  'kochava.com',
  'singular.net',
  'braze.com',
  'appboycdn.com',
  'onesignal.com',
  'pushengage.com',
  'pushwoosh.com',
  'webengage.com',
  'clevertap.com',
  'moengage.com',
  'static-tracking.klaviyo.com',
  'js.hs-analytics.net',
  'js.hsadspixel.net',
  'track.hubspot.com',
  'munchkin.marketo.net',
  'pi.pardot.com',
  'go.pardot.com',
  'trk.klclick.com',
  'bizible.com',
  '6sc.co',
  '6sense.com',
  'demandbase.com',
  'x.clearbitjs.com',
  'ws.zoominfo.com',
  'bam.nr-data.net',
  'js-agent.newrelic.com',
  'statcounter.com',
  'histats.com',
  'mc.yandex.ru',
  'an.yandex.ru',
  'hm.baidu.com',
  'pos.baidu.com',
  'cpro.baidu.com',
  'pixel.wp.com',
  'stats.wp.com',
  'ad.mail.ru',
  'top-fwz1.mail.ru'
]);

// Deduplicated O(1) lookup set for fast hostname suffix matching
const TRACKER_DOMAIN_SET = new Set(TRACKER_DOMAINS);

// Safe third-party subresource ad-path patterns (never applied to mainFrame or first-party requests)
const THIRD_PARTY_AD_PATH_PATTERNS = Object.freeze([
  /\/pagead\/(?:js\/)?(?:adsbygoogle|show_ads|conversion|viewthroughconversion)/i,
  /\/gpt\/pubads_impl/i,
  /\/(?:prebid|pbjs|hb_prebid)[._-]?[\w.-]*\.js$/i,
  /\/(?:adserver|adservice|adtag|adframe|adbanner|popunder)\//i,
  /\/(?:gtm|gtag)\/js$/i
]);

const AD_PATH_ELIGIBLE_TYPES = new Set([
  'script',
  'subFrame',
  'xhr',
  'fetch',
  'image',
  'ping',
  'other',
  'beacon',
  'media'
]);

// Conservative cosmetic CSS to collapse standard empty ad slots so they never block clicks.
// Intentionally avoids generic [class*="ad"] patterns that can break legitimate content.
const AD_COSMETIC_CSS = [
  'ins.adsbygoogle,',
  '[id^="google_ads_iframe_"],',
  '[id^="div-gpt-ad-"],',
  'iframe[id^="google_ads_iframe"],',
  'iframe[src*="doubleclick.net"],',
  'iframe[src*="googlesyndication.com"],',
  'iframe[src*="amazon-adsystem.com"],',
  'iframe[src*="taboola.com"],',
  'iframe[src*="outbrain.com"],',
  'iframe[src*="criteo.com"],',
  'iframe[src*="adnxs.com"],',
  '[data-ad-slot],',
  '[data-google-query-id],',
  '[data-testid="ad-slot"],',
  '.OUTBRAIN,',
  '#taboola-below-article-thumbnails,',
  '[id^="taboola-"],',
  '.trc_related_container {',
  '  display: none !important;',
  '  visibility: hidden !important;',
  '  pointer-events: none !important;',
  '  height: 0 !important;',
  '  min-height: 0 !important;',
  '  max-height: 0 !important;',
  '  overflow: hidden !important;',
  '}'
].join('\n');

function matches(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}

function matchesTrackerDomain(host) {
  const clean = String(host || '').toLowerCase().replace(/\.+$/, '');
  if (!clean) return false;
  if (TRACKER_DOMAIN_SET.has(clean)) return true;
  let idx = clean.indexOf('.');
  while (idx !== -1) {
    const suffix = clean.slice(idx + 1);
    if (TRACKER_DOMAIN_SET.has(suffix)) return true;
    idx = clean.indexOf('.', idx + 1);
  }
  return false;
}

function isSiteAdblockPaused(pageUrl, sitePermissions = null, domains = null) {
  if (!pageUrl || !sitePermissions || typeof sitePermissions !== 'object') return false;
  let host = '';
  try {
    host = new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return false;
  }
  if (!host) return false;
  const domainList = Array.isArray(domains) ? domains : Object.keys(sitePermissions);
  const policy = findMatchingSitePolicy(host, domainList, sitePermissions);
  return policy?.adblockPaused === true;
}

function blocksTracker(details, enabledOrOptions = true) {
  const opts = typeof enabledOrOptions === 'object' && enabledOrOptions !== null
    ? enabledOrOptions
    : { enabled: enabledOrOptions !== false };
  const enabled = opts.enabled !== false;
  if (!enabled || !details || details.resourceType === 'mainFrame') return false;

  let target;
  try {
    target = new URL(details.url);
  } catch {
    return false;
  }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(target.protocol)) return false;

  let page = opts.pageUrl || '';
  if (!page) {
    try {
      page = details.webContents?.getURL?.() || details.initiatorOrigin || '';
    } catch {
      page = details.initiatorOrigin || '';
    }
  }

  // Respect per-site adblock pause before checking rules
  if (page && opts.sitePermissions && isSiteAdblockPaused(page, opts.sitePermissions, opts.domains)) {
    return false;
  }

  // Never block first-party subresources
  const host = target.hostname.toLowerCase();
  if (page) {
    try {
      const origin = new URL(page).hostname.toLowerCase();
      if (origin === host || origin.endsWith('.' + host) || host.endsWith('.' + origin)) {
        return false;
      }
    } catch {}
  }

  if (matchesTrackerDomain(host)) return true;
  if (matches(host, 'facebook.com') && /^\/tr\/?$/i.test(target.pathname)) return true;

  // Third-party ad-path patterns (strictly subresources, never stylesheets/fonts)
  const rtype = String(details.resourceType || 'other');
  if (AD_PATH_ELIGIBLE_TYPES.has(rtype)) {
    const pathname = target.pathname || '';
    for (const pattern of THIRD_PARTY_AD_PATH_PATTERNS) {
      if (pattern.test(pathname)) return true;
    }
  }
  return false;
}

module.exports = {
  TRACKER_DOMAINS,
  TRACKER_DOMAIN_SET,
  THIRD_PARTY_AD_PATH_PATTERNS,
  AD_COSMETIC_CSS,
  matchesTrackerDomain,
  isSiteAdblockPaused,
  blocksTracker
};
