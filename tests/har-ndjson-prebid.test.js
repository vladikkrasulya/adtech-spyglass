'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { createBrowserEsmLoader } = require('./browser-esm-loader');

function installGlobalValues(values) {
  const originals = new Map();
  for (const [name, value] of Object.entries(values)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
  }
  return () => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  };
}

/** @returns {Promise<typeof import('../public/modules/har-import/parser.js')>} */
async function loadParser() {
  return import('../public/modules/har-import/parser.js');
}

function makeHarBundle() {
  const vastXml =
    '<VAST version="3.0"><Ad id="ad-1"><InLine><AdTitle>Тест Відео</AdTitle></InLine></Ad></VAST>';
  const vastB64 = Buffer.from(vastXml, 'utf8').toString('base64');

  const pbsReq = {
    id: 'pbs-req-1',
    site: { domain: 'publisher.example' },
    cur: ['USD'],
    imp: [
      {
        id: 'imp-banner-1',
        banner: { w: 300, h: 250 },
        ext: {
          prebid: {
            bidder: {
              appnexus: { placementId: 12345 },
              rubicon: { accountId: 999 },
            },
          },
        },
      },
      {
        id: 'imp-video-2',
        video: { w: 640, h: 480 },
        ext: {
          pubmatic: { publisherId: '42' },
          gpid: '/123/slot',
        },
      },
    ],
    ext: {
      prebid: {
        cache: { bids: {} },
        targeting: { pricegranularity: 'dense' },
        aliases: { myAppnexus: 'appnexus' },
        storedrequest: { id: 'stored-900' },
      },
    },
  };

  const pbsRes = {
    id: 'pbs-req-1',
    cur: 'USD',
    seatbid: [
      {
        seat: 'appnexus',
        bid: [
          {
            id: 'bid-1',
            impid: 'imp-banner-1',
            price: 2.45,
            dealid: 'DEAL-77',
            ext: {
              prebid: {
                type: 'banner',
                targeting: {
                  hb_pb: '2.45',
                  hb_bidder: 'appnexus',
                  hb_size: '300x250',
                },
              },
            },
          },
        ],
      },
    ],
    ext: {
      responsetimemillis: {
        rubicon: 185,
        appnexus: 92,
        pubmatic: 410,
      },
      errors: {
        pubmatic: [{ code: 2, message: 'Timed out after 400ms' }],
      },
      warnings: {
        rubicon: ['No bid returned for imp-banner-1'],
      },
    },
  };

  const noBidReq = {
    id: 'nobid-req-2',
    imp: [{ id: 'imp-nb-1', banner: { w: 728, h: 90 } }],
  };

  const getFeedRes = {
    ads: [{ id: 'pop-1', title: 'Pop Campaign' }],
  };

  return JSON.stringify({
    log: {
      version: '1.2',
      entries: [
        {
          time: 12,
          request: { method: 'GET', url: 'https://cdn.example/static/app.js' },
          response: {
            status: 200,
            content: { mimeType: 'application/javascript', text: 'console.log(1);' },
          },
        },
        {
          time: 8,
          request: { method: 'GET', url: 'https://cdn.example/images/logo.png' },
          response: {
            status: 200,
            content: { mimeType: 'image/png', encoding: 'base64', text: 'iVBORw0KGgo=' },
          },
        },
        {
          time: 194.6,
          request: {
            method: 'POST',
            url: 'https://pbs.example/openrtb2/auction',
            postData: { mimeType: 'application/json', text: JSON.stringify(pbsReq) },
          },
          response: {
            status: 200,
            content: { mimeType: 'application/json', text: JSON.stringify(pbsRes) },
          },
        },
        {
          time: 41.2,
          request: {
            method: 'POST',
            url: 'https://dsp.example/rtb/bid',
            postData: { mimeType: 'application/json', text: JSON.stringify(noBidReq) },
          },
          response: {
            status: 204,
            content: { size: 0, text: '' },
          },
        },
        {
          time: 67,
          request: {
            method: 'GET',
            url: 'https://vast.example/tag?sz=640x480',
          },
          response: {
            status: 200,
            content: { mimeType: 'application/xml', encoding: 'base64', text: vastB64 },
          },
        },
        {
          time: 33,
          request: {
            method: 'GET',
            url: 'https://ad.example/serve?auid=441&zoneid=88&bidfloor=0.25&pub=12',
          },
          response: {
            status: 200,
            content: { mimeType: 'application/json', text: JSON.stringify(getFeedRes) },
          },
        },
      ],
    },
  });
}

