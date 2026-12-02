/**
 * @fileoverview Pure HAR 1.2 & NDJSON traffic bundle parser and Prebid `ext.prebid`
 * diagnostic inspector. Zero DOM dependency — directly importable in both browser
 * ES modules and Node tests.
 */

const MAX_BUNDLE_BYTES = 50 * 1024 * 1024;
const MAX_HAR_ENTRIES = 500;
const MAX_NDJSON_RECORDS = 1000;
const MAX_LOG_CANDIDATES_PER_LINE = 64;

const RTB_QUERY_PARAMS = new Set(['auid', 'zoneid', 'pub', 'bidfloor', 'schain', 'openrtb']);

const LEGACY_IMP_EXT_IGNORE = new Set(['gpid', 'tid', 'data', 'ae', 'skadn', 'prebid']);

/**
 * @typedef {'ortb-pair' | 'prebid-pbs' | 'vast' | 'no-bid' | 'request-only' | 'response-only'} TransactionKind
 */

/**
 * @typedef {Object} TransactionSummary
 * @property {string | null} reqId
 * @property {TransactionKind} kind
 * @property {number} impCount
 * @property {number} bidCount
 * @property {number | null} topPrice
 * @property {string | null} currency
 * @property {string[]} bidders
 */

/**
 * @typedef {Object} NormalizedTransaction
 * @property {number} index
 * @property {'har' | 'ndjson'} source
 * @property {string} method
 * @property {string} url
 * @property {string} host
 * @property {string} pathname
 * @property {number | null} status
 * @property {number | null} latencyMs
 * @property {string} requestText
 * @property {string} responseText
 * @property {TransactionSummary} summary
 */

/**
 * @typedef {Object} ParseBundleSuccess
 * @property {true} ok
 * @property {'har' | 'ndjson'} format
 * @property {number} totalScanned
 * @property {NormalizedTransaction[]} transactions
 */

/**
 * @typedef {Object} ParseBundleFailure
 * @property {false} ok
 * @property {string} error
 */

/**
 * @typedef {Object} PrebidDiagnostics
 * @property {boolean} detected
 * @property {Array<{ impId: string, bidders: string[] }>} bidders
 * @property {Array<{ bidder: string, ms: number }>} latencies
 * @property {Array<{ bidder: string, messages: string[] }>} errors
 * @property {Array<{ bidder: string, messages: string[] }>} warnings
 * @property {Array<{
 *   bidId: string,
 *   impId: string,
 *   seat: string,
 *   price: number,
 *   dealId: string | null,
 *   mediaType: string | null,
 *   targeting: Record<string, string>
 * }>} winningTargeting
 * @property {{
 *   hasCache: boolean,
 *   hasTargeting: boolean,
 *   aliases: Record<string, string>,
 *   storedRequestId: string | null
 * }} config
 */

/**
 * @param {unknown} val
 * @returns {val is Record<string, any>}
 */
function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * @param {string} text
 * @returns {Record<string, any> | any[] | null}
 */
function tryParseJson(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Decode UTF-8 string from base64 in both Node and browser environments.
 * @param {string} b64
 * @returns {string}
 */
function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean) return '';
  try {
    const NodeBuffer = /** @type {any} */ (globalThis).Buffer;
    if (NodeBuffer && typeof NodeBuffer.from === 'function') {
      return NodeBuffer.from(clean, 'base64').toString('utf8');
    }
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  } catch {
    return String(b64 || '');
  }
}

/**
 * @param {unknown} text
 * @returns {boolean}
 */
function isVastText(text) {
  if (typeof text !== 'string') return false;
  return /<VAST(?:\s|>)/i.test(text);
}

/**
 * Extract the `<VAST...>...</VAST>` slice from a log line if present.
 * @param {string} line
 * @returns {string | null}
 */
function extractVastSlice(line) {
  if (typeof line !== 'string') return null;
  const fullMatch = /<VAST\b[\s\S]*?<\/VAST>/i.exec(line);
  if (fullMatch) return fullMatch[0].trim();
  const startMatch = /<VAST\b[\s\S]*$/i.exec(line);
  if (startMatch) return startMatch[0].trim();
  return null;
}

/**
 * Unwrap OpenRTB 3.0 `{ openrtb: { request | response } }` or return object directly.
 * @param {Record<string, any> | null} obj
 * @param {'request' | 'response'} side
 * @returns {Record<string, any> | null}
 */
