'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const core = require('@ortbtools/core');
const { createAnalyzeModule } = require('../modules/analyze/handler');
const { attachLocations } = require('../packages/core/finding-location');
const { createBrowserEsmLoader } = require('./browser-esm-loader');

const ROOT = path.join(__dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'public/ortbtools.app.js'), 'utf8');
const I18N_SRC = fs.readFileSync(path.join(ROOT, 'public/i18n.js'), 'utf8');

const CLEAN_VAST_42 =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<VAST version="4.2">' +
  '<Ad id="ad-1"><InLine>' +
  '<AdSystem>TestDSP</AdSystem>' +
  '<AdTitle>Sample Video</AdTitle>' +
  '<UniversalAdId idRegistry="ad-id.org">1234</UniversalAdId>' +
  '<Impression><![CDATA[https://trk.example/imp]]></Impression>' +
  '<Creatives><Creative><Linear>' +
  '<Duration>00:00:15</Duration>' +
  '<TrackingEvents><Tracking event="start"><![CDATA[https://trk.example/start]]></Tracking></TrackingEvents>' +
  '<MediaFiles><MediaFile delivery="progressive" type="video/mp4" width="640" height="360"><![CDATA[https://cdn.example/ad.mp4]]></MediaFile></MediaFiles>' +
  '<VideoClicks><ClickThrough><![CDATA[https://brand.example]]></ClickThrough></VideoClicks>' +
  '</Linear></Creative></Creatives>' +
  '</InLine></Ad></VAST>';

const BROKEN_VAST = '<VAST><Ad><InLine><AdTitle>Broken</AdTitle></InLine></Ad></VAST>';

// ── 1. Core raw VAST XML support ─────────────────────────────────────────────

test('Core detectType & validate handle standalone raw VAST XML across BOM/prolog and locales', () => {
  const bomVast = '\uFEFF  <!-- comment -->\n' + CLEAN_VAST_42;
  assert.equal(core.detectType(CLEAN_VAST_42), core.TYPES.VAST_XML);
  assert.equal(core.detectType(bomVast), core.TYPES.VAST_XML);
  assert.equal(core.detectType('<div><VAST></VAST></div>'), core.TYPES.UNKNOWN);

  const cleanRes = core.validate(bomVast, { locale: 'en' });
  assert.equal(cleanRes.type, core.TYPES.VAST_XML);
  assert.equal(cleanRes.status, 'clean');
  assert.equal(cleanRes.version.version, core.VERSIONS.UNKNOWN);
  assert.equal(
    cleanRes.findings.some((f) => f.id.includes('adomain') || f.id.startsWith('payload.')),
    false,
    'standalone VAST XML must not emit oRTB JSON wrapper findings',
  );

  for (const locale of ['en', 'uk', 'ru']) {
    const brokenRes = core.validate(BROKEN_VAST, { locale });
    assert.equal(brokenRes.type, core.TYPES.VAST_XML);
    assert.equal(brokenRes.status, 'errors');
    const ids = brokenRes.findings.map((f) => f.id);
    assert.ok(ids.includes('vast.version_missing'), `${locale}: missing vast.version_missing`);
    assert.ok(ids.includes('vast.adsystem_missing'), `${locale}: missing vast.adsystem_missing`);
    assert.ok(ids.includes('vast.mediafile_missing'), `${locale}: missing vast.mediafile_missing`);
    for (const f of brokenRes.findings) {
      assert.ok(f.specRef, `${locale}: ${f.id} missing specRef`);
      assert.doesNotMatch(
        f.msg,
        /\{sNum\}|\{bNum\}|Seatbid #/i,
        `${locale}: unresolved seatbid prefix in "${f.msg}"`,
      );
    }
  }
});