test('parseTrafficBundle: HAR 1.2 filters static assets and normalizes PBS, 204 no-bid, base64 VAST, and GET RTB', async () => {
  const { parseTrafficBundle } = await loadParser();
  const result = parseTrafficBundle(makeHarBundle());

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.format, 'har');
  assert.equal(result.totalScanned, 6);
  assert.equal(result.transactions.length, 4);

  const [pbsTx, noBidTx, vastTx, getTx] = result.transactions;

  // 1. Prebid Server POST /openrtb2/auction
  assert.equal(pbsTx.source, 'har');
  assert.equal(pbsTx.method, 'POST');
  assert.equal(pbsTx.host, 'pbs.example');
  assert.equal(pbsTx.pathname, '/openrtb2/auction');
  assert.equal(pbsTx.status, 200);
  assert.equal(pbsTx.latencyMs, 195);
  assert.equal(pbsTx.summary.reqId, 'pbs-req-1');
  assert.equal(pbsTx.summary.kind, 'prebid-pbs');
  assert.equal(pbsTx.summary.impCount, 2);
  assert.equal(pbsTx.summary.bidCount, 1);
  assert.equal(pbsTx.summary.topPrice, 2.45);
  assert.equal(pbsTx.summary.currency, 'USD');
  assert.ok(pbsTx.summary.bidders.includes('appnexus'));
  assert.ok(pbsTx.summary.bidders.includes('rubicon'));
  assert.ok(pbsTx.summary.bidders.includes('pubmatic'));

  // 2. 204 no-bid RTB call
  assert.equal(noBidTx.status, 204);
  assert.equal(noBidTx.summary.kind, 'no-bid');
  assert.equal(noBidTx.summary.reqId, 'nobid-req-2');
  assert.equal(noBidTx.summary.impCount, 1);
  assert.equal(noBidTx.summary.bidCount, 0);
  assert.equal(noBidTx.responseText, '');

  // 3. Base64-encoded VAST XML response with UTF-8 preservation
  assert.equal(vastTx.summary.kind, 'vast');
  assert.equal(vastTx.summary.bidCount, 1);
  assert.match(vastTx.responseText, /<VAST version="3\.0">/);
  assert.match(vastTx.responseText, /Тест Відео/);

  // 4. GET ad-request URL paired with JSON feed response
  assert.equal(getTx.method, 'GET');
  assert.equal(getTx.host, 'ad.example');
  assert.equal(getTx.pathname, '/serve');
  assert.match(getTx.requestText, /auid=441/);
  assert.equal(getTx.summary.kind, 'ortb-pair');
  assert.equal(getTx.summary.bidCount, 1);
});

test('parseTrafficBundle: caps HAR scanning at 500 entries and rejects empty input', async () => {
  const { parseTrafficBundle } = await loadParser();

  const emptyRes = parseTrafficBundle('   ');
  assert.equal(emptyRes.ok, false);

  const entries = Array.from({ length: 520 }, (_, idx) => ({
    time: 10,
    request: {
      method: 'POST',
      url: `https://dsp.example/bid/${idx}`,
      postData: {
        text: JSON.stringify({ id: `r-${idx}`, imp: [{ id: '1', banner: { w: 300, h: 250 } }] }),
      },
    },
    response: { status: 204, content: { text: '' } },
  }));
  const capped = parseTrafficBundle(JSON.stringify({ log: { version: '1.2', entries } }));
  assert.equal(capped.ok, true);
  if (!capped.ok) return;
  assert.equal(capped.totalScanned, 500);
  assert.equal(capped.transactions.length, 500);
});