function unwrapOrtbPayload(obj, side) {
  if (!isPlainObject(obj)) return null;
  if (isPlainObject(obj.openrtb)) {
    if (side === 'request' && isPlainObject(obj.openrtb.request)) {
      return obj.openrtb.request;
    }
    if (side === 'response' && isPlainObject(obj.openrtb.response)) {
      return obj.openrtb.response;
    }
  }
  return obj;
}

/**
 * Check whether an object looks like an AdTech / OpenRTB / Prebid request.
 * @param {Record<string, any> | null} obj
 * @returns {boolean}
 */
function isAdRequestObject(obj) {
  if (!isPlainObject(obj)) return false;
  if (isPlainObject(obj.openrtb) && isPlainObject(obj.openrtb.request)) return true;
  if (Array.isArray(obj.imp) || Array.isArray(obj.item)) return true;
  if (Array.isArray(obj.ad_units) || isPlainObject(obj.ad_units)) return true;
  if (
    isPlainObject(obj.ext) &&
    isPlainObject(obj.ext.prebid) &&
    !Array.isArray(obj.seatbid) &&
    obj.nbr == null
  ) {
    return true;
  }
  return false;
}

/**
 * Check whether an object looks like an AdTech / OpenRTB / Prebid response.
 * @param {Record<string, any> | null} obj
 * @returns {boolean}
 */
function isAdResponseObject(obj) {
  if (!isPlainObject(obj)) return false;
  if (isPlainObject(obj.openrtb) && isPlainObject(obj.openrtb.response)) return true;
  if (Array.isArray(obj.seatbid)) return true;
  if (obj.nbr !== undefined && obj.nbr !== null) return true;
  if (Array.isArray(obj.ads)) return true;
  if (
    isPlainObject(obj.ext) &&
    (isPlainObject(obj.ext.responsetimemillis) ||
      (isPlainObject(obj.ext.errors) && Object.keys(obj.ext.errors).length > 0)) &&
    !Array.isArray(obj.imp) &&
    !Array.isArray(obj.item)
  ) {
    return true;
  }
  return false;
}

/**
 * Extract legacy bidder extension keys from an impression object, excluding
 * standard OpenRTB / Prebid meta fields.
 * @param {Record<string, any>} imp
 * @returns {string[]}
 */
function extractLegacyImpBidders(imp) {
  if (!isPlainObject(imp) || !isPlainObject(imp.ext)) return [];
  const out = [];
  for (const [key, val] of Object.entries(imp.ext)) {
    if (LEGACY_IMP_EXT_IGNORE.has(key)) continue;
    if (isPlainObject(val)) {
      out.push(key);
    }
  }
  return out;
}

/**
 * @param {Record<string, any>} imp
 * @returns {string[]}
 */
function extractImpBidders(imp) {
  const seen = new Set();
  const list = [];
  if (isPlainObject(imp?.ext?.prebid?.bidder)) {
    for (const key of Object.keys(imp.ext.prebid.bidder)) {
      if (!seen.has(key)) {
        seen.add(key);
        list.push(key);
      }
    }
  }
  for (const key of extractLegacyImpBidders(imp)) {
    if (!seen.has(key)) {
      seen.add(key);
      list.push(key);
    }
  }
  return list;
}

/**
 * @param {unknown} raw
 * @returns {string[]}
 */
function normalizeDiagnosticMessages(raw) {
  const arr = Array.isArray(raw) ? raw : raw != null ? [raw] : [];
  const out = [];
  for (const item of arr) {
    if (typeof item === 'string') {
      if (item.trim()) out.push(item.trim());
    } else if (isPlainObject(item)) {
      const code = item.code != null ? String(item.code) : '';
      const message = item.message != null ? String(item.message) : '';
      if (code && message) {
        out.push('[' + code + '] ' + message);
      } else if (message) {
        out.push(message);
      } else {
        out.push(JSON.stringify(item));
      }
    } else if (item != null) {
      out.push(String(item));
    }
  }
  return out;
}

/**
 * Inspect Prebid.js / Prebid Server (`ext.prebid`, `ext.responsetimemillis`,
 * `ext.errors`, `ext.warnings`, `seatbid[].bid[].ext.prebid`) diagnostics
 * from parsed request and response objects.
 *
 * @param {Record<string, any> | null | undefined} req
 * @param {Record<string, any> | null | undefined} res
 * @returns {PrebidDiagnostics}
 */
