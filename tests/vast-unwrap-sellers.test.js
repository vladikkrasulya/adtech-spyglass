'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');

const { Router } = require('../lib/router');
const { fetchSafeText } = require('../lib/safe-text-fetch');
const { createVastUnwrapModule } = require('../modules/vast-unwrap/handler');
const {
  createSellersVerifyModule,
  normalizeAsiDomain,
} = require('../modules/sellers-verify/handler');
const { createBrowserEsmLoader } = require('./browser-esm-loader');

async function startHttpFixture(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

async function startRouterFixture(t, mod) {
  const router = new Router();
  router.register(mod);
  return startHttpFixture(t, (req, res) => {
    router.dispatch(req, res, new URL(req.url, 'http://localhost')).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500);
        res.end();
      }
    });
  });
}

test('safe-text-fetch blocks disallowed schemes, ports, private IPs, and IP-echo hosts', async () => {
  await assert.rejects(() => fetchSafeText('not-a-url'), { code: 'url_invalid' });
  await assert.rejects(() => fetchSafeText('file:///etc/passwd'), { code: 'scheme_blocked' });
  await assert.rejects(() => fetchSafeText('ftp://cdn.example.test/a.xml'), {
    code: 'scheme_blocked',
  });
  await assert.rejects(
    () => fetchSafeText('http://cdn.example.test/sellers.json', { httpsOnly: true }),
    {
      code: 'scheme_blocked',
    },
  );
  await assert.rejects(() => fetchSafeText('http://cdn.example.test:8080/vast.xml'), {
    code: 'port_blocked',
  });
  await assert.rejects(() => fetchSafeText('https://cdn.example.test:8443/sellers.json'), {
    code: 'port_blocked',
  });

  for (const privateUrl of [
    'http://127.0.0.1/vast.xml',
    'http://10.0.0.1/vast.xml',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.168.1.50/vast.xml',
    'http://[::1]/vast.xml',
    'http://[fe80::1]/vast.xml',
  ]) {
    await assert.rejects(() => fetchSafeText(privateUrl), { code: 'host_blocked' });
  }

  for (const echoUrl of [
    'https://httpbin.org/get',
    'https://api.ipify.org/?format=json',
    'https://postman-echo.com/get',
    'https://ifconfig.me/ip',
    'https://webhook.site/abc',
    'https://requestbin.com/r/abc',
    'https://sub.pipedream.net/hook',
  ]) {
    await assert.rejects(() => fetchSafeText(echoUrl), { code: 'host_blocked' });
  }
});

