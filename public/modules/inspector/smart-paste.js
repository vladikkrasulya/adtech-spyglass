/* ============================================================
   public/modules/inspector/smart-paste.js — Smart Paste payload
   extractor (ES module).

   Detects and unwraps three common copy-paste wrappers around JSON:
     1. escaped-json — double-encoded JSON string or raw \"-escaped JSON
     2. curl         — curl command with -d/--data/--data-raw/--data-binary/--data-ascii
     3. log-line     — log prefix/suffix around a balanced {...} JSON object

   Plain valid JSON and unrecognized text return null so normal paste
   behaviour is never altered.
   ============================================================ */
'use strict';

const DATA_FLAGS = new Set(['-d', '--data', '--data-raw', '--data-binary', '--data-ascii']);
const DATA_PREFIXES = ['--data=', '--data-raw=', '--data-binary=', '--data-ascii='];
const MAX_LOG_CANDIDATES = 1000;

function isNonNullObject(val) {
  return val !== null && typeof val === 'object';
}

function tryParseObject(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return isNonNullObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractEscapedJson(trimmed) {
  // 1. Double-encoded JSON string literal: "\"{\\\"id\\\":\\\"1\\\"}\"" -> "{\"id\":\"1\"}"
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const decoded = JSON.parse(trimmed);
      if (typeof decoded === 'string') {
        const obj = tryParseObject(decoded);
        if (obj) return obj;
      }
    } catch {
      // fall through
    }
  }

  // 2. Raw backslash-escaped JSON object/array: {\"id\":\"1\",\"imp\":[]}
  if (trimmed.includes('\\"') && (trimmed[0] === '{' || trimmed[0] === '[')) {
    try {
      const normalized = trimmed.replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t');
      const unescaped = JSON.parse(`"${normalized}"`);
      if (typeof unescaped === 'string') {
        const obj = tryParseObject(unescaped);
        if (obj) return obj;
      }
    } catch {
      // fall through to targeted unescape
    }

    const fallback = trimmed.replace(/\\\\|\\"|\\'/g, (m) => {
      if (m === '\\\\') return '\\';
      if (m === '\\"') return '"';
      return "'";
    });
    const obj = tryParseObject(fallback);
    if (obj) return obj;
  }

  return null;
}