export function inspectPrebidExt(req, res) {
  const uReq = unwrapOrtbPayload(isPlainObject(req) ? req : null, 'request');
  const uRes = unwrapOrtbPayload(isPlainObject(res) ? res : null, 'response');

  const imps = Array.isArray(uReq?.imp) ? uReq.imp : [];
  const seatbids = Array.isArray(uRes?.seatbid) ? uRes.seatbid : [];

  const hasReqExtPrebid = isPlainObject(uReq?.ext?.prebid);
  const hasImpExtPrebid = imps.some((imp) => isPlainObject(imp?.ext?.prebid));
  const hasResLatencies = isPlainObject(uRes?.ext?.responsetimemillis);
  const hasResErrors = isPlainObject(uRes?.ext?.errors) && Object.keys(uRes.ext.errors).length > 0;
  const hasResWarnings =
    isPlainObject(uRes?.ext?.warnings) && Object.keys(uRes.ext.warnings).length > 0;

  let hasBidPrebidExt = false;
  for (const sb of seatbids) {
    const bids = Array.isArray(sb?.bid) ? sb.bid : [];
    for (const bid of bids) {
      if (isPlainObject(bid?.ext?.prebid)) {
        hasBidPrebidExt = true;
        break;
      }
    }
    if (hasBidPrebidExt) break;
  }

  const hasPbsMarkers =
    hasReqExtPrebid ||
    hasImpExtPrebid ||
    hasResLatencies ||
    hasResErrors ||
    hasResWarnings ||
    hasBidPrebidExt;

  const detected = Boolean(hasPbsMarkers);

  /** @type {Array<{ impId: string, bidders: string[] }>} */
  const bidders = [];
  for (let i = 0; i < imps.length; i += 1) {
    const imp = imps[i];
    if (!isPlainObject(imp)) continue;
    const impId = imp.id != null && String(imp.id) !== '' ? String(imp.id) : 'imp-' + (i + 1);
    const impBidders = extractImpBidders(imp);
    if (impBidders.length > 0 || hasReqExtPrebid || hasImpExtPrebid) {
      bidders.push({ impId, bidders: impBidders });
    }
  }

  /** @type {Array<{ bidder: string, ms: number }>} */
  const latencies = [];
  if (hasResLatencies) {
    for (const [bidder, rawMs] of Object.entries(uRes.ext.responsetimemillis)) {
      const ms = Number(rawMs);
      if (Number.isFinite(ms)) {
        latencies.push({ bidder, ms });
      }
    }
    latencies.sort((a, b) => b.ms - a.ms || a.bidder.localeCompare(b.bidder));
  }

  /** @type {Array<{ bidder: string, messages: string[] }>} */
  const errors = [];
  if (isPlainObject(uRes?.ext?.errors)) {
    for (const [bidder, raw] of Object.entries(uRes.ext.errors)) {
      const messages = normalizeDiagnosticMessages(raw);
      if (messages.length > 0) {
        errors.push({ bidder, messages });
      }
    }
  }

  /** @type {Array<{ bidder: string, messages: string[] }>} */
  const warnings = [];
  if (isPlainObject(uRes?.ext?.warnings)) {
    for (const [bidder, raw] of Object.entries(uRes.ext.warnings)) {
      const messages = normalizeDiagnosticMessages(raw);
      if (messages.length > 0) {
        warnings.push({ bidder, messages });
      }
    }
  }

  /** @type {PrebidDiagnostics['winningTargeting']} */
  const winningTargeting = [];
  for (const sb of seatbids) {
    if (!isPlainObject(sb)) continue;
    const seat = sb.seat != null ? String(sb.seat) : '';
    const bids = Array.isArray(sb.bid) ? sb.bid : [];
    for (const bid of bids) {
      if (!isPlainObject(bid) || !isPlainObject(bid.ext?.prebid)) continue;
      const prebidBid = bid.ext.prebid;
      /** @type {Record<string, string>} */
      const targeting = {};
      if (isPlainObject(prebidBid.targeting)) {
        for (const [k, v] of Object.entries(prebidBid.targeting)) {
          if (v !== undefined && v !== null) {
            targeting[k] = String(v);
          }
        }
      }
      const mediaType =
        prebidBid.type != null
          ? String(prebidBid.type)
          : bid.mtype != null
            ? String(bid.mtype)
            : null;
      const numericPrice = typeof bid.price === 'number' ? bid.price : Number(bid.price);
      winningTargeting.push({
        bidId: bid.id != null ? String(bid.id) : '',
        impId: bid.impid != null ? String(bid.impid) : '',
        seat,
        price: Number.isFinite(numericPrice) ? numericPrice : 0,
        dealId: bid.dealid != null && String(bid.dealid) !== '' ? String(bid.dealid) : null,
        mediaType,
        targeting,
      });
    }
  }

  /** @type {Record<string, string>} */
  const aliases = {};
  if (isPlainObject(uReq?.ext?.prebid?.aliases)) {
    for (const [alias, target] of Object.entries(uReq.ext.prebid.aliases)) {
      if (target != null) aliases[alias] = String(target);
    }
  }

  const storedRequestRaw = uReq?.ext?.prebid?.storedrequest?.id;
  const storedRequestId =
    storedRequestRaw != null && String(storedRequestRaw) !== '' ? String(storedRequestRaw) : null;

  return {
    detected,
    bidders,
    latencies,
    errors,
    warnings,
    winningTargeting,
    config: {
      hasCache:
        isPlainObject(uReq?.ext?.prebid?.cache) && Object.keys(uReq.ext.prebid.cache).length > 0,
      hasTargeting: isPlainObject(uReq?.ext?.prebid?.targeting),
      aliases,
      storedRequestId,
    },
  };
}

