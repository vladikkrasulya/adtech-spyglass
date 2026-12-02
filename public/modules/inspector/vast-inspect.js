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

    let val;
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

    if (
      typeof document !== 'undefined' &&
      hasWrapper &&
      vastAdTagUri &&
      typeof queueMicrotask === 'function'
    ) {
      queueMicrotask(() => enhanceRenderedWrapperCards(document, xml));
    }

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

const VAST_UNWRAP_I18N = {
  en: {
    region: 'VAST summary',
    vast: 'VAST',
    inline: 'InLine',
    wrapper: 'Wrapper',
    error: 'Error',
    duration: 'Duration',
    media: 'Media',
    click: 'ClickThrough',
    tagUri: 'Tag URI',
    tracking: 'Tracking',
    impressions: 'imp',
    events: 'events',
    unwrapBtn: 'Unwrap VAST chain',
    unwrapping: 'Unwrapping VAST chain…',
    signInRequired: 'Sign in required for live VAST wrapper unwrapping.',
    rateLimited: 'Too many unwrap requests. Try again shortly.',
    unwrapFailed: 'Could not unwrap VAST chain.',
    reachedInline: 'Reached InLine',
    didNotReachInline: 'Did not reach InLine',
    hops: 'Hops',
    impressionsTotal: 'Impressions',
    errorsTotal: 'Errors',
    trackingTotal: 'Tracking',
    mediaFiles: 'Terminal MediaFiles',
    noMediaFiles: 'No terminal MediaFiles',
    hop: 'Hop',
  },
  uk: {
    region: 'Зведення VAST',
    vast: 'VAST',
    inline: 'InLine',
    wrapper: 'Wrapper',
    error: 'Помилка',
    duration: 'Тривалість',
    media: 'Медіа',
    click: 'ClickThrough',
    tagUri: 'Tag URI',
    tracking: 'Трекінг',
    impressions: 'показів',
    events: 'подій',
    unwrapBtn: 'Розгорнути ланцюжок VAST',
    unwrapping: 'Розгортання ланцюжка VAST…',
    signInRequired: 'Потрібен вхід, щоб розгорнути ланцюжок VAST.',
    rateLimited: 'Забагато запитів. Спробуйте трохи пізніше.',
    unwrapFailed: 'Не вдалося розгорнути ланцюжок VAST.',
    reachedInline: 'Досягнуто InLine',
    didNotReachInline: 'InLine не досягнуто',
    hops: 'Кроків',
    impressionsTotal: 'Покази',
    errorsTotal: 'Помилки',
    trackingTotal: 'Трекінг',
    mediaFiles: 'Кінцеві MediaFiles',
    noMediaFiles: 'Кінцевих MediaFiles немає',
    hop: 'Крок',
  },
  ru: {
    region: 'Сводка VAST',
    vast: 'VAST',
    inline: 'InLine',
    wrapper: 'Wrapper',
    error: 'Ошибка',
    duration: 'Длительность',
    media: 'Медиа',
    click: 'ClickThrough',
    tagUri: 'Tag URI',
    tracking: 'Трекинг',
    impressions: 'показов',
    events: 'событий',
    unwrapBtn: 'Развернуть цепочку VAST',
    unwrapping: 'Разворачивание цепочки VAST…',
    signInRequired: 'Требуется вход для разворачивания цепочки VAST.',
    rateLimited: 'Слишком много запросов. Повторите позже.',
    unwrapFailed: 'Не удалось развернуть цепочку VAST.',
    reachedInline: 'Достигнут InLine',
    didNotReachInline: 'InLine не достигнут',
    hops: 'Шагов',
    impressionsTotal: 'Показы',
    errorsTotal: 'Ошибки',
    trackingTotal: 'Трекинг',
    mediaFiles: 'Конечные MediaFiles',
    noMediaFiles: 'Конечных MediaFiles нет',
    hop: 'Шаг',
  },
};

function vastLocale(locale) {
  const norm = String(locale || 'en')
    .toLowerCase()
    .split('-')[0];
  return VAST_UNWRAP_I18N[norm] ? norm : 'en';
}

function vastWords(locale) {
  return VAST_UNWRAP_I18N[vastLocale(locale)];
}

function escapeVastHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractHost(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed).hostname || trimmed;
  } catch {
    return trimmed.replace(/^https?:\/\//i, '').split(/[/?#]/)[0] || trimmed;
  }
}

function isUnwrappableWrapperSummary(summary) {
  if (!summary || typeof summary !== 'object') return false;
  const kind = summary.adType || summary.type;
  return kind === 'Wrapper' && Boolean(summary.vastAdTagUri);
}

