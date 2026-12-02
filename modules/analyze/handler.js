'use strict';

const log = require('../../lib/logger').child('analyze');
const { TextDecoder } = require('node:util');

/**
 * modules/analyze/handler.js — POST /api/analyze + /api/analyze-behavior.
 *
 * Two routes share one module because they're the human-paste front door:
 *   • /api/analyze         — { bidReq, bidRes } → validation + crosscheck +
 *                            category decode + format detection + per-user
 *                            AnalyzeLog write (auth-gated, metadata only).
 *   • /api/analyze-behavior — runs the behavior engine over an array of
 *                            probe events captured by the in-iframe
 *                            creative-probe.js. Stateless, anonymous-safe.
 *
 * The two routes have separate rate-limiter buckets (analyzeLimiter +
 * behaviorLimiter) because anonymous behavior-analyze is more attractive to
 * fuzzers than the auth-friendly /api/analyze surface — see the comment
 * around BEHAVIOR_MAX_PER_WINDOW in server.js.
 *
 * Factory shape mirrors modules/mirror/handler.js + modules/replay/handler.js:
 * server.js injects closure-scoped helpers (limiters, auth, locale
 * resolvers, core pipeline fns, AnalyzeLog) at boot so this module stays
 * decoupled from server.js internals and testable in isolation.
 *
 * Wiring (in server.js):
 *   const { createAnalyzeModule } = require('./modules/analyze/handler');
 *   router.register(createAnalyzeModule({
 *     analyzeLimiter, behaviorLimiter, auth,
 *     ANALYZE_MAX_PER_WINDOW, BEHAVIOR_MAX_PER_WINDOW,
 *     resolveLocale, resolveDialect,
 *     validate, crosscheck, analyzeBehavior,
 *     extractAllCategories,
    extractDecodedEnums,
    inspectPrivacyAndConsent, detectFormat, unionFormat,
 *     AnalyzeLog,
 *   }));
 */

const { readJson, sendJson, sendError, makeError } = require('../../lib/http');
const { declaredBodyCost } = require('../../lib/byte-budget');
const { readDeclaredContext } = require('../inspection/handler');
// Stage-1 finding→source navigation — additive `finding.location` candidate.
// Pure core module (no payload values, no side regex); side comes from the
// per-pane validate() call context below.
const { attachLocations } = require('../../packages/core/finding-location');
// Stage 5 — Insights: fire-and-forget logging of validation results.
let _logValidation = null;
try {
  ({ logValidation: _logValidation } = require('../../lib/validation-log'));
} catch (_) {}

const BEHAVIOR_ADM_MAX_BYTES = 1024 * 1024;
const BEHAVIOR_ADM_B64_MAX_LENGTH = 4 * Math.ceil(BEHAVIOR_ADM_MAX_BYTES / 3);
const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

// Preserve the legacy flat envelope's display prefix. The additive per-side
// result retains the original messages and uses attached locations for side.
function tagResponseSide(findings) {
  return findings.map((finding) => ({ ...finding, msg: '[response] ' + finding.msg }));
}

function decodeBehaviorAdm(adm, admB64) {
  // `adm` remains accepted for API compatibility. The browser uses adm_b64:
  // its deterministic 4/3 expansion cannot be amplified by JSON escaping.
  if (admB64 === undefined) return typeof adm === 'string' ? adm : '';
  if (
    typeof admB64 !== 'string' ||
    admB64.length > BEHAVIOR_ADM_B64_MAX_LENGTH ||
    admB64.length % 4 !== 0 ||
    !STRICT_BASE64_RE.test(admB64)
  ) {
    throw makeError('invalid_input', 'adm_b64 must be canonical base64 within the 1 MiB limit');
  }
  const bytes = Buffer.from(admB64, 'base64');
  if (bytes.length > BEHAVIOR_ADM_MAX_BYTES || bytes.toString('base64') !== admB64) {
    throw makeError('invalid_input', 'adm_b64 must be canonical base64 within the 1 MiB limit');
  }
  try {
    // Preserve a leading U+FEFF. It is part of the frame body and Core's VAST
    // detector deliberately understands it; TextDecoder strips it unless
    // ignoreBOM is enabled.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (_e) {
    throw makeError('invalid_input', 'adm_b64 must contain valid UTF-8');
  }
}

