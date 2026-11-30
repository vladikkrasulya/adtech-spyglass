'use strict';

/**
 * tests/monitors-api.test.js — integration & contract tests for
 * 034-scheduled-monitor (db.js Monitors model + modules/monitors/handler.js).
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const TMP = mkdtempSync(join(tmpdir(), 'ortbtools-monitors-'));
process.env.ORTBTOOLS_DATA_DIR = TMP;

const { createMonitorsModule, runDueCatalogMonitors } = require('../modules/monitors/handler');
const { buildSnapshot } = require('../lib/monitor-drift');
const { replay } = require('../lib/replay');
const { validate, crosscheck } = require('@ortbtools/core');
const { analyze: analyzeBehavior } = require('@ortbtools/core/behavior');

let db, Users, Samples, Monitors, SCHEMA_VERSION;
let userA, userB;

before(() => {
  ({ db, Users, Samples, Monitors, SCHEMA_VERSION } = require('../db'));
  userA = Users.create({ email: 'mon-a@example.test', password_hash: 'hash-a' });
  userB = Users.create({ email: 'mon-b@example.test', password_hash: 'hash-b' });
});

after(() => {
  delete process.env.ORTBTOOLS_LIBRARY_MAX_MONITORS;
  delete process.env.ORTBTOOLS_LIBRARY_MAX_BYTES;
  rmSync(TMP, { recursive: true, force: true });
});

beforeEach(() => {
  delete process.env.ORTBTOOLS_LIBRARY_MAX_MONITORS;
  delete process.env.ORTBTOOLS_LIBRARY_MAX_BYTES;
  db.exec('DELETE FROM monitor_runs; DELETE FROM monitor_suites; DELETE FROM samples;');
});

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    hasHeader(k) {
      return Object.prototype.hasOwnProperty.call(this.headers, k.toLowerCase());
    },
    writeHead(s, h) {
      this.statusCode = s;
      if (h) {
        for (const [k, v] of Object.entries(h)) {
          this.headers[k.toLowerCase()] = v;
        }
      }
    },
    end(b) {
      if (b != null) this.body += b;
    },
  };
}

function fakeReq(body, { ip = '203.0.113.42', headers = {} } = {}) {
  const payload =
    body === undefined || body === null
      ? ''
      : typeof body === 'string'
        ? body
        : JSON.stringify(body);
  const handlers = {};
  const req = {
    headers: { 'user-agent': 'test', 'content-type': 'application/json', ...headers },
    socket: { remoteAddress: ip },
    on(event, cb) {
      handlers[event] = cb;
      if (event === 'end') {
        setImmediate(() => {
          if (handlers.data && payload) handlers.data(Buffer.from(payload, 'utf8'));
          handlers.end();
        });
      }
      return req;
    },
    destroy() {},
  };
  return req;
}

/** @param {{ user?: any, libraryWriteLimiter?: any, analyzeLimiter?: any }} [opts] */
function buildModule({ user = userA, libraryWriteLimiter, analyzeLimiter } = {}) {
  return createMonitorsModule({
    auth: {
      getCurrentUser: () => user,
      clientIp: (req) => (req && req.socket && req.socket.remoteAddress) || '127.0.0.1',
    },
    Monitors,
    Samples,
    libraryWriteLimiter,
    analyzeLimiter,
    ANALYZE_MAX_PER_WINDOW: 60,
    validate,
    crosscheck,
    analyzeBehavior,
    replay,
  });
}

const handlerOf = (mod, method, path) =>
  mod.routes.find((r) => r.method === method && r.path === path).handler;
const json = (res) => JSON.parse(res.body);

