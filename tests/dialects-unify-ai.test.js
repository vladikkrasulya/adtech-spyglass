'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { createBrowserEsmLoader } = require('./browser-esm-loader');

const ROOT = path.join(__dirname, '..');

function installGlobals(values) {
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

async function mountDialectsPage({ lang = 'en', realmSalt, fetchImpl, tempDialects = [] }) {
  const dom = new JSDOM('<!doctype html><body><main id="app-root"></main></body>', {
    runScripts: 'outside-only',
    url: 'https://ortbtools.test/dialects',
  });
  const { window } = dom;
  window.eval(fs.readFileSync(path.join(ROOT, 'public/core/dialect-registry.js'), 'utf8'));
  window.OrtbtoolsIntelStorage = {
    async listObservations() {
      return [];
    },
    async listCoOccurrences() {
      return [];
    },
    async listTempDialects() {
      return tempDialects;
    },
  };
  window.confirm = () => true;

  const toasts = [];
  const ac = new window.AbortController();
  const root = window.document.getElementById('app-root');

  const restore = installGlobals({
    AbortController: window.AbortController,
    AbortSignal: window.AbortSignal,
    CustomEvent: window.CustomEvent,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    document: window.document,
    fetch: fetchImpl,
    history: window.history,
    localStorage: window.localStorage,
    location: window.location,
    window,
  });

  const loader = createBrowserEsmLoader({ realmSalt });
  const mod = (await loader.import('/modules/dialects/index.js')).default;
  const cleanups = [];
  await mod.mount(root, {
    lang,
    signal: ac.signal,
    toast: (msg, type) => toasts.push({ msg, type }),
    addCleanup: (fn) => cleanups.push(fn),
  });

  return {
    dom,
    window,
    root,
    toasts,
    async close() {
      ac.abort();
      for (const fn of cleanups) fn();
      await mod.unmount(root);
      restore();
      window.close();
    },
  };
}

test('dialects UI: signed-out 401 renders non-intrusive sign-in prompt in en/uk/ru', async () => {
  for (const lang of ['en', 'uk', 'ru']) {
    const h = await mountDialectsPage({
      lang,
      realmSalt: 'dialects-signed-out-' + lang,
      tempDialects: [
        {
          id: 'temp:abc',
          name: 'Temp Overlay',
          fields: [{ path: 'req.imp.ext.adtype' }],
          validUntil: Date.now() + 86400_000,
        },
      ],
      fetchImpl: async (url) => {
        if (String(url).startsWith('/api/v1/finding-catalog')) {
          return {
            ok: true,
            status: 200,
            async json() {
              return { items: [] };
            },
          };
        }
        if (String(url).startsWith('/api/dialects')) {
          return {
            ok: false,
            status: 401,
            async json() {
              return { code: 'unauthorized' };
            },
          };
        }
        throw new Error('unexpected fetch: ' + url);
      },
    });

    try {
      const accountRoot = h.root.querySelector('#dlc-account-root');
      assert.ok(accountRoot, 'account root rendered');
      const gate = accountRoot.querySelector('.dlc-account-gate');
      assert.ok(gate && gate.textContent.trim().length > 0, 'signed-out guidance rendered on 401');
      assert.equal(
        accountRoot.querySelector('[data-action="open-auth"]'),
        null,
        'no duplicate open-auth control outside shell rail',
      );
      assert.equal(
        h.root.querySelector('[data-action="save-to-account"]'),
        null,
        'save-to-account hidden while signed out',
      );
    } finally {
      await h.close();
    }
  }
});

test('dialects UI: signed-in manages saved dialects and saves temp overlay to account', async () => {
  const requests = [];
  let dialects = [
    { id: 11, name: 'Kadam SSP', is_default: true, mapping_count: 2 },
    { id: 12, name: 'Backup DSP', is_default: false, mapping_count: 1 },
  ];

  const h = await mountDialectsPage({
    lang: 'en',
    realmSalt: 'dialects-signed-in',
    tempDialects: [
      {
        id: 'temp:kadam',
        name: 'Kadam Discovery',
        fields: [{ path: 'req.imp.ext.adtype' }, { path: 'req.ext.ssp_id' }],
        validUntil: Date.now() + 86400_000,
      },
    ],
    fetchImpl: async (url, init = {}) => {
      const href = String(url);
      const method = (init.method || 'GET').toUpperCase();
      requests.push({ method, href, body: init.body ? JSON.parse(init.body) : null });

      if (href.startsWith('/api/v1/finding-catalog')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { items: [] };
          },
        };
      }
      if (href === '/api/dialects' && method === 'GET') {
        return {
          ok: true,
          status: 200,
          async json() {
            return { success: true, dialects };
          },
        };
      }
      if (href === '/api/dialects/12' && method === 'PATCH') {
        dialects = dialects.map((d) => ({ ...d, is_default: d.id === 12 }));
        return {
          ok: true,
          status: 200,
          async json() {
            return { success: true };
          },
        };
      }
      if (href === '/api/dialects/11/mappings' && method === 'GET') {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              success: true,
              mappings: [
                {
                  id: 1,
                  signal_path: 'imp[].ext.type',
                  signal_value: 'pop',
                  semantic_label: 'pop',
                  match_scope: 'value',
                },
              ],
            };
          },
        };
      }
      if (href === '/api/dialects/12' && method === 'DELETE') {
        dialects = dialects.filter((d) => d.id !== 12);
        return {
          ok: true,
          status: 200,
          async json() {
            return { success: true };
          },
        };
      }
      if (href === '/api/dialects/import' && method === 'POST') {
        dialects = [
          ...dialects,
          { id: 13, name: 'Kadam Discovery (imported)', is_default: false, mapping_count: 2 },
        ];
        return {
          ok: true,
          status: 200,
          async json() {
            return { success: true, dialect: { id: 13 } };
          },
        };
      }
      throw new Error(`unexpected fetch: ${method} ${href}`);
    },
  });

  try {
    const cards = [...h.root.querySelectorAll('#dlc-account-root .dlc-saved-card')];
    assert.equal(cards.length, 2);
    assert.ok(cards[0].classList.contains('dlc-saved-card--default'));

    // Toggle default on dialect 12
    h.root.querySelector('[data-action="toggle-default-dialect"][data-id="12"]').click();
    await new Promise((r) => setTimeout(r, 15));
    const patchCall = requests.find((r) => r.method === 'PATCH' && r.href === '/api/dialects/12');
    assert.deepEqual(patchCall.body, { is_default: true });
    assert.ok(
      h.root.querySelector('[data-dialect-id="12"]').classList.contains('dlc-saved-card--default'),
    );

    // Expand mappings on dialect 11
    h.root.querySelector('[data-action="toggle-mappings"][data-id="11"]').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.match(
      h.root.querySelector('[data-dialect-id="11"] .dlc-mappings').textContent,
      /imp\[\]\.ext\.type/,
    );

    // Save temp overlay to account
    const saveBtn = h.root.querySelector('[data-action="save-to-account"][data-slug="temp:kadam"]');
    assert.ok(saveBtn);
    saveBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    const importCall = requests.find(
      (r) => r.method === 'POST' && r.href === '/api/dialects/import',
    );
    assert.ok(importCall);
    assert.equal(importCall.body.schema_version, 2);
    assert.equal(importCall.body.name, 'Kadam Discovery');
    assert.deepEqual(
      importCall.body.mappings.map((m) => m.signal_path),
      ['imp[].ext.adtype', 'ext.ssp_id'],
    );
    assert.ok(h.root.querySelector('[data-dialect-id="13"]'));

    // Delete dialect 12
    h.root.querySelector('[data-action="delete-account-dialect"][data-id="12"]').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(h.root.querySelector('[data-dialect-id="12"]'), null);
  } finally {
    await h.close();
  }
});