/**
 * @param {{
 *   analyzeLimiter: (key: string) => boolean,
 *   analyzeBudget?: (key: string, bytes: number) => boolean,
 *   behaviorLimiter: (key: string) => boolean,
 *   auth: {
 *     clientIp: (req: import('http').IncomingMessage) => string,
 *     getCurrentUser: (req: import('http').IncomingMessage) => ({ id: number } | null),
 *   },
 *   ANALYZE_MAX_PER_WINDOW: number,
 *   BEHAVIOR_MAX_PER_WINDOW: number,
 *   resolveLocale: (parsed: URL) => string,
 *   resolveDialect: (parsed: URL) => string,
 *   validate: Function,
 *   crosscheck: Function,
 *   analyzeBehavior: Function,
 *   extractAllCategories: Function,
 *   extractDecodedEnums?: Function,
 *   inspectPrivacyAndConsent?: Function,
 *   detectFormat: Function,
 *   unionFormat: Function,
 *   rollupStatus?: (findings: Array<{level: string}>) => string,
 *   AnalyzeLog: { record: Function },
 *   loadUserDialect?: Function,
 *   getDefaultDialectForUser?: Function,
 *   db?: any,
 *   inspectSchain?: Function,
 *   evaluateDeclaredRoute?: Function,
 * }} deps
 */
