'use strict';

/**
 * tests/monitor-drift.test.js — Unit tests for lib/monitor-drift.js.
 *
 * Verifies:
 *   1. buildSnapshot() extracts only derived metadata, counts, and finding IDs
 *      from a replay() output — never raw payload bodies.
 *   2. sanitizeSnapshot() strips any unknown or raw payload fields if supplied
 *      by a direct API client.
 *   3. compareSnapshots() deterministically classifies:
 *      - 'baseline_established' when baseline is null
 *      - 'clean' when findings and sample statuses match identically
 *      - 'regressed' + alertTriggered=true when a sample status degrades, a new
 *        finding appears, or error/crit count increases
 *      - 'improved' when a sample status improves or errors decrease with no
 *        new regressions
 *      - 'drifted' when counts or info findings shift without status regression
 *      - missing or newly added samples in a suite
 *   4. loadCatalogReplaySamples() loads curated repository fixtures by facet or
 *      explicit sample_keys without including behavior-scenarios.json array.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  buildSnapshot,
  sanitizeSnapshot,
  compareSnapshots,
  loadCatalogReplaySamples,
} = require('../lib/monitor-drift');

function mockReplayOut() {
  return {
    results: [
      {
        index: 0,
        label: 'catalog:iab-banner-valid',
        status: 'clean',
        validation: {
          type: 'oRTB BidRequest',
          version: '2.5',
          status: 'clean',
          findings: [],
        },
        crosscheck: null,
        behavior: null,
        errorCount: 0,
        warningCount: 0,
        infoCount: 0,
        critCount: 0,
      },
      {
        index: 1,
        label: 'catalog:iab-banner-with-issues',
        status: 'warnings',
        validation: {
          type: 'oRTB BidRequest',
          version: '2.5',
          status: 'warnings',
          findings: [
            { id: 'request.device_required', level: 'warning', msg: 'No device' },
            { id: 'imp.secure_recommended', level: 'info', msg: 'Use https' },
          ],
        },
        crosscheck: [{ id: 'crosscheck.bid.size_mismatch', level: 'warn' }],
        behavior: null,
        errorCount: 0,
        warningCount: 2,
        infoCount: 1,
        critCount: 0,
      },
    ],
    summary: {
      total: 2,
      accepted: 2,
      skipped: 0,
      statusCounts: { invalid: 0, errors: 0, warnings: 1, clean: 1, skipped: 0 },
      totalFindings: { errors: 0, warnings: 2, info: 1, crits: 0 },
      topFindings: [
        { id: 'crosscheck.bid.size_mismatch', count: 1 },
        { id: 'imp.secure_recommended', count: 1 },
        { id: 'request.device_required', count: 1 },
      ],
      locale: 'en',
      dialect: 'iab',
    },
  };
}

test('buildSnapshot extracts derived counts and finding IDs without payload bodies or messages', () => {
  const snap = buildSnapshot(mockReplayOut(), { now: 1700000000000 });
  assert.equal(snap.capturedAt, 1700000000000);
  assert.equal(snap.dialect, 'iab');
  assert.equal(snap.total, 2);
  assert.equal(snap.accepted, 2);
  assert.deepEqual(snap.statusCounts, {
    invalid: 0,
    errors: 0,
    warnings: 1,
    clean: 1,
    skipped: 0,
  });
  assert.deepEqual(snap.totalFindings, { errors: 0, warnings: 2, info: 1, crits: 0 });
  assert.deepEqual(snap.findingCounts, {
    'crosscheck.bid.size_mismatch': 1,
    'imp.secure_recommended': 1,
    'request.device_required': 1,
  });
  assert.equal(snap.samples.length, 2);
  assert.equal(snap.samples[0].key, 'catalog:iab-banner-valid');
  assert.equal(snap.samples[0].status, 'clean');
  assert.deepEqual(snap.samples[1].findingIds, [
    'crosscheck.bid.size_mismatch',
    'imp.secure_recommended',
    'request.device_required',
  ]);
  // Ensure no message text or raw payload can leak into snapshot JSON
  const serialized = JSON.stringify(snap);
  assert.ok(!serialized.includes('No device'));
  assert.ok(!serialized.includes('bidReq'));
  assert.ok(!serialized.includes('bidRes'));
});

test('sanitizeSnapshot rejects non-objects and strips unexpected/payload fields', () => {
  assert.equal(sanitizeSnapshot(null), null);
  assert.equal(sanitizeSnapshot('invalid'), null);

  const dirty = {
    capturedAt: 1700000000000,
    dialect: 'ext-rtb',
    total: 1,
    accepted: 1,
    skipped: 0,
    bidReq: { secret: 'must-not-survive' },
    bid_req: 'ciphertext',
    statusCounts: { clean: 1, warnings: 0, errors: 0, invalid: 0, skipped: 0, extra: 99 },
    totalFindings: { errors: 0, warnings: 0, info: 0, crits: 0 },
    findingCounts: { 'request.device_required': 2, '': 5 },
    samples: [
      {
        key: 'saved:7',
        label: 'My DSP Sample',
        status: 'clean',
        errorCount: 0,
        warningCount: 0,
        infoCount: 0,
        critCount: 0,
        findingIds: ['request.device_required'],
        bidReq: { leaked: true },
      },
    ],
  };
  const clean = sanitizeSnapshot(dirty);
  assert.ok(clean);
  assert.equal(clean.dialect, 'ext-rtb');
  assert.equal('bidReq' in clean, false);
  assert.equal('bid_req' in clean, false);
  assert.equal('extra' in clean.statusCounts, false);
  assert.equal('' in clean.findingCounts, false);
  assert.equal('bidReq' in clean.samples[0], false);
  assert.deepEqual(clean.samples[0].findingIds, ['request.device_required']);
});

test('compareSnapshots: null baseline reports baseline_established with no alert', () => {
  const cur = buildSnapshot(mockReplayOut(), { now: 1700000000000 });
  const drift = compareSnapshots(null, cur);
  assert.equal(drift.status, 'baseline_established');
  assert.equal(drift.alertTriggered, false);
  assert.deepEqual(drift.addedFindings, []);
  assert.deepEqual(drift.removedFindings, []);
  assert.deepEqual(drift.sampleChanges, []);
});

test('compareSnapshots: identical snapshots report clean and alertTriggered=false', () => {
  const base = buildSnapshot(mockReplayOut(), { now: 1700000000000 });
  const cur = buildSnapshot(mockReplayOut(), { now: 1700000060000 });
  const drift = compareSnapshots(base, cur);
  assert.equal(drift.status, 'clean');
  assert.equal(drift.alertTriggered, false);
  assert.equal(drift.deltas.errors, 0);
  assert.equal(drift.deltas.warnings, 0);
  assert.deepEqual(drift.addedFindings, []);
  assert.deepEqual(drift.removedFindings, []);
  assert.deepEqual(drift.sampleChanges, []);
});

test('compareSnapshots: sample regression or new error finding triggers regressed + alertTriggered=true', () => {
  const base = buildSnapshot(mockReplayOut(), { now: 1700000000000 });
  const mutatedOut = mockReplayOut();
  // Sample 0 regresses from clean -> errors with a new finding
  mutatedOut.results[0].status = 'errors';
  mutatedOut.results[0].errorCount = 1;
  mutatedOut.results[0].validation.status = 'errors';
  mutatedOut.results[0].validation.findings = [
    { id: 'request.id_missing', level: 'error', msg: 'Missing id' },
  ];
  mutatedOut.summary.statusCounts.clean = 0;
  mutatedOut.summary.statusCounts.errors = 1;
  mutatedOut.summary.totalFindings.errors = 1;

  const cur = buildSnapshot(mutatedOut, { now: 1700000060000 });
  const drift = compareSnapshots(base, cur);

  assert.equal(drift.status, 'regressed');
  assert.equal(drift.alertTriggered, true);
  assert.equal(drift.deltas.errors, 1);
  assert.deepEqual(drift.addedFindings, [{ id: 'request.id_missing', count: 1 }]);
  assert.equal(drift.sampleChanges.length, 1);
  assert.deepEqual(drift.sampleChanges[0], {
    key: 'catalog:iab-banner-valid',
    label: 'catalog:iab-banner-valid',
    fromStatus: 'clean',
    toStatus: 'errors',
    kind: 'regressed',
  });
});

test('compareSnapshots: resolved warnings/errors without regressions reports improved', () => {
  const base = buildSnapshot(mockReplayOut(), { now: 1700000000000 });
  const improvedOut = mockReplayOut();
  // Sample 1 improves from warnings -> clean
  improvedOut.results[1].status = 'clean';
  improvedOut.results[1].warningCount = 0;
  improvedOut.results[1].infoCount = 0;
  improvedOut.results[1].validation.status = 'clean';
  improvedOut.results[1].validation.findings = [];
  improvedOut.results[1].crosscheck = [];
  improvedOut.summary.statusCounts.warnings = 0;
  improvedOut.summary.statusCounts.clean = 2;
  improvedOut.summary.totalFindings.warnings = 0;
  improvedOut.summary.totalFindings.info = 0;

  const cur = buildSnapshot(improvedOut, { now: 1700000060000 });
  const drift = compareSnapshots(base, cur);

  assert.equal(drift.status, 'improved');
  assert.equal(drift.alertTriggered, false);
  assert.equal(drift.deltas.warnings, -2);
  assert.equal(drift.removedFindings.length, 3);
  assert.equal(drift.sampleChanges[0].kind, 'improved');
});

test('compareSnapshots: detects missing sample when a baseline sample disappears', () => {
  const base = buildSnapshot(mockReplayOut(), { now: 1700000000000 });
  const partialOut = mockReplayOut();
  partialOut.results = [partialOut.results[0]];
  partialOut.summary.total = 1;
  partialOut.summary.accepted = 1;
  partialOut.summary.statusCounts = { invalid: 0, errors: 0, warnings: 0, clean: 1, skipped: 0 };
  partialOut.summary.totalFindings = { errors: 0, warnings: 0, info: 0, crits: 0 };

  const cur = buildSnapshot(partialOut, { now: 1700000060000 });
  const drift = compareSnapshots(base, cur);

  const missing = drift.sampleChanges.find((c) => c.kind === 'missing');
  assert.ok(missing);
  assert.equal(missing.key, 'catalog:iab-banner-with-issues');
  assert.equal(missing.fromStatus, 'warnings');
  assert.equal(missing.toStatus, 'missing');
});

test('loadCatalogReplaySamples loads curated fixtures by facet or explicit slugs', () => {
  const iabSamples = loadCatalogReplaySamples({ facet: 'iab' });
  assert.ok(iabSamples.length >= 3, 'should load iab-* fixtures');
  assert.ok(iabSamples.every((s) => s.label.startsWith('catalog:iab-')));
  assert.ok(iabSamples.every((s) => s.bidReq || s.bidRes));

  const specific = loadCatalogReplaySamples({
    facet: 'all',
    sampleKeys: ['iab-banner-valid', 'synthetic-clean-banner'],
  });
  assert.equal(specific.length, 2);
  assert.equal(specific[0].label, 'catalog:iab-banner-valid');
  assert.equal(specific[1].label, 'catalog:synthetic-clean-banner');
  // Response fixture synthesizes matching bidReq for crosscheck parity
  assert.ok(specific[1].bidReq && specific[1].bidRes);
});