/**
 * @param {string} rawUrl
 * @param {Array<{ name?: string, value?: string }> | undefined} harQueryString
 * @returns {{ host: string, pathname: string, hasRtbParams: boolean }}
 */
function inspectUrlInfo(rawUrl, harQueryString) {
  let host = '';
  let pathname = '';
  let hasRtbParams = false;

  if (typeof rawUrl === 'string' && rawUrl.trim()) {
    try {
      const parsed = new URL(rawUrl, 'http://localhost');
      host = rawUrl.startsWith('http://') || rawUrl.startsWith('https://') ? parsed.host : '';
      pathname = parsed.pathname || '';
      for (const key of parsed.searchParams.keys()) {
        if (RTB_QUERY_PARAMS.has(key.toLowerCase())) {
          hasRtbParams = true;
          break;
        }
      }
    } catch {
      // Ignore malformed URLs
    }
  }

  if (!hasRtbParams && Array.isArray(harQueryString)) {
    for (const q of harQueryString) {
      if (q && typeof q.name === 'string' && RTB_QUERY_PARAMS.has(q.name.toLowerCase())) {
        hasRtbParams = true;
        break;
      }
    }
  }

  return { host, pathname, hasRtbParams };
}

/**
 * @param {Record<string, any> | null} reqObj
 * @param {Record<string, any> | null} resObj
 * @param {string} requestText
 * @param {string} responseText
 * @param {number | null} status
 * @returns {TransactionSummary}
 */
function buildSummary(reqObj, resObj, requestText, responseText, status) {
  const uReq = unwrapOrtbPayload(reqObj, 'request');
  const uRes = unwrapOrtbPayload(resObj, 'response');

  const rawReqId = uReq?.id ?? uRes?.id ?? null;
  const reqId = rawReqId != null && String(rawReqId) !== '' ? String(rawReqId) : null;

  let impCount = 0;
  if (Array.isArray(uReq?.imp)) impCount = uReq.imp.length;
  else if (Array.isArray(uReq?.item)) impCount = uReq.item.length;
  else if (Array.isArray(uReq?.ad_units)) impCount = uReq.ad_units.length;

  let bidCount = 0;
  let topPrice = null;
  const seatbids = Array.isArray(uRes?.seatbid) ? uRes.seatbid : [];
  for (const sb of seatbids) {
    if (!isPlainObject(sb)) continue;
    const bids = Array.isArray(sb.bid) ? sb.bid : [];
    for (const bid of bids) {
      if (!isPlainObject(bid)) continue;
      bidCount += 1;
      const p = typeof bid.price === 'number' ? bid.price : Number(bid.price);
      if (Number.isFinite(p) && (topPrice === null || p > topPrice)) {
        topPrice = p;
      }
    }
  }
  if (bidCount === 0 && Array.isArray(uRes?.ads)) {
    bidCount = uRes.ads.length;
  }

  const isVast = !uRes && isVastText(responseText);
  if (isVast) {
    const adMatches = responseText.match(/<Ad\b/gi);
    bidCount = adMatches ? adMatches.length : 1;
  }

  let currency = null;
  if (typeof uRes?.cur === 'string' && uRes.cur.trim()) {
    currency = uRes.cur.trim();
  } else if (Array.isArray(uReq?.cur) && typeof uReq.cur[0] === 'string' && uReq.cur[0].trim()) {
    currency = uReq.cur[0].trim();
  }

  const prebidInfo = inspectPrebidExt(uReq, uRes);
  const bidderSet = new Set();
  for (const impRow of prebidInfo.bidders) {
    for (const b of impRow.bidders) bidderSet.add(b);
  }
  for (const lat of prebidInfo.latencies) bidderSet.add(lat.bidder);
  for (const err of prebidInfo.errors) bidderSet.add(err.bidder);
  for (const warn of prebidInfo.warnings) bidderSet.add(warn.bidder);
  for (const sb of seatbids) {
    if (typeof sb?.seat === 'string' && sb.seat.trim()) {
      bidderSet.add(sb.seat.trim());
    }
  }

  const hasRequestSide = Boolean(uReq) || Boolean(requestText.trim());
  const hasResponseSide = Boolean(uRes) || Boolean(responseText.trim());

  /** @type {TransactionKind} */
  let kind;
  if (isVast) {
    kind = 'vast';
  } else if (status === 204 || (uRes && uRes.nbr != null && bidCount === 0)) {
    kind = 'no-bid';
  } else if (prebidInfo.detected) {
    kind = 'prebid-pbs';
  } else if (uRes && Array.isArray(uRes.seatbid) && bidCount === 0) {
    kind = 'no-bid';
  } else if (hasRequestSide && hasResponseSide) {
    kind = 'ortb-pair';
  } else if (hasRequestSide) {
    kind = 'request-only';
  } else {
    kind = 'response-only';
  }

  return {
    reqId,
    kind,
    impCount,
    bidCount,
    topPrice,
    currency,
    bidders: Array.from(bidderSet),
  };
}