test('Core detectFormat & crosscheck support standalone raw VAST XML strings', () => {
  const fmt = core.detectFormat(CLEAN_VAST_42);
  assert.deepEqual(fmt.formats, ['video']);
  assert.deepEqual(fmt.protocols, ['vast-4']);
  assert.equal(fmt.confidence, 1);

  const videoReq = {
    id: 'req-v1',
    imp: [
      {
        id: '1',
        video: {
          mimes: ['video/mp4'],
          minduration: 5,
          maxduration: 30,
          protocols: [7, 13],
        },
      },
    ],
  };
  const crossOk = core.crosscheck(videoReq, CLEAN_VAST_42, { locale: 'en' });
  assert.ok(crossOk.some((f) => f.id === 'crosscheck.bid.video_vast' && f.ok === true));
  assert.equal(
    crossOk.some((f) => f.id === 'crosscheck.no_response'),
    false,
    'standalone VAST XML must not emit crosscheck.no_response',
  );

  const mismatchReq = {
    id: 'req-v2',
    imp: [{ id: '1', video: { mimes: ['video/webm'], minduration: 20, maxduration: 30 } }],
  };
  const crossBad = core.crosscheck(mismatchReq, CLEAN_VAST_42, { locale: 'en' });
  assert.ok(crossBad.some((f) => f.id === 'crosscheck.bid.video_mime_mismatch'));
  assert.ok(crossBad.some((f) => f.id === 'crosscheck.bid.video_duration_mismatch'));
});

// ── 2. /api/analyze HTTP handler with raw VAST XML ───────────────────────────

function unionFormat(a, b) {
  const formats = [...new Set([...(a?.formats || []), ...(b?.formats || [])])];
  const contexts = [...new Set([...(a?.contexts || []), ...(b?.contexts || [])])];
  const protocols = [...new Set([...(a?.protocols || []), ...(b?.protocols || [])])];
  const tags = [...formats, ...contexts, ...protocols];
  return { formats, contexts, protocols, tags, confidence: tags.length ? 1 : 0 };
}