/**
 * Render the interactive "Unwrap VAST chain" control + result container HTML
 * for Wrapper VAST summaries that carry a `<VASTAdTagURI>`.
 *
 * @param {any} summary
 * @param {string} [locale]
 * @returns {string}
 */
export function renderVastUnwrapSectionHtml(summary, locale = 'en') {
  if (!isUnwrappableWrapperSummary(summary)) return '';
  const w = vastWords(locale);
  return (
    `<div class="vast-unwrap-section" style="margin-top:var(--space-2);display:grid;gap:var(--space-2)">` +
    `<div><button type="button" class="btn btn-secondary btn-sm" data-action="unwrap-vast-chain">${escapeVastHtml(w.unwrapBtn)}</button></div>` +
    `<div class="vast-unwrap-result" aria-live="polite"></div>` +
    `</div>`
  );
}

/**
 * Render a complete VAST summary card HTML string, including the unwrap
 * control when the summary describes a Wrapper with `<VASTAdTagURI>`.
 *
 * @param {any} summary
 * @param {string} [locale]
 * @returns {string}
 */
export function renderVastSummaryHtml(summary, locale = 'en') {
  if (!summary) return '';
  const w = vastWords(locale);
  const kind = summary.adType || summary.type;
  const verLabel = summary.version ? `${w.vast} ${summary.version}` : w.vast;
  const typeLabel = kind === 'Wrapper' ? w.wrapper : kind === 'InLine' ? w.inline : w.vast;
  const titleText = [summary.adSystem, summary.adTitle].filter(Boolean).join(' · ');

  const kvs = [];
  if (summary.duration) {
    kvs.push([w.duration, summary.duration]);
  }
  const mediaFiles = Array.isArray(summary.mediaFiles) ? summary.mediaFiles : [];
  if (mediaFiles.length > 0) {
    const primary = mediaFiles.find((m) => m.width && m.height) || mediaFiles[0];
    const dims = primary.width && primary.height ? `${primary.width}×${primary.height}` : '';
    const detail = [dims, primary.type].filter(Boolean).join(' · ');
    kvs.push([w.media, detail ? `${mediaFiles.length} (${detail})` : String(mediaFiles.length)]);
  } else if (kind === 'InLine') {
    kvs.push([w.media, '0']);
  }
  const clickHost = extractHost(summary.clickThrough);
  if (clickHost) kvs.push([w.click, clickHost]);
  const tagHost = extractHost(summary.vastAdTagUri);
  if (tagHost) kvs.push([w.tagUri, tagHost]);
  kvs.push([
    w.tracking,
    `${Number(summary.impressionCount || 0)} ${w.impressions} · ${Number(summary.trackingCount || 0)} ${w.events}`,
  ]);

  return (
    `<div class="vast-summary-card" role="region" aria-label="${escapeVastHtml(w.region)}">` +
    `<div class="vast-summary-head">` +
    `<span class="vast-summary-chip vast-summary-chip--version">${escapeVastHtml(verLabel)}</span>` +
    `<span class="vast-summary-chip vast-summary-chip--type">${escapeVastHtml(typeLabel)}</span>` +
    (titleText ? `<span class="vast-summary-title">${escapeVastHtml(titleText)}</span>` : '') +
    `</div>` +
    `<div class="vast-summary-grid">` +
    kvs
      .map(
        ([k, v]) =>
          `<div class="vast-summary-kv"><span class="vast-summary-k">${escapeVastHtml(k)}</span><span class="vast-summary-v">${escapeVastHtml(v)}</span></div>`,
      )
      .join('') +
    `</div>` +
    renderVastUnwrapSectionHtml(summary, locale) +
    `</div>`
  );
}

/**
 * Render the hop-by-hop VAST unwrap result + terminal MediaFiles.
 *
 * @param {any} data
 * @param {string} [locale]
 * @returns {string}
 */
