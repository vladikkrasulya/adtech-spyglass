// @ts-check
'use strict';

/**
 * Standalone OpenRTB Native 1.x JSON detector and canonical OpenRTB wrapper.
 *
 * Allows operators to paste a raw Native 1.x Request or Native 1.x Response
 * directly (outside an enclosing BidRequest `imp[]` or BidResponse `seatbid[]`)
 * and wrap it into canonical OpenRTB 2.x form for validation, crosscheck,
 * preview, and enum decoding.
 *
 * Returns `null` for any full OpenRTB BidRequest/BidResponse or unrelated
 * JSON/feed shapes so standard detection is never altered.
 */

/** @param {unknown} v */
function isObj(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

/**
 * @typedef {Object} StandaloneNativeRequestResult
 * @property {'request'} side
 * @property {{ id: string, imp: Array<{ id: string, native: { request: string, ver: string } }> }} wrapped
 */

/**
 * @typedef {Object} StandaloneNativeResponseResult
 * @property {'response'} side
 * @property {{ id: string, seatbid: Array<{ bid: Array<{ id: string, impid: string, price: number, adm: string }> }> }} wrapped
 */

/**
 * @param {unknown} v
 * @returns {v is Record<string, any>}
 */
function isRecord(v) {
  return Boolean(isObj(v));
}

/**
 * Check whether an asset object looks like a Native 1.x request spec
 * (contains title/img/video/data object without asset-level response `link`
 * or response-populated values).
 *
 * @param {unknown} asset
 * @returns {boolean}
 */
function isNativeRequestAssetSpec(asset) {
  if (!isRecord(asset)) return false;
  if (asset.link !== undefined) return false;

  const hasTitle = isRecord(asset.title) && typeof asset.title.text !== 'string';
  const hasImg = isRecord(asset.img) && typeof asset.img.url !== 'string';
  const hasVideo = isRecord(asset.video) && typeof asset.video.vasttag !== 'string';
  const hasData = isRecord(asset.data) && typeof asset.data.value !== 'string';

  return hasTitle || hasImg || hasVideo || hasData;
}

/**
 * Check whether a parsed payload is already a full OpenRTB BidRequest or BidResponse.
 *
 * @param {Record<string, any>} input
 * @returns {boolean}
 */
function isFullOpenRtbEnvelope(input) {
  if (Array.isArray(input.imp) || Array.isArray(input.item) || Array.isArray(input.seatbid)) {
    return true;
  }
  if (input.nbr !== undefined) return true;
  if (isRecord(input.openrtb)) {
    if (
      isRecord(input.openrtb.request) ||
      isRecord(input.openrtb.response) ||
      input.openrtb.ver != null
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Detect a standalone Native 1.x request or response JSON object and wrap it
 * into canonical OpenRTB 2.x form, or return `null` for any other shape.
 *
 * @param {unknown} input
 * @returns {StandaloneNativeRequestResult | StandaloneNativeResponseResult | null}
 */
function detectStandaloneNative(input) {
  if (!isRecord(input)) return null;
  if (isFullOpenRtbEnvelope(input)) return null;

  const hasOuterNative = isRecord(input.native);
  const inner = hasOuterNative ? input.native : input;
  if (!isRecord(inner) || !Array.isArray(inner.assets)) return null;

  const hasResponseLink = isRecord(inner.link);
  const hasResponseImpTrackers = Array.isArray(inner.imptrackers);

  if (hasResponseLink || hasResponseImpTrackers) {
    return {
      side: 'response',
      wrapped: {
        id: 'native-direct-res',
        seatbid: [
          {
            bid: [
              {
                id: 'native-bid-1',
                impid: '1',
                price: 1,
                adm: JSON.stringify({ native: inner }),
              },
            ],
          },
        ],
      },
    };
  }

  // Standalone Native Request: must have no top-level response `link` / `imptrackers`.
  // Wrapped `{ native: { assets: [...] } }` is accepted when assets don't carry response links;
  // bare `{ assets: [...] }` requires at least one asset with a request spec.
  if (inner.link !== undefined) return null;

  const assets = inner.assets;
  const anyAssetHasResponseLink = assets.some((a) => isRecord(a) && a.link !== undefined);
  if (anyAssetHasResponseLink) return null;

  const hasRequestSpec = assets.some(isNativeRequestAssetSpec);
  if (!hasRequestSpec && !(hasOuterNative && assets.length === 0)) {
    return null;
  }

  const ver = typeof inner.ver === 'string' && inner.ver.trim() ? inner.ver.trim() : '1.2';

  return {
    side: 'request',
    wrapped: {
      id: 'native-direct-req',
      imp: [
        {
          id: '1',
          native: {
            request: JSON.stringify(inner),
            ver,
          },
        },
      ],
    },
  };
}

if (typeof module === 'object' && module.exports) {
  module.exports = { detectStandaloneNative };
}
if (typeof globalThis === 'object') {
  globalThis.OrtbtoolsStandaloneNative = { detectStandaloneNative };
}