/**
 * Parse a HAR 1.2 object into normalized AdTech transactions.
 * @param {Record<string, any>} harObj
 * @returns {ParseBundleSuccess}
 */
function parseHarObject(harObj) {
  const entries = harObj.log.entries;
  const totalScanned = Math.min(entries.length, MAX_HAR_ENTRIES);
  /** @type {NormalizedTransaction[]} */
  const transactions = [];

  for (let i = 0; i < totalScanned; i += 1) {
    const entry = entries[i];
    if (!isPlainObject(entry)) continue;

    const reqMeta = isPlainObject(entry.request) ? entry.request : {};
    const resMeta = isPlainObject(entry.response) ? entry.response : {};
    const method = String(reqMeta.method || 'GET').toUpperCase();
    const url = typeof reqMeta.url === 'string' ? reqMeta.url : '';
    const status = typeof resMeta.status === 'number' ? resMeta.status : null;
    const latencyMs =
      typeof entry.time === 'number' && Number.isFinite(entry.time) && entry.time >= 0
        ? Math.round(entry.time)
        : null;

    const { host, pathname, hasRtbParams } = inspectUrlInfo(url, reqMeta.queryString);

    const rawPostText = typeof reqMeta.postData?.text === 'string' ? reqMeta.postData.text : '';
    const parsedReqJson = tryParseJson(rawPostText);
    const reqObj = isPlainObject(parsedReqJson) ? parsedReqJson : null;

    const rawContent = isPlainObject(resMeta.content) ? resMeta.content : null;
    let rawResText = '';
    if (rawContent && typeof rawContent.text === 'string') {
      rawResText =
        String(rawContent.encoding || '').toLowerCase() === 'base64'
          ? decodeBase64Utf8(rawContent.text)
          : rawContent.text;
    }
    const parsedResJson = tryParseJson(rawResText);
    const resObj = isPlainObject(parsedResJson) ? parsedResJson : null;

    const reqMatches = (method === 'POST' || method === 'PUT') && isAdRequestObject(reqObj);
    const resIsVast = isVastText(rawResText);
    const resMatches = isAdResponseObject(resObj) || resIsVast;
    const getAdMatches =
      method === 'GET' && hasRtbParams && (Boolean(resObj) || resIsVast || status === 204);

    if (!reqMatches && !resMatches && !getAdMatches) {
      continue;
    }

    let requestText = '';
    if (reqObj) {
      requestText = JSON.stringify(reqObj, null, 2);
    } else if (rawPostText.trim()) {
      requestText = rawPostText.trim();
    } else if (getAdMatches && url) {
      requestText = url;
    }

    let responseText = '';
    if (resObj) {
      responseText = JSON.stringify(resObj, null, 2);
    } else if (rawResText.trim()) {
      responseText = rawResText.trim();
    }

    const summary = buildSummary(reqObj, resObj, requestText, responseText, status);

    transactions.push({
      index: transactions.length,
      source: 'har',
      method,
      url,
      host,
      pathname,
      status,
      latencyMs,
      requestText,
      responseText,
      summary,
    });
  }

  return {
    ok: true,
    format: 'har',
    totalScanned,
    transactions,
  };
}

/**
 * Scan a log line for balanced JSON objects `{...}` and return the first valid parsed object.
 * @param {string} line
 * @returns {Record<string, any> | null}
 */