function bootDialectLabel({ locale = 'en', fetchImpl }) {
  const dom = new JSDOM('<!doctype html><body><div id="modalRoot"></div></body>', {
    runScripts: 'outside-only',
    url: 'https://ortbtools.test/',
  });
  const { window } = dom;
  const dict = {};
  const toasts = [];
  window.registerI18nModule = (spec) => {
    Object.assign(dict, spec.keys);
  };
  window.tLocale = () => locale;
  window.t = (key) => (dict[key] && (dict[key][locale] || dict[key].en)) || key;
  window.toast = (msg, kind) => toasts.push({ msg, kind });
  window.closeModal = () => {
    window.document.getElementById('modalRoot').innerHTML = '';
  };
  window.fetch = fetchImpl;

  window.eval(fs.readFileSync(path.join(ROOT, 'public/core/key-role-vocabulary.js'), 'utf8'));
  window.eval(
    fs.readFileSync(path.join(ROOT, 'public/modules/inspector/dialect-label.i18n.js'), 'utf8'),
  );
  window.eval(
    fs.readFileSync(path.join(ROOT, 'public/modules/inspector/dialect-label.js'), 'utf8'),
  );

  return { dom, window, toasts };
}

test('dialect-label.explainCurrentFindings: handles empty state, HTTP errors, and 200 modal', async () => {
  // 1. Empty findings
  {
    let fetched = false;
    const { window, toasts } = bootDialectLabel({
      fetchImpl: async () => {
        fetched = true;
        return {
          ok: true,
          status: 200,
          async json() {
            return {};
          },
        };
      },
    });
    window.__ortbtoolsLast = null;
    const res = await window.OrtbtoolsDialectLabel.explainCurrentFindings();
    assert.equal(res, null);
    assert.equal(fetched, false);
    assert.equal(toasts[0].kind, 'error');
    window.close();
  }

  // 2. 401, 429 busy, 503 unavailable
  for (const [status, code] of [
    [401, 'unauthorized'],
    [429, 'labeller_busy'],
    [503, 'labeller_unavailable'],
  ]) {
    const { window, toasts } = bootDialectLabel({
      fetchImpl: async () => ({
        ok: false,
        status,
        async json() {
          return { ok: false, code };
        },
      }),
    });
    window.__ortbtoolsLast = {
      validation: {
        findings: [{ id: 'F1', level: 'warn', path: 'imp[0].secure', message: 'Missing' }],
      },
      crosscheck: [],
      req: { imp: [{ id: '1', banner: { w: 300, h: 250 } }] },
    };
    const res = await window.OrtbtoolsDialectLabel.explainCurrentFindings();
    assert.equal(res, null);
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0].kind, 'error');
    window.close();
  }

  // 3. 200 renders modal in #modalRoot and closes on button click
  {
    /** @type {any} */ let sentBody = null;
    const { window } = bootDialectLabel({
      locale: 'uk',
      fetchImpl: async (_url, init) => {
        sentBody = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              explanation: {
                summary: 'HTTPS вимагає secure=1.',
                rootCauses: ['site.domain використовує https', 'imp[0].secure не задано'],
                fixHint: 'Встанови imp[0].secure = 1.',
                model: 'qwen-translate:latest',
                source: 'model',
              },
            };
          },
        };
      },
    });
    window.__ortbtoolsLast = {
      validation: {
        findings: [
          {
            id: 'SECURE',
            level: 'warn',
            path: 'imp[0].secure',
            message: 'Expected 1',
            extra: 'SECRET',
          },
        ],
      },
      crosscheck: [{ id: 'X1', level: 'error', path: 'site.page', message: 'HTTPS mismatch' }],
      req: { imp: [{ id: '1', banner: { w: 300, h: 250 } }] },
    };

    const res = await window.OrtbtoolsDialectLabel.explainCurrentFindings();
    assert.ok(res);
    assert.equal(sentBody.locale, 'uk');
    assert.equal(sentBody.findings[0].extra, undefined);
    assert.deepEqual(sentBody.imp, { id: '1', banner: { w: 300, h: 250 } });

    const modalRoot = window.document.getElementById('modalRoot');
    assert.match(modalRoot.textContent, /qwen-translate:latest/);
    assert.match(modalRoot.textContent, /HTTPS вимагає secure=1\./);
    assert.match(modalRoot.textContent, /imp\[0\]\.secure не задано/);
    assert.match(modalRoot.textContent, /Встанови imp\[0\]\.secure = 1\./);

    modalRoot.querySelector('[data-action="dl-explain-close"]').click();
    assert.equal(modalRoot.innerHTML, '');
    window.close();
  }
});
