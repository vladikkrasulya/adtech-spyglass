'use strict';

/**
 * lib/monitor-drift.js — Deterministic Replay Snapshot & Drift Detection Engine.
 *
 * Pure data-to-data functions for:
 *   1. buildSnapshot(replayOut, opts) — extracts derived counts, per-sample
 *      statuses, and finding ID tallies from a replay() result without
 *      retaining any raw BidRequest/BidResponse payload bodies or free-form
 *      message strings.
 *   2. sanitizeSnapshot(raw) — validates and strips a client-submitted
 *      snapshot to its strict closed schema so direct API callers cannot
 *      sneak payload bodies or oversized fields into SQLite.
 *   3. compareSnapshots(baseline, current) — deterministically computes status
 *      transitions, added/removed/changed finding IDs, severity deltas, and
 *      the boolean `alertTriggered` verdict.
 *   4. loadCatalogReplaySamples(opts) — loads curated on-disk fixtures from
 *      `samples/` (filtered by category facet or explicit slugs) into the
 *      `{ bidReq, bidRes, label }` envelope expected by `lib/replay.js`.
 */

const fs = require('fs');
const path = require('path');

const SAMPLES_DIR = path.join(__dirname, '..', 'samples');

const STATUS_RANK = {
  clean: 1,
  ok: 1,
  warnings: 2,
  errors: 3,
  invalid: 4,
  skipped: 0,
};

const ALLOWED_DIALECTS = new Set(['iab', 'ext-rtb', 'inpage-push']);
const ALLOWED_STATUSES = new Set(['clean', 'warnings', 'errors', 'invalid', 'skipped']);
const MAX_SAMPLES = 100;
const MAX_FINDING_IDS = 500;

function nonNegInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function safeId(v, maxLen = 120) {
  const s = String(v == null ? '' : v).trim();
  if (!s || s.length > maxLen) return '';
  return s;
}

/**
 * Extract unique sorted finding IDs and a full finding count map from a replay()
 * result.
 * @param {object} sampleResult
 * @param {Map<string, number>} tally
 * @returns {string[]}
 */
function collectSampleFindingIds(sampleResult, tally) {
  const ids = new Set();
  const add = (f) => {
    if (!f || typeof f.id !== 'string') return;
    const id = safeId(f.id, 120);
    if (!id) return;
    ids.add(id);
    tally.set(id, (tally.get(id) || 0) + 1);
  };
  if (sampleResult.validation && Array.isArray(sampleResult.validation.findings)) {
    for (const f of sampleResult.validation.findings) add(f);
  }
  if (Array.isArray(sampleResult.crosscheck)) {
    for (const f of sampleResult.crosscheck) {
      // Only tally non-ok crosscheck findings (warn / crit) so passing 'ok'
      // checks don't pollute drift alerts.
      if (f && f.level && f.level !== 'ok') add(f);
    }
  }
  if (sampleResult.behavior && Array.isArray(sampleResult.behavior.findings)) {
    for (const f of sampleResult.behavior.findings) add(f);
  }
  return Array.from(ids).sort();
}

/**
 * Build a clean, body-free Replay Snapshot from a `replay()` return value.
 *
 * @param {{ results?: any[], summary?: any }} replayOut
 * @param {{ now?: number, dialect?: string }} [opts]
 */