test('parseTrafficBundle: NDJSON and timestamp-prefixed logs correlate out-of-order pairs by id and impid fallback', async () => {
  const { parseTrafficBundle } = await loadParser();

  const logStream = [
    '2026-12-01T10:00:00Z INFO startup {"service":"auction-router","port":8080}',
    '2026-12-01T10:00:01Z INFO req {"id":"tx-1","site":{"domain":"news.example"},"imp":[{"id":"imp-a","banner":{"w":300,"h":250}}]}',
    '2026-12-01T10:00:01Z INFO req {"id":"tx-2","site":{"domain":"video.example"},"imp":[{"id":"imp-b","video":{"w":640,"h":480}}]}',
    '2026-12-01T10:00:02Z INFO res {"id":"tx-2","cur":"EUR","seatbid":[{"seat":"dspB","bid":[{"id":"b2","impid":"imp-b","price":4.2}]}]}',
    '2026-12-01T10:00:02Z INFO res {"id":"tx-1","cur":"USD","seatbid":[{"seat":"dspA","bid":[{"id":"b1","impid":"imp-a","price":1.15}]}]}',
    '{"id":"tx-impid-only","imp":[{"id":"imp-fallback-99","banner":{"w":320,"h":50}}]}',
    '{"cur":"USD","seatbid":[{"seat":"dspFallback","bid":[{"id":"bf","impid":"imp-fallback-99","price":0.8}]}]}',
    '2026-12-01T10:00:04Z INFO req {"id":"tx-lonely-req","imp":[{"id":"imp-lonely","banner":{"w":300,"h":250}}]}',
    '2026-12-01T10:00:05Z INFO vast <VAST version="4.0"><Ad id="v1"><Wrapper></Wrapper></Ad></VAST>',
  ].join('\n');

  const res = parseTrafficBundle(logStream);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.format, 'ndjson');
  assert.equal(res.transactions.length, 5);

  const [tx1, tx2, txFallback, txLonely, txVast] = res.transactions;

  assert.equal(tx1.source, 'ndjson');
  assert.equal(tx1.summary.reqId, 'tx-1');
  assert.equal(tx1.summary.kind, 'ortb-pair');
  assert.equal(tx1.summary.topPrice, 1.15);
  assert.equal(tx1.summary.currency, 'USD');

  assert.equal(tx2.summary.reqId, 'tx-2');
  assert.equal(tx2.summary.kind, 'ortb-pair');
  assert.equal(tx2.summary.topPrice, 4.2);
  assert.equal(tx2.summary.currency, 'EUR');

  assert.equal(txFallback.summary.reqId, 'tx-impid-only');
  assert.equal(txFallback.summary.kind, 'ortb-pair');
  assert.ok(txFallback.summary.bidders.includes('dspFallback'));

  assert.equal(txLonely.summary.reqId, 'tx-lonely-req');
  assert.equal(txLonely.summary.kind, 'request-only');
  assert.equal(txLonely.responseText, '');

  assert.equal(txVast.summary.kind, 'vast');
  assert.match(txVast.responseText, /<VAST version="4\.0">/);
});

test('inspectPrebidExt: extracts bidders, sorted latencies, errors, warnings, targeting, and config flags', async () => {
  const { inspectPrebidExt } = await loadParser();

  const req = {
    id: 'pbs-1',
    imp: [
      {
        id: 'slot-top',
        ext: {
          prebid: { bidder: { appnexus: { placementId: 10 }, ix: { siteId: '20' } } },
          rubicon: { accountId: 30 },
          gpid: '/site/top',
          tid: 'tid-1',
          data: { pbadslot: '/site/top' },
          ae: 1,
          skadn: { version: '2.0' },
        },
      },
    ],
    ext: {
      prebid: {
        cache: { bids: {} },
        targeting: { includewinners: true },
        aliases: { appnexusAlias: 'appnexus' },
        storedrequest: { id: 'sr-42' },
      },
    },
  };

  const res = {
    id: 'pbs-1',
    seatbid: [
      {
        seat: 'appnexus',
        bid: [
          {
            id: 'win-1',
            impid: 'slot-top',
            price: 3.75,
            dealid: 'VIP-1',
            ext: {
              prebid: {
                type: 'banner',
                targeting: {
                  hb_pb: '3.75',
                  hb_bidder: 'appnexus',
                  hb_deal: 'VIP-1',
                },
              },
            },
          },
        ],
      },
    ],
    ext: {
      responsetimemillis: { appnexus: 120, ix: 340, rubicon: 55 },
      errors: { rubicon: [{ code: 1, message: 'Timeout' }] },
      warnings: { ix: ['Truncated deal list'] },
    },
  };

  const diag = inspectPrebidExt(req, res);
  assert.equal(diag.detected, true);
  assert.deepEqual(diag.bidders, [{ impId: 'slot-top', bidders: ['appnexus', 'ix', 'rubicon'] }]);
  assert.deepEqual(diag.latencies, [
    { bidder: 'ix', ms: 340 },
    { bidder: 'appnexus', ms: 120 },
    { bidder: 'rubicon', ms: 55 },
  ]);
  assert.deepEqual(diag.errors, [{ bidder: 'rubicon', messages: ['[1] Timeout'] }]);
  assert.deepEqual(diag.warnings, [{ bidder: 'ix', messages: ['Truncated deal list'] }]);
  assert.deepEqual(diag.winningTargeting, [
    {
      bidId: 'win-1',
      impId: 'slot-top',
      seat: 'appnexus',
      price: 3.75,
      dealId: 'VIP-1',
      mediaType: 'banner',
      targeting: {
        hb_pb: '3.75',
        hb_bidder: 'appnexus',
        hb_deal: 'VIP-1',
      },
    },
  ]);
  assert.deepEqual(diag.config, {
    hasCache: true,
    hasTargeting: true,
    aliases: { appnexusAlias: 'appnexus' },
    storedRequestId: 'sr-42',
  });

  // Plain OpenRTB with only gpid/tid must not be flagged as Prebid
  const plain = inspectPrebidExt(
    { id: 'plain-1', imp: [{ id: 'i1', ext: { gpid: '/123', tid: 't1' } }] },
    { id: 'plain-1', seatbid: [{ seat: 'dsp', bid: [{ id: 'b1', impid: 'i1', price: 1 }] }] },
  );
  assert.equal(plain.detected, false);
});

