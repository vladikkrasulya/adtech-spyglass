'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const { extractDecodedEnums } = require('../packages/core/enums');
const { detectStandaloneNative } = require('../packages/core/standalone-native');

const ROOT = path.join(__dirname, '..');

function loadEnumsModule(dom) {
  const code = fs.readFileSync(path.join(ROOT, 'public/modules/enums/index.js'), 'utf8');
  const fn = new Function('window', 'document', code);
  fn(dom.window, dom.window.document);
  return dom.window.OrtbtoolsEnums;
}

function findItem(result, pathStr) {
  for (const g of result.groups) {
    for (const item of g.items) {
      if (item.path === pathStr) return { group: g, item };
    }
  }
  return null;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 1. extractDecodedEnums — OpenRTB 2.5 / 2.6
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('extractDecodedEnums decodes core OpenRTB 2.5/2.6 request & response enums', () => {
  const req = {
    id: 'req-1',
    at: 1,
    test: 0,
    allimps: 1,
    source: { fd: 0 },
    imp: [
      {
        id: '1',
        instl: 1,
        secure: 1,
        rwdd: 1,
        ssai: 2,
        banner: {
          w: 300,
          h: 250,
          pos: 1,
          btype: [1, 4],
          battr: [1, 16],
          api: [5, 7],
        },
        video: {
          mimes: ['video/mp4'],
          pos: 3,
          protocols: [3, 7, 13],
          linearity: 1,
          startdelay: 0,
          placement: 1,
          plcmt: 1,
          playbackmethod: [2, 6],
          delivery: [1, 2],
          companiontype: [1, 3],
          api: [2, 8],
          battr: [6],
        },
        audio: {
          mimes: ['audio/mp4'],
          protocols: [9, 10],
          delivery: [1],
          feed: 3,
        },
      },
    ],
    device: {
      devicetype: 4,
      connectiontype: 6,
      js: 1,
      dnt: 0,
      lmt: 1,
      geo: { type: 1, ipservice: 3 },
    },
    regs: {
      coppa: 0,
      gdpr: 1,
      ext: { gdpr: 1 },
    },
  };

  const res = {
    id: 'req-1',
    nbr: 4,
    seatbid: [
      {
        bid: [
          {
            id: 'b-1',
            impid: '1',
            price: 2.5,
            attr: [1, 15],
            apis: [7, 9],
            protocol: 7,
            mtype: 2,
          },
        ],
      },
    ],
  };

  const out = extractDecodedEnums(req, res, 'en');
  assert.ok(out.total > 25);

  assert.equal(findItem(out, 'at').item.decoded[0].label, 'First Price');
  assert.equal(findItem(out, 'test').item.decoded[0].label, 'Live Traffic');
  assert.equal(findItem(out, 'allimps').item.decoded[0].label, 'All Impressions');
  assert.equal(findItem(out, 'source.fd').item.decoded[0].label, 'Exchange Final Decision');

  assert.equal(findItem(out, 'imp[0].instl').item.decoded[0].label, 'Full-Screen / Interstitial');
  assert.equal(findItem(out, 'imp[0].secure').item.decoded[0].label, 'HTTPS Required');
  assert.equal(findItem(out, 'imp[0].rwdd').item.decoded[0].label, 'Rewarded');
  assert.equal(findItem(out, 'imp[0].ssai').item.decoded[0].code, 2);
  assert.equal(findItem(out, 'imp[0].banner.pos').item.decoded[0].label, 'Above the Fold');
  assert.deepEqual(
    findItem(out, 'imp[0].banner.btype').item.decoded.map((d) => d.label),
    ['XHTML Text Ad', 'iframe'],
  );
  assert.deepEqual(
    findItem(out, 'imp[0].banner.api').item.decoded.map((d) => d.label),
    ['MRAID-2', 'OMID-1'],
  );

  assert.equal(findItem(out, 'imp[0].video.startdelay').item.decoded[0].label, 'Pre-Roll');
  assert.equal(findItem(out, 'imp[0].video.linearity').item.decoded[0].label, 'Linear / In-Stream');
  assert.equal(findItem(out, 'imp[0].video.placement').item.decoded[0].label, 'In-Stream');
  assert.equal(findItem(out, 'imp[0].video.plcmt').item.decoded[0].label, 'Instream');
  assert.equal(findItem(out, 'imp[0].audio.feed').item.decoded[0].label, 'Podcast');

  assert.equal(findItem(out, 'device.devicetype').item.decoded[0].label, 'Phone');
  assert.equal(findItem(out, 'device.connectiontype').item.decoded[0].label, 'Cellular 4G/LTE');
  assert.equal(findItem(out, 'device.geo.type').item.decoded[0].label, 'GPS / Location Services');
  assert.equal(findItem(out, 'device.geo.ipservice').item.decoded[0].label, 'MaxMind');
  assert.equal(findItem(out, 'device.js').item.decoded[0].label, 'JS Enabled');
  assert.equal(findItem(out, 'device.dnt').item.decoded[0].label, 'Do Not Track Off');
  assert.equal(findItem(out, 'device.lmt').item.decoded[0].label, 'Limit Ad Tracking Enabled');

  assert.equal(findItem(out, 'regs.coppa').item.decoded[0].label, 'Not Child-Directed');
  assert.equal(findItem(out, 'regs.gdpr').item.decoded[0].label, 'GDPR Applies');
  assert.equal(findItem(out, 'regs.ext.gdpr').item.decoded[0].label, 'GDPR Applies');

  const nbrMatch = findItem(out, 'nbr');
  assert.equal(nbrMatch.item.side, 'response');
  assert.equal(nbrMatch.item.decoded[0].label, 'Suspected Non-Human Traffic');

  const bidAttr = findItem(out, 'seatbid[0].bid[0].attr');
  assert.equal(bidAttr.item.side, 'response');
  assert.equal(bidAttr.group.id, 'impression');
  assert.deepEqual(
    bidAttr.item.decoded.map((d) => d.label),
    ['Audio Ad (Auto-Play)', 'Has Audio On/Off Button'],
  );

  const bidApis = findItem(out, 'seatbid[0].bid[0].apis');
  assert.deepEqual(
    bidApis.item.decoded.map((d) => d.label),
    ['OMID-1', 'SIMID 1.1'],
  );

  const bidProto = findItem(out, 'seatbid[0].bid[0].protocol');
  assert.equal(bidProto.group.id, 'media');
  assert.equal(bidProto.item.decoded[0].label, 'VAST 4.0');
});

test('extractDecodedEnums handles startdelay edge cases and unknown vendor codes across locales', () => {
  const cases = [
    { startdelay: 0, en: 'Pre-Roll', unknown: undefined },
    { startdelay: -1, en: 'Generic Mid-Roll', unknown: undefined },
    { startdelay: -2, en: 'Generic Post-Roll', unknown: undefined },
    { startdelay: 15, en: 'Mid-Roll at 15s', unknown: undefined },
    { startdelay: -9, en: 'Vendor / non-standard code (-9)', unknown: true },
  ];

  for (const c of cases) {
    const res = extractDecodedEnums(
      { imp: [{ id: '1', video: { startdelay: c.startdelay } }] },
      null,
      'en',
    );
    const decoded = findItem(res, 'imp[0].video.startdelay').item.decoded[0];
    assert.equal(decoded.label, c.en);
    assert.equal(decoded.unknown, c.unknown);
  }

  // Unknown vendor codes inside arrays and scalars
  const req = {
    at: 99,
    imp: [{ id: '1', banner: { battr: [1, 501] } }],
  };
  const res = { nbr: 550 };

  const en = extractDecodedEnums(req, res, 'en');
  assert.equal(findItem(en, 'at').item.decoded[0].unknown, true);
  assert.match(findItem(en, 'at').item.decoded[0].label, /99/);
  const battrEn = findItem(en, 'imp[0].banner.battr').item.decoded;
  assert.equal(battrEn[0].unknown, undefined);
  assert.equal(battrEn[1].unknown, true);
  assert.match(battrEn[1].label, /501/);

  const uk = extractDecodedEnums(req, res, 'uk');
  assert.equal(uk.groups[0].title, 'Аукціон');
  assert.match(findItem(uk, 'nbr').item.decoded[0].label, /550/);

  const ru = extractDecodedEnums(req, res, 'ru');
  assert.equal(ru.groups[0].title, 'Аукцион');
  assert.match(findItem(ru, 'nbr').item.decoded[0].label, /550/);

  // Unsupported locale falls back to en
  const fr = extractDecodedEnums(req, res, 'fr');
  assert.equal(fr.groups[0].title, 'Auction');
});

test('extractDecodedEnums decodes embedded Native 1.x JSON strings and OpenRTB 3.0 payloads', () => {
  const nativeReqString = JSON.stringify({
    native: {
      ver: '1.2',
      context: 2,
      plcmttype: 4,
      assets: [
        { id: 1, img: { type: 3, wmin: 300 } },
        { id: 2, data: { type: 12, len: 25 } },
      ],
    },
  });

  const req2xNative = {
    id: 'n-1',
    imp: [{ id: '1', native: { request: nativeReqString, api: [7] } }],
  };
  const res2xNative = {
    id: 'n-1',
    seatbid: [
      {
        bid: [
          {
            id: 'b1',
            impid: '1',
            price: 1.5,
            adm: JSON.stringify({
              native: {
                assets: [
                  { id: 1, img: { type: 3, url: 'https://cdn.example/img.png' } },
                  { id: 2, data: { type: 12, value: 'Install' } },
                ],
                link: { url: 'https://advertiser.example' },
              },
            }),
          },
        ],
      },
    ],
  };

  const decodedNative = extractDecodedEnums(req2xNative, res2xNative, 'en');
  assert.equal(
    findItem(decodedNative, 'imp[0].native.request.native.context').item.decoded[0].label,
    'Social-Centric',
  );
  assert.equal(
    findItem(decodedNative, 'imp[0].native.request.native.plcmttype').item.decoded[0].label,
    'Recommendation Widget',
  );
  assert.equal(
    findItem(decodedNative, 'imp[0].native.request.native.assets[0].img.type').item.decoded[0]
      .label,
    'Main Image',
  );
  assert.equal(
    findItem(decodedNative, 'imp[0].native.request.native.assets[1].data.type').item.decoded[0]
      .label,
    'CTA Text',
  );
  assert.equal(
    findItem(decodedNative, 'seatbid[0].bid[0].adm.native.assets[1].data.type').item.decoded[0]
      .label,
    'CTA Text',
  );

  // OpenRTB 3.0 enveloped request & response
  const req30 = {
    openrtb: {
      ver: '3.0',
      request: {
        id: '30-1',
        at: 2,
        context: {
          device: { type: 3, conntype: 2 },
          regs: { coppa: 1, gdpr: 1 },
        },
        item: [
          {
            id: 'item-1',
            spec: {
              placement: {
                secure: 1,
                display: { pos: 7, api: [6] },
                video: { ctype: [11], linear: 1, delay: 10 },
              },
            },
          },
        ],
      },
    },
  };
  const res30 = {
    openrtb: {
      ver: '3.0',
      response: {
        id: '30-1',
        nbr: 2,
        seatbid: [
          {
            bid: [
              {
                id: 'bid30',
                item: 'item-1',
                price: 3,
                media: { ad: { attr: [16], video: { ctype: 11, api: [7] } } },
              },
            ],
          },
        ],
      },
    },
  };

  const out30 = extractDecodedEnums(req30, res30, 'en');
  assert.equal(findItem(out30, 'openrtb.request.at').item.decoded[0].label, 'Second Price Plus');
  assert.equal(
    findItem(out30, 'openrtb.request.context.device.type').item.decoded[0].label,
    'Connected TV',
  );
  assert.equal(
    findItem(out30, 'openrtb.request.context.regs.coppa').item.decoded[0].label,
    'COPPA Child-Directed',
  );
  assert.equal(
    findItem(out30, 'openrtb.request.item[0].spec.placement.video.ctype').item.decoded[0].label,
    'VAST 4.1',
  );
  assert.equal(
    findItem(out30, 'openrtb.request.item[0].spec.placement.video.delay').item.decoded[0].label,
    'Mid-Roll at 10s',
  );
  assert.equal(findItem(out30, 'openrtb.response.nbr').item.decoded[0].label, 'Invalid Request');
  assert.equal(
    findItem(out30, 'openrtb.response.seatbid[0].bid[0].media.ad.video.ctype').item.decoded[0]
      .label,
    'VAST 4.1',
  );
});

test('extractDecodedEnums safely returns empty result on null/empty/invalid inputs', () => {
  assert.deepEqual(extractDecodedEnums(null, null), { total: 0, groups: [] });
  assert.deepEqual(extractDecodedEnums({}, {}), { total: 0, groups: [] });
  assert.deepEqual(
    extractDecodedEnums({ imp: [{ id: '1', native: { request: '{broken-json' } }] }),
    { total: 0, groups: [] },
  );
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 2. detectStandaloneNative
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('detectStandaloneNative wraps standalone Native 1.x requests and responses', () => {
  const bareReq = {
    ver: '1.2',
    context: 1,
    plcmttype: 1,
    assets: [
      { id: 1, required: 1, title: { len: 90 } },
      { id: 2, img: { type: 3, wmin: 600, hmin: 314 } },
    ],
  };
  const wrappedReqRes = detectStandaloneNative(bareReq);
  assert.equal(wrappedReqRes.side, 'request');
  assert.equal(wrappedReqRes.wrapped.id, 'native-direct-req');
  assert.equal(wrappedReqRes.wrapped.imp[0].native.ver, '1.2');
  assert.deepEqual(JSON.parse(wrappedReqRes.wrapped.imp[0].native.request), bareReq);

  const decodedFromWrappedReq = extractDecodedEnums(wrappedReqRes.wrapped, null, 'en');
  assert.equal(
    findItem(decodedFromWrappedReq, 'imp[0].native.request.context').item.decoded[0].label,
    'Content-Centric',
  );

  // Wrapped request `{ native: { assets: [...] } }`
  const envReq = {
    native: {
      ver: '1.1',
      context: 3,
      assets: [{ id: 1, data: { type: 6 } }],
    },
  };
  const envReqRes = detectStandaloneNative(envReq);
  assert.equal(envReqRes.side, 'request');
  assert.equal(envReqRes.wrapped.imp[0].native.ver, '1.1');

  // Standalone Native Response (wrapped & bare & imptrackers-only)
  const wrappedNativeResp = {
    native: {
      assets: [
        { id: 1, title: { text: 'Promo' } },
        { id: 2, data: { type: 12, value: 'Go' } },
      ],
      link: { url: 'https://example.com' },
    },
  };
  const resOut = detectStandaloneNative(wrappedNativeResp);
  assert.equal(resOut.side, 'response');
  assert.equal(resOut.wrapped.id, 'native-direct-res');
  assert.equal(resOut.wrapped.seatbid[0].bid[0].id, 'native-bid-1');
  assert.deepEqual(JSON.parse(resOut.wrapped.seatbid[0].bid[0].adm), wrappedNativeResp);

  const bareNativeResp = {
    assets: [{ id: 1, title: { text: 'Promo' } }],
    imptrackers: ['https://track.example/imp'],
  };
  assert.equal(detectStandaloneNative(bareNativeResp).side, 'response');
});

test('detectStandaloneNative returns null for OpenRTB envelopes and unrelated shapes', () => {
  assert.equal(detectStandaloneNative(null), null);
  assert.equal(detectStandaloneNative('str'), null);
  assert.equal(
    detectStandaloneNative({ id: 'r1', imp: [{ id: '1', banner: { w: 300, h: 250 } }] }),
    null,
  );
  assert.equal(detectStandaloneNative({ id: 'r1', seatbid: [] }), null);
  assert.equal(detectStandaloneNative({ nbr: 2 }), null);
  assert.equal(detectStandaloneNative({ openrtb: { ver: '3.0', request: { item: [] } } }), null);
  assert.equal(detectStandaloneNative({ item: [{ id: '1' }] }), null);
  assert.equal(
    detectStandaloneNative({ version: 'https://jsonfeed.org/version/1.1', items: [] }),
    null,
  );
  assert.equal(detectStandaloneNative({ assets: ['not-an-asset-object'] }), null);
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 3. Browser UI module (public/modules/enums/index.js + styles.css)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('enums UI module enforces zero-network policy and type-scale CSS discipline', () => {
  const rawJs = fs.readFileSync(path.join(ROOT, 'public/modules/enums/index.js'), 'utf8');
  const jsCode = rawJs.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
  assert.doesNotMatch(jsCode, /\bfetch\s*\(/);
  assert.doesNotMatch(jsCode, /\bXMLHttpRequest\b/);
  assert.doesNotMatch(jsCode, /\bnew\s+Image\s*\(/);
  assert.doesNotMatch(jsCode, /\bsendBeacon\s*\(/);

  const css = fs
    .readFileSync(path.join(ROOT, 'public/modules/enums/styles.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /font-size:\s*[0-9.]+px/);
});

test('OrtbtoolsEnums renders localized empty states, groups, unknown warning, and live filtering', () => {
  const dom = new JSDOM(
    '<!DOCTYPE html><html lang="en"><body><div id="root"></div></body></html>',
    {
      url: 'https://ortbtools.test/inspector',
    },
  );
  const E = loadEnumsModule(dom);
  const root = dom.window.document.getElementById('root');

  // Empty state in uk
  E.resetState();
  E.render(root, { total: 0, groups: [] }, 'uk');
  assert.match(root.textContent, /Числових enum-полів не знайдено/);

  // Real decoded payload with known + unknown codes
  const decoded = extractDecodedEnums(
    {
      at: 1,
      imp: [{ id: '1', banner: { pos: 1, battr: [1, 501] } }],
      device: { devicetype: 4 },
    },
    { nbr: 3 },
    'en',
  );

  E.render(root, decoded, 'en');
  assert.equal(root.querySelectorAll('.enums-group').length, 4);
  assert.match(root.querySelector('[data-enums-count]').textContent, /6 decoded/);
  assert.ok(root.querySelector('.enums-side-pill--req'));
  assert.ok(root.querySelector('.enums-side-pill--res'));
  assert.ok(root.querySelector('.enums-meaning-badge--unknown'));
  assert.ok(root.querySelector('.enums-row--unknown'));

  // Live filter keeps the input element intact and filters rows
  const input = root.querySelector('.enums-filter-input');
  assert.equal(input.getAttribute('placeholder'), 'Filter field path or meaning…');

  input.value = 'Spider';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(root.querySelector('.enums-filter-input'), input);
  assert.equal(root.querySelectorAll('.enums-row').length, 1);
  assert.equal(root.querySelector('[data-path="nbr"]').dataset.side, 'response');
  assert.match(root.querySelector('[data-enums-count]').textContent, /1 of 6 decoded/);

  // Non-matching filter shows localized no-match message
  input.value = 'zzznomatch';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(root.querySelectorAll('.enums-row').length, 0);
  assert.match(root.querySelector('[data-enums-groups]').textContent, /zzznomatch/);

  // Reset clears filter state for next render
  E.resetState();
  E.render(root, decoded, 'ru');
  assert.equal(root.querySelector('.enums-filter-input').value, '');
  assert.equal(root.querySelectorAll('.enums-group').length, 4);
  assert.equal(
    root.querySelector('.enums-filter-input').getAttribute('placeholder'),
    'Фильтр по пути или значению…',
  );

  // XSS escaping test
  E.render(
    root,
    {
      total: 1,
      groups: [
        {
          id: 'auction',
          title: '<img src=x onerror=alert(1)>',
          items: [
            {
              side: 'request',
              path: '<script>alert(1)</script>',
              field: 'at',
              raw: 1,
              decoded: [{ code: 1, label: '<b>Safe</b>' }],
            },
          ],
        },
      ],
    },
    'en',
  );
  assert.equal(root.querySelectorAll('script, img').length, 0);
  assert.match(root.querySelector('.enums-path').textContent, /<script>alert\(1\)<\/script>/);

  dom.window.close();
});