export function renderVastUnwrapResultHtml(data, locale = 'en') {
  const w = vastWords(locale);
  if (!data || typeof data !== 'object') {
    return `<p class="vast-unwrap-error">${escapeVastHtml(w.unwrapFailed)}</p>`;
  }
  if (data.errorMessage) {
    return `<p class="vast-unwrap-error">${escapeVastHtml(data.errorMessage)}</p>`;
  }

  const hops = Array.isArray(data.hops) ? data.hops : [];
  const mediaFiles = Array.isArray(data.terminalMediaFiles) ? data.terminalMediaFiles : [];
  const statusLabel = data.reachedInline ? w.reachedInline : w.didNotReachInline;

  const summaryLine =
    `<p class="vast-unwrap-summary">` +
    `<strong>${escapeVastHtml(statusLabel)}</strong> · ` +
    `${escapeVastHtml(w.hops)}: ${escapeVastHtml(String(data.totalHops ?? hops.length))} · ` +
    `${escapeVastHtml(w.impressionsTotal)}: ${escapeVastHtml(String(data.totalImpressions ?? 0))} · ` +
    `${escapeVastHtml(w.errorsTotal)}: ${escapeVastHtml(String(data.totalErrorUrls ?? 0))} · ` +
    `${escapeVastHtml(w.trackingTotal)}: ${escapeVastHtml(String(data.totalTrackingEvents ?? 0))}` +
    `</p>`;

  const hopsHtml = hops.length
    ? `<ol class="vast-unwrap-hops" style="margin:0;padding-left:var(--space-4);display:grid;gap:var(--space-1)">` +
      hops
        .map((h) => {
          const kindLabel =
            h.kind === 'inline' ? w.inline : h.kind === 'wrapper' ? w.wrapper : w.error;
          const host = h.url ? extractHost(h.url) : 'XML';
          const metaParts = [
            `${w.hop} ${h.hop}`,
            kindLabel,
            h.vastVersion ? `v${h.vastVersion}` : '',
            h.adSystem || '',
            host,
            Number.isFinite(h.latencyMs) && h.latencyMs > 0 ? `${h.latencyMs}ms` : '',
          ].filter(Boolean);
          const counts = `${h.impressions || 0} ${w.impressions} · ${h.trackingEvents || 0} ${w.events}`;
          const errHtml = h.error
            ? ` — <span class="vast-unwrap-hop-error">${escapeVastHtml(h.error.code || '')}: ${escapeVastHtml(h.error.message || '')}</span>`
            : '';
          return `<li><code>${escapeVastHtml(metaParts.join(' · '))}</code> (${escapeVastHtml(counts)})${errHtml}</li>`;
        })
        .join('') +
      `</ol>`
    : '';

  const mediaHtml = mediaFiles.length
    ? `<div class="vast-unwrap-media">` +
      `<p><strong>${escapeVastHtml(w.mediaFiles)}</strong></p>` +
      `<ul style="margin:0;padding-left:var(--space-4)">` +
      mediaFiles
        .map((mf) => {
          const dims = mf.width && mf.height ? `${mf.width}×${mf.height}` : '';
          const br = mf.bitrate ? `${mf.bitrate}kbps` : '';
          const desc = [dims, mf.type, mf.delivery, br].filter(Boolean).join(' · ');
          return `<li><code>${escapeVastHtml(desc || mf.url || '')}</code></li>`;
        })
        .join('') +
      `</ul></div>`
    : `<p class="vast-unwrap-no-media">${escapeVastHtml(w.noMediaFiles)}</p>`;

  return `${summaryLine}${hopsHtml}${mediaHtml}`;
}

const handledClickEvents = new WeakSet();
const boundDocuments = new WeakSet();
const cardXmlMap = new WeakMap();
let autoEnhanceScheduled = false;

async function runVastUnwrap(btn, resultEl, xml, locale) {
  const loc = vastLocale(locale);
  const w = vastWords(loc);
  const doc = btn.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const fetchImpl =
    (doc && doc.defaultView && typeof doc.defaultView.fetch === 'function'
      ? doc.defaultView.fetch
      : null) || (typeof fetch === 'function' ? fetch : null);

  if (!fetchImpl || !resultEl) return;
  if (!xml || typeof xml !== 'string' || !xml.trim()) {
    resultEl.innerHTML = renderVastUnwrapResultHtml({ errorMessage: w.unwrapFailed }, loc);
    return;
  }

  btn.disabled = true;
  resultEl.textContent = w.unwrapping;

  try {
    const res = await fetchImpl('/api/vast/unwrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ xml, locale: loc }),
    });
    if (res.status === 401) {
      resultEl.innerHTML = renderVastUnwrapResultHtml({ errorMessage: w.signInRequired }, loc);
      return;
    }
    if (res.status === 429) {
      resultEl.innerHTML = renderVastUnwrapResultHtml({ errorMessage: w.rateLimited }, loc);
      return;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok !== true) {
      resultEl.innerHTML = renderVastUnwrapResultHtml(
        { errorMessage: (data && data.error) || w.unwrapFailed },
        loc,
      );
      return;
    }
    resultEl.innerHTML = renderVastUnwrapResultHtml(data, loc);
  } catch {
    resultEl.innerHTML = renderVastUnwrapResultHtml({ errorMessage: w.unwrapFailed }, loc);
  } finally {
    btn.disabled = false;
  }
}