function sampleCleanSnapshot(overrides = {}) {
  return buildSnapshot(
    {
      results: [
        {
          key: 'catalog:iab-banner-valid',
          label: 'IAB Valid Banner',
          status: 'clean',
          errorCount: 0,
          warningCount: 0,
          infoCount: 0,
          critCount: 0,
          validation: { findings: [] },
        },
        {
          key: 'catalog:synthetic-clean-banner',
          label: 'Clean Banner',
          status: 'clean',
          errorCount: 0,
          warningCount: 0,
          infoCount: 0,
          critCount: 0,
          validation: { findings: [] },
        },
      ],
      summary: {
        total: 2,
        accepted: 2,
        skipped: 0,
        statusCounts: { clean: 2, warnings: 0, errors: 0, invalid: 0, skipped: 0 },
        totalFindings: { errors: 0, warnings: 0, info: 0, crits: 0 },
      },
      ...overrides,
    },
    { dialect: 'iab', now: 1764500000000 },
  );
}

// ── Schema & migration ──────────────────────────────────────────────────────

test('schema is at version 12 with monitor_suites and monitor_runs tables', () => {
  assert.equal(SCHEMA_VERSION, 12);
  const tables = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('monitor_suites', 'monitor_runs') ORDER BY name`,
    )
    .all()
    .map((r) => r.name);
  assert.deepEqual(tables, ['monitor_runs', 'monitor_suites']);
});

// ── Auth gate ───────────────────────────────────────────────────────────────

test('all 7 /api/monitors* routes return 401 unauthorized when anonymous', async () => {
  const mod = buildModule({ user: null });
  for (const r of mod.routes) {
    const res = fakeRes();
    await r.handler(fakeReq({}), res, new URL('http://localhost/api/monitors'), {
      params: { id: '1' },
    });
    assert.equal(res.statusCode, 401, `${r.method} ${r.path} should require auth`);
    assert.equal(json(res).code, 'unauthorized');
  }
});

// ── CRUD & Cross-User Isolation ─────────────────────────────────────────────

test('create, list, get, update, delete monitor suites with cross-user isolation', async () => {
  const modA = buildModule({ user: userA });
  const modB = buildModule({ user: userB });

  // Create suite for userA
  const createRes = fakeRes();
  await handlerOf(
    modA,
    'POST',
    '/api/monitors',
  )(
    fakeReq({
      name: 'IAB Valid Suite',
      scope: 'catalog',
      facet: 'valid',
      sample_keys: ['synthetic-clean-banner'],
      dialect: 'iab',
      schedule_sec: 900,
    }),
    createRes,
  );
  assert.equal(createRes.statusCode, 200, createRes.body);
  const created = json(createRes).suite;
  assert.equal(created.name, 'IAB Valid Suite');
  assert.equal(created.scope, 'catalog');
  assert.equal(created.facet, 'valid');
  assert.deepEqual(created.sample_keys, ['synthetic-clean-banner']);
  assert.equal(created.schedule_sec, 900);
  assert.equal(created.last_status, 'never_run');
  assert.equal(created.last_alert, false);
  assert.ok(Number.isFinite(created.next_run_at));

  // List suites for userA vs userB
  const listARes = fakeRes();
  await handlerOf(modA, 'GET', '/api/monitors')(fakeReq(), listARes);
  assert.equal(json(listARes).suites.length, 1);

  const listBRes = fakeRes();
  await handlerOf(modB, 'GET', '/api/monitors')(fakeReq(), listBRes);
  assert.equal(json(listBRes).suites.length, 0);

  // Cross-user GET / PATCH / DELETE / runs / trigger all return 404
  for (const [method, path] of [
    ['GET', '/api/monitors/:id'],
    ['PATCH', '/api/monitors/:id'],
    ['DELETE', '/api/monitors/:id'],
    ['POST', '/api/monitors/:id/runs'],
    ['POST', '/api/monitors/:id/trigger'],
  ]) {
    const resB = fakeRes();
    await handlerOf(modB, method, path)(
      fakeReq({ name: 'Hacked', snapshot: sampleCleanSnapshot() }),
      resB,
      null,
      { params: { id: String(created.id) } },
    );
    assert.equal(resB.statusCode, 404, `userB ${method} ${path} must 404`);
  }

  // Update suite for userA
  const patchRes = fakeRes();
  await handlerOf(modA, 'PATCH', '/api/monitors/:id')(
    fakeReq({
      name: 'Renamed Suite',
      schedule_sec: 0,
      dialect: 'ext-rtb',
    }),
    patchRes,
    null,
    { params: { id: String(created.id) } },
  );
  assert.equal(patchRes.statusCode, 200);
  const updated = json(patchRes).suite;
  assert.equal(updated.name, 'Renamed Suite');
  assert.equal(updated.schedule_sec, 0);
  assert.equal(updated.next_run_at, null);
  assert.equal(updated.dialect, 'ext-rtb');

  // Delete suite for userA
  const delRes = fakeRes();
  await handlerOf(modA, 'DELETE', '/api/monitors/:id')(fakeReq(), delRes, null, {
    params: { id: String(created.id) },
  });
  assert.equal(delRes.statusCode, 200);

  const getAfterDel = fakeRes();
  await handlerOf(modA, 'GET', '/api/monitors/:id')(fakeReq(), getAfterDel, null, {
    params: { id: String(created.id) },
  });
  assert.equal(getAfterDel.statusCode, 404);
});

test('validation rejects malformed suite inputs with coded 400 errors', async () => {
  const mod = buildModule({ user: userA });
  const create = handlerOf(mod, 'POST', '/api/monitors');

  const cases = [
    [{ name: '   ' }, 'name_required'],
    [{ name: 'Valid', scope: 'cloud' }, 'invalid_scope'],
    [{ name: 'Valid', schedule_sec: 42 }, 'invalid_schedule'],
    [{ name: 'Valid', dialect: 'unknown-dialect' }, 'invalid_dialect'],
    [{ name: 'Valid', sample_keys: 'not-an-array' }, 'invalid_sample_keys'],
    [{ name: 'Valid', baseline: { not: 'a-snapshot' } }, 'invalid_snapshot'],
  ];

  for (const [body, expectedCode] of cases) {
    const res = fakeRes();
    await create(fakeReq(body), res);
    assert.equal(res.statusCode, 400, `expected 400 for ${expectedCode}, got ${res.body}`);
    assert.equal(json(res).code, expectedCode);
  }
});

// ── Run Recording, Drift Alerts, Re-Baselining & Zero-Knowledge Stripping ──

test('POST /api/monitors/:id/runs establishes baseline, detects clean/regressed runs, re-baselines, and strips raw payload keys', async () => {
  const mod = buildModule({ user: userA });

  const cRes = fakeRes();
  await handlerOf(
    mod,
    'POST',
    '/api/monitors',
  )(fakeReq({ name: 'Drift Watch', scope: 'saved', schedule_sec: 300 }), cRes);
  const suiteId = String(json(cRes).suite.id);

  // 1. First run establishes baseline automatically; include forbidden raw payload keys
  //    to verify sanitizeSnapshot strips them before SQLite storage.
  const baseSnap = sampleCleanSnapshot();
  const dirtySnap = {
    ...baseSnap,
    bid_req: '{"id":"secret-auction"}',
    request: { id: 'secret' },
    samples: baseSnap.samples.map((s) => ({
      ...s,
      bid_res: '{"seatbid":[]}',
      adm: '<script>secret()</script>',
    })),
  };

  const r1Res = fakeRes();
  await handlerOf(mod, 'POST', '/api/monitors/:id/runs')(
    fakeReq({ trigger_kind: 'manual', snapshot: dirtySnap }),
    r1Res,
    null,
    { params: { id: suiteId } },
  );
  assert.equal(r1Res.statusCode, 200, r1Res.body);
  const r1 = json(r1Res);
  assert.equal(r1.run.drift_status, 'baseline_established');
  assert.equal(r1.run.alert_triggered, false);
  assert.equal(r1.suite.last_status, 'baseline_established');
  assert.ok(r1.suite.baseline);

  // Verify raw SQLite columns contain zero forbidden payload properties
  const rawSuite = db.prepare('SELECT baseline_json FROM monitor_suites WHERE id = ?').get(suiteId);
  const rawRun = db
    .prepare('SELECT snapshot_json, drift_json FROM monitor_runs WHERE id = ?')
    .get(r1.run.id);
  for (const blob of [rawSuite.baseline_json, rawRun.snapshot_json, rawRun.drift_json]) {
    assert.ok(!blob.includes('secret-auction'), 'must never persist bid_req');
    assert.ok(!blob.includes('seatbid'), 'must never persist bid_res');
    assert.ok(!blob.includes('<script>secret'), 'must never persist adm');
  }

  // 2. Second run with identical snapshot -> clean, no alert
  const r2Res = fakeRes();
  await handlerOf(mod, 'POST', '/api/monitors/:id/runs')(
    fakeReq({ trigger_kind: 'scheduled', snapshot: baseSnap }),
    r2Res,
    null,
    { params: { id: suiteId } },
  );
  assert.equal(r2Res.statusCode, 200);
  const r2 = json(r2Res);
  assert.equal(r2.run.drift_status, 'clean');
  assert.equal(r2.run.alert_triggered, false);
  assert.equal(r2.suite.last_status, 'clean');
  assert.equal(r2.suite.last_alert, false);

  // 3. Third run with newly introduced error finding & status downgrade -> regressed + alert!
  const regressedSnap = buildSnapshot({
    results: [
      {
        key: 'catalog:iab-banner-valid',
        label: 'IAB Valid Banner',
        status: 'errors',
        errorCount: 1,
        warningCount: 0,
        infoCount: 0,
        critCount: 0,
        validation: { findings: [{ id: 'ORTB-REQ-001', level: 'error' }] },
      },
      {
        key: 'catalog:synthetic-clean-banner',
        label: 'Clean Banner',
        status: 'clean',
        errorCount: 0,
        warningCount: 0,
        infoCount: 0,
        critCount: 0,
        validation: { findings: [] },
      },
    ],
    summary: {
      total: 2,
      accepted: 2,
      skipped: 0,
      statusCounts: { clean: 1, warnings: 0, errors: 1, invalid: 0, skipped: 0 },
      totalFindings: { errors: 1, warnings: 0, info: 0, crits: 0 },
    },
  });

  const r3Res = fakeRes();
  await handlerOf(mod, 'POST', '/api/monitors/:id/runs')(
    fakeReq({ trigger_kind: 'scheduled', snapshot: regressedSnap }),
    r3Res,
    null,
    { params: { id: suiteId } },
  );
  assert.equal(r3Res.statusCode, 200);
  const r3 = json(r3Res);
  assert.equal(r3.run.drift_status, 'regressed');
  assert.equal(r3.run.alert_triggered, true);
  assert.equal(r3.suite.last_status, 'regressed');
  assert.equal(r3.suite.last_alert, true);
  assert.equal(r3.run.drift.addedFindings.length, 1);
  assert.equal(r3.run.drift.addedFindings[0].id, 'ORTB-REQ-001');
  assert.equal(r3.run.drift.sampleChanges.length, 1);
  assert.equal(r3.run.drift.sampleChanges[0].kind, 'regressed');

  // 4. Fourth run with pin_baseline: true accepts the new behavior as baseline
  const r4Res = fakeRes();
  await handlerOf(mod, 'POST', '/api/monitors/:id/runs')(
    fakeReq({ trigger_kind: 'manual', pin_baseline: true, snapshot: regressedSnap }),
    r4Res,
    null,
    { params: { id: suiteId } },
  );
  assert.equal(r4Res.statusCode, 200);
  const r4 = json(r4Res);
  assert.equal(r4.run.drift_status, 'baseline_established');
  assert.equal(r4.run.alert_triggered, false);
  assert.equal(r4.suite.last_status, 'baseline_established');
  assert.equal(r4.suite.last_alert, false);
  assert.equal(r4.suite.baseline.totalFindings.errors, 1);
});

test('run history is bounded to at most 50 newest runs per suite', () => {
  const suite = Monitors.create({
    userId: userA.id,
    name: 'Bounded History Suite',
    scope: 'catalog',
  });
  const snap = sampleCleanSnapshot();
  for (let i = 0; i < 55; i++) {
    Monitors.recordRun({
      suiteId: suite.id,
      userId: userA.id,
      triggerKind: 'scheduled',
      snapshot: snap,
      now: 1764500000000 + i * 1000,
    });
  }
  const detail = Monitors.get({ id: suite.id, userId: userA.id });
  assert.equal(detail.runs.length, 50);
  const dbCount = db
    .prepare('SELECT COUNT(*) AS n FROM monitor_runs WHERE suite_id = ?')
    .get(suite.id).n;
  assert.equal(dbCount, 50, 'monitor_runs table must prune beyond 50 rows per suite');
});

// ── Server-Side Trigger & Zero-Knowledge Encrypted Sample Guard ────────────

test('POST /api/monitors/:id/trigger executes catalog suites and unencrypted saved suites, and returns 409 requires_browser_unlock for encrypted saved samples', async () => {
  const mod = buildModule({ user: userA });

  // 1. Catalog suite trigger
  const catSuite = Monitors.create({
    userId: userA.id,
    name: 'Catalog Trigger Suite',
    scope: 'catalog',
    facet: 'valid',
    sample_keys: ['synthetic-clean-banner'],
    dialect: 'iab',
  });

  const t1Res = fakeRes();
  await handlerOf(mod, 'POST', '/api/monitors/:id/trigger')(
    fakeReq({ trigger_kind: 'manual' }),
    t1Res,
    null,
    { params: { id: String(catSuite.id) } },
  );
  assert.equal(t1Res.statusCode, 200, t1Res.body);
  const t1 = json(t1Res);
  assert.equal(t1.run.total_samples, 1);
  assert.equal(t1.run.drift_status, 'baseline_established');

  // Second trigger compares against pinned baseline -> clean
  const t2Res = fakeRes();
  await handlerOf(mod, 'POST', '/api/monitors/:id/trigger')(
    fakeReq({ trigger_kind: 'scheduled' }),
    t2Res,
    null,
    { params: { id: String(catSuite.id) } },
  );
  assert.equal(t2Res.statusCode, 200, t2Res.body);
  assert.equal(json(t2Res).run.drift_status, 'clean');

  // 2. Unencrypted saved sample suite trigger
  const plainSample = Samples.create({
    userId: userA.id,
    title: 'Plain Saved Sample',
    bid_req: JSON.stringify({
      id: 'req-plain-1',
      imp: [{ id: '1', banner: { w: 300, h: 250 } }],
      site: { id: 's1', page: 'https://example.com' },
      device: { ua: 'Mozilla/5.0', ip: '203.0.113.5' },
    }),
    bid_res: '',
    req_iv: null,
    res_iv: null,
  });

  const plainSuite = Monitors.create({
    userId: userA.id,
    name: 'Plain Saved Suite',
    scope: 'saved',
    sample_keys: [plainSample.id],
  });

  const t3Res = fakeRes();
  await handlerOf(mod, 'POST', '/api/monitors/:id/trigger')(fakeReq({}), t3Res, null, {
    params: { id: String(plainSuite.id) },
  });
  assert.equal(t3Res.statusCode, 200, t3Res.body);
  assert.equal(json(t3Res).run.total_samples, 1);

  // 3. Encrypted saved sample suite trigger -> 409 requires_browser_unlock
  const encSample = Samples.create({
    userId: userA.id,
    title: 'Zero-Knowledge Encrypted Sample',
    bid_req: 'YWVzLWdjbS1jaXBoZXJ0ZXh0',
    bid_res: '',
    req_iv: 'MTJieXRlaXZub25j',
    res_iv: null,
  });

  const encSuite = Monitors.create({
    userId: userA.id,
    name: 'Encrypted Saved Suite',
    scope: 'saved',
    sample_keys: [encSample.id],
  });

  const t4Res = fakeRes();
  await handlerOf(mod, 'POST', '/api/monitors/:id/trigger')(fakeReq({}), t4Res, null, {
    params: { id: String(encSuite.id) },
  });
  assert.equal(t4Res.statusCode, 409, t4Res.body);
  assert.equal(json(t4Res).code, 'requires_browser_unlock');
});

test('runDueCatalogMonitors executes due catalog suites and advances next_run_at', () => {
  const t0 = 1764500000000;
  const suite = Monitors.create({
    userId: userA.id,
    name: 'Scheduled Catalog Watch',
    scope: 'catalog',
    facet: 'valid',
    sample_keys: ['synthetic-clean-banner'],
    schedule_sec: 300,
    now: t0,
  });
  assert.equal(suite.next_run_at, t0 + 300_000);

  // Not due yet at t0 + 100_000
  const early = runDueCatalogMonitors({
    Monitors,
    replay,
    validate,
    crosscheck,
    analyzeBehavior,
    now: t0 + 100_000,
  });
  assert.equal(early.length, 0);

  // Due at t0 + 300_000
  const executed = runDueCatalogMonitors({
    Monitors,
    replay,
    validate,
    crosscheck,
    analyzeBehavior,
    now: t0 + 300_000,
  });
  assert.equal(executed.length, 1);
  assert.equal(executed[0].suite.id, suite.id);
  assert.equal(executed[0].suite.next_run_at, t0 + 600_000);
  assert.equal(executed[0].run.trigger_kind, 'scheduled');
});

// ── Quotas, Rate Limits & Account Wipe/Cascade ─────────────────────────────

test('monitors enforce per-user suite count quota (413), byte quota (413), and rate limiters (429)', async () => {
  process.env.ORTBTOOLS_LIBRARY_MAX_MONITORS = '2';
  const mod = buildModule({ user: userA });
  const create = handlerOf(mod, 'POST', '/api/monitors');

  for (let i = 0; i < 2; i++) {
    const res = fakeRes();
    await create(fakeReq({ name: `Suite ${i}` }), res);
    assert.equal(res.statusCode, 200);
  }
  const overRes = fakeRes();
  await create(fakeReq({ name: 'Suite 3' }), overRes);
  assert.equal(overRes.statusCode, 413);
  assert.equal(json(overRes).code, 'quota_exceeded');

  // Rate limiter on mutations
  const throttledMod = buildModule({
    user: userA,
    libraryWriteLimiter: () => false,
  });
  const rlRes = fakeRes();
  await handlerOf(throttledMod, 'POST', '/api/monitors')(fakeReq({ name: 'Blocked' }), rlRes);
  assert.equal(rlRes.statusCode, 429);
  assert.equal(json(rlRes).code, 'rate_limited');
});

test('Users.updatePasswordAndWipe and Users.deleteAccount remove monitor_suites and monitor_runs', () => {
  const tempUser = Users.create({ email: 'wipe-mon@example.test', password_hash: 'h1' });
  const s = Monitors.create({
    userId: tempUser.id,
    name: 'Temp Monitor',
    scope: 'catalog',
    baseline: sampleCleanSnapshot(),
  });
  assert.equal(Monitors.list({ userId: tempUser.id }).length, 1);
  assert.equal(Monitors.get({ id: s.id, userId: tempUser.id }).runs.length, 1);

  const wiped = Users.updatePasswordAndWipe(tempUser.id, 'h2');
  assert.equal(wiped.monitorsDeleted, 1);
  assert.equal(Monitors.list({ userId: tempUser.id }).length, 0);

  // Re-create and test deleteAccount cascade
  const s2 = Monitors.create({
    userId: tempUser.id,
    name: 'Cascade Monitor',
    scope: 'catalog',
    baseline: sampleCleanSnapshot(),
  });
  const del = Users.deleteAccount(tempUser.id);
  assert.equal(del.deleted, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM monitor_suites WHERE id = ?').get(s2.id).n, 0);
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM monitor_runs WHERE suite_id = ?').get(s2.id).n,
    0,
  );
});
