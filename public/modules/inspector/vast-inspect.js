/* ============================================================
   public/modules/inspector/vast-inspect.js — VAST XML formatter
   and metadata summarizer (pure ES module, zero DOM dependency).
   ============================================================ */
'use strict';

const INDENT_UNIT = '  ';

function isWs(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function extractTagName(rawTag) {
  let i = 1;
  if (rawTag[i] === '/') i++;
  while (i < rawTag.length && isWs(rawTag[i])) i++;
  const start = i;
  while (i < rawTag.length) {
    const ch = rawTag[i];
    if (isWs(ch) || ch === '>' || ch === '/') break;
    i++;
  }
  return rawTag.slice(start, i);
}

function isValidTagName(name) {
  if (!name) return false;
  const first = name.charCodeAt(0);
  const isStart = (first >= 65 && first <= 90) || (first >= 97 && first <= 122) || first === 95;
  if (!isStart) return false;
  for (let i = 1; i < name.length; i++) {
    const c = name.charCodeAt(i);
    const ok =
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      (c >= 48 && c <= 57) ||
      c === 95 ||
      c === 46 ||
      c === 58 ||
      c === 45;
    if (!ok) return false;
  }
  return true;
}

function localTagName(name) {
  const colon = name.indexOf(':');
  return (colon === -1 ? name : name.slice(colon + 1)).toLowerCase();
}

/**
 * Linear-time XML tokenizer. Preserves CDATA, comments, processing
 * instructions, declarations, and quoted attribute values containing `>` or `/`.
 */
function tokenizeXml(xml) {
  const tokens = [];
  const len = xml.length;
  let i = 0;

  while (i < len) {
    if (xml[i] !== '<') {
      const nextLt = xml.indexOf('<', i);
      const end = nextLt === -1 ? len : nextLt;
      tokens.push({ type: 'text', raw: xml.slice(i, end) });
      i = end;
      continue;
    }

    if (xml.startsWith('<![CDATA[', i)) {
      const closeIdx = xml.indexOf(']]>', i + 9);
      if (closeIdx === -1) {
        tokens.push({ type: 'text', raw: xml.slice(i) });
        break;
      }
      tokens.push({
        type: 'cdata',
        raw: xml.slice(i, closeIdx + 3),
        text: xml.slice(i + 9, closeIdx),
      });
      i = closeIdx + 3;
      continue;
    }

    if (xml.startsWith('<!--', i)) {
      const closeIdx = xml.indexOf('-->', i + 4);
      if (closeIdx === -1) {
        tokens.push({ type: 'text', raw: xml.slice(i) });
        break;
      }
      tokens.push({ type: 'comment', raw: xml.slice(i, closeIdx + 3) });
      i = closeIdx + 3;
      continue;
    }

    if (xml.startsWith('<?', i)) {
      const closeIdx = xml.indexOf('?>', i + 2);
      if (closeIdx === -1) {
        tokens.push({ type: 'text', raw: xml.slice(i) });
        break;
      }
      tokens.push({ type: 'pi', raw: xml.slice(i, closeIdx + 2) });
      i = closeIdx + 2;
      continue;
    }

    if (xml.startsWith('<!', i)) {
      let j = i + 2;
      let quote = '';
      while (j < len) {
        const ch = xml[j];
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          break;
        }
        j++;
      }
      if (j >= len) {
        tokens.push({ type: 'text', raw: xml.slice(i) });
        break;
      }
      tokens.push({ type: 'decl', raw: xml.slice(i, j + 1) });
      i = j + 1;
      continue;
    }

    // Standard open / close / self-closing tag
    let j = i + 1;
    let quote = '';
    while (j < len) {
      const ch = xml[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) {
      tokens.push({ type: 'text', raw: xml.slice(i) });
      break;
    }

    const raw = xml.slice(i, j + 1);
    const name = extractTagName(raw);
    if (!isValidTagName(name)) {
      tokens.push({ type: 'text', raw });
      i = j + 1;
      continue;
    }

    if (raw.startsWith('</')) {
      tokens.push({ type: 'close', name, raw });
    } else if (raw.endsWith('/>')) {
      tokens.push({ type: 'self', name, raw });
    } else {
      tokens.push({ type: 'open', name, raw });
    }
    i = j + 1;
  }

  return tokens;
}

/**
 * Parse attributes from a start/self-closing tag in linear time.
 * Keys are normalized to lowercase.
 */
function parseTagAttrs(rawTag) {
  const attrs = Object.create(null);
  const len = rawTag.length;
  let i = 1;
  while (i < len && !isWs(rawTag[i]) && rawTag[i] !== '>' && rawTag[i] !== '/') i++;

  while (i < len) {
    while (i < len && (isWs(rawTag[i]) || rawTag[i] === '/' || rawTag[i] === '>')) i++;
    if (i >= len) break;

    const nameStart = i;
    while (
      i < len &&
      !isWs(rawTag[i]) &&
      rawTag[i] !== '=' &&
      rawTag[i] !== '>' &&
      rawTag[i] !== '/'
    ) {
      i++;
    }
    const attrName = rawTag.slice(nameStart, i).toLowerCase();
    if (!attrName) break;

    while (i < len && isWs(rawTag[i])) i++;
    if (rawTag[i] !== '=') {
      attrs[attrName] = '';
      continue;
    }
    i++; // skip '='
    while (i < len && isWs(rawTag[i])) i++;

    let val = '';
    if (i < len && (rawTag[i] === '"' || rawTag[i] === "'")) {
      const q = rawTag[i++];
      const valStart = i;
      while (i < len && rawTag[i] !== q) i++;
      val = rawTag.slice(valStart, i);
      if (i < len && rawTag[i] === q) i++;
    } else {
      const valStart = i;
      while (i < len && !isWs(rawTag[i]) && rawTag[i] !== '>' && rawTag[i] !== '/') i++;
      val = rawTag.slice(valStart, i);
    }
    attrs[attrName] = val;
  }

  return attrs;
}

function stripCdataAndTrim(parts) {
  let out = '';
  for (const p of parts) {
    out += p.type === 'cdata' ? p.text : p.raw;
  }
  return out
    .replace(/^\s*<!\[CDATA\[/, '')
    .replace(/\]\]>\s*$/, '')
    .trim();
}

function toOptInt(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const n = Number.parseInt(value.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Cleanly format minified XML with 2-space indentation while preserving
 * CDATA blocks, XML declarations, comments, and self-closing tags.
 * Never throws; returns original string on non-string/empty input.
 *
 * @param {string} xml
 * @returns {string}
 */
export function formatXmlPretty(xml) {
  if (typeof xml !== 'string') return '';
  if (!xml.trim() || !xml.includes('<')) return xml;

  try {
    const tokens = tokenizeXml(xml);
    const lines = [];
    let indent = 0;

    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];

      if (
        tok.type === 'pi' ||
        tok.type === 'decl' ||
        tok.type === 'comment' ||
        tok.type === 'self'
      ) {
        lines.push(INDENT_UNIT.repeat(indent) + tok.raw.trim());
        continue;
      }

      if (tok.type === 'open') {
        // Look ahead for inline <Tag>text/cdata</Tag> or empty <Tag></Tag>
        let k = idx + 1;
        let onlyInline = true;
        let hasCdata = false;
        while (k < tokens.length) {
          const inner = tokens[k];
          if (inner.type === 'text') {
            k++;
            continue;
          }
          if (inner.type === 'cdata') {
            hasCdata = true;
            k++;
            continue;
          }
          if (inner.type === 'close' && inner.name === tok.name) {
            break;
          }
          onlyInline = false;
          break;
        }

        if (onlyInline && k < tokens.length && tokens[k].type === 'close') {
          let innerText = '';
          for (let m = idx + 1; m < k; m++) {
            const part = tokens[m];
            if (part.type === 'cdata') {
              innerText += part.raw;
            } else if (hasCdata) {
              if (part.raw.trim()) innerText += part.raw.trim();
            } else {
              innerText += part.raw;
            }
          }
          if (!hasCdata) {
            innerText = innerText.trim();
          }
          lines.push(
            INDENT_UNIT.repeat(indent) + tok.raw.trim() + innerText + tokens[k].raw.trim(),
          );
          idx = k;
          continue;
        }

        lines.push(INDENT_UNIT.repeat(indent) + tok.raw.trim());
        indent++;
        continue;
      }

      if (tok.type === 'close') {
        indent = Math.max(0, indent - 1);
        lines.push(INDENT_UNIT.repeat(indent) + tok.raw.trim());
        continue;
      }

      if (tok.type === 'cdata') {
        lines.push(INDENT_UNIT.repeat(indent) + tok.raw);
        continue;
      }

      // Text outside inline tags: ignore formatting-only whitespace between tags
      const trimmed = tok.raw.trim();
      if (trimmed) {
        lines.push(INDENT_UNIT.repeat(indent) + trimmed);
      }
    }

    return lines.join('\n');
  } catch {
    return xml;
  }
}

const SIMPLE_CAPTURE_TAGS = new Set([
  'adsystem',
  'adtitle',
  'duration',
  'clickthrough',
  'vastadtaguri',
]);

/**
 * Extract structured VAST metadata from XML, or return null if the input
 * is not a string or does not contain a <VAST tag.
 *
 * @param {string} xml
 * @returns {null | {
 *   version: string,
 *   type: 'Wrapper' | 'InLine' | 'VAST',
 *   adSystem: string,
 *   adTitle: string,
 *   duration: string,
 *   mediaFiles: Array<{ type: string, width: number | null, height: number | null, bitrate: number | null, url: string }>,
 *   clickThrough: string,
 *   vastAdTagUri: string,
 *   impressionCount: number,
 *   trackingCount: number,
 * }}
 */
export function summarizeVastXml(xml) {
  if (typeof xml !== 'string') return null;
  if (!/<(?:[A-Za-z_][A-Za-z0-9_.:-]*:)?vast(?:\s|>|\/|$)/i.test(xml)) return null;

  try {
    const tokens = tokenizeXml(xml);
    let sawVast = false;
    let version = '';
    let hasWrapper = false;
    let hasInLine = false;
    let adSystem = '';
    let adTitle = '';
    let duration = '';
    let clickThrough = '';
    let vastAdTagUri = '';
    let impressionCount = 0;
    let trackingCount = 0;
    const mediaFiles = [];

    let activeCapture = null; // { kind, tagName, attrs, parts }

    const finishCapture = () => {
      if (!activeCapture) return;
      const text = stripCdataAndTrim(activeCapture.parts);
      switch (activeCapture.kind) {
        case 'adsystem':
          if (!adSystem && text) adSystem = text;
          break;
        case 'adtitle':
          if (!adTitle && text) adTitle = text;
          break;
        case 'duration':
          if (!duration && text) duration = text;
          break;
        case 'clickthrough':
          if (!clickThrough && text) clickThrough = text;
          break;
        case 'vastadtaguri':
          if (!vastAdTagUri && text) vastAdTagUri = text;
          break;
        case 'mediafile': {
          const attrs = activeCapture.attrs;
          mediaFiles.push({
            type: attrs.type || '',
            width: toOptInt(attrs.width),
            height: toOptInt(attrs.height),
            bitrate: toOptInt(attrs.bitrate),
            url: text,
          });
          break;
        }
      }
      activeCapture = null;
    };

    for (const tok of tokens) {
      if (tok.type === 'text' || tok.type === 'cdata') {
        if (activeCapture) activeCapture.parts.push(tok);
        continue;
      }

      if (tok.type === 'open' || tok.type === 'self') {
        const local = localTagName(tok.name);

        if (activeCapture && (local === activeCapture.kind || local === 'mediafiles')) {
          finishCapture();
        }

        if (local === 'vast') {
          sawVast = true;
          if (!version) {
            const attrs = parseTagAttrs(tok.raw);
            if (attrs.version) version = attrs.version.trim();
          }
        } else if (local === 'wrapper') {
          hasWrapper = true;
        } else if (local === 'inline') {
          hasInLine = true;
        } else if (local === 'impression') {
          impressionCount++;
        } else if (local === 'tracking') {
          trackingCount++;
        } else if (local === 'mediafile') {
          const attrs = parseTagAttrs(tok.raw);
          if (tok.type === 'self') {
            mediaFiles.push({
              type: attrs.type || '',
              width: toOptInt(attrs.width),
              height: toOptInt(attrs.height),
              bitrate: toOptInt(attrs.bitrate),
              url: '',
            });
          } else {
            activeCapture = { kind: 'mediafile', tagName: local, attrs, parts: [] };
          }
        } else if (tok.type === 'open' && SIMPLE_CAPTURE_TAGS.has(local)) {
          activeCapture = { kind: local, tagName: local, attrs: null, parts: [] };
        }
        continue;
      }

      if (tok.type === 'close') {
        const local = localTagName(tok.name);
        if (
          activeCapture &&
          (local === activeCapture.tagName || local === 'mediafiles' || local === 'vast')
        ) {
          finishCapture();
        }
      }
    }

    finishCapture();

    if (!sawVast) return null;

    return {
      version,
      type: hasWrapper ? 'Wrapper' : hasInLine ? 'InLine' : 'VAST',
      adSystem,
      adTitle,
      duration,
      mediaFiles,
      clickThrough,
      vastAdTagUri,
      impressionCount,
      trackingCount,
    };
  } catch {
    return null;
  }
}
