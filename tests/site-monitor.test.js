'use strict';

/**
 * tests/site-monitor.test.js — route, SEO, nav, trilingual UI, drift alert,
 * browser-decrypted saved-sample replay, and unmount cleanup tests for /monitor
 * (034-scheduled-monitor).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { resolveLocaleRoute } = require('../lib/locale-routes');
const seo = require('../lib/seo');

const MONITOR_SRC = fs.readFileSync(
  path.join(__dirname, '..', 'public/modules/monitor/index.js'),
  'utf8',
);

/** @param {{ lang?: string, fetchImpl?: any, sessionFacade?: any }} [opts] */
function mountMonitorInDom({ lang = 'en', fetchImpl, sessionFacade = null } = {}) {
  const urlPath = lang === 'en' ? '/monitor' : `/${lang}/monitor`;
  const dom = new JSDOM(
    `<!DOCTYPE html><html lang="${lang}"><body><main id="app-root"></main></body></html>`,
    {
      runScripts: 'outside-only',
      url: `https://ortbtools.test${urlPath}`,
    },
  );
  const w = dom.window;
  const cleanups = [];
  const abortController = new w.AbortController();
  const ctx = {
    signal: abortController.signal,
    addCleanup(fn) {
      cleanups.push(fn);
    },
  };

  w.ktSetCrumbDetail = (detail) => {
    w.__crumbDetail = detail;
  };
  if (sessionFacade) {
    w.OrtbtoolsSession = sessionFacade;
  }
  w.fetch =
    fetchImpl ||
    (async (url) => ({
      ok: true,
      status: 200,
      async json() {
        if (String(url).includes('/api/v1/finding-catalog')) {
          return {
            success: true,
            items: [
              {
                id: 'ORTB-REQ-001',
                severity: 'error',
                message: 'BidRequest.imp array is missing or empty',
              },
            ],
          };
        }
        if (String(url).includes('/api/auth/me')) {
          return { success: true, user: null };
        }
        return { success: true };
      },
    }));

  const scriptBody = MONITOR_SRC.replace(/export default\s*\{/, 'window.__monitorMod = {');
  w.eval(scriptBody);

  const root = w.document.getElementById('app-root');
  return {
    w,
    root,
    ctx,
    mod: w.__monitorMod,
    async mount() {
      await w.__monitorMod.mount(root, ctx);
    },
    unmount() {
      abortController.abort();
      while (cleanups.length) {
        const fn = cleanups.pop();
        fn();
      }
      w.__monitorMod.unmount(root);
      w.close();
    },
  };
}

// ── 1. Route resolution & SEO metadata ──────────────────────────────────────

test('/monitor resolves to localized SPA shell across en, uk, ru and 301s /en/monitor', () => {
  assert.deepEqual(resolveLocaleRoute('/monitor'), { file: '/index.en.html' });
  assert.deepEqual(resolveLocaleRoute('/uk/monitor'), { file: '/index.uk.html' });
  assert.deepEqual(resolveLocaleRoute('/ru/monitor'), { file: '/index.ru.html' });
  assert.deepEqual(resolveLocaleRoute('/en/monitor'), { redirect: '/monitor' });
});

test('sectionSeo("/monitor", lang) emits localized titles, hreflang alternates, and robots=noindex,follow', () => {
  for (const lang of ['en', 'uk', 'ru']) {
    const meta = seo.sectionSeo('/monitor', lang);
    assert.ok(meta, `sectionSeo('/monitor', '${lang}') must exist`);
    assert.equal(meta.robots, 'noindex,follow');
    assert.ok(meta.title.includes('ortbtools'));
    assert.ok(meta.description.length > 40);
    assert.equal(meta.alternates.length, 4);
  }
});

// ── 2. Trilingual mount & script hygiene ────────────────────────────────────

test('/monitor mounts in en, uk, and ru with localized headings and clean script hygiene', async () => {
  const expectedH1 = {
    en: 'Replay Monitor',
    uk: 'Монітор реплею',
    ru: 'Монитор реплея',
  };

  for (const lang of ['en', 'uk', 'ru']) {
    const env = mountMonitorInDom({ lang });
    await env.mount();

    const h1 = env.root.querySelector('.mon-head__title');
    assert.ok(h1, `${lang}: h1 must render`);
    assert.equal(h1.textContent.trim(), expectedH1[lang]);

    const text = env.root.textContent;
    if (lang === 'en') {
      assert.doesNotMatch(text, /[А-Яа-яІіЇїЄєҐґЁёЪъЫыЭэ]/, 'en must contain no Cyrillic');
    } else if (lang === 'uk') {
      assert.doesNotMatch(text, /[ыъэёЫЪЭЁ]/, 'uk must contain no Russian-only letters');
    } else if (lang === 'ru') {
      assert.doesNotMatch(text, /[іїєґІЇЄҐ]/, 'ru must contain no Ukrainian-only letters');
    }

    env.unmount();
  }
});

// ── 3. Anonymous Catalog Replay, Baseline Pinning, Drift Alert & Re-baseline ─

test('anonymous user can run catalog replay, save local suite, see drift alert on regression, and re-baseline', async () => {
  let replayCallCount = 0;

  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('/api/v1/finding-catalog')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            items: [
              {
                id: 'ORTB-REQ-001',
                severity: 'error',
                message: 'BidRequest.imp array is missing or empty',
              },
            ],
          };
        },
      };
    }
    if (u.includes('/api/auth/me')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { success: true, user: null };
        },
      };
    }
    if (u.includes('/api/v1/sample/list')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            samples: [
              {
                slug: 'synthetic-clean-banner',
                label: 'Clean Banner',
                category: 'valid',
                format: 'banner',
              },
            ],
          };
        },
      };
    }
    if (u.includes('/api/v1/sample?type=synthetic-clean-banner')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            request: { id: 'req-1', imp: [{ id: '1', banner: { w: 300, h: 250 } }] },
            response: { id: 'req-1', seatbid: [] },
          };
        },
      };
    }
    if (u.includes('/api/v1/replay')) {
      replayCallCount++;
      if (replayCallCount === 1) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              success: true,
              results: [
                {
                  key: 'catalog:synthetic-clean-banner',
                  label: 'catalog:synthetic-clean-banner',
                  status: 'clean',
                  errorCount: 0,
                  warningCount: 0,
                  infoCount: 0,
                  critCount: 0,
                  validation: { findings: [] },
                  crosscheck: [],
                },
              ],
              summary: {
                total: 1,
                accepted: 1,
                skipped: 0,
                statusCounts: { clean: 1, warnings: 0, errors: 0, invalid: 0, skipped: 0 },
                totalFindings: { errors: 0, warnings: 0, info: 0, crits: 0 },
              },
            };
          },
        };
      }
      // Second replay simulates a regression on the same sample
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            results: [
              {
                key: 'catalog:synthetic-clean-banner',
                label: 'catalog:synthetic-clean-banner',
                status: 'errors',
                errorCount: 1,
                warningCount: 0,
                infoCount: 0,
                critCount: 0,
                validation: {
                  findings: [{ id: 'ORTB-REQ-001', level: 'error' }],
                },
                crosscheck: [],
              },
            ],
            summary: {
              total: 1,
              accepted: 1,
              skipped: 0,
              statusCounts: { clean: 0, warnings: 0, errors: 1, invalid: 0, skipped: 0 },
              totalFindings: { errors: 1, warnings: 0, info: 0, crits: 0 },
            },
          };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { success: true };
      },
    };
  };

  const env = mountMonitorInDom({ lang: 'en', fetchImpl });
  await env.mount();

  // 1. First run pins baseline automatically
  env.root.querySelector('#mon-run-btn').click();
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(env.root.querySelector('#mon-kpi-samples').textContent, '1');
  assert.equal(env.root.querySelector('#mon-kpi-drift').textContent, 'baseline pinned');
  assert.ok(
    env.root.querySelector('#mon-samples-table a[href="/inspector?sample=synthetic-clean-banner"]'),
    'per-sample table links directly to /inspector?sample=...',
  );

  // 2. Save suite to localStorage
  env.root.querySelector('#mon-save-btn').click();
  await new Promise((r) => setTimeout(r, 15));
  const savedLocal = JSON.parse(env.w.localStorage.getItem('ortbtools_monitor_local_v1'));
  assert.equal(savedLocal.suites.length, 1);

  // 3. Second run introduces ORTB-REQ-001 -> triggers drift alert banner!
  env.root.querySelector('#mon-run-btn').click();
  await new Promise((r) => setTimeout(r, 30));

  const alertBanner = env.root.querySelector('#mon-alert-banner');
  assert.ok(alertBanner, 'drift alert banner must appear');
  assert.ok(
    alertBanner.classList.contains('mon-banner--regressed'),
    'alert banner must have regressed styling',
  );
  assert.equal(env.root.querySelector('#mon-kpi-drift').textContent, 'drift alert');
  assert.equal(env.root.querySelector('#mon-kpi-blocking').textContent, '1');
  assert.ok(
    env.root.querySelector('#mon-diff-added').textContent.includes('ORTB-REQ-001'),
    'newly appeared finding ID is rendered',
  );
  assert.ok(
    env.root
      .querySelector('#mon-diff-added')
      .textContent.includes('BidRequest.imp array is missing or empty'),
    'finding message from finding-catalog is rendered',
  );

  // 4. Click "Accept & re-baseline"
  env.root.querySelector('[data-mon-action="rebaseline"]').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(env.root.querySelector('#mon-kpi-drift').textContent, 'baseline pinned');

  env.unmount();
});

