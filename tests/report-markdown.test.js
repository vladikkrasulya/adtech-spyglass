'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

async function loadModule() {
  return import('../public/modules/inspector/report-markdown.js');
}

test('EN report formats heading, score, detail, findings, and footer link', async () => {
  const { buildDebugReportMarkdown } = await loadModule();
  const md = buildDebugReportMarkdown({
    verdictHeadline: 'Payload has 2 blockers',
    verdictDetail: '2 blockers · 1 to fix · Analyzed 14:22',
    scoreText: '64/100 Needs attention',
    findings: [
      {
        severity: 'danger',
        title: 'Missing required imp array',
        path: 'imp',
        code: 'REQ_IMP_MISSING',
      },
      {
        severity: 'warning',
        title: 'tmax is above recommended threshold',
        path: 'tmax',
      },
      {
        severity: 'info',
        title: 'OpenRTB 2.6 detected',
        path: '',
      },
      {
        severity: 'question',
        title: 'Unmapped vendor field ext.foo',
        path: 'ext.foo',
      },
    ],
    url: 'https://ortbtools.com/inspector?#req=abc',
    lang: 'en',
    version: 'v1.25.0',
  });

  assert.match(
    md,
    /^### ortbtools v1\.25\.0 — Payload has 2 blockers \(64\/100 Needs attention\)/m,
  );
  assert.match(md, /^2 blockers · 1 to fix · Analyzed 14:22$/m);
  assert.match(md, /^#### Findings$/m);
  assert.match(
    md,
    /^- \*\*\[ERROR\]\*\* Missing required imp array \(`imp`\) · `REQ_IMP_MISSING`$/m,
  );
  assert.match(md, /^- \*\*\[WARN\]\*\* tmax is above recommended threshold \(`tmax`\)$/m);
  assert.match(md, /^- \*\*\[INFO\]\*\* OpenRTB 2\.6 detected$/m);
  assert.match(md, /^- \*\*\[INFO\]\*\* Unmapped vendor field ext\.foo \(`ext\.foo`\)$/m);
  assert.match(md, /\[Open in ortbtools\]\(https:\/\/ortbtools\.com\/inspector\?#req=abc\)$/);
});

test('UK report formats cleanly in Ukrainian without surzhyk', async () => {
  const { buildDebugReportMarkdown } = await loadModule();
  const md = buildDebugReportMarkdown({
    verdictHeadline: 'Є 1 блокер',
    verdictDetail: '1 блокер · Перевірено о 10:15',
    scoreText: '52/100 Критично',
    findings: [
      {
        severity: 'danger',
        title: 'Відсутнє обовʼязкове поле imp[0].id',
        path: 'imp[0].id',
      },
    ],
    url: 'https://ortbtools.com/uk/inspector',
    lang: 'uk-UA',
    version: '1.25.0',
  });

  assert.match(md, /^### ortbtools v1\.25\.0 — Є 1 блокер \(52\/100 Критично\)/m);
  assert.match(md, /^#### Знахідки$/m);
  assert.match(
    md,
    /^- \*\*\[ERROR\]\*\* Відсутнє обовʼязкове поле imp\[0\]\.id \(`imp\[0\]\.id`\)$/m,
  );
  assert.match(md, /\[Відкрити в ortbtools\]\(https:\/\/ortbtools\.com\/uk\/inspector\)$/);
});

test('RU report formats cleanly in Russian', async () => {
  const { buildDebugReportMarkdown } = await loadModule();
  const md = buildDebugReportMarkdown({
    verdictHeadline: 'Обнаружено 1 предупреждение',
    verdictDetail: '1 к исправлению · Проверено в 12:00',
    findings: [
      {
        severity: 'warning',
        title: 'Отсутствует tmax',
        path: 'tmax',
      },
    ],
    url: 'https://ortbtools.com/ru/inspector',
    lang: 'ru',
    version: 'v1.25.0',
  });

  assert.match(md, /^### ortbtools v1\.25\.0 — Обнаружено 1 предупреждение$/m);
  assert.match(md, /^#### Находки$/m);
  assert.match(md, /^- \*\*\[WARN\]\*\* Отсутствует tmax \(`tmax`\)$/m);
  assert.match(md, /\[Открыть в ortbtools\]\(https:\/\/ortbtools\.com\/ru\/inspector\)$/);
});

test('includes behavior threat warning line without duplicating emoji', async () => {
  const { buildDebugReportMarkdown } = await loadModule();
  const mdPlain = buildDebugReportMarkdown({
    verdictHeadline: 'Ready to bid',
    behaviorAlert: 'Behavior threat detected (2) — see More → behavior',
    findings: [],
    lang: 'en',
    version: 'v1.25.0',
  });
  assert.match(mdPlain, /^⚠️ Behavior threat detected \(2\) — see More → behavior$/m);

  const mdPrefixed = buildDebugReportMarkdown({
    verdictHeadline: 'Ready to bid',
    behaviorAlert: '⚠️ Auto-redirect detected',
    findings: [],
    lang: 'en',
    version: 'v1.25.0',
  });
  assert.match(mdPrefixed, /^⚠️ Auto-redirect detected$/m);
  assert.doesNotMatch(mdPrefixed, /⚠️\s*⚠️/);
});

test('truncates findings list at 15 and localizes overflow line', async () => {
  const { buildDebugReportMarkdown } = await loadModule();
  const findings = Array.from({ length: 18 }, (_, i) => ({
    severity: i === 0 ? 'danger' : 'warning',
    title: `Issue #${i + 1}`,
    path: `imp[${i}]`,
  }));

  const mdEn = buildDebugReportMarkdown({
    verdictHeadline: 'Issues found',
    findings,
    lang: 'en',
    version: 'v1.25.0',
  });
  assert.match(mdEn, /Issue #15/);
  assert.doesNotMatch(mdEn, /Issue #16\b/);
  assert.match(mdEn, /^…and 3 more$/m);

  const mdUk = buildDebugReportMarkdown({
    verdictHeadline: 'Знайдено проблеми',
    findings,
    lang: 'uk',
    version: 'v1.25.0',
  });
  assert.match(mdUk, /^…і ще 3$/m);

  const mdRu = buildDebugReportMarkdown({
    verdictHeadline: 'Найдены проблемы',
    findings,
    lang: 'ru',
    version: 'v1.25.0',
  });
  assert.match(mdRu, /^…и ещё 3$/m);
});

test('clean 0-findings output is localized for en, uk, and ru and omits footer when url absent', async () => {
  const { buildDebugReportMarkdown } = await loadModule();

  const en = buildDebugReportMarkdown({
    verdictHeadline: 'Ready to bid',
    findings: [],
    lang: 'en',
    version: 'v1.25.0',
  });
  assert.match(en, /^No findings — payload passed\.$/m);
  assert.doesNotMatch(en, /Open in ortbtools/);

  const uk = buildDebugReportMarkdown({
    verdictHeadline: 'Готово до торгів',
    findings: [],
    lang: 'uk',
    version: 'v1.25.0',
  });
  assert.match(uk, /^Знахідок немає — payload пройшов перевірку\.$/m);

  const ru = buildDebugReportMarkdown({
    verdictHeadline: 'Готово к торгам',
    findings: [],
    lang: 'ru',
    version: 'v1.25.0',
  });
  assert.match(ru, /^Находок нет — payload прошёл проверку\.$/m);
});