test('safe-text-fetch uses DNS-pinned connect, validates redirects, and enforces byte/timeout caps', async (t) => {
  const seenRequests = [];
  const srv = await startHttpFixture(t, (req, res) => {
    seenRequests.push({ host: req.headers.host, url: req.url });
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end('<VAST version="4.0"/>');
      return;
    }
    if (req.url === '/redir-relative') {
      res.writeHead(302, { Location: '/ok' });
      res.end();
      return;
    }
    if (req.url === '/redir-ssrf') {
      res.writeHead(302, { Location: 'http://127.0.0.1/secret' });
      res.end();
      return;
    }
    if (req.url === '/redir-echo') {
      res.writeHead(302, { Location: 'https://httpbin.org/ip' });
      res.end();
      return;
    }
    if (req.url === '/redir-port') {
      res.writeHead(302, { Location: 'http://cdn.example.test:22/' });
      res.end();
      return;
    }
    if (req.url === '/big') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('x'.repeat(2048));
      return;
    }
    if (req.url === '/slow') {
      // Leave socket open until client times out
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const pinnedOpts = [];
  const resolveFn = async (hostname) => {
    if (hostname === '127.0.0.1') {
      throw Object.assign(new Error('Host is a private address'), { code: 'host_blocked' });
    }
    return { address: '93.184.216.34', family: 4 };
  };
  const requestFn = (_isHttps, opts, cb) => {
    pinnedOpts.push({ host: opts.host, family: opts.family, servername: opts.servername });
    return http.request({ ...opts, host: '127.0.0.1', port: srv.port }, cb);
  };

  const ok = await fetchSafeText('http://cdn.example.test/redir-relative', {
    resolveFn,
    requestFn,
    maxRedirects: 2,
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.finalUrl, 'http://cdn.example.test/ok');
  assert.equal(ok.redirects, 1);
  assert.equal(ok.text, '<VAST version="4.0"/>');
  assert.equal(pinnedOpts[0].host, '93.184.216.34');
  assert.equal(pinnedOpts[0].family, 4);
  assert.equal(seenRequests[0].host, 'cdn.example.test');

  // Redirect hop SSRF checks
  await assert.rejects(
    () => fetchSafeText('http://cdn.example.test/redir-ssrf', { resolveFn, requestFn }),
    { code: 'host_blocked' },
  );
  await assert.rejects(
    () => fetchSafeText('http://cdn.example.test/redir-echo', { resolveFn, requestFn }),
    { code: 'host_blocked' },
  );
  await assert.rejects(
    () => fetchSafeText('http://cdn.example.test/redir-port', { resolveFn, requestFn }),
    { code: 'port_blocked' },
  );
  await assert.rejects(
    () =>
      fetchSafeText('http://cdn.example.test/redir-relative', {
        resolveFn,
        requestFn,
        maxRedirects: 0,
      }),
    { code: 'redirect_blocked' },
  );

  // Hard byte cap
  await assert.rejects(
    () => fetchSafeText('http://cdn.example.test/big', { resolveFn, requestFn, maxBytes: 512 }),
    { code: 'too_large' },
  );

  // Hard timeout
  await assert.rejects(
    () => fetchSafeText('http://cdn.example.test/slow', { resolveFn, requestFn, timeoutMs: 80 }),
    { code: 'timeout' },
  );
});

const WRAPPER_1 =
  '<VAST version="3.0">' +
  '<Ad id="w1"><Wrapper>' +
  '<AdSystem>WrapperOne</AdSystem>' +
  '<VASTAdTagURI><![CDATA[https://hop2.example.test/vast?a=1&b=2]]></VASTAdTagURI>' +
  '<Error>https://err.example.test/w1</Error>' +
  '<Impression>https://imp.example.test/w1</Impression>' +
  '<Creatives><Creative><Linear><TrackingEvents>' +
  '<Tracking event="start">https://trk.example.test/w1-start</Tracking>' +
  '</TrackingEvents></Linear></Creative></Creatives>' +
  '</Wrapper></Ad></VAST>';

const WRAPPER_2 =
  '<VAST version="4.1">' +
  '<Ad id="w2"><Wrapper>' +
  '<AdSystem>WrapperTwo</AdSystem>' +
  '<VASTAdTagURI>https://hop3.example.test/vast?x=1&amp;y=2</VASTAdTagURI>' +
  '<Impression>https://imp.example.test/w2a</Impression>' +
  '<Impression>https://imp.example.test/w2b</Impression>' +
  '<Creatives><Creative><Linear><TrackingEvents>' +
  '<Tracking event="complete">https://trk.example.test/w2-done</Tracking>' +
  '</TrackingEvents></Linear></Creative></Creatives>' +
  '</Wrapper></Ad></VAST>';

const INLINE_3 =
  '<VAST version="4.2">' +
  '<Ad id="in1"><InLine>' +
  '<AdSystem>OriginDSP</AdSystem>' +
  '<AdTitle>Final Ad</AdTitle>' +
  '<Error>https://err.example.test/in1</Error>' +
  '<Impression>https://imp.example.test/in1</Impression>' +
  '<Creatives><Creative><Linear><Duration>00:00:15</Duration>' +
  '<TrackingEvents>' +
  '<Tracking event="start">https://trk.example.test/in-start</Tracking>' +
  '<Tracking event="complete">https://trk.example.test/in-complete</Tracking>' +
  '</TrackingEvents>' +
  '<MediaFiles>' +
  '<MediaFile delivery="progressive" type="video/mp4" width="1280" height="720" bitrate="2500">https://cdn.example.test/ad.mp4</MediaFile>' +
  '</MediaFiles>' +
  '</Linear></Creative></Creatives>' +
  '</InLine></Ad></VAST>';

test('vast-unwrap enforces 401 auth gate and 429 rate limit', async (t) => {
  let authed = false;
  let allowed = true;
  const srv = await startRouterFixture(
    t,
    createVastUnwrapModule({
      auth: { getCurrentUser: () => (authed ? { id: 7 } : null) },
      assetLimiter: () => allowed,
      fetchText: async () => {
        throw new Error('should not fetch');
      },
    }),
  );

  const r401 = await fetch(`${srv.baseUrl}/api/vast/unwrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ xml: WRAPPER_1 }),
  });
  assert.equal(r401.status, 401);

  authed = true;
  allowed = false;
  const r429 = await fetch(`${srv.baseUrl}/api/vast/unwrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ xml: WRAPPER_1 }),
  });
  assert.equal(r429.status, 429);
});