async function setupJsdomModule(lang = 'en') {
  const dom = new JSDOM(
    `<!DOCTYPE html><html lang="${lang}"><head></head><body>
      <div class="payload-switch" role="tablist">
        <button type="button" class="payload-switch-btn is-active" data-payload="req" aria-selected="true">Request</button>
        <button type="button" class="payload-switch-btn" data-payload="res" aria-selected="false">Response</button>
      </div>
      <div class="input-card is-shown" id="cardReq"><textarea id="bidReq"></textarea></div>
      <div class="input-card" id="cardRes"><textarea id="bidRes"></textarea></div>
      <div id="prebidDiagRoot"></div>
      <div id="modalRoot"></div>
      <div id="toastContainer"></div>
    </body></html>`,
    { runScripts: 'outside-only', url: `https://ortbtools.test/${lang}/inspector` },
  );

  const w = dom.window;
  let analyzedCalls = 0;
  w.runAnalysis = () => {
    analyzedCalls += 1;
  };
  w.tLocale = () => lang;

  // Wire payload switch tab click behavior matching ortbtools.app.js
  w.document.querySelectorAll('.payload-switch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const side = btn.getAttribute('data-payload');
      w.document.querySelectorAll('.payload-switch-btn').forEach((b) => {
        const active = b.getAttribute('data-payload') === side;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      w.document.getElementById('cardReq').classList.toggle('is-shown', side === 'req');
      w.document.getElementById('cardRes').classList.toggle('is-shown', side === 'res');
    });
  });

  const restoreGlobals = installGlobalValues({
    window: w,
    document: w.document,
    Event: w.Event,
    CustomEvent: w.CustomEvent,
    FileReader: w.FileReader,
    AbortController: w.AbortController,
  });

  const loader = createBrowserEsmLoader({ realmSalt: `har_${lang}_${Date.now()}` });
  const mod = await loader.import('/modules/har-import/index.js');

  return {
    w,
    mod,
    getAnalyzedCalls: () => analyzedCalls,
    cleanup() {
      restoreGlobals();
      w.close();
    },
  };
}

