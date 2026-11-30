'use strict';

/**
 * modules/monitors/handler.js — /api/monitors* route module (034-scheduled-monitor).
 *
 * Scheduled replay monitor suites & drift alert history:
 *   GET    /api/monitors               — list current user's monitor suites
 *   POST   /api/monitors               — create monitor suite
 *   GET    /api/monitors/:id           — fetch suite + bounded run history (up to 50)
 *   PATCH  /api/monitors/:id           — update suite config / schedule / baseline
 *   DELETE /api/monitors/:id           — delete suite and its run history
 *   POST   /api/monitors/:id/runs      — record a completed replay snapshot & compute drift
 *   POST   /api/monitors/:id/trigger   — execute server-side replay for catalog or unencrypted
 *                                        saved suites (returns 409 requires_browser_unlock
 *                                        when saved samples carry AES-GCM req_iv/res_iv)
 *
 * Zero-knowledge privacy boundary (Constitution Principle III / ADR-002):
 *   - No route accepts or persists raw or decrypted BidRequest/BidResponse bodies in SQLite.
 *   - Snapshots submitted to POST /api/monitors/:id/runs are sanitized via sanitizeSnapshot()
 *     inside Monitors.recordRun().
 */

const { readJson, sendJson, sendError } = require('../../lib/http');
const { writeRateLimited } = require('../../lib/library-quota');
const { buildSnapshot, loadCatalogReplaySamples } = require('../../lib/monitor-drift');

/**
 * Execute a server-side replay run for a catalog-scoped monitor suite and
 * persist the resulting snapshot + drift report.
 *
 * @param {{
 *   suite: object,
 *   Monitors: object,
 *   replay: Function,
 *   validate: Function,
 *   crosscheck: Function,
 *   analyzeBehavior: Function,
 *   triggerKind?: 'manual'|'scheduled'|'baseline',
 *   pinBaseline?: boolean,
 *   now?: number,
 * }} opts
 */
function executeCatalogSuiteRun(opts) {
  const {
    suite,
    Monitors,
    replay,
    validate,
    crosscheck,
    analyzeBehavior,
    triggerKind = 'scheduled',
    pinBaseline = false,
    now,
  } = opts;

  const samples = loadCatalogReplaySamples({
    facet: suite.facet,
    sampleKeys: suite.sample_keys,
  });
  if (!samples.length) {
    throw Object.assign(new Error('No catalog samples matched the suite filter'), {
      code: 'samples_empty',
      status: 400,
    });
  }

  const replayOut = replay(samples, {
    validate,
    crosscheck,
    analyzeBehavior,
    locale: 'en',
    dialect: suite.dialect || 'iab',
    maxSamples: 100,
  });
  const snapshot = buildSnapshot(replayOut, {
    dialect: suite.dialect || 'iab',
    now,
  });
  return Monitors.recordRun({
    suiteId: suite.id,
    userId: suite.user_id,
    triggerKind,
    snapshot,
    pinBaseline,
    now,
  });
}

/**
 * Tick helper for the in-process background scheduler: finds due catalog-scoped
 * monitor suites and executes them sequentially.
 *
 * @param {{
 *   Monitors: object,
 *   replay: Function,
 *   validate: Function,
 *   crosscheck: Function,
 *   analyzeBehavior: Function,
 *   now?: number,
 *   limit?: number,
 * }} deps
 */
function runDueCatalogMonitors(deps) {
  const { Monitors, replay, validate, crosscheck, analyzeBehavior, now, limit = 10 } = deps;
  const due = Monitors.listDueCatalogSuites({ now, limit });
  const results = [];
  for (const suite of due) {
    try {
      const recorded = executeCatalogSuiteRun({
        suite,
        Monitors,
        replay,
        validate,
        crosscheck,
        analyzeBehavior,
        triggerKind: 'scheduled',
        now,
      });
      if (recorded) results.push(recorded);
    } catch (_e) {
      // Advance next_run_at via a no-op schedule bump so a misconfigured empty
      // suite does not busy-loop on every scheduler tick.
      try {
        Monitors.update({
          id: suite.id,
          userId: suite.user_id,
          schedule_sec: suite.schedule_sec,
          now,
        });
      } catch (_) {}
    }
  }
  return results;
}

/**
 * @param {{
 *   auth: {
 *     getCurrentUser: (req: import('http').IncomingMessage) => ({id: number}|null),
 *     clientIp?: (req: import('http').IncomingMessage) => string,
 *   },
 *   Monitors: object,
 *   Samples?: object,
 *   libraryWriteLimiter?: (key: string) => boolean,
 *   analyzeLimiter?: (key: string) => boolean,
 *   ANALYZE_MAX_PER_WINDOW?: number,
 *   validate?: Function,
 *   crosscheck?: Function,
 *   analyzeBehavior?: Function,
 *   replay?: Function,
 * }} deps
 */
