'use strict';

/**
 * modules/sellers-verify/handler.js — POST /api/inspection/verify-sellers
 *
 * Auth-gated, rate-limited live IAB sellers.json verifier for SupplyChain nodes.
 * Uses SSRF-guarded fetchSafeText with a bounded 5-minute in-memory LRU cache.
 */

const { readJson, sendJson, sendError } = require('../../lib/http');
const { fetchSafeText } = require('../../lib/safe-text-fetch');
const net = require('net');
const { isIpEchoHost } = require('../proxy/handler');
const log = require('../../lib/logger').child('sellers-verify');

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SELLERS_BYTES = 2 * 1024 * 1024;
const MAX_NODES = 25;
const MAX_UNIQUE_DOMAINS = 10;
const CACHE_MAX_DOMAINS = 100;
const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const VALID_SELLER_TYPES = new Set(['PUBLISHER', 'INTERMEDIARY', 'BOTH']);

/**
 * Normalize an `asi` field to a clean DNS hostname, or return null if invalid.
 * Rejects schemes, paths, ports, credentials, whitespace, IP literals, and echo hosts.
 * @param {unknown} raw
 * @returns {string | null}
 */
function normalizeAsiDomain(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!trimmed || trimmed.length > 253) return null;
  if (/[/\\?#@:\s[\]]/.test(trimmed)) return null;
  if (net.isIP(trimmed)) return null;
  if (/^\d+$/.test(trimmed)) return null;
  if (!DOMAIN_RE.test(trimmed)) return null;
  if (isIpEchoHost(trimmed)) return null;
  return trimmed;
}

function indexSellersJson(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (!Array.isArray(payload.sellers)) return null;
  const byId = new Map();
  for (const entry of payload.sellers) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.seller_id === undefined || entry.seller_id === null) continue;
    const key = String(entry.seller_id);
    if (!key) continue;
    if (!byId.has(key)) byId.set(key, entry);
  }
  return byId;
}

function evaluateNode(node, index, totalNodes, domainEntry) {
  const sid = node && node.sid !== undefined && node.sid !== null ? String(node.sid).trim() : '';
  const hp =
    node && (node.hp === 0 || node.hp === '0')
      ? 0
      : node && (node.hp === 1 || node.hp === '1')
        ? 1
        : null;
  const asiRaw = node && typeof node.asi === 'string' ? node.asi.trim() : '';
  const asi = normalizeAsiDomain(asiRaw);

  const base = {
    index,
    asi: asi || asiRaw,
    sid,
    hp,
    sellerType: null,
    name: null,
    domain: null,
    isConfidential: false,
    isPassthrough: false,
    cached: Boolean(domainEntry && domainEntry.cached),
  };

  if (!asi) {
    return { ...base, status: 'unreachable', notes: ['invalid_asi_domain'] };
  }
  if (!domainEntry || domainEntry.status === 'unreachable') {
    return {
      ...base,
      status: 'unreachable',
      notes: [domainEntry && domainEntry.errorCode ? domainEntry.errorCode : 'fetch_failed'],
    };
  }
  if (domainEntry.status === 'invalid_json') {
    return { ...base, status: 'invalid_json', notes: ['invalid_sellers_json'] };
  }

  const seller = sid ? domainEntry.sellersById.get(sid) : null;
  if (!seller) {
    return { ...base, status: 'sid_not_found', notes: ['seller_id_not_listed'] };
  }

  const rawType =
    typeof seller.seller_type === 'string' ? seller.seller_type.trim().toUpperCase() : '';
  const sellerType = VALID_SELLER_TYPES.has(rawType) ? rawType : null;
  const isConfidential =
    seller.is_confidential === 1 ||
    seller.is_confidential === true ||
    seller.is_confidential === '1';
  const isPassthrough =
    seller.is_passthrough === 1 || seller.is_passthrough === true || seller.is_passthrough === '1';
  const name =
    !isConfidential && typeof seller.name === 'string' && seller.name.trim()
      ? seller.name.trim()
      : null;
  const domain =
    !isConfidential && typeof seller.domain === 'string' && seller.domain.trim()
      ? seller.domain.trim()
      : null;

  const isIntermediate = totalNodes > 1 && index < totalNodes - 1;
  const notes = [];
  if (hp === 0) notes.push('hp_zero_no_payment');
  if (isIntermediate && sellerType === 'PUBLISHER') notes.push('intermediate_publisher_only');
  if (!sellerType) notes.push('seller_type_invalid');
  if (isConfidential) notes.push('confidential_seller');

  let status;
  if (hp === 0 || (isIntermediate && sellerType === 'PUBLISHER') || !sellerType) {
    status = 'type_warning';
  } else if (isConfidential) {
    status = 'confidential';
  } else {
    status = 'verified';
  }

  return {
    ...base,
    status,
    sellerType,
    name,
    domain,
    isConfidential,
    isPassthrough,
    notes,
  };
}

/**
 * @param {{
 *   auth?: any,
 *   assetLimiter?: (key: string) => boolean,
 *   fetchText?: (url: string, opts?: any) => Promise<{ status: number, finalUrl: string, contentType: string, text: string, bytes: number, redirects: number }>,
 * }} [deps]
 */