function createAnalyzeModule(deps) {
  const {
    analyzeLimiter,
    analyzeBudget,
    behaviorLimiter,
    auth,
    ANALYZE_MAX_PER_WINDOW,
    BEHAVIOR_MAX_PER_WINDOW,
    resolveLocale,
    resolveDialect,
    validate,
    crosscheck,
    analyzeBehavior,
    extractAllCategories,
    extractDecodedEnums,
    inspectPrivacyAndConsent,
    detectFormat,
    unionFormat,
    rollupStatus,
    AnalyzeLog,
    // v8 — User Dialect overlay. Optional; if not injected, fall through
    // to anonymous validation (no per-user suppression of question
    // findings).
    loadUserDialect,
    getDefaultDialectForUser,
    db,
    inspectSchain,
    evaluateDeclaredRoute,
  } = deps;

  function handleAnalyze(req, res, parsed) {
    if (!analyzeLimiter(auth.clientIp(req))) {
      return sendError(
        res,
        429,
        'rate_limited',
        `Too many analyze calls. Try again shortly (limit: ${ANALYZE_MAX_PER_WINDOW}/min/IP).`,
      );
    }
    if (analyzeBudget && !analyzeBudget(auth.clientIp(req), declaredBodyCost(req))) {
      return sendError(
        res,
        429,
        'rate_limited',
        'Too much data analyzed in the last minute. Try again shortly.',
      );
    }
    const locale = resolveLocale(parsed);
    const dialect = resolveDialect(parsed);

    // v8 — Resolve the caller's default user dialect (if any). Failure
    // is soft: log + continue with userDialect:null so anon flows still
    // work.
    let userDialect = null;
    try {
      const u = auth.getCurrentUser(req);
      if (
        u &&
        u.id &&
        typeof getDefaultDialectForUser === 'function' &&
        typeof loadUserDialect === 'function' &&
        db
      ) {
        const did = getDefaultDialectForUser(db, u.id);
        if (did) userDialect = loadUserDialect(db, did);
      }
    } catch (e) {
      log.warn({ err: e }, 'user dialect load failed, continuing without');
    }

    readJson(req)
      .then((body) => {
        const { bidReq, bidRes } = body || {};
        const { declaredSender, declaredRoute } = readDeclaredContext(body || {});
        // bidReq can now be either a parsed JSON object (oRTB BidRequest) OR
        // a URL string (clickunder/teaser/pop GET, decoded by
        // packages/core/decoders/request/). validate() in core handles the
        // string branch internally — handler just needs to admit it.
        const hasReqStr = typeof bidReq === 'string' && bidReq.trim().length > 0;
        const hasReqObj = bidReq && typeof bidReq === 'object' && Object.keys(bidReq).length > 0;
        const hasReq = hasReqStr || hasReqObj;
        // A response was submitted when bidRes is a non-empty object/array OR a
        // present scalar (number/string/boolean). Dropping a scalar as "absent"
        // let a bare `42` pass as a clean no-response; Core's validate() rejects
        // it with payload.invalid_root, and the HTTP contract must surface the
        // same rejection (and crosscheck.no_response) rather than silence it.
        // Same bargain as `bidReqRaw`, for the other pane. The response arrives
        // parsed too, so a duplicate `id`, an integer past 2^53-1 and a raw
        // control character are already gone by the time validate() sees it.
        // Pre-fix neither response branch passed rawText at all, so those three
        // defects were reachable on one side of a transaction and invisible on
        // the other — a bid price spelled 9007199254740993 came back as
        // ...992 and nothing said so.
        const bidResRaw = typeof body.bidResRaw === 'string' ? body.bidResRaw : undefined;
        const hasResRaw = typeof bidResRaw === 'string' && bidResRaw.trim().length > 0;
        const hasResObj =
          bidRes &&
          typeof bidRes === 'object' &&
          (Array.isArray(bidRes) ||
            Object.keys(bidRes).length > 0 ||
            hasResRaw ||
            (!hasReq && bidReq === undefined));
        const hasResScalar = bidRes !== undefined && bidRes !== null && typeof bidRes !== 'object';
        const hasRes = hasResObj || hasResScalar;

        // Optional `opts.disabledRules`: forwarded to validate() / crosscheck()
        // for per-call rule suppression. Accepts string[] of exact ids or
        // trailing-`*` prefixes (e.g. ['imp.*', 'regs.coppa_pii_present']).
        // See packages/core/README.md → "API stability contract".
        const rawDisabled = body && body.opts && body.opts.disabledRules;
        const disabledRules = Array.isArray(rawDisabled)
          ? rawDisabled.filter((r) => typeof r === 'string' && r.length).slice(0, 100)
          : undefined;

        // v0.38.0 — Version Pinning. Caller declares the oRTB version they
        // think they're targeting; if detection lands elsewhere we emit
        // `version.mismatch` (WARNING). Forwarded to validate() only —
        // crosscheck is version-agnostic (semantic alignment between
        // req/res shapes, not field-level checks). Accepts the three
        // pinnable versions; anything else silently ignored by the core.
        const rawExpected =
          body && body.opts && typeof body.opts.expectedVersion === 'string'
            ? body.opts.expectedVersion.trim()
            : null;
        const expectedVersion = rawExpected || undefined;

        // Empty payload is now an explicit 400 instead of a synthetic
        // "unknown_type" finding masquerading as a real validation error.
        if (!hasReq && !hasRes) {
          return sendError(
            res,
            400,
            'empty_payload',
            'Provide bidReq or bidRes (or both) in the request body',
          );
        }

        // Branch on what was actually sent — running validate({}) when only
        // bidRes is present produced a misleading payload.unknown_type error
        // that masked perfectly valid response findings.
        let validation;
        const sides = { request: null, response: null };
        if (hasReq) {
          const reqValidation = validate(bidReq, {
            locale,
            dialect,
            disabledRules,
            expectedVersion,
            userDialect,
            declaredSender,
            // The browser parses before posting, so `bidReq` arrives as an
            // object and the duplicate keys and integer spellings are already
            // gone. `bidReqRaw` carries the text the operator actually pasted;
            // without it those defects are unreachable from here.
            rawText: typeof body.bidReqRaw === 'string' ? body.bidReqRaw : undefined,
          });
          // Side = request (call context), kind = url for string GET requests.
          attachLocations(reqValidation.findings, {
            side: 'request',
            kind: typeof bidReq === 'string' ? 'url' : 'ortb',
            canonical: reqValidation.urlRequest,
          });
          sides.request = reqValidation;
          validation = { ...reqValidation, findings: reqValidation.findings.slice() };
          if (hasRes) {
            const resValidation = validate(bidRes, {
              locale,
              dialect,
              disabledRules,
              expectedVersion,
              userDialect,
              pairReq: bidReq, // inject paired request for floor/currency mismatch plugins
              rawText: bidResRaw,
            });
            attachLocations(resValidation.findings, {
              side: 'response',
              kind:
                typeof bidRes === 'string' && resValidation.type === 'VAST XML' ? 'vast' : 'ortb',
            });
            sides.response = resValidation;
            if (resValidation.findings && resValidation.findings.length) {
              validation.findings = validation.findings.concat(
                tagResponseSide(resValidation.findings),
              );
            }
          }
        } else {
          // Response-only path. Validate bidRes and prefix findings for clarity.
          const resValidation = validate(bidRes, {
            locale,
            dialect,
            disabledRules,
            expectedVersion,
            userDialect,
            rawText: bidResRaw,
          });
          attachLocations(resValidation.findings, {
            side: 'response',
            kind: typeof bidRes === 'string' && resValidation.type === 'VAST XML' ? 'vast' : 'ortb',
          });
          sides.response = resValidation;
          validation = { ...resValidation, findings: tagResponseSide(resValidation.findings) };
        }

        // Recompute status from the union of request+response findings using
        // the core's own rollup (injected via deps) — same semantics as a
        // single validate() call, no drift. Inline fallback kept only for
        // tests that construct the module without the dep.
        validation.status = rollupStatus
          ? rollupStatus(validation.findings || [])
          : (validation.findings || []).some((f) => f.level === 'error')
            ? 'errors'
            : (validation.findings || []).some((f) => f.level === 'warning')
              ? 'warnings'
              : 'clean';

        // Completeness is independent of displayed/filtered warnings. Do not
        // erase a failed response family when the legacy envelope starts with
        // request metadata, or report a filtered incomplete result as clean.
        const incompleteSides = Object.values(sides).filter(
          (side) => side && side.completeness && side.completeness.complete === false,
        );
        if (incompleteSides.length) {
          validation.completeness = {
            complete: false,
            failedFamilies: [
              ...new Set(incompleteSides.flatMap((side) => side.completeness.failedFamilies)),
            ].sort(),
          };
          if (validation.status === 'clean') validation.status = 'warnings';
        }

        // URL-style request (string bidReq) is not in scope for crosscheck /
        // IAB category extraction — those walk oRTB JSON paths. Format
        // detection can use the decoded canonical URL request attached by
        // validate(), so clickunder/pop GETs still get visible format chips.
        const cross =
          hasReqObj && hasRes ? crosscheck(bidReq, bidRes, { locale, dialect, disabledRules }) : [];
        // Crosscheck findings declare primary/related explicitly (per-id
        // descriptors); related pointers derive from the real req/res structure.
        attachLocations(cross, { crosscheck: true, req: bidReq, res: bidRes });

        // Decode IAB Content Taxonomy codes (cat / bcat / pcat / sectioncat
        // / pagecat / bid.cat) into English labels so the frontend can render
        // human text alongside `IAB9-11` etc. without bundling its own dict.
        const categories = {};
        if (hasReqObj) Object.assign(categories, extractAllCategories(bidReq, locale));
        if (hasRes) Object.assign(categories, extractAllCategories(bidRes, locale));

        // Phase 10b — third detection axis (banner/video/audio/native/push/…
        // + web/inapp/ctv/dooh + vast-N/daast). Compute on whichever payloads
        // were sent and union the results; the request side carries
        // imp[].banner|video|audio|native + context, URL requests carry a
        // canonical decoder format, and the response side carries mtype +
        // adm/feed sniffing. A null/empty `format` is a valid outcome — the
        // frontend gates rendering on `confidence`.
        const formatReq = hasReqObj
          ? detectFormat(bidReq, userDialect)
          : hasReqStr && validation && validation.urlRequest
            ? detectFormat(validation.urlRequest, userDialect)
            : null;
        const formatRes = hasRes ? detectFormat(bidRes, userDialect) : null;
        const format = unionFormat(formatReq, formatRes);

        // Per-user usage tracking — METADATA only, never the payload bodies.
        // Skipped for anonymous calls (no user_id). The personal cabinet's
        // Insights section reads aggregates back via /api/account/insights.
        try {
          const currentUser = auth.getCurrentUser(req);
          if (currentUser && currentUser.id) {
            const findings = (validation && validation.findings) || [];
            const errs = findings.filter((f) => f.level === 'error').length;
            const warns = findings.filter((f) => f.level === 'warning').length;
            const fmt =
              format && format.formats && format.formats.length
                ? format.formats.length === 1
                  ? format.formats[0]
                  : 'multi'
                : null;
            AnalyzeLog.record({
              userId: currentUser.id,
              payloadType: hasReq && hasRes ? 'both' : hasReq ? 'request' : 'response',
              version:
                validation && validation.version && validation.version.version
                  ? validation.version.version
                  : null,
              status: validation && validation.status ? validation.status : 'unknown',
              format: fmt,
              findingCount: findings.length,
              errorCount: errs,
              warningCount: warns,
            });
          }
        } catch (e) {
          // Tracking failure must never break the response. Log + continue.
          log.error({ err: e }, 'analyze-log record failed');
        }

        sendJson(res, 200, {
          success: true,
          validation,
          sides,
          crosscheck: cross,
          meta: {
            locale,
            dialect,
            categories,
            format,
            ...(typeof extractDecodedEnums === 'function'
              ? {
                  enums: extractDecodedEnums(
                    hasReqObj ? bidReq : null,
                    hasRes && typeof bidRes === 'object' ? bidRes : null,
                    locale,
                  ),
                }
              : {}),
            ...(typeof inspectPrivacyAndConsent === 'function' && hasReqObj
              ? { consent: inspectPrivacyAndConsent(bidReq, locale) }
              : {}),
          },
          ...(declaredSender || declaredRoute
            ? {
                inspection: {
                  ...(declaredSender && inspectSchain
                    ? { schain: inspectSchain(bidReq, { locale, declaredSender }) }
                    : {}),
                  ...(declaredRoute && evaluateDeclaredRoute
                    ? { route: evaluateDeclaredRoute(bidReq, declaredRoute, { locale }) }
                    : {}),
                },
              }
            : {}),
        });

        // Stage 5 — log to analytics.validation_logs after response is sent.
        // process.nextTick ensures response flushes before this runs.
        if (_logValidation) {
          process.nextTick(() => {
            try {
              const findings = (validation && validation.findings) || [];
              const errCnt = findings.filter((f) => f.level === 'error').length;
              const warnCnt = findings.filter((f) => f.level === 'warning').length;
              const infoCnt = findings.filter((f) => f.level === 'info').length;
              const fmtArr =
                format && format.formats && format.formats.length ? format.formats : [];
              const fmtStr =
                fmtArr.length === 1 ? fmtArr[0] : fmtArr.length > 1 ? 'multi' : 'unknown';
              const verStr =
                validation && validation.version && validation.version.version
                  ? String(validation.version.version)
                  : 'unknown';
              _logValidation({
                format: fmtStr,
                version: verStr,
                has_errors: errCnt > 0 ? 1 : 0,
                error_count: errCnt,
                warning_count: warnCnt,
                info_count: infoCnt,
                source: 'analyze',
              });
            } catch (_) {
              /* silent */
            }
          });
        }
      })
      .catch((e) => sendError(res, 400, e.code || 'bad_request', e.message));
  }

  function handleAnalyzeBehavior(req, res, parsed) {
    if (!behaviorLimiter(auth.clientIp(req))) {
      return sendError(
        res,
        429,
        'rate_limited',
        `Too many behavior-analyze calls. Try again shortly (limit: ${BEHAVIOR_MAX_PER_WINDOW}/min/IP).`,
      );
    }
    const locale = resolveLocale(parsed);
    readJson(req)
      .then(({ events, adm, adm_b64: admB64, adm_truncated: admTruncated }) => {
        if (!Array.isArray(events)) {
          return sendError(res, 400, 'invalid_input', 'events array is required');
        }
        if (admTruncated !== undefined && typeof admTruncated !== 'boolean') {
          return sendError(res, 400, 'invalid_input', 'adm_truncated must be boolean');
        }
        // Server-side events cap (v0.25.0; head-only → head+tail in
        // v0.37.1 after Pro-audit P1-003). Probe-side already emits
        // summarised events (one click_burst per burst, not one per
        // click), so a real session tops out at ~100 events. A caller
        // bypassing the probe and POSTing a flood directly would
        // otherwise burn CPU in the rules loop.
        //
        // Why head+tail and not head-only: malicious flooding can
        // intentionally pad with thousands of benign mousemove events
        // up front to push the real fraud signal (auto_redirect,
        // frame_bust) past the head boundary — head-slice would then
        // return status:clean. Sampling both ends preserves the
        // probe_ready handshake (always at index 0) AND the latest
        // events (where the fraud action most often sits). A 50/50
        // split keeps total within MAX_EVENTS while exercising both
        // boundaries of the timeline.
        const MAX_EVENTS = 1000;
        const HEAD_SAMPLE = 500;
        const TAIL_SAMPLE = 500;
        const truncated = events.length > MAX_EVENTS;
        const capped = truncated
          ? events.slice(0, HEAD_SAMPLE).concat(events.slice(-TAIL_SAMPLE))
          : events;

        // Phase 6: optional legacy `adm` or canonical UTF-8 `adm_b64` carries
        // the creative source for static-payload analysis (obfuscation,
        // miner/XSS patterns, entropy). Callers that omit both retain the
        // runtime-only pipeline.
        const creativeAdm = decodeBehaviorAdm(adm, admB64);
        const r = analyzeBehavior(capped, {
          locale,
          adm: creativeAdm,
        });
        sendJson(res, 200, {
          success: true,
          findings: r.findings,
          status: r.status,
          eventCount: r.eventCount,
          meta: {
            locale,
            truncated,
            maxEvents: MAX_EVENTS,
            admTruncated: admTruncated === true,
          },
        });
      })
      .catch((e) => sendError(res, e.status || 400, e.code || 'bad_request', e.message));
  }

  return {
    id: 'analyze',
    routes: [
      { method: 'POST', path: '/api/analyze', handler: handleAnalyze },
      { method: 'POST', path: '/api/analyze-behavior', handler: handleAnalyzeBehavior },
    ],
  };
}

module.exports = { createAnalyzeModule };