function extractJsonFromLogLine(line) {
  const direct = tryParseJson(line);
  if (isPlainObject(direct)) return direct;

  let candidates = 0;
  const len = line.length;
  for (let i = 0; i < len; i += 1) {
    if (line[i] !== '{') continue;
    if (line.indexOf('}', i) === -1) break;
    candidates += 1;
    if (candidates > MAX_LOG_CANDIDATES_PER_LINE) break;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let j = i; j < len; j += 1) {
      const ch = line[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
      } else if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const slice = line.slice(i, j + 1);
          const parsed = tryParseJson(slice);
          if (isPlainObject(parsed)) return parsed;
          break;
        }
      }
    }
  }
  return null;
}

/**
 * Fallback extractor for pretty-printed multi-line JSON objects concatenated together.
 * @param {string} text
 * @returns {Array<Record<string, any>>}
 */
function extractTopLevelObjects(text) {
  /** @type {Array<Record<string, any>>} */
  const objects = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start !== -1) {
          const parsed = tryParseJson(text.slice(start, i + 1));
          if (isPlainObject(parsed)) {
            objects.push(parsed);
            if (objects.length >= MAX_NDJSON_RECORDS) break;
          }
          start = -1;
        }
      }
    }
  }
  return objects;
}

/**
 * @param {Record<string, any> | null} reqObj
 * @returns {string[]}
 */
function collectReqImpIds(reqObj) {
  const uReq = unwrapOrtbPayload(reqObj, 'request');
  const items = Array.isArray(uReq?.imp) ? uReq.imp : Array.isArray(uReq?.item) ? uReq.item : [];
  const ids = [];
  for (const item of items) {
    if (isPlainObject(item) && item.id != null && String(item.id) !== '') {
      ids.push(String(item.id));
    }
  }
  return ids;
}

/**
 * @param {Record<string, any> | null} resObj
 * @returns {string[]}
 */
function collectResImpIds(resObj) {
  const uRes = unwrapOrtbPayload(resObj, 'response');
  const seatbids = Array.isArray(uRes?.seatbid) ? uRes.seatbid : [];
  const ids = [];
  for (const sb of seatbids) {
    const bids = Array.isArray(sb?.bid) ? sb.bid : [];
    for (const bid of bids) {
      if (isPlainObject(bid) && bid.impid != null && String(bid.impid) !== '') {
        ids.push(String(bid.impid));
      }
    }
  }
  return ids;
}

/**
 * @param {Record<string, any> | null} reqObj
 * @param {Record<string, any> | null} resObj
 * @param {string} vastText
 * @param {Record<string, any>} meta
 * @param {number} index
 * @returns {NormalizedTransaction}
 */
function buildNdjsonTransaction(reqObj, resObj, vastText, meta, index) {
  const uReq = unwrapOrtbPayload(reqObj, 'request');
  const uRes = unwrapOrtbPayload(resObj, 'response');

  const requestText = reqObj ? JSON.stringify(reqObj, null, 2) : '';
  const responseText = resObj ? JSON.stringify(resObj, null, 2) : vastText || '';

  const prebid = inspectPrebidExt(uReq, uRes);
  const maxLatency =
    prebid.latencies.length > 0 ? Math.round(prebid.latencies[0].ms) : (meta.latencyMs ?? null);

  const url = typeof meta.url === 'string' ? meta.url : '';
  const urlInfo = inspectUrlInfo(url, undefined);

  let host = urlInfo.host;
  if (!host) {
    if (typeof uReq?.site?.domain === 'string' && uReq.site.domain.trim()) {
      host = uReq.site.domain.trim();
    } else if (typeof uReq?.app?.bundle === 'string' && uReq.app.bundle.trim()) {
      host = uReq.app.bundle.trim();
    } else if (typeof uReq?.site?.page === 'string' && uReq.site.page.trim()) {
      host = inspectUrlInfo(uReq.site.page, undefined).host;
    }
  }
  if (!host) host = 'ndjson';

  const summary = buildSummary(reqObj, resObj, requestText, responseText, meta.status ?? null);

  let pathname = urlInfo.pathname;
  if (!pathname) {
    pathname = summary.reqId ? '/auction/' + summary.reqId : '/stream';
  }

  let status = meta.status ?? null;
  if (status === null && resObj) {
    status = uRes?.nbr != null ? 204 : 200;
  } else if (status === null && vastText) {
    status = 200;
  }

  const method = meta.method || (reqObj ? 'POST' : '');

  return {
    index,
    source: 'ndjson',
    method,
    url,
    host,
    pathname,
    status,
    latencyMs: maxLatency,
    requestText,
    responseText,
    summary,
  };
}

/**
 * Parse NDJSON / multi-line log stream and correlate Request <-> Response pairs.
 * @param {string} text
 * @returns {ParseBundleSuccess}
 */