function createSellersVerifyModule({ auth, assetLimiter, fetchText } = {}) {
  const doFetch = typeof fetchText === 'function' ? fetchText : fetchSafeText;
  /** @type {Map<string, { status: string, sellersById?: Map<string, any>, fetchedAt: number }>} */
  const cache = new Map();

  function getCached(domain) {
    const entry = cache.get(domain);
    if (!entry) return null;
    if (Date.now() - entry.fetchedAt >= CACHE_TTL_MS) {
      cache.delete(domain);
      return null;
    }
    // LRU touch
    cache.delete(domain);
    cache.set(domain, entry);
    return entry;
  }

  function setCached(domain, entry) {
    if (cache.has(domain)) {
      cache.delete(domain);
    } else if (cache.size >= CACHE_MAX_DOMAINS) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(domain, entry);
  }

  async function resolveDomainSellers(domain, offlineMap) {
    if (offlineMap && Object.hasOwn(offlineMap, domain)) {
      const sellersById = indexSellersJson(offlineMap[domain]);
      if (!sellersById) return { status: 'invalid_json', cached: false };
      return { status: 'ok', sellersById, cached: false };
    }

    const cached = getCached(domain);
    if (cached) {
      return { ...cached, cached: true };
    }

    const fetchOpts = {
      httpsOnly: true,
      maxBytes: MAX_SELLERS_BYTES,
      timeoutMs: FETCH_TIMEOUT_MS,
      maxRedirects: 2,
      accept: 'application/json, text/plain;q=0.8',
    };

    let fetched;
    try {
      fetched = await doFetch(`https://${domain}/sellers.json`, fetchOpts);
    } catch (e) {
      if (e && e.code === 'upstream_status' && e.httpStatus === 404 && !domain.startsWith('www.')) {
        try {
          fetched = await doFetch(`https://www.${domain}/sellers.json`, fetchOpts);
        } catch (e2) {
          const code = e2 && e2.code ? e2.code : 'upstream_failed';
          log.warn({ code, host: domain }, 'sellers.json www fallback failed');
          return { status: 'unreachable', errorCode: code, cached: false };
        }
      } else {
        const code = e && e.code ? e.code : 'upstream_failed';
        log.warn({ code, host: domain }, 'sellers.json fetch failed');
        return { status: 'unreachable', errorCode: code, cached: false };
      }
    }

    let parsed;
    try {
      parsed = JSON.parse(fetched.text);
    } catch (_) {
      const entry = { status: 'invalid_json', fetchedAt: Date.now() };
      setCached(domain, entry);
      return { ...entry, cached: false };
    }

    const sellersById = indexSellersJson(parsed);
    if (!sellersById) {
      const entry = { status: 'invalid_json', fetchedAt: Date.now() };
      setCached(domain, entry);
      return { ...entry, cached: false };
    }

    const entry = { status: 'ok', sellersById, fetchedAt: Date.now() };
    setCached(domain, entry);
    return { ...entry, cached: false };
  }

  async function handleVerifySellers(req, res) {
    const user = auth && auth.getCurrentUser(req);
    if (!user) return sendError(res, 401, 'unauthorized', 'Sign in to verify sellers.json');
    if (assetLimiter && !assetLimiter(String(user.id))) {
      return sendError(
        res,
        429,
        'rate_limited',
        'Too many sellers.json verification requests. Try again shortly.',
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
    if (!Array.isArray(body.nodes) || body.nodes.length === 0) {
      return sendError(res, 400, 'bad_request', 'nodes must be a non-empty array');
    }
    if (body.nodes.length > MAX_NODES) {
      return sendError(res, 400, 'bad_request', `Too many nodes (max ${MAX_NODES})`);
    }

    let offlineMap = null;
    if (body.offlineSellersByDomain !== undefined) {
      if (
        !body.offlineSellersByDomain ||
        typeof body.offlineSellersByDomain !== 'object' ||
        Array.isArray(body.offlineSellersByDomain)
      ) {
        return sendError(res, 400, 'bad_request', 'offlineSellersByDomain must be an object');
      }
      offlineMap = Object.create(null);
      for (const [k, v] of Object.entries(body.offlineSellersByDomain)) {
        const norm = normalizeAsiDomain(k);
        if (norm) offlineMap[norm] = v;
      }
    }

    const uniqueDomains = new Set();
    for (const node of body.nodes) {
      if (!node || typeof node !== 'object' || Array.isArray(node)) {
        return sendError(res, 400, 'bad_request', 'Each node must be an object');
      }
      const norm = normalizeAsiDomain(node.asi);
      if (norm) uniqueDomains.add(norm);
    }
    if (uniqueDomains.size > MAX_UNIQUE_DOMAINS) {
      return sendError(
        res,
        400,
        'bad_request',
        `Too many unique asi domains (max ${MAX_UNIQUE_DOMAINS})`,
      );
    }

    try {
      const domainResults = new Map();
      await Promise.all(
        [...uniqueDomains].map(async (domain) => {
          const resolved = await resolveDomainSellers(domain, offlineMap);
          domainResults.set(domain, resolved);
        }),
      );

      const results = body.nodes.map((node, index) => {
        const domain = normalizeAsiDomain(node.asi);
        const domainEntry = domain ? domainResults.get(domain) : null;
        return evaluateNode(node, index, body.nodes.length, domainEntry);
      });

      return sendJson(res, 200, { ok: true, results });
    } catch (e) {
      const code = e && e.code ? e.code : 'upstream_failed';
      log.warn({ code }, 'sellers.json verification failed');
      return sendError(res, 424, code, (e && e.message) || 'Could not verify sellers.json');
    }
  }

  return {
    id: 'sellers-verify',
    routes: [
      { method: 'POST', path: '/api/inspection/verify-sellers', handler: handleVerifySellers },
    ],
  };
}

module.exports = { createSellersVerifyModule, normalizeAsiDomain, evaluateNode };
