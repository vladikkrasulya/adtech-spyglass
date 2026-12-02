'use strict';

/**
 * lib/safe-text-fetch.js — SSRF-guarded text fetcher with redirect validation.
 *
 * Used by server-side VAST wrapper unwrapping and live sellers.json verification.
 * Reuses DNS private-range validation from lib/asset-fetch.js and the IP-echo /
 * capture host blocklist from modules/proxy/handler.js.
 */

const http = require('http');
const https = require('https');
const net = require('net');
const { resolveSafely } = require('./asset-fetch');
const { isPrivateIp, normalizeIp } = require('./traffic-class');
const { isIpEchoHost } = require('../modules/proxy/handler');

const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_REDIRECTS = 2;
const DEFAULT_ACCEPT = 'application/xml, text/xml, application/json, text/plain;q=0.8';
const ALLOWED_PORTS = new Set(['', '80', '443']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function fail(code, message, extra) {
  return Object.assign(new Error(message), { code }, extra || {});
}

/**
 * Validate scheme, port, host presence, credentials, and echo-host rules.
 * @param {string} rawUrl
 * @param {boolean} httpsOnly
 * @returns {URL}
 */
function validateTargetUrl(rawUrl, httpsOnly) {
  let u;
  try {
    u = new URL(String(rawUrl));
  } catch (_) {
    throw fail('url_invalid', 'Not a valid URL');
  }
  if (httpsOnly) {
    if (u.protocol !== 'https:') throw fail('scheme_blocked', 'Only https is allowed');
  } else if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw fail('scheme_blocked', 'Only http/https is allowed');
  }
  if (!ALLOWED_PORTS.has(u.port)) {
    throw fail('port_blocked', 'Only default ports are allowed');
  }
  if (httpsOnly && u.port === '80') {
    throw fail('port_blocked', 'Port 80 is not allowed for https');
  }
  if (!u.hostname) throw fail('url_invalid', 'URL missing host');
  if (u.username || u.password) throw fail('url_invalid', 'Credentials in URL are not allowed');
  const bare = /^\[.*\]$/.test(u.hostname) ? u.hostname.slice(1, -1) : u.hostname;
  if (isIpEchoHost(bare)) {
    throw fail('host_blocked', 'Host is blocked');
  }
  return u;
}

function defaultRequest(isHttps, options, onResponse) {
  return (isHttps ? https : http).request(options, onResponse);
}

function fetchOneHop(u, { address, family, accept, maxBytes, remainingMs, requestFn }) {
  const isHttps = u.protocol === 'https:';
  const port = u.port ? Number(u.port) : isHttps ? 443 : 80;

  return new Promise((resolveHop, rejectHop) => {
    let settled = false;
    let req;

    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      fn(val);
    };

    const deadline = setTimeout(() => {
      if (req) req.destroy();
      done(rejectHop, fail('timeout', 'Upstream took too long'));
    }, remainingMs);

    try {
      req = requestFn(
        isHttps,
        {
          host: address,
          family,
          port,
          path: u.pathname + u.search,
          method: 'GET',
          servername: isHttps ? u.hostname : undefined,
          headers: {
            Host: u.hostname,
            Accept: accept,
            'Accept-Encoding': 'identity',
            'User-Agent': 'ortbtools-fetch/1',
          },
          timeout: remainingMs,
        },
        (res) => {
          const status = res.statusCode || 0;
          if (REDIRECT_STATUSES.has(status)) {
            const location =
              typeof res.headers.location === 'string' ? res.headers.location.trim() : '';
            res.destroy();
            return done(resolveHop, { redirectLocation: location });
          }
          if (status !== 200) {
            res.destroy();
            return done(
              rejectHop,
              fail('upstream_status', 'Upstream returned ' + status, { httpStatus: status }),
            );
          }

          const contentType = String(res.headers['content-type'] || '')
            .split(';')[0]
            .trim()
            .toLowerCase();
          const chunks = [];
          let total = 0;

          res.on('data', (chunk) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
            total += buf.length;
            if (total > maxBytes) {
              res.destroy();
              if (req) req.destroy();
              return done(rejectHop, fail('too_large', 'Response exceeds the size cap'));
            }
            chunks.push(buf);
          });
          res.on('end', () => {
            done(resolveHop, {
              status: 200,
              contentType,
              text: Buffer.concat(chunks).toString('utf8'),
              bytes: total,
            });
          });
          res.on('error', () => {
            done(rejectHop, fail('upstream_failed', 'Upstream stream error'));
          });
        },
      );
    } catch (_) {
      return done(rejectHop, fail('upstream_failed', 'Could not start request'));
    }

    req.on('timeout', () => {
      req.destroy();
      done(rejectHop, fail('timeout', 'Upstream timed out'));
    });
    req.on('error', () => {
      done(rejectHop, fail('upstream_failed', 'Could not reach upstream host'));
    });
    req.end();
  });
}