function parseNdjsonStream(text) {
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  /** @type {Array<{ kind: 'req' | 'res' | 'vast' | 'pair', reqObj?: Record<string, any>, resObj?: Record<string, any>, vastText?: string, meta?: Record<string, any> }>} */
  const records = [];
  let totalScanned = 0;

  for (const line of rawLines) {
    if (totalScanned >= MAX_NDJSON_RECORDS) break;
    totalScanned += 1;

    const obj = extractJsonFromLogLine(line);
    if (obj) {
      if (
        isPlainObject(obj.request) &&
        isPlainObject(obj.response) &&
        isAdRequestObject(obj.request) &&
        isAdResponseObject(obj.response)
      ) {
        records.push({
          kind: 'pair',
          reqObj: obj.request,
          resObj: obj.response,
          meta: {
            url: obj.url || '',
            method: obj.method ? String(obj.method).toUpperCase() : 'POST',
            status: typeof obj.status === 'number' ? obj.status : null,
            latencyMs: typeof obj.latencyMs === 'number' ? obj.latencyMs : null,
          },
        });
        continue;
      }
      if (
        isPlainObject(obj.openrtb) &&
        isPlainObject(obj.openrtb.request) &&
        isPlainObject(obj.openrtb.response)
      ) {
        records.push({
          kind: 'pair',
          reqObj: { openrtb: { request: obj.openrtb.request } },
          resObj: { openrtb: { response: obj.openrtb.response } },
          meta: {},
        });
        continue;
      }
      if (isAdRequestObject(obj)) {
        records.push({ kind: 'req', reqObj: obj, meta: {} });
        continue;
      }
      if (isAdResponseObject(obj)) {
        records.push({ kind: 'res', resObj: obj, meta: {} });
        continue;
      }
      continue;
    }

    const vastSlice = extractVastSlice(line);
    if (vastSlice) {
      records.push({ kind: 'vast', vastText: vastSlice, meta: {} });
    }
  }

  // Fallback for multi-line pretty-printed JSON objects if line-by-line yielded nothing
  if (records.length === 0) {
    const multiObjs = extractTopLevelObjects(text);
    if (multiObjs.length > 0) {
      totalScanned = multiObjs.length;
      for (const obj of multiObjs) {
        if (isAdRequestObject(obj)) records.push({ kind: 'req', reqObj: obj, meta: {} });
        else if (isAdResponseObject(obj)) records.push({ kind: 'res', resObj: obj, meta: {} });
      }
    }
  }

  /** @type {Array<{ reqObj: Record<string, any> | null, resObj: Record<string, any> | null, vastText: string, meta: Record<string, any>, reqImpIds: string[], resImpIds: string[], matched: boolean }>} */
  const slots = [];
  /** @type {Map<string, number[]>} */
  const unmatchedReqById = new Map();
  /** @type {Map<string, number[]>} */
  const unmatchedResById = new Map();

  for (const rec of records) {
    if (rec.kind === 'pair') {
      slots.push({
        reqObj: rec.reqObj || null,
        resObj: rec.resObj || null,
        vastText: '',
        meta: rec.meta || {},
        reqImpIds: [],
        resImpIds: [],
        matched: true,
      });
      continue;
    }

    if (rec.kind === 'vast') {
      slots.push({
        reqObj: null,
        resObj: null,
        vastText: rec.vastText || '',
        meta: rec.meta || {},
        reqImpIds: [],
        resImpIds: [],
        matched: false,
      });
      continue;
    }

    if (rec.kind === 'req' && rec.reqObj) {
      const uReq = unwrapOrtbPayload(rec.reqObj, 'request');
      const reqId = uReq?.id != null && String(uReq.id) !== '' ? String(uReq.id) : '';
      const reqImpIds = collectReqImpIds(rec.reqObj);

      // Try matching an already-seen unmatched response by id first
      let matchedSlotIdx = -1;
      if (reqId && unmatchedResById.has(reqId)) {
        const queue = unmatchedResById.get(reqId);
        if (queue && queue.length > 0) {
          const popped = queue.shift();
          if (popped !== undefined) matchedSlotIdx = popped;
        }
      }
      // Fallback: match an already-seen response with missing res.id by impid
      if (matchedSlotIdx === -1 && reqImpIds.length > 0) {
        for (let s = 0; s < slots.length; s += 1) {
          const cand = slots[s];
          if (cand.matched || cand.reqObj || !cand.resObj) continue;
          const uCandRes = unwrapOrtbPayload(cand.resObj, 'response');
          if (uCandRes?.id != null && String(uCandRes.id) !== '') continue;
          if (cand.resImpIds.some((impid) => reqImpIds.includes(impid))) {
            matchedSlotIdx = s;
            break;
          }
        }
      }

      if (matchedSlotIdx !== -1) {
        slots[matchedSlotIdx].reqObj = rec.reqObj;
        slots[matchedSlotIdx].reqImpIds = reqImpIds;
        slots[matchedSlotIdx].matched = true;
      } else {
        const slotIdx = slots.length;
        slots.push({
          reqObj: rec.reqObj,
          resObj: null,
          vastText: '',
          meta: rec.meta || {},
          reqImpIds,
          resImpIds: [],
          matched: false,
        });
        if (reqId) {
          const q = unmatchedReqById.get(reqId) || [];
          q.push(slotIdx);
          unmatchedReqById.set(reqId, q);
        }
      }
      continue;
    }

    if (rec.kind === 'res' && rec.resObj) {
      const uRes = unwrapOrtbPayload(rec.resObj, 'response');
      const resId = uRes?.id != null && String(uRes.id) !== '' ? String(uRes.id) : '';
      const resImpIds = collectResImpIds(rec.resObj);

      // 1. Primary correlation: res.id === req.id
      let matchedSlotIdx = -1;
      if (resId && unmatchedReqById.has(resId)) {
        const queue = unmatchedReqById.get(resId);
        if (queue && queue.length > 0) {
          const popped = queue.shift();
          if (popped !== undefined) matchedSlotIdx = popped;
        }
      }

      // 2. Fallback correlation when res.id is absent: match by impid
      if (matchedSlotIdx === -1 && !resId && resImpIds.length > 0) {
        for (let s = 0; s < slots.length; s += 1) {
          const cand = slots[s];
          if (cand.matched || !cand.reqObj || cand.resObj) continue;
          if (cand.reqImpIds.some((impid) => resImpIds.includes(impid))) {
            matchedSlotIdx = s;
            const uCandReq = unwrapOrtbPayload(cand.reqObj, 'request');
            const candId = uCandReq?.id != null ? String(uCandReq.id) : '';
            if (candId) {
              const existing = unmatchedReqById.get(candId);
              if (existing) {
                unmatchedReqById.set(
                  candId,
                  existing.filter((idx) => idx !== s),
                );
              }
            }
            break;
          }
        }
      }

      if (matchedSlotIdx !== -1) {
        slots[matchedSlotIdx].resObj = rec.resObj;
        slots[matchedSlotIdx].resImpIds = resImpIds;
        slots[matchedSlotIdx].matched = true;
      } else {
        const slotIdx = slots.length;
        slots.push({
          reqObj: null,
          resObj: rec.resObj,
          vastText: '',
          meta: rec.meta || {},
          reqImpIds: [],
          resImpIds,
          matched: false,
        });
        if (resId) {
          const q = unmatchedResById.get(resId) || [];
          q.push(slotIdx);
          unmatchedResById.set(resId, q);
        }
      }
    }
  }

  const transactions = slots.map((slot, idx) =>
    buildNdjsonTransaction(slot.reqObj, slot.resObj, slot.vastText, slot.meta, idx),
  );

  return {
    ok: true,
    format: 'ndjson',
    totalScanned,
    transactions,
  };
}