test('vast-unwrap resolves 3-hop Wrapper -> Wrapper -> InLine, detects cycles, and enforces maxDepth', async (t) => {
  const fetchedUrls = [];
  const srv = await startRouterFixture(
    t,
    createVastUnwrapModule({
      auth: { getCurrentUser: () => ({ id: 42 }) },
      assetLimiter: () => true,
      fetchText: async (url) => {
        fetchedUrls.push(url);
        if (url === 'https://hop2.example.test/vast?a=1&b=2') {
          return {
            status: 200,
            finalUrl: url,
            contentType: 'application/xml',
            text: WRAPPER_2,
            bytes: WRAPPER_2.length,
            redirects: 0,
          };
        }
        if (url === 'https://hop3.example.test/vast?x=1&y=2') {
          return {
            status: 200,
            finalUrl: url,
            contentType: 'application/xml',
            text: INLINE_3,
            bytes: INLINE_3.length,
            redirects: 0,
          };
        }
        if (url === 'https://cycle-a.example.test/vast') {
          return {
            status: 200,
            finalUrl: url,
            contentType: 'application/xml',
            text: '<VAST version="3.0"><Ad><Wrapper><AdSystem>CycleA</AdSystem><VASTAdTagURI>https://cycle-b.example.test/vast</VASTAdTagURI></Wrapper></Ad></VAST>',
            bytes: 120,
            redirects: 0,
          };
        }
        if (url === 'https://cycle-b.example.test/vast') {
          return {
            status: 200,
            finalUrl: url,
            contentType: 'application/xml',
            text: '<VAST version="3.0"><Ad><Wrapper><AdSystem>CycleB</AdSystem><VASTAdTagURI>https://cycle-a.example.test/vast</VASTAdTagURI></Wrapper></Ad></VAST>',
            bytes: 120,
            redirects: 0,
          };
        }
        throw Object.assign(new Error('Not found'), { code: 'upstream_status', httpStatus: 404 });
      },
    }),
  );

  // 3-hop chain
  const res = await fetch(`${srv.baseUrl}/api/vast/unwrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ xml: WRAPPER_1, locale: 'en' }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.reachedInline, true);
  assert.equal(body.totalHops, 3);
  assert.equal(body.totalImpressions, 4);
  assert.equal(body.totalErrorUrls, 2);
  assert.equal(body.totalTrackingEvents, 4);
  assert.equal(body.hops[0].kind, 'wrapper');
  assert.equal(body.hops[0].adSystem, 'WrapperOne');
  assert.equal(body.hops[1].kind, 'wrapper');
  assert.equal(body.hops[1].url, 'https://hop2.example.test/vast?a=1&b=2');
  assert.equal(body.hops[2].kind, 'inline');
  assert.equal(body.hops[2].mediaFilesCount, 1);
  assert.deepEqual(body.terminalMediaFiles, [
    {
      url: 'https://cdn.example.test/ad.mp4',
      type: 'video/mp4',
      delivery: 'progressive',
      width: 1280,
      height: 720,
      bitrate: 2500,
    },
  ]);

  // maxDepth: 1 stops after 1 wrapper fetch
  const cappedRes = await fetch(`${srv.baseUrl}/api/vast/unwrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ xml: WRAPPER_1, maxDepth: 1 }),
  });
  const capped = await cappedRes.json();
  assert.equal(capped.reachedInline, false);
  assert.equal(capped.totalHops, 2);

  // Cycle detection A -> B -> A
  const cycleRes = await fetch(`${srv.baseUrl}/api/vast/unwrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://cycle-a.example.test/vast' }),
  });
  const cycle = await cycleRes.json();
  assert.equal(cycle.reachedInline, false);
  assert.equal(cycle.hops.at(-1).kind, 'error');
  assert.equal(cycle.hops.at(-1).error.code, 'cycle_detected');
  assert.ok(fetchedUrls.includes('https://cycle-b.example.test/vast'));
});

test('sellers-verify enforces 401 auth gate, 429 rate limit, domain validation, and LRU caching', async (t) => {
  assert.equal(normalizeAsiDomain('Example.COM.'), 'example.com');
  assert.equal(normalizeAsiDomain('https://example.com/sellers.json'), null);
  assert.equal(normalizeAsiDomain('example.com:443'), null);
  assert.equal(normalizeAsiDomain('127.0.0.1'), null);
  assert.equal(normalizeAsiDomain('[::1]'), null);
  assert.equal(normalizeAsiDomain('httpbin.org'), null);

  let authed = false;
  let allowed = true;
  const fetched = [];
  const srv = await startRouterFixture(
    t,
    createSellersVerifyModule({
      auth: { getCurrentUser: () => (authed ? { id: 9 } : null) },
      assetLimiter: () => allowed,
      fetchText: async (url) => {
        fetched.push(url);
        if (url === 'https://intermediary.example.test/sellers.json') {
          return {
            status: 200,
            finalUrl: url,
            contentType: 'application/json',
            text: JSON.stringify({
              sellers: [
                {
                  seller_id: 'pub-wrong',
                  seller_type: 'PUBLISHER',
                  name: 'WronglyMarkedPub',
                  domain: 'wrong.example',
                },
                {
                  seller_id: 'int-ok',
                  seller_type: 'INTERMEDIARY',
                  name: 'MidExchange',
                  domain: 'mid.example',
                  is_passthrough: 1,
                },
              ],
            }),
            bytes: 100,
            redirects: 0,
          };
        }
        if (url === 'https://pub.example.test/sellers.json') {
          return {
            status: 200,
            finalUrl: url,
            contentType: 'application/json',
            text: JSON.stringify({
              sellers: [
                {
                  seller_id: 'pub-1',
                  seller_type: 'PUBLISHER',
                  name: 'News Corp',
                  domain: 'news.example',
                },
                {
                  seller_id: 'secret-1',
                  seller_type: 'BOTH',
                  is_confidential: 1,
                  name: 'Hidden Name',
                  domain: 'hidden.example',
                },
              ],
            }),
            bytes: 100,
            redirects: 0,
          };
        }
        if (url === 'https://badjson.example.test/sellers.json') {
          return {
            status: 200,
            finalUrl: url,
            contentType: 'application/json',
            text: '{not-valid-json',
            bytes: 16,
            redirects: 0,
          };
        }
        throw Object.assign(new Error('not found'), { code: 'upstream_status', httpStatus: 404 });
      },
    }),
  );

  const r401 = await fetch(`${srv.baseUrl}/api/inspection/verify-sellers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nodes: [{ asi: 'pub.example.test', sid: 'pub-1', hp: 1 }] }),
  });
  assert.equal(r401.status, 401);

  authed = true;
  allowed = false;
  const r429 = await fetch(`${srv.baseUrl}/api/inspection/verify-sellers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nodes: [{ asi: 'pub.example.test', sid: 'pub-1', hp: 1 }] }),
  });
  assert.equal(r429.status, 429);

  allowed = true;
  const r1 = await fetch(`${srv.baseUrl}/api/inspection/verify-sellers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nodes: [
        { asi: 'intermediary.example.test', sid: 'pub-wrong', hp: 1 }, // intermediate PUBLISHER -> type_warning
        { asi: 'intermediary.example.test', sid: 'int-ok', hp: 0 }, // hp=0 -> type_warning
        { asi: 'pub.example.test', sid: 'secret-1', hp: 1 }, // confidential
        { asi: 'pub.example.test', sid: 'missing-id', hp: 1 }, // sid_not_found
        { asi: 'badjson.example.test', sid: 'x', hp: 1 }, // invalid_json
        { asi: 'down.example.test', sid: 'x', hp: 1 }, // unreachable (root + www 404)
        { asi: 'pub.example.test', sid: 'pub-1', hp: 1 }, // terminal verified PUBLISHER
      ],
    }),
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('cache-control'), 'no-store');
  const d1 = await r1.json();
  assert.equal(d1.ok, true);
  assert.equal(d1.results[0].status, 'type_warning');
  assert.ok(d1.results[0].notes.includes('intermediate_publisher_only'));
  assert.equal(d1.results[1].status, 'type_warning');
  assert.ok(d1.results[1].notes.includes('hp_zero_no_payment'));
  assert.equal(d1.results[1].isPassthrough, true);
  assert.equal(d1.results[2].status, 'confidential');
  assert.equal(d1.results[2].isConfidential, true);
  assert.equal(d1.results[2].name, null);
  assert.equal(d1.results[3].status, 'sid_not_found');
  assert.equal(d1.results[4].status, 'invalid_json');
  assert.equal(d1.results[5].status, 'unreachable');
  assert.equal(d1.results[6].status, 'verified');
  assert.equal(d1.results[6].sellerType, 'PUBLISHER');
  assert.equal(d1.results[6].name, 'News Corp');

  const fetchesAfterFirst = fetched.length;
  // Second request for pub.example.test should hit the 5-minute LRU cache
  const r2 = await fetch(`${srv.baseUrl}/api/inspection/verify-sellers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nodes: [{ asi: 'pub.example.test', sid: 'pub-1', hp: 1 }],
    }),
  });
  const d2 = await r2.json();
  assert.equal(d2.results[0].status, 'verified');
  assert.equal(d2.results[0].cached, true);
  assert.equal(fetched.length, fetchesAfterFirst);
});

test('vast-inspect UI renders unwrap button for Wrapper across en/uk/ru and handles 200 + 401', async (t) => {
  const modUrl = pathToFileURL(
    path.join(__dirname, '..', 'public', 'modules', 'inspector', 'vast-inspect.js'),
  ).href;
  const vastMod = await import(modUrl);
  const summaryWrapper = vastMod.summarizeVastXml(WRAPPER_1);
  const summaryInline = vastMod.summarizeVastXml(INLINE_3);

  const expectedLabels = {
    en: { btn: 'Unwrap VAST chain', signIn: 'Sign in required' },
    uk: { btn: 'Розгорнути ланцюжок VAST', signIn: 'Потрібен вхід' },
    ru: { btn: 'Развернуть цепочку VAST', signIn: 'Требуется вход' },
  };

  for (const locale of ['en', 'uk', 'ru']) {
    const htmlWrapper = vastMod.renderVastSummaryHtml(summaryWrapper, locale);
    const htmlInline = vastMod.renderVastSummaryHtml(summaryInline, locale);
    assert.ok(htmlWrapper.includes('data-action="unwrap-vast-chain"'));
    assert.ok(htmlWrapper.includes(expectedLabels[locale].btn));
    assert.ok(!htmlInline.includes('data-action="unwrap-vast-chain"'));

    const dom = new JSDOM(`<div id="wrap">${htmlWrapper}</div>`, {
      url: 'https://ortbtools.test/',
    });
    t.after(() => dom.window.close());

    let mode = '401';
    dom.window.fetch = async (url, init) => {
      assert.equal(url, '/api/vast/unwrap');
      assert.equal(JSON.parse(init.body).xml, WRAPPER_1);
      if (mode === '401') return { status: 401, ok: false, json: async () => ({}) };
      return {
        status: 200,
        ok: true,
        json: async () => ({
          ok: true,
          reachedInline: true,
          totalHops: 2,
          totalImpressions: 2,
          totalErrorUrls: 1,
          totalTrackingEvents: 3,
          hops: [
            {
              hop: 1,
              url: null,
              kind: 'wrapper',
              vastVersion: '3.0',
              adSystem: 'WrapperOne',
              latencyMs: 0,
              impressions: 1,
              errors: 1,
              trackingEvents: 1,
            },
            {
              hop: 2,
              url: 'https://hop2.example.test/vast',
              kind: 'inline',
              vastVersion: '4.2',
              adSystem: 'OriginDSP',
              latencyMs: 42,
              impressions: 1,
              errors: 0,
              trackingEvents: 2,
            },
          ],
          terminalMediaFiles: [
            {
              url: 'https://cdn.example.test/ad.mp4',
              type: 'video/mp4',
              delivery: 'progressive',
              width: 1280,
              height: 720,
              bitrate: 2500,
            },
          ],
        }),
      };
    };

    const wrap = dom.window.document.getElementById('wrap');
    vastMod.bindVastUnwrap(wrap, () => WRAPPER_1, locale);
    const btn = wrap.querySelector('[data-action="unwrap-vast-chain"]');
    btn.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(
      wrap.querySelector('.vast-unwrap-result').textContent.includes(expectedLabels[locale].signIn),
    );

    mode = '200';
    btn.click();
    await new Promise((r) => setTimeout(r, 15));
    const text = wrap.querySelector('.vast-unwrap-result').textContent;
    assert.ok(text.includes('OriginDSP'));
    assert.ok(text.includes('1280×720'));
    assert.ok(text.includes('video/mp4'));
  }
});

test('inspection UI renders Verify sellers.json button and badges across en/uk/ru', async (t) => {
  const expected = {
    en: { btn: 'Verify sellers.json', verified: '✓ Verified', signIn: 'Sign in required' },
    uk: { btn: 'Перевірити sellers.json', verified: '✓ Підтверджено', signIn: 'Потрібен вхід' },
    ru: { btn: 'Проверить sellers.json', verified: '✓ Подтверждено', signIn: 'Требуется вход' },
  };

  for (const locale of ['en', 'uk', 'ru']) {
    const dom = new JSDOM(
      `<!DOCTYPE html><html lang="${locale}"><body>
        <div id="root">
          <textarea id="bidReq">1.0,1!pub.example.test,pub-1,1</textarea>
          <button data-action="inspect-schain">Open</button>
          <div id="inspectionContextSummary" hidden></div>
        </div>
        <div id="modalRoot"></div>
      </body></html>`,
      { url: 'https://ortbtools.test/', runScripts: 'outside-only' },
    );
    t.after(() => dom.window.close());

    const prevGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      MutationObserver: globalThis.MutationObserver,
      fetch: globalThis.fetch,
      AbortController: globalThis.AbortController,
    };
    t.after(() => Object.assign(globalThis, prevGlobals));

    let verifyStatus = 200;
    const fetchStub = async (url) => {
      if (String(url).startsWith('/api/inspection/profiles')) {
        return { ok: true, status: 200, json: async () => ({ success: true, profiles: [] }) };
      }
      if (url === '/api/inspection/schain') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            inspection: {
              kind: 'serialized',
              status: 'valid',
              copies: [
                {
                  path: 'serialized',
                  nodeCount: 1,
                  chain: {
                    ver: '1.0',
                    complete: 1,
                    nodes: [{ asi: 'pub.example.test', sid: 'pub-1', hp: 1 }],
                  },
                },
              ],
              comparison: { status: 'unknown' },
              findings: [],
              sources: [],
            },
          }),
        };
      }
      if (url === '/api/inspection/verify-sellers') {
        if (verifyStatus === 401) return { ok: false, status: 401, json: async () => ({}) };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            results: [
              {
                asi: 'pub.example.test',
                sid: 'pub-1',
                status: 'verified',
                sellerType: 'PUBLISHER',
                name: 'News Corp',
                domain: 'news.example',
                notes: [],
              },
            ],
          }),
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    };

    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      MutationObserver: dom.window.MutationObserver,
      fetch: fetchStub,
      AbortController: dom.window.AbortController,
    });
    dom.window.fetch = fetchStub;
    dom.window.closeModal = () => {
      dom.window.document.getElementById('modalRoot').innerHTML = '';
    };

    const loader = createBrowserEsmLoader({ realmSalt: `inspection-sellers-${locale}` });
    const { mountInspection } = await loader.import('/modules/inspector/inspection.js');
    const ac = new dom.window.AbortController();
    t.after(() => ac.abort());
    const root = dom.window.document.getElementById('root');
    mountInspection(root, { signal: ac.signal, addCleanup: () => {} });

    root.querySelector('[data-action="inspect-schain"]').click();
    dom.window.document.getElementById('inspectionRun').click();
    await new Promise((r) => setTimeout(r, 20));

    const verifyBtn = dom.window.document.querySelector('[data-action="verify-sellers"]');
    assert.ok(verifyBtn, `${locale}: verify sellers button must render`);
    assert.equal(verifyBtn.textContent, expected[locale].btn);

    verifyBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    const resultText = dom.window.document.getElementById('inspectionSellersResult').textContent;
    assert.ok(resultText.includes(expected[locale].verified), resultText);
    assert.ok(resultText.includes('PUBLISHER'), resultText);

    verifyStatus = 401;
    verifyBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    const signInText = dom.window.document.getElementById('inspectionSellersResult').textContent;
    assert.ok(signInText.includes(expected[locale].signIn), signInText);
  }
});