function buildSnapshot(replayOut, opts = {}) {
  if (!replayOut || typeof replayOut !== 'object') {
    throw new Error('invalid_replay_output');
  }
  const results = Array.isArray(replayOut.results) ? replayOut.results.slice(0, MAX_SAMPLES) : [];
  const sum = replayOut.summary && typeof replayOut.summary === 'object' ? replayOut.summary : {};
  const capturedAt = Number.isFinite(opts.now) ? Number(opts.now) : Date.now();
  const rawDialect = String(opts.dialect || sum.dialect || 'iab');
  const dialect = ALLOWED_DIALECTS.has(rawDialect) ? rawDialect : 'iab';

  const tally = new Map();
  const samples = results.map((r, idx) => {
    const rawLabel = safeId(r && r.label, 160) || `sample:${idx}`;
    const rawKey = safeId(r && (r.key || r.label), 160) || `sample:${idx}`;
    const rawStatus = String((r && r.status) || 'clean');
    const status = ALLOWED_STATUSES.has(rawStatus) ? rawStatus : 'clean';
    const findingIds = collectSampleFindingIds(r || {}, tally);
    return {
      key: rawKey,
      label: rawLabel,
      status,
      errorCount: nonNegInt(r && r.errorCount),
      warningCount: nonNegInt(r && r.warningCount),
      infoCount: nonNegInt(r && r.infoCount),
      critCount: nonNegInt(r && r.critCount),
      findingIds: findingIds.slice(0, MAX_FINDING_IDS),
    };
  });

  /** @type {Record<string, number>} */
  const findingCounts = {};
  const sortedTally = Array.from(tally.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, MAX_FINDING_IDS);
  for (const [id, count] of sortedTally) {
    findingCounts[id] = count;
  }

  const sc = sum.statusCounts && typeof sum.statusCounts === 'object' ? sum.statusCounts : {};
  const tf = sum.totalFindings && typeof sum.totalFindings === 'object' ? sum.totalFindings : {};

  return {
    capturedAt,
    dialect,
    total: nonNegInt(sum.total != null ? sum.total : samples.length),
    accepted: nonNegInt(sum.accepted != null ? sum.accepted : samples.length),
    skipped: nonNegInt(sum.skipped),
    statusCounts: {
      clean: nonNegInt(sc.clean),
      warnings: nonNegInt(sc.warnings),
      errors: nonNegInt(sc.errors),
      invalid: nonNegInt(sc.invalid),
      skipped: nonNegInt(sc.skipped),
    },
    totalFindings: {
      errors: nonNegInt(tf.errors),
      warnings: nonNegInt(tf.warnings),
      info: nonNegInt(tf.info),
      crits: nonNegInt(tf.crits),
    },
    findingCounts,
    samples,
  };
}

/**
 * Validate and sanitize a client-supplied snapshot object so that no raw
 * payload bodies or arbitrary properties can be persisted.
 *
 * @param {any} raw
 * @returns {ReturnType<typeof buildSnapshot> | null}
 */
function sanitizeSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!Array.isArray(raw.samples)) return null;
  const capturedAt = Number.isFinite(Number(raw.capturedAt)) ? Number(raw.capturedAt) : Date.now();
  const rawDialect = String(raw.dialect || 'iab');
  const dialect = ALLOWED_DIALECTS.has(rawDialect) ? rawDialect : 'iab';

  const sc = raw.statusCounts && typeof raw.statusCounts === 'object' ? raw.statusCounts : {};
  const tf = raw.totalFindings && typeof raw.totalFindings === 'object' ? raw.totalFindings : {};

  /** @type {Record<string, number>} */
  const findingCounts = {};
  if (
    raw.findingCounts &&
    typeof raw.findingCounts === 'object' &&
    !Array.isArray(raw.findingCounts)
  ) {
    const keys = Object.keys(raw.findingCounts).sort().slice(0, MAX_FINDING_IDS);
    for (const k of keys) {
      const id = safeId(k, 120);
      const count = nonNegInt(raw.findingCounts[k]);
      if (id && count > 0) findingCounts[id] = count;
    }
  }

  const rawSamples = Array.isArray(raw.samples) ? raw.samples.slice(0, MAX_SAMPLES) : [];
  const samples = rawSamples
    .filter((s) => s && typeof s === 'object')
    .map((s, idx) => {
      const key = safeId(s.key || s.label, 160) || `sample:${idx}`;
      const label = safeId(s.label || s.key, 160) || key;
      const status = ALLOWED_STATUSES.has(String(s.status)) ? String(s.status) : 'clean';
      const findingIds = Array.isArray(s.findingIds)
        ? Array.from(
            new Set(s.findingIds.map((id) => safeId(id, 120)).filter((id) => id.length > 0)),
          )
            .sort()
            .slice(0, MAX_FINDING_IDS)
        : [];
      return {
        key,
        label,
        status,
        errorCount: nonNegInt(s.errorCount),
        warningCount: nonNegInt(s.warningCount),
        infoCount: nonNegInt(s.infoCount),
        critCount: nonNegInt(s.critCount),
        findingIds,
      };
    });

  return {
    capturedAt,
    dialect,
    total: nonNegInt(raw.total != null ? raw.total : samples.length),
    accepted: nonNegInt(raw.accepted != null ? raw.accepted : samples.length),
    skipped: nonNegInt(raw.skipped),
    statusCounts: {
      clean: nonNegInt(sc.clean),
      warnings: nonNegInt(sc.warnings),
      errors: nonNegInt(sc.errors),
      invalid: nonNegInt(sc.invalid),
      skipped: nonNegInt(sc.skipped),
    },
    totalFindings: {
      errors: nonNegInt(tf.errors),
      warnings: nonNegInt(tf.warnings),
      info: nonNegInt(tf.info),
      crits: nonNegInt(tf.crits),
    },
    findingCounts,
    samples,
  };
}