/**
 * Auto-detect and parse a HAR 1.2 JSON file or an NDJSON / log stream into
 * normalized AdTech / OpenRTB / Prebid / VAST transactions.
 *
 * @param {string} text
 * @returns {ParseBundleSuccess | ParseBundleFailure}
 */
export function parseTrafficBundle(text) {
  if (typeof text !== 'string') {
    return { ok: false, error: 'Bundle input must be a string.' };
  }
  if (text.length > MAX_BUNDLE_BYTES) {
    return { ok: false, error: 'Bundle exceeds the 50 MB size limit.' };
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, error: 'Bundle input is empty.' };
  }

  const parsedJson = tryParseJson(trimmed);
  if (Array.isArray(parsedJson)) {
    const asLines = parsedJson.map((item) => JSON.stringify(item)).join('\n');
    return parseNdjsonStream(asLines);
  }
  if (
    isPlainObject(parsedJson) &&
    isPlainObject(parsedJson.log) &&
    Array.isArray(parsedJson.log.entries)
  ) {
    return parseHarObject(parsedJson);
  }

  if (Array.isArray(parsedJson)) {
    const asLines = parsedJson.map((item) => JSON.stringify(item)).join('\n');
    return parseNdjsonStream(asLines);
  }

  return parseNdjsonStream(trimmed);
}