// ── 4. Zero-Knowledge Saved Samples (Locked Banner vs Browser Decryption) ──

test('signed-in user sees unlock prompt when DEK is locked, and decrypts saved samples in-browser when unlocked', async () => {
  let unlocked = false;
  const decryptCalls = [];
  const recordedRuns = [];

  const sessionFacade = {
    user: { id: 7, email: 'dsp@example.test' },
    hasSession: () => unlocked,
    decryptBlob: async (iv, ct) => {
      decryptCalls.push({ iv, ct });
      return JSON.stringify({
        id: 'decrypted-req-1',
        imp: [{ id: '1', banner: { w: 300, h: 250 } }],
      });
    },
  };

  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/api/v1/finding-catalog')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { success: true, items: [] };
        },
      };
    }
    if (u.includes('/api/partners')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { success: true, partners: [{ id: 3, name: 'Acme DSP' }] };
        },
      };
    }
    if (u === '/api/monitors' && (!init.method || init.method === 'GET')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            suites: [
              {
                id: 99,
                name: 'Saved Partner Watch',
                scope: 'saved',
                facet: 'all',
                sample_keys: [],
                dialect: 'iab',
                schedule_sec: 0,
                baseline: null,
                last_status: 'never_run',
                last_alert: false,
              },
            ],
          };
        },
      };
    }
    if (u === '/api/monitors/99') {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            suite: {
              id: 99,
              name: 'Saved Partner Watch',
              scope: 'saved',
              facet: 'all',
              sample_keys: [],
              dialect: 'iab',
              schedule_sec: 0,
              baseline: null,
              last_status: 'never_run',
              last_alert: false,
            },
            runs: [],
          };
        },
      };
    }
    if (u.startsWith('/api/samples') && !u.includes('/api/samples/')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            samples: [{ id: 501, title: 'Encrypted Bid #501', is_encrypted: 1 }],
          };
        },
      };
    }
    if (u === '/api/samples/501') {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            sample: {
              id: 501,
              title: 'Encrypted Bid #501',
              bid_req: 'CIPHERTEXT_REQ_B64',
              req_iv: 'IV_REQ_B64',
              bid_res: '',
              res_iv: null,
            },
          };
        },
      };
    }
    if (u.includes('/api/v1/replay')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            results: [
              {
                key: 'saved:501',
                label: 'Encrypted Bid #501',
                status: 'clean',
                errorCount: 0,
                warningCount: 0,
                infoCount: 0,
                critCount: 0,
                validation: { findings: [] },
              },
            ],
            summary: {
              total: 1,
              accepted: 1,
              skipped: 0,
              statusCounts: { clean: 1, warnings: 0, errors: 0, invalid: 0, skipped: 0 },
              totalFindings: { errors: 0, warnings: 0, info: 0, crits: 0 },
            },
          };
        },
      };
    }
    if (u === '/api/monitors/99/runs' && init.method === 'POST') {
      const body = JSON.parse(init.body);
      recordedRuns.push(body);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            success: true,
            suite: {
              id: 99,
              name: 'Saved Partner Watch',
              scope: 'saved',
              facet: 'all',
              sample_keys: [],
              dialect: 'iab',
              schedule_sec: 0,
              baseline: body.snapshot,
              last_status: 'baseline_established',
              last_alert: false,
            },
            run: {
              id: 1001,
              suite_id: 99,
              trigger_kind: body.trigger_kind,
              drift_status: 'baseline_established',
              alert_triggered: false,
              total_samples: 1,
              error_count: 0,
              warning_count: 0,
              crit_count: 0,
              snapshot: body.snapshot,
              drift: {
                status: 'baseline_established',
                alertTriggered: false,
                deltas: { errors: 0, warnings: 0, info: 0, crits: 0 },
                addedFindings: [],
                removedFindings: [],
                changedFindings: [],
                sampleChanges: [],
              },
              created_at: Date.now(),
            },
          };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { success: true };
      },
    };
  };

  const env = mountMonitorInDom({ lang: 'en', fetchImpl, sessionFacade });
  await env.mount();

  // While locked, the unlock banner is visible
  assert.ok(
    env.root.querySelector('#mon-unlock-banner'),
    'unlock banner must be shown when saved samples are encrypted and DEK is locked',
  );

  // Unlock session and run replay
  unlocked = true;
  env.root.querySelector('#mon-run-btn').click();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(decryptCalls.length, 1);
  assert.deepEqual(decryptCalls[0], { iv: 'IV_REQ_B64', ct: 'CIPHERTEXT_REQ_B64' });
  assert.equal(recordedRuns.length, 1);
  // Snapshot posted to /api/monitors/99/runs must contain zero decrypted payload bodies
  const postedJson = JSON.stringify(recordedRuns[0]);
  assert.ok(!postedJson.includes('decrypted-req-1'), 'must not send decrypted bid body to /runs');
  assert.equal(recordedRuns[0].snapshot.samples[0].key, 'saved:501');

  env.unmount();
});