async function postAnalyze(payload) {
  const mod = createAnalyzeModule({
    analyzeLimiter: () => true,
    behaviorLimiter: () => true,
    auth: { getCurrentUser: () => null, clientIp: () => '127.0.0.1' },
    ANALYZE_MAX_PER_WINDOW: 60,
    BEHAVIOR_MAX_PER_WINDOW: 60,
    resolveLocale: () => 'en',
    resolveDialect: () => 'iab',
    validate: core.validate,
    crosscheck: core.crosscheck,
    rollupStatus: core.rollupStatus,
    analyzeBehavior: () => ({ findings: [], status: 'clean', eventCount: 0 }),
    extractAllCategories: core.extractAllCategories,
    detectFormat: core.detectFormat,
    unionFormat,
    AnalyzeLog: { record: () => {} },
  });
  const route = mod.routes.find((r) => r.path === '/api/analyze');
  const server = http.createServer((req, res) => route.handler(req, res, { query: {} }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = /** @type {import('node:net').AddressInfo} */ (server.address());
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return { status: res.status, body: await res.json() };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('/api/analyze validates standalone VAST XML and crosschecks with paired video request', async () => {
  const resOnly = await postAnalyze({
    bidReq: {},
    bidRes: CLEAN_VAST_42,
    bidResRaw: CLEAN_VAST_42,
  });
  assert.equal(resOnly.status, 200);
  assert.equal(resOnly.body.validation.type, 'VAST XML');
  assert.equal(resOnly.body.validation.status, 'clean');
  assert.deepEqual(resOnly.body.meta.format.formats, ['video']);
  assert.deepEqual(resOnly.body.meta.format.protocols, ['vast-4']);

  const paired = await postAnalyze({
    bidReq: { id: 'r1', imp: [{ id: '1', video: { mimes: ['video/webm'] } }] },
    bidRes: CLEAN_VAST_42,
    bidResRaw: CLEAN_VAST_42,
  });
  assert.equal(paired.status, 200);
  assert.ok(paired.body.crosscheck.some((f) => f.id === 'crosscheck.bid.video_vast'));
  assert.ok(paired.body.crosscheck.some((f) => f.id === 'crosscheck.bid.video_mime_mismatch'));

  const broken = await postAnalyze({ bidReq: {}, bidRes: BROKEN_VAST, bidResRaw: BROKEN_VAST });
  assert.equal(broken.status, 200);
  assert.equal(broken.body.validation.status, 'errors');
  assert.equal(broken.body.sides.response.findings[0].location.dialect, 'vast');
  assert.ok(
    attachLocations([{ id: 'vast.version_missing', path: '' }], { side: 'response', kind: 'vast' }),
  );
});

// ── 3. request-input.js + badge + response routing helpers ───────────────────

test('request-input.js parses/serializes raw VAST XML, renders VAST badge, and identifies unambiguous BidResponse JSON', async () => {
  const loader = createBrowserEsmLoader({ realmSalt: 'inspector-zero-friction-input' });
  const mod = await loader.import('/modules/inspector/request-input.js');

  assert.equal(mod.isVastXmlInput(CLEAN_VAST_42), true);
  assert.equal(mod.isVastXmlInput('\uFEFF<!-- lead -->' + BROKEN_VAST), true);
  assert.equal(mod.isVastXmlInput('<div><VAST></VAST></div>'), false);
  assert.equal(mod.isVastXmlInput('{"id":"1"}'), false);

  const parsedVast = mod.parseResponseInput(`  ${CLEAN_VAST_42}  `);
  assert.equal(parsedVast, CLEAN_VAST_42);
  assert.equal(mod.serializeResponseInput(parsedVast), CLEAN_VAST_42);
  assert.equal(mod.parseResponseInput(mod.serializeResponseInput(parsedVast)), CLEAN_VAST_42);

  assert.equal(mod.inputBadgeState(CLEAN_VAST_42, { allowVast: true }).kind, 'valid');
  assert.equal(mod.inputBadgeState(CLEAN_VAST_42, { allowVast: true }).key, 'badge.vast_xml');
  assert.equal(mod.inputBadgeState(CLEAN_VAST_42, { allowVast: false }).kind, 'invalid');

  // Unambiguous response JSON vs requests / hybrids
  assert.equal(mod.isUnambiguousResponseJson({ id: 'r1', seatbid: [] }), true);
  assert.equal(
    mod.isUnambiguousResponseJson({ openrtb: { ver: '3.0', response: { seatbid: [] } } }),
    true,
  );
  assert.equal(mod.isUnambiguousResponseJson({ id: 'r1', nbr: 2 }), true);
  assert.equal(mod.isUnambiguousResponseJson({ id: 'r1', imp: [{ id: '1' }] }), false);
  assert.equal(mod.isUnambiguousResponseJson({ id: 'r1', imp: [{ id: '1' }], seatbid: [] }), false);
  assert.equal(mod.isUnambiguousResponseJson({ item: [{ id: '1' }] }), false);
  assert.equal(
    mod.isUnambiguousResponseJson({ openrtb: { ver: '3.0', request: {}, response: {} } }),
    false,
  );
  assert.equal(mod.isUnambiguousResponseJson({ site: { domain: 'a.test' }, nbr: 0 }), false);
  assert.equal(mod.isUnambiguousResponseJson([]), false);
});

test('badge.vast_xml renders in en/uk/ru via renderInputBadge', async () => {
  for (const locale of ['en', 'uk', 'ru']) {
    const dom = new JSDOM('<!doctype html><html><body><span id="badge"></span></body></html>', {
      runScripts: 'outside-only',
      url: 'https://ortbtools.test/inspector',
    });
    try {
      dom.window.document.documentElement.lang = locale;
      dom.window.eval(I18N_SRC);
      const loader = createBrowserEsmLoader({ realmSalt: `vast-badge-${locale}` });
      const mod = await loader.import('/modules/inspector/request-input.js');
      const badge = dom.window.document.getElementById('badge');
      mod.renderInputBadge(CLEAN_VAST_42, badge, dom.window.t, { allowVast: true });
      assert.equal(badge.textContent, 'VAST XML', locale);
      assert.equal(badge.className, 'json-badge valid', locale);
    } finally {
      dom.window.close();
    }
  }
});

// ── 4. creative-resolution & computePlacementStats for VAST + response-only ──

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`extractFunction: "${marker}" not found`);
  const braceOpen = source.indexOf('{', start);
  let depth = 0;
  let i = braceOpen;
  for (; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) break;
    }
  }
  return source.slice(start, i + 1);
}