function createMonitorsModule(deps) {
  const {
    auth,
    Monitors,
    Samples,
    libraryWriteLimiter,
    analyzeLimiter,
    ANALYZE_MAX_PER_WINDOW = 60,
    validate,
    crosscheck,
    analyzeBehavior,
    replay,
  } = deps;

  function requireUser(req, res) {
    const user = auth.getCurrentUser(req);
    if (!user) {
      sendError(res, 401, 'unauthorized', 'Sign in to access monitor suites');
      return null;
    }
    return user;
  }

  function handleList(req, res) {
    const user = requireUser(req, res);
    if (!user) return;
    return sendJson(res, 200, {
      success: true,
      suites: Monitors.list({ userId: user.id }),
    });
  }

  function handleCreate(req, res) {
    const user = requireUser(req, res);
    if (!user) return;
    if (writeRateLimited(libraryWriteLimiter, user, res)) return;
    return readJson(req)
      .then((b) => {
        const suite = Monitors.create({
          name: b.name,
          scope: b.scope !== undefined ? b.scope : 'catalog',
          facet: b.facet !== undefined ? b.facet : 'all',
          sample_keys: b.sample_keys !== undefined ? b.sample_keys : [],
          dialect: b.dialect !== undefined ? b.dialect : 'iab',
          schedule_sec: b.schedule_sec !== undefined ? b.schedule_sec : 0,
          baseline: b.baseline !== undefined ? b.baseline : null,
          userId: user.id,
        });
        sendJson(res, 200, { success: true, suite });
      })
      .catch((e) => sendError(res, e.status || 400, e.code || 'bad_request', e.message));
  }

  function handleGet(req, res, _parsed, match) {
    const user = requireUser(req, res);
    if (!user) return;
    const id = Number(match.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return sendError(res, 400, 'id_invalid', 'id must be a positive integer');
    }
    const found = Monitors.get({ id, userId: user.id });
    if (!found) return sendError(res, 404, 'not_found', 'Monitor suite not found');
    return sendJson(res, 200, {
      success: true,
      suite: found.suite,
      runs: found.runs,
    });
  }

  function handleUpdate(req, res, _parsed, match) {
    const user = requireUser(req, res);
    if (!user) return;
    const id = Number(match.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return sendError(res, 400, 'id_invalid', 'id must be a positive integer');
    }
    if (writeRateLimited(libraryWriteLimiter, user, res)) return;
    return readJson(req)
      .then((b) => {
        const suite = Monitors.update({
          name: b.name,
          scope: b.scope,
          facet: b.facet,
          sample_keys: b.sample_keys,
          dialect: b.dialect,
          schedule_sec: b.schedule_sec,
          baseline: b.baseline,
          id,
          userId: user.id,
        });
        if (!suite) return sendError(res, 404, 'not_found', 'Monitor suite not found');
        sendJson(res, 200, { success: true, suite });
      })
      .catch((e) => sendError(res, e.status || 400, e.code || 'bad_request', e.message));
  }

  function handleDelete(req, res, _parsed, match) {
    const user = requireUser(req, res);
    if (!user) return;
    const id = Number(match.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return sendError(res, 400, 'id_invalid', 'id must be a positive integer');
    }
    const ok = Monitors.delete({ id, userId: user.id });
    return ok
      ? sendJson(res, 200, { success: true })
      : sendError(res, 404, 'not_found', 'Monitor suite not found');
  }

  function handleRecordRun(req, res, _parsed, match) {
    const user = requireUser(req, res);
    if (!user) return;
    const id = Number(match.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return sendError(res, 400, 'id_invalid', 'id must be a positive integer');
    }
    if (writeRateLimited(libraryWriteLimiter, user, res)) return;
    return readJson(req)
      .then((b) => {
        const recorded = Monitors.recordRun({
          suiteId: id,
          userId: user.id,
          triggerKind: b.trigger_kind !== undefined ? b.trigger_kind : 'manual',
          snapshot: b.snapshot,
          pinBaseline: Boolean(b.pin_baseline),
        });
        if (!recorded) return sendError(res, 404, 'not_found', 'Monitor suite not found');
        sendJson(res, 200, {
          success: true,
          suite: recorded.suite,
          run: recorded.run,
        });
      })
      .catch((e) => sendError(res, e.status || 400, e.code || 'bad_request', e.message));
  }

  function handleTrigger(req, res, _parsed, match) {
    const user = requireUser(req, res);
    if (!user) return;
    const id = Number(match.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return sendError(res, 400, 'id_invalid', 'id must be a positive integer');
    }
    if (writeRateLimited(libraryWriteLimiter, user, res)) return;
    const ipKey =
      auth && typeof auth.clientIp === 'function' ? auth.clientIp(req) : String(user.id);
    if (analyzeLimiter && !analyzeLimiter(ipKey)) {
      return sendError(
        res,
        429,
        'rate_limited',
        `Too many replay calls. Try again shortly (limit: ${ANALYZE_MAX_PER_WINDOW}/min/IP).`,
      );
    }

    return readJson(req)
      .then((b) => {
        const found = Monitors.get({ id, userId: user.id });
        if (!found) return sendError(res, 404, 'not_found', 'Monitor suite not found');
        const { suite } = found;
        const triggerKind = b && b.trigger_kind ? b.trigger_kind : 'manual';
        const pinBaseline = Boolean(b && b.pin_baseline);

        if (suite.scope === 'catalog') {
          const recorded = executeCatalogSuiteRun({
            suite,
            Monitors,
            replay,
            validate,
            crosscheck,
            analyzeBehavior,
            triggerKind,
            pinBaseline,
          });
          return sendJson(res, 200, {
            success: true,
            suite: recorded.suite,
            run: recorded.run,
          });
        }

        // Saved-sample scope: can only run server-side if all referenced samples
        // are unencrypted (req_iv == null && res_iv == null). Any encrypted sample
        // requires client-side WebCrypto decryption in an unlocked browser session.
        if (!Samples) {
          return sendError(
            res,
            400,
            'samples_unavailable',
            'Saved samples store is not configured',
          );
        }
        let partnerId;
        if (suite.facet === 'none' || suite.facet === 'unassigned') {
          partnerId = 'unassigned';
        } else if (suite.facet && suite.facet !== 'all') {
          const pid = Number(suite.facet);
          if (Number.isInteger(pid) && pid > 0) partnerId = pid;
        }
        let list = Samples.list({ userId: user.id, partnerId });
        if (Array.isArray(suite.sample_keys) && suite.sample_keys.length > 0) {
          const wanted = new Set(suite.sample_keys.map((k) => String(k)));
          list = list.filter((s) => wanted.has(String(s.id)));
        }
        if (!list.length) {
          return sendError(res, 400, 'samples_empty', 'No saved samples matched the suite filter');
        }

        const replaySamples = [];
        for (const row of list.slice(0, 100)) {
          const full = Samples.get({ id: row.id, userId: user.id });
          if (!full) continue;
          if (full.req_iv != null || full.res_iv != null) {
            return sendError(
              res,
              409,
              'requires_browser_unlock',
              'Saved samples are zero-knowledge encrypted and must be decrypted and replayed in an unlocked browser session.',
            );
          }
          let request;
          let response;
          if (full.bid_req && String(full.bid_req).trim()) {
            try {
              request = JSON.parse(full.bid_req);
            } catch (_) {
              request = full.bid_req;
            }
          }
          if (full.bid_res && String(full.bid_res).trim()) {
            try {
              response = JSON.parse(full.bid_res);
            } catch (_) {
              response = full.bid_res;
            }
          }
          if (request === undefined && response === undefined) continue;
          replaySamples.push({
            key: `saved:${full.id}`,
            label: full.title || `Sample #${full.id}`,
            bidReq: request,
            bidRes: response,
          });
        }

        if (!replaySamples.length) {
          return sendError(
            res,
            400,
            'samples_empty',
            'Saved samples contain no request or response bodies to replay',
          );
        }

        const replayOut = replay(replaySamples, {
          validate,
          crosscheck,
          analyzeBehavior,
          locale: 'en',
          dialect: suite.dialect || 'iab',
          maxSamples: 100,
        });
        const snapshot = buildSnapshot(replayOut, { dialect: suite.dialect || 'iab' });
        const recorded = Monitors.recordRun({
          suiteId: suite.id,
          userId: user.id,
          triggerKind,
          snapshot,
          pinBaseline,
        });
        return sendJson(res, 200, {
          success: true,
          suite: recorded.suite,
          run: recorded.run,
        });
      })
      .catch((e) => sendError(res, e.status || 400, e.code || 'bad_request', e.message));
  }

  return {
    id: 'monitors',
    routes: [
      { method: 'POST', path: '/api/monitors/:id/runs', handler: handleRecordRun },
      { method: 'POST', path: '/api/monitors/:id/trigger', handler: handleTrigger },
      { method: 'GET', path: '/api/monitors', handler: handleList },
      { method: 'POST', path: '/api/monitors', handler: handleCreate },
      { method: 'GET', path: '/api/monitors/:id', handler: handleGet },
      { method: 'PATCH', path: '/api/monitors/:id', handler: handleUpdate },
      { method: 'DELETE', path: '/api/monitors/:id', handler: handleDelete },
    ],
  };
}

module.exports = {
  createMonitorsModule,
  executeCatalogSuiteRun,
  runDueCatalogMonitors,
};
