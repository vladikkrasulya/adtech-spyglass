'use strict';

/**
 * modules/vast-unwrap/handler.js — POST /api/vast/unwrap
 *
 * Server-side recursive VAST Wrapper unwrapper. Auth-gated and rate-limited
 * so anonymous callers cannot trigger outbound fetches from our origin.
 */

const { readJson, sendJson, sendError } = require('../../lib/http');
const { fetchSafeText } = require('../../lib/safe-text-fetch');
const { parseVastTimeline } = require('../../packages/core/vast-timeline');
const { validateVast, isVastShape } = require('../../packages/core/rules-vast');
const { detectVastVersion } = require('../../packages/core/vast-shape');
const { resolve } = require('../../packages/core/messages');
const log = require('../../lib/logger').child('vast-unwrap');

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_XML_INPUT_BYTES = 512 * 1024;
const MAX_URL_LENGTH = 2048;
const MAX_HOP_BYTES = 512 * 1024;
const MAX_TERMINAL_XML_CHARS = 256 * 1024;
const OVERALL_BUDGET_MS = 12_000;
const PER_HOP_TIMEOUT_MS = 5000;

function safeHost(rawUrl) {
  try {
    return new URL(String(rawUrl)).host;
  } catch (_) {
    return '';
  }
}

function toOptInt(val) {
  if (typeof val === 'number') return Number.isFinite(val) && val >= 0 ? Math.trunc(val) : null;
  if (typeof val !== 'string' || !val.trim()) return null;
  const n = Number.parseInt(val.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function decodeBasicXmlEntities(str) {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function stripCdata(raw) {
  const trimmed = String(raw || '').trim();
  const m = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(trimmed);
  return m ? m[1].trim() : decodeBasicXmlEntities(trimmed);
}

/**
 * Linear-time scan for `<tag>...</tag>` text occurrences (bounded, no regex backtracking).
 * @param {string} xml
 * @param {string} tagName
 * @returns {string[]}
 */
function extractTagTexts(xml, tagName) {
  const lower = xml.toLowerCase();
  const openNeedle = '<' + tagName.toLowerCase();
  const closeNeedle = '</' + tagName.toLowerCase() + '>';
  const results = [];
  let i = 0;

  while ((i = lower.indexOf(openNeedle, i)) !== -1) {
    const after = lower.charCodeAt(i + openNeedle.length);
    const isWordChar =
      (after >= 97 && after <= 122) || (after >= 48 && after <= 57) || after === 95;
    if (isWordChar) {
      i += openNeedle.length;
      continue;
    }
    const gt = xml.indexOf('>', i + openNeedle.length);
    if (gt === -1) break;
    if (xml[gt - 1] === '/') {
      results.push('');
      i = gt + 1;
      continue;
    }
    const close = lower.indexOf(closeNeedle, gt + 1);
    if (close === -1) break;
    results.push(stripCdata(xml.slice(gt + 1, close)));
    i = close + closeNeedle.length;
  }
  return results;
}

function countOpenTag(xml, tagName) {
  const lower = xml.toLowerCase();
  const needle = '<' + tagName.toLowerCase();
  let count = 0;
  let i = 0;
  while ((i = lower.indexOf(needle, i)) !== -1) {
    const after = lower.charCodeAt(i + needle.length);
    const isWordChar =
      (after >= 97 && after <= 122) || (after >= 48 && after <= 57) || after === 95;
    if (isWordChar) {
      i += needle.length;
      continue;
    }
    const gt = xml.indexOf('>', i + needle.length);
    if (gt === -1) break;
    count++;
    i = gt + 1;
  }
  return count;
}

function hasElement(xml, tagName) {
  return countOpenTag(xml, tagName) > 0;
}

/**
 * Inspect one VAST XML payload into hop metadata + next wrapper URI + mediaFiles.
 */
function inspectVastHop(xml, hopNumber, url, latencyMs, locale) {
  const parsed = parseVastTimeline(xml);
  const rawFindings = isVastShape(xml) ? validateVast(xml, 'vast') : [];
  const findings = rawFindings.map((f) => ({
    id: f.id,
    level: f.level,
    msg: resolve(f.id, f.params, locale),
  }));

  const adSystemList = extractTagTexts(xml, 'AdSystem');
  const adSystem = adSystemList.find(Boolean) || null;
  const errors = countOpenTag(xml, 'Error');

  if (parsed.ok) {
    const primaryAd =
      parsed.ads.find((a) => a.type === 'wrapper') ||
      parsed.ads.find((a) => a.type === 'inline') ||
      parsed.ads[0] ||
      null;

    const kind =
      primaryAd && primaryAd.type === 'wrapper'
        ? 'wrapper'
        : primaryAd && primaryAd.type === 'inline'
          ? 'inline'
          : hasElement(xml, 'Wrapper')
            ? 'wrapper'
            : hasElement(xml, 'InLine')
              ? 'inline'
              : 'error';

    let impressions = 0;
    let trackingEvents = 0;
    let mediaFilesCount = 0;
    const mediaFiles = [];

    for (const ad of parsed.ads) {
      impressions += ad.impressions.length;
      for (const group of ad.trackingEvents) {
        trackingEvents += group.urls.length;
      }
      mediaFilesCount += ad.mediaFiles.length;
      for (const mf of ad.mediaFiles) {
        const attrs = mf.attributes || {};
        mediaFiles.push({
          url: mf.url || '',
          type: attrs.type || null,
          delivery: attrs.delivery || null,
          width: toOptInt(attrs.width),
          height: toOptInt(attrs.height),
          bitrate: toOptInt(attrs.bitrate),
        });
      }
    }

    const nextUri =
      kind === 'wrapper' && primaryAd && primaryAd.vastAdTagUri
        ? primaryAd.vastAdTagUri.url || null
        : null;

    return {
      hop: {
        hop: hopNumber,
        url,
        kind,
        vastVersion: parsed.version || null,
        adSystem,
        latencyMs,
        impressions,
        errors,
        trackingEvents,
        mediaFilesCount,
        findings,
        ...(kind === 'error'
          ? { error: { code: 'vast_no_ad', message: 'No Wrapper or InLine Ad found in VAST' } }
          : {}),
      },
      nextUri,
      mediaFiles,
    };
  }

  // Fallback for real-world VAST with minor XML non-conformance (e.g. unescaped `&` in URL)
  if (!isVastShape(xml)) {
    return {
      hop: {
        hop: hopNumber,
        url,
        kind: 'error',
        vastVersion: null,
        adSystem: null,
        latencyMs,
        impressions: 0,
        errors: 0,
        trackingEvents: 0,
        mediaFilesCount: 0,
        findings: [],
        error: {
          code: parsed.error ? parsed.error.code : 'vast_invalid',
          message: parsed.error ? parsed.error.message : 'Response is not valid VAST XML',
        },
      },
      nextUri: null,
      mediaFiles: [],
    };
  }

  if (parsed.error) {
    findings.unshift({
      id: parsed.error.code,
      level: 'warning',
      msg: parsed.error.message,
    });
  }

  const isWrapper = hasElement(xml, 'Wrapper');
  const isInLine = hasElement(xml, 'InLine');
  const kind = isWrapper ? 'wrapper' : isInLine ? 'inline' : 'error';
  const nextUri = isWrapper ? extractTagTexts(xml, 'VASTAdTagURI').find(Boolean) || null : null;
  const impressions = countOpenTag(xml, 'Impression');
  const trackingEvents = countOpenTag(xml, 'Tracking');
  const mediaFilesCount = countOpenTag(xml, 'MediaFile');

  return {
    hop: {
      hop: hopNumber,
      url,
      kind,
      vastVersion: detectVastVersion(xml),
      adSystem,
      latencyMs,
      impressions,
      errors,
      trackingEvents,
      mediaFilesCount,
      findings,
      ...(kind === 'error'
        ? { error: { code: 'vast_no_ad', message: 'No Wrapper or InLine Ad found in VAST' } }
        : {}),
    },
    nextUri,
    mediaFiles: [],
  };
}

function makeErrorHop(hopNumber, url, latencyMs, code, message) {
  return {
    hop: hopNumber,
    url,
    kind: 'error',
    vastVersion: null,
    adSystem: null,
    latencyMs,
    impressions: 0,
    errors: 0,
    trackingEvents: 0,
    mediaFilesCount: 0,
    findings: [],
    error: { code, message },
  };
}

/**
 * @param {{
 *   auth?: any,
 *   assetLimiter?: (key: string) => boolean,
 *   fetchText?: (url: string, opts?: any) => Promise<{ status: number, finalUrl: string, contentType: string, text: string, bytes: number, redirects: number }>,
 * }} [deps]
 */
function createVastUnwrapModule({ auth, assetLimiter, fetchText } = {}) {
  const doFetch = typeof fetchText === 'function' ? fetchText : fetchSafeText;

  async function handleUnwrap(req, res) {
    const user = auth && auth.getCurrentUser(req);
    if (!user) return sendError(res, 401, 'unauthorized', 'Sign in to unwrap VAST chains');
    if (assetLimiter && !assetLimiter(String(user.id))) {
      return sendError(
        res,
        429,
        'rate_limited',
        'Too many VAST unwrap requests. Try again shortly.',
      );
    }

    res.setHeader('Cache-Control', 'no-store');

    let body;
    try {
      body = await readJson(req, { maxBytes: MAX_BODY_BYTES });
    } catch (e) {
      const code = e && e.code === 'payload_too_large' ? 'payload_too_large' : 'bad_request';
      return sendError(res, code === 'payload_too_large' ? 413 : 400, code, e.message);
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendError(res, 400, 'bad_request', 'Body must be a JSON object');
    }

    const hasXml = typeof body.xml === 'string' && body.xml.trim().length > 0;
    const hasUrl = typeof body.url === 'string' && body.url.trim().length > 0;
    if (!hasXml && !hasUrl) {
      return sendError(res, 400, 'bad_request', 'Provide either xml or url');
    }
    if (hasXml && body.xml.length > MAX_XML_INPUT_BYTES) {
      return sendError(res, 413, 'too_large', 'VAST XML exceeds the input limit');
    }
    if (hasUrl && body.url.trim().length > MAX_URL_LENGTH) {
      return sendError(res, 400, 'url_invalid', 'url is too long');
    }

    const rawDepth = Number.isFinite(Number(body.maxDepth)) ? Math.trunc(Number(body.maxDepth)) : 5;
    const maxDepth = Math.max(1, Math.min(5, rawDepth));
    const locale = ['en', 'uk', 'ru'].includes(body.locale) ? body.locale : 'en';

    const hops = [];
    const visitedUrls = new Set();
    const deadlineAt = Date.now() + OVERALL_BUDGET_MS;

    let currentXml = hasXml ? body.xml : null;
    let currentUrl = hasXml ? null : body.url.trim();
    let wrapperHopsFollowed = 0;
    let terminalXml = null;
    let terminalMediaFiles = [];
    let reachedInline = false;

    try {
      for (;;) {
        let latencyMs = 0;

        if (currentXml === null) {
          if (visitedUrls.has(currentUrl)) {
            hops.push(
              makeErrorHop(
                hops.length + 1,
                currentUrl,
                0,
                'cycle_detected',
                'VAST wrapper cycle detected',
              ),
            );
            break;
          }
          const remainingMs = deadlineAt - Date.now();
          if (remainingMs <= 0) {
            hops.push(
              makeErrorHop(
                hops.length + 1,
                currentUrl,
                0,
                'timeout',
                'Overall VAST unwrap budget exceeded',
              ),
            );
            break;
          }

          visitedUrls.add(currentUrl);
          const startedAt = Date.now();
          try {
            const fetched = await doFetch(currentUrl, {
              maxBytes: MAX_HOP_BYTES,
              timeoutMs: Math.min(PER_HOP_TIMEOUT_MS, remainingMs),
              maxRedirects: 2,
              accept: 'application/xml, text/xml, text/plain;q=0.8',
            });
            latencyMs = Date.now() - startedAt;
            const resolvedUrl = fetched.finalUrl || currentUrl;
            if (resolvedUrl !== currentUrl && visitedUrls.has(resolvedUrl)) {
              hops.push(
                makeErrorHop(
                  hops.length + 1,
                  resolvedUrl,
                  latencyMs,
                  'cycle_detected',
                  'VAST wrapper redirect cycle detected',
                ),
              );
              break;
            }
            visitedUrls.add(resolvedUrl);
            currentUrl = resolvedUrl;
            currentXml = fetched.text;
          } catch (e) {
            latencyMs = Date.now() - startedAt;
            const code = e && e.code ? e.code : 'upstream_failed';
            log.warn({ code, host: safeHost(currentUrl) }, 'vast unwrap hop fetch failed');
            hops.push(
              makeErrorHop(
                hops.length + 1,
                currentUrl,
                latencyMs,
                code,
                (e && e.message) || 'Failed to fetch VAST wrapper hop',
              ),
            );
            break;
          }
        }

        const inspected = inspectVastHop(
          currentXml,
          hops.length + 1,
          currentUrl,
          latencyMs,
          locale,
        );
        hops.push(inspected.hop);
        terminalXml = currentXml.slice(0, MAX_TERMINAL_XML_CHARS);
        terminalMediaFiles = inspected.mediaFiles;

        if (inspected.hop.kind === 'inline') {
          reachedInline = true;
          break;
        }
        if (inspected.hop.kind !== 'wrapper' || !inspected.nextUri) {
          break;
        }
        if (wrapperHopsFollowed >= maxDepth) {
          break;
        }

        wrapperHopsFollowed++;
        currentUrl = inspected.nextUri;
        currentXml = null;
      }

      let totalImpressions = 0;
      let totalErrorUrls = 0;
      let totalTrackingEvents = 0;
      for (const h of hops) {
        totalImpressions += h.impressions;
        totalErrorUrls += h.errors;
        totalTrackingEvents += h.trackingEvents;
      }

      return sendJson(res, 200, {
        ok: true,
        reachedInline,
        totalHops: hops.length,
        totalImpressions,
        totalErrorUrls,
        totalTrackingEvents,
        hops,
        terminalXml,
        terminalMediaFiles,
      });
    } catch (e) {
      const code = e && e.code ? e.code : 'upstream_failed';
      log.warn({ code, host: safeHost(currentUrl) }, 'vast unwrap failed');
      return sendError(res, 424, code, (e && e.message) || 'Could not unwrap VAST chain');
    }
  }

  return {
    id: 'vast-unwrap',
    routes: [{ method: 'POST', path: '/api/vast/unwrap', handler: handleUnwrap }],
  };
}

module.exports = { createVastUnwrapModule, inspectVastHop };