/**
 * Fetch text safely over HTTP(S), pinning DNS per hop and re-validating redirects.
 *
 * @param {string} rawUrl
 * @param {{
 *   maxBytes?: number,
 *   timeoutMs?: number,
 *   maxRedirects?: number,
 *   accept?: string,
 *   httpsOnly?: boolean,
 *   resolveFn?: (hostname: string) => Promise<{ address: string, family: number }>,
 *   requestFn?: (isHttps: boolean, opts: object, cb: (res: any) => void) => any,
 * }} [options]
 * @returns {Promise<{ status: number, finalUrl: string, contentType: string, text: string, bytes: number, redirects: number }>}
 */
async function fetchSafeText(rawUrl, options = {}) {
  const maxBytes =
    Number.isFinite(options.maxBytes) && options.maxBytes > 0
      ? options.maxBytes
      : DEFAULT_MAX_BYTES;
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const maxRedirects =
    Number.isInteger(options.maxRedirects) && options.maxRedirects >= 0
      ? options.maxRedirects
      : DEFAULT_MAX_REDIRECTS;
  const accept =
    typeof options.accept === 'string' && options.accept ? options.accept : DEFAULT_ACCEPT;
  const httpsOnly = Boolean(options.httpsOnly);
  const customResolver = typeof options.resolveFn === 'function' ? options.resolveFn : null;
  const resolveFn = customResolver || resolveSafely;
  const requestFn = typeof options.requestFn === 'function' ? options.requestFn : defaultRequest;

  const deadlineAt = Date.now() + timeoutMs;
  let currentUrl = rawUrl;
  let redirects = 0;

  for (;;) {
    const u = validateTargetUrl(currentUrl, httpsOnly);
    const bare = /^\[.*\]$/.test(u.hostname) ? u.hostname.slice(1, -1) : u.hostname;
    if (!customResolver && net.isIP(bare)) {
      const literal = normalizeIp(bare);
      if (!literal || isPrivateIp(literal)) {
        throw fail('host_blocked', 'Host is a private address');
      }
    }

    const resolved = await resolveFn(u.hostname);
    if (!resolved || typeof resolved.address !== 'string' || !resolved.address) {
      throw fail('dns_failed', 'Host does not resolve');
    }

    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) {
      throw fail('timeout', 'Upstream timed out');
    }

    const hop = await fetchOneHop(u, {
      address: resolved.address,
      family: resolved.family === 6 ? 6 : 4,
      accept,
      maxBytes,
      remainingMs,
      requestFn,
    });

    if (hop.redirectLocation !== undefined) {
      if (!hop.redirectLocation) {
        throw fail('redirect_blocked', 'Redirect response missing Location header');
      }
      if (redirects >= maxRedirects) {
        throw fail('redirect_blocked', 'Too many redirects');
      }
      let nextUrl;
      try {
        nextUrl = new URL(hop.redirectLocation, u).href;
      } catch (_) {
        throw fail('redirect_blocked', 'Invalid redirect target');
      }
      redirects++;
      currentUrl = nextUrl;
      continue;
    }

    return {
      status: 200,
      finalUrl: u.href,
      contentType: hop.contentType,
      text: hop.text,
      bytes: hop.bytes,
      redirects,
    };
  }
}

module.exports = { fetchSafeText, validateTargetUrl, DEFAULT_MAX_BYTES, DEFAULT_TIMEOUT_MS };
