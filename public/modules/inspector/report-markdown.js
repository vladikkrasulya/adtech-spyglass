/* ============================================================
   public/modules/inspector/report-markdown.js — pure Markdown
   debug report formatter for Slack, Jira, Telegram, and GitHub.
   ============================================================ */
'use strict';

const MAX_FINDINGS = 15;

const LOCALE_COPY = {
  en: {
    findingsHeading: 'Findings',
    noFindings: 'No findings — payload passed.',
    more: (count) => `…and ${count} more`,
    openLink: 'Open in ortbtools',
    untitled: '(untitled)',
  },
  uk: {
    findingsHeading: 'Знахідки',
    noFindings: 'Знахідок немає — payload пройшов перевірку.',
    more: (count) => `…і ще ${count}`,
    openLink: 'Відкрити в ortbtools',
    untitled: '(без назви)',
  },
  ru: {
    findingsHeading: 'Находки',
    noFindings: 'Находок нет — payload прошёл проверку.',
    more: (count) => `…и ещё ${count}`,
    openLink: 'Открыть в ortbtools',
    untitled: '(без названия)',
  },
};

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function normalizeLang(lang) {
  const code = typeof lang === 'string' ? lang.trim().toLowerCase() : '';
  if (code === 'uk' || code.startsWith('uk-')) return 'uk';
  if (code === 'ru' || code.startsWith('ru-')) return 'ru';
  return 'en';
}

function formatVersion(version) {
  const v = cleanText(version);
  if (!v) return '';
  return /^v/i.test(v) ? v : `v${v}`;
}

function severityBadge(severity) {
  const s = typeof severity === 'string' ? severity.trim().toLowerCase() : '';
  if (s === 'danger' || s === 'error') return 'ERROR';
  if (s === 'warning' || s === 'warn') return 'WARN';
  return 'INFO';
}

function sanitizeInlineCode(value) {
  return cleanText(value).replace(/`/g, "'");
}

/**
 * Format an inspector analysis snapshot into a clean Markdown debug report.
 *
 * @param {object} [snapshot]
 * @param {string} [snapshot.verdictHeadline]
 * @param {string} [snapshot.verdictDetail]
 * @param {string} [snapshot.scoreText]
 * @param {Array<{severity?: string, title?: string, path?: string, code?: string}>} [snapshot.findings]
 * @param {string} [snapshot.behaviorAlert]
 * @param {string} [snapshot.url]
 * @param {string} [snapshot.lang]
 * @param {string} [snapshot.version]
 * @returns {string}
 */
export function buildDebugReportMarkdown(snapshot) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const lang = normalizeLang(snap.lang);
  const copy = LOCALE_COPY[lang] || LOCALE_COPY.en;

  const ver = formatVersion(snap.version);
  const headline = cleanText(snap.verdictHeadline);
  const detail = cleanText(snap.verdictDetail);
  const score = cleanText(snap.scoreText);
  const alert = cleanText(snap.behaviorAlert).replace(/^⚠️\s*/u, '');
  const url = cleanText(snap.url);
  const findings = Array.isArray(snap.findings) ? snap.findings : [];

  const titlePrefix = ver ? `ortbtools ${ver}` : 'ortbtools';
  let heading = headline ? `### ${titlePrefix} — ${headline}` : `### ${titlePrefix}`;
  if (score) heading += ` (${score})`;

  const lines = [heading];

  if (detail) {
    lines.push('', detail);
  }

  if (alert) {
    lines.push('', `⚠️ ${alert}`);
  }

  lines.push('', `#### ${copy.findingsHeading}`);

  if (findings.length === 0) {
    lines.push(copy.noFindings);
  } else {
    const shown = findings.slice(0, MAX_FINDINGS);
    for (const item of shown) {
      const f = item && typeof item === 'object' ? item : {};
      const badge = severityBadge(f.severity);
      const title = cleanText(f.title) || copy.untitled;
      const path = sanitizeInlineCode(f.path);
      const code = sanitizeInlineCode(f.code);
      let line = `- **[${badge}]** ${title}`;
      if (path) line += ` (\`${path}\`)`;
      if (code) line += ` · \`${code}\``;
      lines.push(line);
    }
    if (findings.length > MAX_FINDINGS) {
      lines.push(copy.more(findings.length - MAX_FINDINGS));
    }
  }

  if (url) {
    lines.push('', `[${copy.openLink}](${url})`);
  }

  return lines.join('\n');
}