function readAnsiCQuote(str, startIdx) {
  let out = '';
  let i = startIdx;
  while (i < str.length) {
    const ch = str[i];
    if (ch === "'") {
      return { value: out, nextIndex: i + 1 };
    }
    if (ch === '\\' && i + 1 < str.length) {
      const next = str[i + 1];
      switch (next) {
        case '\\':
          out += '\\';
          i += 2;
          break;
        case "'":
          out += "'";
          i += 2;
          break;
        case '"':
          out += '"';
          i += 2;
          break;
        case 'n':
          out += '\n';
          i += 2;
          break;
        case 'r':
          out += '\r';
          i += 2;
          break;
        case 't':
          out += '\t';
          i += 2;
          break;
        case 'b':
          out += '\b';
          i += 2;
          break;
        case 'f':
          out += '\f';
          i += 2;
          break;
        case 'x': {
          const hex = str.slice(i + 2, i + 4);
          if (/^[0-9a-fA-F]{2}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
          } else {
            out += '\\x';
            i += 2;
          }
          break;
        }
        case 'u': {
          const hex = str.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 6;
          } else {
            out += '\\u';
            i += 2;
          }
          break;
        }
        default:
          out += '\\' + next;
          i += 2;
          break;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return { value: out, nextIndex: i };
}

function tokenizeShellArgs(str) {
  const args = [];
  let current = '';
  let hasToken = false;
  let i = 0;

  while (i < str.length) {
    const ch = str[i];

    // Unquoted line continuation \<newline>
    if (ch === '\\' && (str[i + 1] === '\n' || (str[i + 1] === '\r' && str[i + 2] === '\n'))) {
      i += str[i + 1] === '\r' ? 3 : 2;
      continue;
    }

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      if (hasToken) {
        args.push(current);
        current = '';
        hasToken = false;
      }
      i++;
      continue;
    }

    hasToken = true;

    // ANSI-C quoting: $'...'
    if (ch === '$' && str[i + 1] === "'") {
      const res = readAnsiCQuote(str, i + 2);
      current += res.value;
      i = res.nextIndex;
      continue;
    }

    // Single-quoted string: '...'
    if (ch === "'") {
      i++;
      while (i < str.length && str[i] !== "'") {
        current += str[i];
        i++;
      }
      if (str[i] === "'") i++;
      continue;
    }

    // Double-quoted string: "..."
    if (ch === '"') {
      i++;
      while (i < str.length && str[i] !== '"') {
        if (str[i] === '\\' && i + 1 < str.length) {
          const next = str[i + 1];
          if (next === '\n' || (next === '\r' && str[i + 2] === '\n')) {
            i += next === '\r' ? 3 : 2;
            continue;
          }
          if (next === '"' || next === '\\' || next === '$' || next === '`') {
            current += next;
            i += 2;
            continue;
          }
        }
        current += str[i];
        i++;
      }
      if (str[i] === '"') i++;
      continue;
    }

    // Unquoted backslash escape
    if (ch === '\\' && i + 1 < str.length) {
      current += str[i + 1];
      i += 2;
      continue;
    }

    current += ch;
    i++;
  }

  if (hasToken) {
    args.push(current);
  }
  return args;
}

function extractCurlJson(trimmed) {
  if (!/^(?:\$\s*)?curl(?:\s|$)/i.test(trimmed)) return null;

  const args = tokenizeShellArgs(trimmed);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    let candidate = null;

    if (DATA_FLAGS.has(arg)) {
      if (i + 1 < args.length) {
        candidate = args[++i];
      }
    } else {
      const matchedPrefix = DATA_PREFIXES.find((prefix) => arg.startsWith(prefix));
      if (matchedPrefix) {
        candidate = arg.slice(matchedPrefix.length);
      } else if (arg.startsWith('-d') && arg.length > 2) {
        candidate = arg.slice(2);
      }
    }

    if (candidate !== null) {
      const obj = tryParseObject(candidate) || extractEscapedJson(candidate.trim());
      if (obj) return obj;
    }
  }

  return null;
}

function extractLogLineJson(rawText) {
  const len = rawText.length;
  let candidates = 0;

  for (let i = 0; i < len; i++) {
    if (rawText[i] !== '{') continue;
    if (rawText.indexOf('}', i) === -1) break;
    if (++candidates > MAX_LOG_CANDIDATES) break;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let j = i; j < len; j++) {
      const ch = rawText[j];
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
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const slice = rawText.slice(i, j + 1);
          const obj = tryParseObject(slice);
          if (obj) return obj;
          break;
        }
      }
    }
  }

  return null;
}

/**
 * Attempt to extract a JSON object/array from wrapped clipboard text.
 *
 * @param {string} rawText
 * @returns {{ text: string, extractedFrom: 'escaped-json' | 'curl' | 'log-line' } | null}
 */
export function extractSmartPayload(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Never interfere with already-valid JSON objects or arrays.
  if (tryParseObject(trimmed)) return null;

  const escaped = extractEscapedJson(trimmed);
  if (escaped) {
    return { text: JSON.stringify(escaped, null, 2), extractedFrom: 'escaped-json' };
  }

  const curl = extractCurlJson(trimmed);
  if (curl) {
    return { text: JSON.stringify(curl, null, 2), extractedFrom: 'curl' };
  }

  const logLine = extractLogLineJson(rawText);
  if (logLine) {
    return { text: JSON.stringify(logLine, null, 2), extractedFrom: 'log-line' };
  }

  return null;
}