test('creativeCandidatesFor, resolveCreativeAt, and computePlacementStats handle raw VAST XML and response-only bids', async () => {
  const loader = createBrowserEsmLoader({ realmSalt: 'placement-stats-vast' });
  const reqInput = await loader.import('/modules/inspector/request-input.js');
  const names = [
    'hasVisualAssetKey',
    'isPushMaterialShape',
    'findPushMaterial',
    'findDestinationUrl',
    'findAdm',
    'renderPushToHtml',
    'renderNativeToHtml',
    'pickStringAlias',
    'inpagePushCardFrom',
    'unwrapResponseEnvelope',
    'adcomNativeFrom',
    'vendorNativeMaterialFrom',
    'vendorBannerMarkupFrom',
    'vendorIdentityFrom',
    'vendorMaterialAdm',
    'unwrapRequestEnvelope',
    'singleVendorCarrier',
    'applySubCentDigits',
    'activeLocaleTag',
    'formatMoney',
    'priceTextFor',
    'creativeCandidatesFor',
    'resolveCreativeAt',
    'computePlacementStats',
  ];
  const bodies = names.map((n) => extractFunction(APP_SRC, n)).join('\n\n');
  const fn = new Function(
    'escapeHtml',
    'isVastXmlInput',
    'window',
    `${bodies}\nreturn { creativeCandidatesFor, resolveCreativeAt, computePlacementStats };`,
  );
  const helpers = fn((s) => String(s == null ? '' : s), reqInput.isVastXmlInput, {
    tLocale: () => 'en',
    OrtbtoolsAuctionView: require('../packages/core/auction-view'),
    OrtbtoolsVastShape: require('../packages/core/vast-shape'),
  });

  const candidates = helpers.creativeCandidatesFor(CLEAN_VAST_42);
  assert.equal(candidates.length, 1);
  const resolved = helpers.resolveCreativeAt({}, CLEAN_VAST_42, 0, 0);
  assert.equal(resolved.adm, CLEAN_VAST_42);
  assert.equal(resolved.priceText, '—');

  assert.deepEqual(
    helpers.computePlacementStats([], {}, CLEAN_VAST_42, candidates, { formats: ['video'] }),
    { banner: 0, video: 1, native: 0, audio: 0 },
  );
  assert.deepEqual(
    helpers.computePlacementStats([], {}, CLEAN_VAST_42, candidates, { formats: ['audio'] }),
    { banner: 0, video: 0, native: 0, audio: 1 },
  );

  const bannerRes = {
    id: 'r1',
    seatbid: [{ bid: [{ id: 'b1', impid: '1', mtype: 1, adm: '<div>ad</div>' }] }],
  };
  assert.deepEqual(
    helpers.computePlacementStats(
      [],
      {},
      bannerRes,
      helpers.creativeCandidatesFor(bannerRes),
      null,
    ),
    { banner: 1, video: 0, native: 0, audio: 0 },
  );
});