test('jsdom: openModal parses pasted HAR, filters rows, loads pair into #bidReq/#bidRes, switches tabs, and triggers runAnalysis', async () => {
  const ctx = await setupJsdomModule('en');
  try {
    const { w, mod, getAnalyzedCalls } = ctx;
    assert.ok(w.OrtbtoolsHarImport);
    assert.equal(typeof w.OrtbtoolsHarImport.openModal, 'function');
    assert.equal(typeof w.OrtbtoolsHarImport.renderPrebidPanel, 'function');

    /** @type {any} */
    let selectedTx = null;
    mod.openModal({
      onSelect: (tx) => {
        selectedTx = tx;
      },
    });

    const modalRoot = w.document.getElementById('modalRoot');
    assert.ok(modalRoot.querySelector('.har-modal-card'));
    assert.match(
      modalRoot.textContent || '',
      /only the transaction you load is sent to \/api\/analyze/i,
    );

    const textarea = modalRoot.querySelector('#harPasteInput');
    textarea.value = makeHarBundle();
    modalRoot.querySelector('[data-har-action="parse"]').click();

    const rowsBeforeFilter = modalRoot.querySelectorAll('tbody tr.har-tx-row');
    assert.equal(rowsBeforeFilter.length, 4);

    // Filter by kind chip "vast" -> 1 row (VAST response-only)
    const vastChip = modalRoot.querySelector('[data-har-kind="vast"]');
    assert.ok(vastChip);
    vastChip.click();
    const vastRows = modalRoot.querySelectorAll('tbody tr.har-tx-row');
    assert.equal(vastRows.length, 1);

    // Load the VAST row (empty requestText -> switches payload tab to Response)
    vastRows[0].querySelector('[data-har-action="load"]').click();

    assert.equal(modalRoot.innerHTML, '');
    assert.equal(w.document.getElementById('bidReq').value, '');
    assert.match(w.document.getElementById('bidRes').value, /<VAST version="3\.0">/);
    assert.equal(
      w.document
        .querySelector('.payload-switch-btn[data-payload="res"]')
        .classList.contains('is-active'),
      true,
    );
    assert.equal(getAnalyzedCalls(), 1);
    assert.ok(selectedTx);
    assert.equal(selectedTx.summary.kind, 'vast');

    // Re-open, paste NDJSON, load a request+response pair -> switches tab back to Request, Escape closes
    mod.openModal();
    const paste2 = modalRoot.querySelector('#harPasteInput');
    paste2.value =
      '{"id":"pair-1","imp":[{"id":"i1","banner":{"w":300,"h":250}}]}\n' +
      '{"id":"pair-1","seatbid":[{"seat":"appnexus","bid":[{"id":"b1","impid":"i1","price":1.5}]}]}';
    modalRoot.querySelector('[data-har-action="parse"]').click();

    const row = modalRoot.querySelector('tbody tr.har-tx-row');
    row.click(); // clicking row loads transaction too

    assert.match(w.document.getElementById('bidReq').value, /"pair-1"/);
    assert.match(w.document.getElementById('bidRes').value, /"appnexus"/);
    assert.equal(
      w.document
        .querySelector('.payload-switch-btn[data-payload="req"]')
        .classList.contains('is-active'),
      true,
    );
    assert.equal(getAnalyzedCalls(), 2);

    // Test Escape closes modal
    mod.openModal();
    assert.ok(modalRoot.querySelector('.har-modal-card'));
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(modalRoot.innerHTML, '');
  } finally {
    ctx.cleanup();
  }
});

test('jsdom: renderPrebidPanel localizes across en/uk/ru and escapes HTML in bidder diagnostics', async () => {
  const ctx = await setupJsdomModule('uk');
  try {
    const { w, mod } = ctx;
    const container = w.document.getElementById('prebidDiagRoot');

    const req = {
      id: 'req-xss',
      imp: [
        {
          id: 'imp<1>',
          ext: { prebid: { bidder: { appnexus: { placementId: 1 } } } },
        },
      ],
      ext: {
        prebid: {
          cache: { bids: {} },
          targeting: { pricegranularity: 'low' },
          aliases: { '<img src=x onerror=alert(1)>': 'appnexus' },
          storedrequest: { id: 'sr-1' },
        },
      },
    };
    const res = {
      id: 'req-xss',
      seatbid: [
        {
          seat: 'appnexus',
          bid: [
            {
              id: 'b1',
              impid: 'imp<1>',
              price: 1.9,
              ext: {
                prebid: {
                  type: 'banner',
                  targeting: { hb_pb: '1.90', hb_bidder: 'appnexus' },
                },
              },
            },
          ],
        },
      ],
      ext: {
        responsetimemillis: { appnexus: 145, rubicon: 510 },
        errors: { rubicon: ['Timeout <script>alert(1)</script>'] },
      },
    };

    // Ukrainian
    mod.renderPrebidPanel(container, req, res, 'uk');
    assert.match(container.textContent || '', /Діагностика Prebid Server/);
    assert.match(container.textContent || '', /Затримки бідерів/);
    assert.match(container.textContent || '', /hb_pb/);
    assert.equal(container.querySelectorAll('script, img').length, 0);

    // Russian
    mod.renderPrebidPanel(container, req, res, 'ru');
    assert.match(container.textContent || '', /Диагностика Prebid Server/);
    assert.match(container.textContent || '', /Задержки биддеров/);

    // English empty state
    mod.renderPrebidPanel(container, { id: 'plain', imp: [{ id: '1' }] }, null, 'en');
    assert.ok(container.querySelector('.prebid-panel--empty'));
    assert.match(container.textContent || '', /No Prebid\.js or Prebid Server/);
  } finally {
    ctx.cleanup();
  }
});