/**
 * Deterministically compare a baseline snapshot against a current snapshot.
 *
 * @param {ReturnType<typeof buildSnapshot> | null} baseline
 * @param {ReturnType<typeof buildSnapshot>} current
 */
function compareSnapshots(baseline, current) {
  const cur = sanitizeSnapshot(current);
  if (!cur) throw new Error('invalid_current_snapshot');
  const base = sanitizeSnapshot(baseline);

  if (!base) {
    return {
      status: 'baseline_established',
      alertTriggered: false,
      deltas: {
        errors: 0,
        warnings: 0,
        info: 0,
        crits: 0,
        cleanSamples: 0,
        errorSamples: 0,
      },
      addedFindings: [],
      removedFindings: [],
      changedFindings: [],
      sampleChanges: [],
    };
  }

  const deltas = {
    errors: cur.totalFindings.errors - base.totalFindings.errors,
    warnings: cur.totalFindings.warnings - base.totalFindings.warnings,
    info: cur.totalFindings.info - base.totalFindings.info,
    crits: cur.totalFindings.crits - base.totalFindings.crits,
    cleanSamples: cur.statusCounts.clean - base.statusCounts.clean,
    errorSamples:
      cur.statusCounts.errors +
      cur.statusCounts.invalid -
      (base.statusCounts.errors + base.statusCounts.invalid),
  };

  const baseFindings = base.findingCounts || {};
  const curFindings = cur.findingCounts || {};
  const allFindingIds = Array.from(
    new Set([...Object.keys(baseFindings), ...Object.keys(curFindings)]),
  ).sort();

  const addedFindings = [];
  const removedFindings = [];
  const changedFindings = [];

  for (const id of allFindingIds) {
    const bCount = nonNegInt(baseFindings[id]);
    const cCount = nonNegInt(curFindings[id]);
    if (bCount === 0 && cCount > 0) {
      addedFindings.push({ id, count: cCount });
    } else if (bCount > 0 && cCount === 0) {
      removedFindings.push({ id, baselineCount: bCount });
    } else if (bCount !== cCount) {
      changedFindings.push({
        id,
        baselineCount: bCount,
        currentCount: cCount,
        delta: cCount - bCount,
      });
    }
  }

  const baseSampleMap = new Map();
  for (const s of base.samples || []) {
    baseSampleMap.set(s.key, s);
  }
  const curSampleMap = new Map();
  for (const s of cur.samples || []) {
    curSampleMap.set(s.key, s);
  }

  const sampleChanges = [];
  let hasSampleRegression = false;
  let hasSampleImprovement = false;

  for (const [key, cSample] of curSampleMap.entries()) {
    const bSample = baseSampleMap.get(key);
    if (!bSample) {
      sampleChanges.push({
        key,
        label: cSample.label,
        fromStatus: 'none',
        toStatus: cSample.status,
        kind: 'added',
      });
      if ((STATUS_RANK[cSample.status] || 0) >= STATUS_RANK.errors) {
        hasSampleRegression = true;
      }
      continue;
    }
    const bRank = STATUS_RANK[bSample.status] || 0;
    const cRank = STATUS_RANK[cSample.status] || 0;
    if (cRank > bRank) {
      hasSampleRegression = true;
      sampleChanges.push({
        key,
        label: cSample.label,
        fromStatus: bSample.status,
        toStatus: cSample.status,
        kind: 'regressed',
      });
    } else if (cRank < bRank) {
      hasSampleImprovement = true;
      sampleChanges.push({
        key,
        label: cSample.label,
        fromStatus: bSample.status,
        toStatus: cSample.status,
        kind: 'improved',
      });
    }
  }

  for (const [key, bSample] of baseSampleMap.entries()) {
    if (!curSampleMap.has(key)) {
      sampleChanges.push({
        key,
        label: bSample.label,
        fromStatus: bSample.status,
        toStatus: 'missing',
        kind: 'missing',
      });
    }
  }

  const blockingIncreased = deltas.errors > 0 || deltas.crits > 0 || deltas.warnings > 0;
  const blockingDecreased =
    (deltas.errors < 0 || deltas.crits < 0 || deltas.warnings < 0) &&
    deltas.errors <= 0 &&
    deltas.crits <= 0 &&
    deltas.warnings <= 0;

  let status = 'clean';
  if (hasSampleRegression || addedFindings.length > 0 || blockingIncreased) {
    status = 'regressed';
  } else if (hasSampleImprovement || (removedFindings.length > 0 && blockingDecreased)) {
    status = 'improved';
  } else if (
    removedFindings.length > 0 ||
    changedFindings.length > 0 ||
    sampleChanges.length > 0 ||
    deltas.info !== 0
  ) {
    status = 'drifted';
  }

  const alertTriggered = status === 'regressed';

  return {
    status,
    alertTriggered,
    deltas,
    addedFindings,
    removedFindings,
    changedFindings,
    sampleChanges,
  };
}