function currentDocLocale(doc) {
  const raw = doc && doc.documentElement ? doc.documentElement.lang : 'en';
  return vastLocale(raw);
}

function ensureDocumentVastUnwrap(doc) {
  if (!doc || boundDocuments.has(doc)) return;
  boundDocuments.add(doc);
  doc.addEventListener('click', (event) => {
    if (handledClickEvents.has(event)) return;
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const btn = target.closest('[data-action="unwrap-vast-chain"]');
    if (!btn) return;
    const card = btn.closest('.vast-summary-card');
    if (!card) return;
    const resultEl = card.querySelector('.vast-unwrap-result');
    if (!resultEl) return;
    handledClickEvents.add(event);
    const sibling = card.nextElementSibling;
    const xml =
      cardXmlMap.get(card) ||
      (sibling && (sibling.tagName === 'PRE' || sibling.tagName === 'CODE')
        ? sibling.textContent || ''
        : '') ||
      (doc.getElementById('bidRes') && doc.getElementById('bidRes').value) ||
      '';
    runVastUnwrap(btn, resultEl, xml, currentDocLocale(doc));
  });
}

function enhanceRenderedWrapperCards(doc, fallbackXml) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return;
  ensureDocumentVastUnwrap(doc);
  const loc = currentDocLocale(doc);
  const w = vastWords(loc);
  for (const card of doc.querySelectorAll('.vast-summary-card')) {
    if (card.querySelector('.vast-unwrap-section')) continue;
    const sibling = card.nextElementSibling;
    const siblingXml =
      sibling && (sibling.tagName === 'PRE' || sibling.tagName === 'CODE')
        ? sibling.textContent || ''
        : '';
    const xml = siblingXml && /<vast/i.test(siblingXml) ? siblingXml : fallbackXml || '';
    if (!xml || !/<wrapper\b/i.test(xml) || !/<vastadtaguri\b/i.test(xml)) continue;
    cardXmlMap.set(card, xml);

    const wrap = doc.createElement('div');
    wrap.className = 'vast-unwrap-section';
    wrap.style.marginTop = 'var(--space-2)';
    wrap.style.display = 'grid';
    wrap.style.gap = 'var(--space-2)';

    const btnRow = doc.createElement('div');
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary btn-sm';
    btn.dataset.action = 'unwrap-vast-chain';
    btn.textContent = w.unwrapBtn;
    btnRow.appendChild(btn);

    const result = doc.createElement('div');
    result.className = 'vast-unwrap-result';
    result.setAttribute('aria-live', 'polite');

    wrap.appendChild(btnRow);
    wrap.appendChild(result);
    card.appendChild(wrap);
  }
}

/**
 * Bind click handling on `container` for `[data-action="unwrap-vast-chain"]`.
 *
 * @param {HTMLElement} container
 * @param {string | ((btn: HTMLElement) => string)} getXml
 * @param {string} [locale]
 */
export function bindVastUnwrap(container, getXml, locale = 'en') {
  if (!container || typeof container.addEventListener !== 'function') return;
  const handler = (event) => {
    if (handledClickEvents.has(event)) return;
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const btn = target.closest('[data-action="unwrap-vast-chain"]');
    if (!btn || !container.contains(btn)) return;
    const card = btn.closest('.vast-summary-card') || container;
    const resultEl = card.querySelector('.vast-unwrap-result');
    if (!resultEl) return;
    handledClickEvents.add(event);
    const xml = typeof getXml === 'function' ? getXml(btn) : getXml || '';
    runVastUnwrap(btn, resultEl, xml, locale);
  };
  container.addEventListener('click', handler);
  return () => container.removeEventListener('click', handler);
}

// Auto-enhance wrapper cards rendered by inspector/index.js in browser contexts
// without introducing any DOM dependency in Node tests.
if (typeof document !== 'undefined' && typeof queueMicrotask === 'function') {
  ensureDocumentVastUnwrap(document);
  if (typeof MutationObserver !== 'undefined') {
    const observeRoot = document.body || document.documentElement;
    if (observeRoot) {
      const mo = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const node of m.addedNodes || []) {
            if (
              node &&
              node.nodeType === 1 &&
              ((node.classList && node.classList.contains('vast-summary-card')) ||
                (typeof node.querySelector === 'function' &&
                  node.querySelector('.vast-summary-card')))
            ) {
              if (!autoEnhanceScheduled) {
                autoEnhanceScheduled = true;
                queueMicrotask(() => {
                  autoEnhanceScheduled = false;
                  enhanceRenderedWrapperCards(document, '');
                });
              }
              return;
            }
          }
        }
      });
      mo.observe(observeRoot, { childList: true, subtree: true });
    }
  }
}