test('setupWorkbenchPolish auto-routes BidResponse JSON and VAST XML pasted into #bidReq when #bidRes is empty', async () => {
  const dom = new JSDOM(
    '<!doctype html><html><body>' +
      '<div id="app">' +
      '<div id="cardReq"><textarea id="bidReq"></textarea></div>' +
      '<div id="cardRes"><textarea id="bidRes"></textarea></div>' +
      '<button id="analyzeBtn"></button>' +
      '<div id="verdict" hidden></div>' +
      '<div id="emptyCtaReq"></div>' +
      '<div id="tValidation"></div>' +
      '<div id="tCreative"></div>' +
      '</div></body></html>',
    { runScripts: 'outside-only', url: 'https://ortbtools.test/inspector' },
  );
  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    Event: globalThis.Event,
    MutationObserver: globalThis.MutationObserver,
    HTMLElement: globalThis.HTMLElement,
  };
  let shownSide = 'req';
  const toasts = [];
  dom.window.eval(I18N_SRC);
  dom.window.showPayloadSide = (side) => {
    shownSide = side;
  };
  dom.window.showToast = (msg, kind) => {
    toasts.push({ msg, kind });
  };

  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    Event: dom.window.Event,
    MutationObserver: dom.window.MutationObserver,
    HTMLElement: dom.window.HTMLElement,
  });

  const controller = new dom.window.AbortController();
  const ctx = { signal: controller.signal, lang: 'en', addCleanup() {} };
  try {
    const inspectorEntrySrc = fs
      .readFileSync(path.join(ROOT, 'public/modules/inspector/index.js'), 'utf8')
      .replace("'./smart-paste.js'", "'/modules/inspector/smart-paste.js'")
      .replace("'./vast-inspect.js'", "'/modules/inspector/vast-inspect.js'")
      .replace("'./request-input.js'", "'/modules/inspector/request-input.js'");
    const loader = createBrowserEsmLoader({
      realmSalt: 'inspector-paste-routing',
      substitutions: {
        '/ortbtools.app.js': 'export function mountInspector() {}',
        '/modules/inspector/specimen-handoff.js': 'export function loadSpecimenIntoEditor() {}',
        '/modules/inspector/index.js': inspectorEntrySrc,
      },
    });
    const { setupWorkbenchPolish } = await loader.import('/modules/inspector/index.js');
    const root = dom.window.document.getElementById('app');
    const bidReq = dom.window.document.getElementById('bidReq');
    const bidRes = dom.window.document.getElementById('bidRes');
    setupWorkbenchPolish(root, ctx);

    const dispatchPaste = (target, text) => {
      const evt = new dom.window.Event('paste', { bubbles: true, cancelable: true });
      evt.clipboardData = { getData: (type) => (type === 'text' ? text : '') };
      target.dispatchEvent(evt);
      return evt;
    };

    // 1. Pasting BidResponse JSON into #bidReq routes to #bidRes + switches tab
    const bidResponseJson = JSON.stringify({
      id: 'res-1',
      seatbid: [{ bid: [{ id: 'b1', impid: '1', price: 1.2 }] }],
    });
    const ev1 = dispatchPaste(bidReq, bidResponseJson);
    assert.equal(ev1.defaultPrevented, true);
    assert.equal(bidReq.value, '');
    assert.equal(bidRes.value, bidResponseJson);
    assert.equal(shownSide, 'res');
    assert.ok(toasts.length >= 1);

    // 2. When #bidRes is already populated, pasting into #bidReq does NOT clobber #bidRes
    const ev2 = dispatchPaste(bidReq, CLEAN_VAST_42);
    assert.equal(ev2.defaultPrevented, false);
    assert.equal(bidRes.value, bidResponseJson);

    // 3. Clearing #bidRes and pasting raw VAST XML into #bidReq routes VAST XML to #bidRes
    bidRes.value = '';
    shownSide = 'req';
    const ev3 = dispatchPaste(bidReq, CLEAN_VAST_42);
    assert.equal(ev3.defaultPrevented, true);
    assert.equal(bidReq.value, '');
    assert.equal(bidRes.value, CLEAN_VAST_42);
    assert.equal(shownSide, 'res');

    // 4. Pasting a BidRequest JSON into #bidReq stays in #bidReq
    bidRes.value = '';
    shownSide = 'req';
    const bidRequestJson = JSON.stringify({
      id: 'req-1',
      imp: [{ id: '1', banner: { w: 300, h: 250 } }],
    });
    const ev4 = dispatchPaste(bidReq, bidRequestJson);
    assert.equal(ev4.defaultPrevented, false);
    assert.equal(bidRes.value, '');
    assert.equal(shownSide, 'req');
  } finally {
    controller.abort();
    Object.assign(globalThis, prevGlobals);
    dom.window.close();
  }
});