/**
 * Categorize a sample slug using the same rules as `modules/sample/handler.js`.
 * @param {string} slug
 * @returns {'iab'|'valid'|'attack'}
 */
function categorizeSlug(slug) {
  if (slug.startsWith('iab-')) return 'iab';
  if (
    /clean/.test(slug) &&
    !/broken|with-issues|insecure|vpaid-deprecated|invisible|frame-bust|redirect|frozen|heavy|popunder-feed/.test(
      slug,
    )
  ) {
    return 'valid';
  }
  return 'attack';
}

/**
 * Convert a parsed sample JSON object from `samples/<slug>.json` into a
 * `{ bidReq, bidRes, label }` envelope suitable for `replay()`, mirroring
 * `modules/sample/handler.js`.
 *
 * @param {string} slug
 * @param {any} sample
 */
function buildCatalogEnvelope(slug, sample) {
  if (!sample || typeof sample !== 'object' || Array.isArray(sample)) return null;
  const isPlainObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
  const is2xResponse = Array.isArray(sample.seatbid);
  const is30Response = isPlainObj(sample.openrtb) && isPlainObj(sample.openrtb.response);
  const isBidResponse = is2xResponse || is30Response;
  const isBidRequest =
    !isBidResponse &&
    (isPlainObj(sample.openrtb) || Array.isArray(sample.item) || Array.isArray(sample.imp));

  const cleanSample = Object.assign({}, sample);
  delete cleanSample._note;
  const label = `catalog:${slug}`;

  if (isBidRequest) {
    return { key: label, label, bidReq: cleanSample };
  }
  if (is30Response) {
    return { key: label, label, bidRes: cleanSample };
  }

  // Legacy 2.x BidResponse: synthesize matching BidRequest so crosscheck runs
  const firstBid =
    (sample.seatbid && sample.seatbid[0] && sample.seatbid[0].bid && sample.seatbid[0].bid[0]) ||
    {};
  const request = {
    id: typeof sample.id === 'string' && sample.id ? sample.id : 'sample',
    imp: [
      {
        id: firstBid.impid || '1',
        ...(firstBid.mtype === 2
          ? {
              video: {
                mimes: ['video/mp4', 'application/javascript'],
                protocols: [1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14],
                w: firstBid.w || 640,
                h: firstBid.h || 360,
              },
            }
          : {
              banner: {
                w: firstBid.w || 300,
                h: firstBid.h || 250,
              },
            }),
        bidfloor: 0.1,
        bidfloorcur: 'USD',
      },
    ],
    site: {
      id: 'demo-site',
      domain: 'example.com',
      page: 'https://example.com/demo',
      cat: ['IAB1'],
    },
    device: {
      ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      ip: '203.0.113.42',
      devicetype: 2,
    },
    user: { id: 'demo-user' },
    at: 2,
    tmax: 200,
    cur: ['USD'],
  };

  return { key: label, label, bidReq: request, bidRes: cleanSample };
}

/**
 * Load curated catalog samples from `samples/` for server-side monitor execution.
 *
 * @param {{ facet?: string, sampleKeys?: string[] }} [opts]
 */
function loadCatalogReplaySamples(opts = {}) {
  const facet = String(opts.facet || 'all');
  const wantedKeys =
    Array.isArray(opts.sampleKeys) && opts.sampleKeys.length > 0
      ? new Set(opts.sampleKeys.map((k) => String(k).replace(/^catalog:/, '')))
      : null;

  const files = fs
    .readdirSync(SAMPLES_DIR)
    .filter((f) => f.endsWith('.json') && f !== 'behavior-scenarios.json')
    .sort();

  const envelopes = [];
  for (const f of files) {
    const slug = f.replace(/\.json$/, '');
    if (wantedKeys) {
      if (!wantedKeys.has(slug)) continue;
    } else if (facet !== 'all' && categorizeSlug(slug) !== facet) {
      continue;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(SAMPLES_DIR, f), 'utf8'));
      const env = buildCatalogEnvelope(slug, parsed);
      if (env) envelopes.push(env);
    } catch (_e) {
      /* ignore unreadable fixture */
    }
    if (envelopes.length >= MAX_SAMPLES) break;
  }
  return envelopes;
}

module.exports = {
  STATUS_RANK,
  ALLOWED_DIALECTS,
  buildSnapshot,
  sanitizeSnapshot,
  compareSnapshots,
  loadCatalogReplaySamples,
  categorizeSlug,
};
