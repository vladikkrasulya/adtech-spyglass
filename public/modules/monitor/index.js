/* ============================================================
   public/modules/monitor/index.js — /monitor section module
   (034-scheduled-monitor: Scheduled Replay + Drift Alerts).

   Features:
     1. Replay Suites over Curated Catalog ('catalog') or User's Saved
        Samples ('saved', decrypted in-browser via OrtbtoolsSession).
     2. Pinned Baseline Snapshots & Deterministic Drift Comparison:
        detects sample status regressions, newly appeared finding IDs,
        resolved finding IDs, and severity count deltas.
     3. Prominent Drift Alert Banner with 1-click "Accept & re-baseline".
     4. Recurring Schedule Timer (Off, 5m, 15m, 1h, 6h, 24h) with
        AbortSignal + ctx.addCleanup teardown on section unmount.
     5. Account-backed persistence (/api/monitors*) when signed in,
        and bounded localStorage persistence (ortbtools_monitor_local_v1)
        when anonymous so every visitor can use /monitor immediately.
     6. Zero-knowledge invariant (Principle III / ADR-002):
        only derived counts and finding IDs are stored in snapshots.
   ============================================================ */
'use strict';

const FALLBACK_LANG = 'en';
const LOCAL_STORAGE_KEY = 'ortbtools_monitor_local_v1';
const LOCAL_MAX_SUITES = 10;
const LOCAL_MAX_RUNS = 20;

const STATUS_RANK = {
  clean: 1,
  ok: 1,
  warnings: 2,
  errors: 3,
  invalid: 4,
  skipped: 0,
};

const L = {
  title: {
    en: 'Replay Monitor',
    uk: 'Монітор реплею',
    ru: 'Монитор реплея',
  },
  subtitle: {
    en: 'Schedule recurring batch replays over curated or saved OpenRTB samples, pin a baseline snapshot and catch validation drift. Derived counts only — no bid bodies are stored in monitor history.',
    uk: 'Плануй періодичні пакетні реплеї за каталогом чи збереженими OpenRTB-зразками, фіксуй базовий знімок і лови дрейф валідації. Лише похідні лічильники — тіла ставок в історії монітора не зберігаються.',
    ru: 'Планируй периодические пакетные реплеи по каталогу или сохранённым OpenRTB-образцам, фиксируй базовый снимок и лови дрейф валидации. Только производные счётчики — тела ставок в истории монитора не хранятся.',
  },

  // Header actions
  runNow: { en: 'Run replay', uk: 'Запустити реплей', ru: 'Запустить реплей' },
  runningBtn: { en: 'Replaying…', uk: 'Реплей…', ru: 'Реплей…' },
  pinBaseline: { en: 'Pin as baseline', uk: 'Зафіксувати базу', ru: 'Зафиксировать базу' },
  saveSuite: { en: 'Save suite', uk: 'Зберегти набір', ru: 'Сохранить набор' },
  newSuite: { en: 'New suite', uk: 'Новий набір', ru: 'Новый набор' },

  // Toolbar labels
  suiteNameLabel: { en: 'Suite', uk: 'Набір', ru: 'Набор' },
  suiteNamePlaceholder: {
    en: 'e.g. IAB Baseline Watch',
    uk: 'напр. Базовий контроль IAB',
    ru: 'напр. Базовый контроль IAB',
  },
  scopeLabel: { en: 'Source', uk: 'Джерело', ru: 'Источник' },
  scopeCatalog: { en: 'Catalog', uk: 'Каталог', ru: 'Каталог' },
  scopeSaved: { en: 'My saves', uk: 'Мої збереження', ru: 'Мои сохранения' },
  facetCategory: { en: 'Category', uk: 'Категорія', ru: 'Категория' },
  facetPartner: { en: 'Partner', uk: 'Партнер', ru: 'Партнёр' },
  dialectLabel: { en: 'Dialect', uk: 'Діалект', ru: 'Диалект' },
  scheduleLabel: { en: 'Schedule', uk: 'Розклад', ru: 'Расписание' },

  // Facet options
  catAll: { en: 'All catalog samples', uk: 'Усі зразки каталогу', ru: 'Все образцы каталога' },
  catValid: { en: 'Clean baselines', uk: 'Чисті базові', ru: 'Чистые базовые' },
  catIab: {
    en: 'IAB reference fixtures',
    uk: 'Еталонні фікстури IAB',
    ru: 'Эталонные фикстуры IAB',
  },
  catAttack: { en: 'Attack patterns', uk: 'Шаблони атак', ru: 'Шаблоны атак' },
  partnerAll: {
    en: 'All saved samples',
    uk: 'Усі збережені зразки',
    ru: 'Все сохранённые образцы',
  },
  partnerNone: { en: 'Unassigned partner', uk: 'Без партнера', ru: 'Без партнёра' },

  // Schedule options
  sched0: { en: 'Manual only (off)', uk: 'Лише вручну (вимк.)', ru: 'Только вручную (выкл.)' },
  sched300: { en: 'Every 5 min', uk: 'Кожні 5 хв', ru: 'Каждые 5 мин' },
  sched900: { en: 'Every 15 min', uk: 'Кожні 15 хв', ru: 'Каждые 15 мин' },
  sched3600: { en: 'Every 1 hour', uk: 'Щогодини', ru: 'Каждый час' },
  sched21600: { en: 'Every 6 hours', uk: 'Кожні 6 год', ru: 'Каждые 6 ч' },
  sched86400: { en: 'Every 24 hours', uk: 'Щодоби', ru: 'Каждые 24 ч' },

  // Drift status labels
  st_never_run: { en: 'never run', uk: 'ще не запускався', ru: 'ещё не запускался' },
  st_baseline_established: {
    en: 'baseline pinned',
    uk: 'базу зафіксовано',
    ru: 'база зафиксирована',
  },
  st_clean: { en: 'no drift', uk: 'без дрейфу', ru: 'без дрейфа' },
  st_drifted: { en: 'drifted', uk: 'є зміни', ru: 'есть изменения' },
  st_regressed: { en: 'drift alert', uk: 'тривога дрейфу', ru: 'тревога дрейфа' },
  st_improved: { en: 'improved', uk: 'покращено', ru: 'улучшено' },

  // Sample verdict labels
  verdict_clean: { en: 'clean', uk: 'чисто', ru: 'чисто' },
  verdict_warnings: { en: 'warnings', uk: 'попередження', ru: 'предупреждения' },
  verdict_errors: { en: 'errors', uk: 'помилки', ru: 'ошибки' },
  verdict_invalid: { en: 'invalid', uk: 'невалідно', ru: 'невалидно' },
  verdict_skipped: { en: 'skipped', uk: 'пропущено', ru: 'пропущено' },

  // Trigger kinds
  trig_manual: { en: 'manual', uk: 'вручну', ru: 'вручную' },
  trig_scheduled: { en: 'scheduled', uk: 'за розкладом', ru: 'по расписанию' },
  trig_baseline: { en: 'baseline', uk: 'база', ru: 'база' },

  // Alert / status banner copy
  bannerAlertTitle: {
    en: 'Drift alert: validation regression detected against pinned baseline',
    uk: 'Тривога дрейфу: виявлено регресію валідації відносно зафіксованої бази',
    ru: 'Тревога дрейфа: обнаружена регрессия валидации относительно зафиксированной базы',
  },
  bannerAlertDesc: {
    en: '{newCount} newly appeared finding IDs · {regCount} sample regressions · error delta {errDelta}, warning delta {warnDelta}.',
    uk: '{newCount} нових кодів знахідок · {regCount} регресій зразків · дельта помилок {errDelta}, дельта попереджень {warnDelta}.',
    ru: '{newCount} новых кодов находок · {regCount} регрессий образцов · дельта ошибок {errDelta}, дельта предупреждений {warnDelta}.',
  },
  bannerCleanTitle: {
    en: 'Zero drift: replay matches your pinned baseline snapshot',
    uk: 'Нульовий дрейф: реплей повністю збігається із зафіксованим базовим знімком',
    ru: 'Нулевой дрейф: реплей полностью совпадает с зафиксированным базовым снимком',
  },
  bannerCleanDesc: {
    en: 'All sample verdicts and finding codes match the baseline.',
    uk: 'Усі вердикти зразків і коди знахідок збігаються з базою.',
    ru: 'Все вердикты образцов и коды находок совпадают с базой.',
  },
  bannerBaselineTitle: {
    en: 'Baseline snapshot pinned',
    uk: 'Базовий знімок зафіксовано',
    ru: 'Базовый снимок зафиксирован',
  },
  bannerBaselineDesc: {
    en: 'Subsequent manual or scheduled replay runs will compare against this baseline and alert on regressions.',
    uk: 'Наступні ручні чи планові запуски реплею порівнюватимуться з цією базою та сповіщатимуть про регресії.',
    ru: 'Следующие ручные или плановые запуски реплея будут сравниваться с этой базой и уведомлять о регрессиях.',
  },
  bannerImprovedTitle: {
    en: 'Validation improved compared to baseline',
    uk: 'Результати валідації покращилися порівняно з базою',
    ru: 'Результаты валидации улучшились по сравнению с базой',
  },
  bannerImprovedDesc: {
    en: '{resCount} finding IDs resolved with no new blocking regressions. Pin as baseline to lock in the improvement.',
    uk: 'Усунено кодів знахідок: {resCount}, без нових блокуючих регресій. Зафіксуй як базу, щоб закріпити покращення.',
    ru: 'Устранено кодов находок: {resCount}, без новых блокирующих регрессий. Зафиксируй как базу, чтобы закрепить улучшение.',
  },
  acceptRebaseline: {
    en: 'Accept & re-baseline',
    uk: 'Прийняти й оновити базу',
    ru: 'Принять и обновить базу',
  },

  // Auth / unlock banners for saved samples
  savedSignInTitle: {
    en: 'Sign in to replay your saved samples',
    uk: 'Увійди, щоб запускати реплей за власними збереженими зразками',
    ru: 'Войди, чтобы запускать реплей по своим сохранённым образцам',
  },
  savedSignInDesc: {
    en: 'Catalog monitoring works without an account. To monitor your saved partner samples, sign in first.',
    uk: 'Моніторинг каталогу працює без акаунта. Щоб перевіряти збережені партнерські зразки, спершу увійди.',
    ru: 'Мониторинг каталога работает без аккаунта. Чтобы проверять сохранённые партнёрские образцы, сначала войди.',
  },
  signInBtn: { en: 'Sign in', uk: 'Увійти', ru: 'Войти' },
  savedUnlockTitle: {
    en: 'Unlock your encryption key to replay saved sample bodies',
    uk: 'Розблокуй ключ шифрування, щоб перевірити збережені тіла зразків',
    ru: 'Разблокируй ключ шифрования, чтобы проверить сохранённые тела образцов',
  },
  savedUnlockDesc: {
    en: 'Saved bid bodies are encrypted with your password-derived key. Unlock your session so this tab can decrypt them for replay.',
    uk: 'Збережені тіла ставок зашифровані ключем від твого пароля. Розблокуй сесію, щоб ця вкладка могла розшифрувати їх для реплею.',
    ru: 'Сохранённые тела ставок зашифрованы ключом от твоего пароля. Разблокируй сессию, чтобы эта вкладка могла расшифровать их для реплея.',
  },
  unlockBtn: { en: 'Unlock session', uk: 'Розблокувати сесію', ru: 'Разблокировать сессию' },

  // KPI strip
  kpiSamples: { en: 'Samples replayed', uk: 'Перевірено зразків', ru: 'Проверено образцов' },
  kpiDrift: { en: 'Drift verdict', uk: 'Вердикт дрейфу', ru: 'Вердикт дрейфа' },
  kpiBlocking: { en: 'Blocking issues', uk: 'Блокуючі проблеми', ru: 'Блокирующие проблемы' },
  kpiWarnings: { en: 'Warnings', uk: 'Попередження', ru: 'Предупреждения' },
  kpiSubClean: {
    en: '{clean} clean · {warn} warn · {err} err',
    uk: '{clean} чист. · {warn} попер. · {err} пом.',
    ru: '{clean} чист. · {warn} пред. · {err} ош.',
  },
  kpiSubVsBase: {
    en: 'vs pinned baseline',
    uk: 'проти базового знімка',
    ru: 'против базового снимка',
  },

  // Main cards
  driftCardTitle: {
    en: 'Drift & finding diff vs baseline',
    uk: 'Дрейф і різниця знахідок відносно бази',
    ru: 'Дрейф и разница находок относительно базы',
  },
  addedFindingsHead: {
    en: 'Newly appeared findings ({n})',
    uk: 'Нові знахідки ({n})',
    ru: 'Новые находки ({n})',
  },
  removedFindingsHead: {
    en: 'Resolved findings ({n})',
    uk: 'Усунені знахідки ({n})',
    ru: 'Устранённые находки ({n})',
  },
  changedFindingsHead: {
    en: 'Changed finding frequency ({n})',
    uk: 'Змінена частота знахідок ({n})',
    ru: 'Изменившаяся частота находок ({n})',
  },
  sampleChangesHead: {
    en: 'Sample status transitions ({n})',
    uk: 'Зміни статусів зразків ({n})',
    ru: 'Изменения статусов образцов ({n})',
  },
  noDriftDiffs: {
    en: 'No finding or status differences between the current run and the pinned baseline.',
    uk: 'Між поточним запуском і зафіксованою базою немає розбіжностей у знахідках чи статусах.',
    ru: 'Между текущим запуском и зафиксированной базой нет расхождений в находках или статусах.',
  },
  noRunYet: {
    en: 'Press “Run replay” to evaluate the suite, pin a baseline snapshot and inspect per-sample findings.',
    uk: 'Натисни «Запустити реплей», щоб перевірити набір, зафіксувати базовий знімок і переглянути знахідки.',
    ru: 'Нажми «Запустить реплей», чтобы проверить набор, зафиксировать базовый снимок и просмотреть находки.',
  },

  // Samples table card
  samplesCardTitle: {
    en: 'Per-sample replay verdicts',
    uk: 'Вердикти реплею за зразками',
    ru: 'Вердикты реплея по образцам',
  },
  colSample: { en: 'sample', uk: 'зразок', ru: 'образец' },
  colStatus: { en: 'status', uk: 'статус', ru: 'статус' },
  colErrors: { en: 'errors', uk: 'помилки', ru: 'ошибки' },
  colWarnings: { en: 'warnings', uk: 'попередження', ru: 'предупреждения' },
  colCrits: { en: 'crits', uk: 'критичні', ru: 'критические' },
  colFindings: { en: 'finding codes', uk: 'коди знахідок', ru: 'коды находок' },
  colInspect: { en: 'inspect', uk: 'огляд', ru: 'осмотр' },
  openInspector: { en: 'Open →', uk: 'Відкрити →', ru: 'Открыть →' },

  // Side column cards
  suitesCardTitle: {
    en: 'Saved monitor suites',
    uk: 'Збережені набори моніторингу',
    ru: 'Сохранённые наборы мониторинга',
  },
  suitesModeAccount: { en: 'account', uk: 'акаунт', ru: 'аккаунт' },
  suitesModeLocal: { en: 'local tab', uk: 'локально', ru: 'локально' },
  emptySuites: {
    en: 'No saved suites yet. Configure a source above and press “Save suite”.',
    uk: 'Збережених наборів ще немає. Налаштуй джерело вище й натисни «Зберегти набір».',
    ru: 'Сохранённых наборов пока нет. Настрой источник выше и нажми «Сохранить набор».',
  },
  deleteSuiteTitle: { en: 'Delete suite', uk: 'Видалити набір', ru: 'Удалить набор' },

  historyCardTitle: {
    en: 'Run & alert history',
    uk: 'Історія запусків і тривог',
    ru: 'История запусков и тревог',
  },
  emptyHistory: {
    en: 'No runs recorded for this suite yet.',
    uk: 'Для цього набору ще немає записаних запусків.',
    ru: 'Для этого набора пока нет записанных запусков.',
  },

  // Footer statusbar
  stReady: { en: 'ready', uk: 'готово', ru: 'готово' },
  stRunning: { en: 'running', uk: 'виконується', ru: 'выполняется' },
  stAlert: { en: 'alert', uk: 'тривога', ru: 'тревога' },
  stError: { en: 'error', uk: 'помилка', ru: 'ошибка' },
  stEngine: { en: 'engine', uk: 'рушій', ru: 'движок' },
  stSchedule: { en: 'schedule', uk: 'розклад', ru: 'расписание' },
  updatedNow: { en: 'just updated', uk: 'щойно оновлено', ru: 'только что обновлено' },
  updatedAgo: { en: 'updated {n}s ago', uk: 'оновлено {n} с тому', ru: 'обновлено {n} с назад' },
  errNoSamples: {
    en: 'No samples matched the selected filter.',
    uk: 'Жоден зразок не відповідає обраному фільтру.',
    ru: 'Ни один образец не соответствует выбранному фильтру.',
  },
};

function getLang() {
  return (
    (typeof document !== 'undefined' &&
      document.documentElement &&
      document.documentElement.getAttribute('lang')) ||
    FALLBACK_LANG
  );
}

function pick(entry, lang) {
  if (!entry) return '';
  const l = lang || getLang();
  return entry[l] || entry[FALLBACK_LANG] || '';
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function localePrefix(lang) {
  const l = lang || getLang();
  return l === 'uk' || l === 'ru' ? '/' + l : '';
}

function localePath(route, lang) {
  return localePrefix(lang) + route;
}

function paintCrumbs(detail) {
  if (typeof window !== 'undefined' && typeof window.ktSetCrumbDetail === 'function') {
    window.ktSetCrumbDetail(detail || '');
  }
}

// ── Client-side deterministic snapshot & drift functions ───────────────────

function nonNegInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function buildClientSnapshot(replayOut, dialect = 'iab') {
  const results = Array.isArray(replayOut && replayOut.results)
    ? replayOut.results.slice(0, 100)
    : [];
  const sum = (replayOut && replayOut.summary) || {};
  const tally = new Map();

  const samples = results.map((r, idx) => {
    const label = String((r && r.label) || `sample:${idx}`).trim();
    const key = String((r && (r.key || r.label)) || label).trim();
    const status = String((r && r.status) || 'clean');
    const ids = new Set();
    const add = (f) => {
      if (!f || typeof f.id !== 'string') return;
      const id = f.id.trim();
      if (!id) return;
      ids.add(id);
      tally.set(id, (tally.get(id) || 0) + 1);
    };
    if (r && r.validation && Array.isArray(r.validation.findings)) {
      r.validation.findings.forEach(add);
    }
    if (r && Array.isArray(r.crosscheck)) {
      r.crosscheck.forEach((f) => {
        if (f && f.level && f.level !== 'ok') add(f);
      });
    }
    if (r && r.behavior && Array.isArray(r.behavior.findings)) {
      r.behavior.findings.forEach(add);
    }
    return {
      key,
      label,
      status,
      errorCount: nonNegInt(r && r.errorCount),
      warningCount: nonNegInt(r && r.warningCount),
      infoCount: nonNegInt(r && r.infoCount),
      critCount: nonNegInt(r && r.critCount),
      findingIds: Array.from(ids).sort(),
    };
  });

  const findingCounts = {};
  Array.from(tally.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .forEach(([id, c]) => {
      findingCounts[id] = c;
    });

  const sc = sum.statusCounts || {};
  const tf = sum.totalFindings || {};

  return {
    capturedAt: Date.now(),
    dialect: dialect || 'iab',
    total: nonNegInt(sum.total != null ? sum.total : samples.length),
    accepted: nonNegInt(sum.accepted != null ? sum.accepted : samples.length),
    skipped: nonNegInt(sum.skipped),
    statusCounts: {
      clean: nonNegInt(sc.clean),
      warnings: nonNegInt(sc.warnings),
      errors: nonNegInt(sc.errors),
      invalid: nonNegInt(sc.invalid),
      skipped: nonNegInt(sc.skipped),
    },
    totalFindings: {
      errors: nonNegInt(tf.errors),
      warnings: nonNegInt(tf.warnings),
      info: nonNegInt(tf.info),
      crits: nonNegInt(tf.crits),
    },
    findingCounts,
    samples,
  };
}

function compareClientSnapshots(baseline, current) {
  if (!baseline || !Array.isArray(baseline.samples)) {
    return {
      status: 'baseline_established',
      alertTriggered: false,
      deltas: { errors: 0, warnings: 0, info: 0, crits: 0, cleanSamples: 0, errorSamples: 0 },
      addedFindings: [],
      removedFindings: [],
      changedFindings: [],
      sampleChanges: [],
    };
  }
  const btf = baseline.totalFindings || {};
  const ctf = current.totalFindings || {};
  const bsc = baseline.statusCounts || {};
  const csc = current.statusCounts || {};

  const deltas = {
    errors: nonNegInt(ctf.errors) - nonNegInt(btf.errors),
    warnings: nonNegInt(ctf.warnings) - nonNegInt(btf.warnings),
    info: nonNegInt(ctf.info) - nonNegInt(btf.info),
    crits: nonNegInt(ctf.crits) - nonNegInt(btf.crits),
    cleanSamples: nonNegInt(csc.clean) - nonNegInt(bsc.clean),
    errorSamples:
      nonNegInt(csc.errors) +
      nonNegInt(csc.invalid) -
      (nonNegInt(bsc.errors) + nonNegInt(bsc.invalid)),
  };

  const bf = baseline.findingCounts || {};
  const cf = current.findingCounts || {};
  const allIds = Array.from(new Set([...Object.keys(bf), ...Object.keys(cf)])).sort();
  const addedFindings = [];
  const removedFindings = [];
  const changedFindings = [];

  for (const id of allIds) {
    const bCount = nonNegInt(bf[id]);
    const cCount = nonNegInt(cf[id]);
    if (bCount === 0 && cCount > 0) addedFindings.push({ id, count: cCount });
    else if (bCount > 0 && cCount === 0) removedFindings.push({ id, baselineCount: bCount });
    else if (bCount !== cCount) {
      changedFindings.push({
        id,
        baselineCount: bCount,
        currentCount: cCount,
        delta: cCount - bCount,
      });
    }
  }

  const baseMap = new Map((baseline.samples || []).map((s) => [s.key, s]));
  const curMap = new Map((current.samples || []).map((s) => [s.key, s]));
  const sampleChanges = [];
  let hasSampleRegression = false;
  let hasSampleImprovement = false;

  for (const [key, cSample] of curMap.entries()) {
    const bSample = baseMap.get(key);
    if (!bSample) {
      sampleChanges.push({
        key,
        label: cSample.label,
        fromStatus: 'none',
        toStatus: cSample.status,
        kind: 'added',
      });
      if ((STATUS_RANK[cSample.status] || 0) >= STATUS_RANK.errors) hasSampleRegression = true;
      continue;
    }
    const bRank = STATUS_RANK[bSample.status] || 0;
    const cRank = STATUS_RANK[cSample.status] || 0;
    if (cRank > bRank) {
      hasSampleRegression = true;
      sampleChanges.push({
        key,
        label: cSample.label,
        fromStatus: bSample.status,
        toStatus: cSample.status,
        kind: 'regressed',
      });
    } else if (cRank < bRank) {
      hasSampleImprovement = true;
      sampleChanges.push({
        key,
        label: cSample.label,
        fromStatus: bSample.status,
        toStatus: cSample.status,
        kind: 'improved',
      });
    }
  }

  for (const [key, bSample] of baseMap.entries()) {
    if (!curMap.has(key)) {
      sampleChanges.push({
        key,
        label: bSample.label,
        fromStatus: bSample.status,
        toStatus: 'missing',
        kind: 'missing',
      });
    }
  }

  const blockingIncreased = deltas.errors > 0 || deltas.crits > 0 || deltas.warnings > 0;
  const blockingDecreased =
    (deltas.errors < 0 || deltas.crits < 0 || deltas.warnings < 0) &&
    deltas.errors <= 0 &&
    deltas.crits <= 0 &&
    deltas.warnings <= 0;

  let status = 'clean';
  if (hasSampleRegression || addedFindings.length > 0 || blockingIncreased) {
    status = 'regressed';
  } else if (hasSampleImprovement || (removedFindings.length > 0 && blockingDecreased)) {
    status = 'improved';
  } else if (
    removedFindings.length > 0 ||
    changedFindings.length > 0 ||
    sampleChanges.length > 0 ||
    deltas.info !== 0
  ) {
    status = 'drifted';
  }

  return {
    status,
    alertTriggered: status === 'regressed',
    deltas,
    addedFindings,
    removedFindings,
    changedFindings,
    sampleChanges,
  };
}

// ── Anonymous localStorage persistence ─────────────────────────────────────

function loadLocalStore() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return { nextId: 1, suites: [], runsBySuite: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { nextId: 1, suites: [], runsBySuite: {} };
    return {
      nextId: Number(parsed.nextId) || 1,
      suites: Array.isArray(parsed.suites) ? parsed.suites.slice(0, LOCAL_MAX_SUITES) : [],
      runsBySuite:
        parsed.runsBySuite && typeof parsed.runsBySuite === 'object' ? parsed.runsBySuite : {},
    };
  } catch (_) {
    return { nextId: 1, suites: [], runsBySuite: {} };
  }
}

function saveLocalStore(store) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(store));
  } catch (_) {
    /* storage unavailable */
  }
}

function formatDeltaBadge(val) {
  const n = Number(val) || 0;
  if (n === 0) return '<span class="mon-delta">0</span>';
  if (n > 0) return `<span class="mon-delta mon-delta--up">+${n}</span>`;
  return `<span class="mon-delta mon-delta--down">${n}</span>`;
}

function formatTime(ts, lang) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString(
      lang === 'uk' ? 'uk-UA' : lang === 'ru' ? 'ru-RU' : 'en-US',
      {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      },
    );
  } catch (_) {
    return new Date(ts).toISOString().slice(11, 19);
  }
}

function scheduleText(sec, lang) {
  const key = `sched${Number(sec) || 0}`;
  return pick(L[key] || L.sched0, lang);
}

// ── Shell HTML template ────────────────────────────────────────────────────

function renderShell(lang, state) {
  const isSavedScope = state.draft.scope === 'saved';
  const facetLabel = isSavedScope ? pick(L.facetPartner, lang) : pick(L.facetCategory, lang);

  let facetOptionsHtml;
  if (!isSavedScope) {
    const catOpts = [
      ['all', pick(L.catAll, lang)],
      ['valid', pick(L.catValid, lang)],
      ['iab', pick(L.catIab, lang)],
      ['attack', pick(L.catAttack, lang)],
    ];
    facetOptionsHtml = catOpts
      .map(
        ([val, label]) =>
          `<option value="${escapeHtml(val)}"${state.draft.facet === val ? ' selected' : ''}>${escapeHtml(label)}</option>`,
      )
      .join('');
  } else {
    const partnerOpts = [
      ['all', pick(L.partnerAll, lang)],
      ['none', pick(L.partnerNone, lang)],
      ...(state.partners || []).map((p) => [String(p.id), p.name]),
    ];
    facetOptionsHtml = partnerOpts
      .map(
        ([val, label]) =>
          `<option value="${escapeHtml(val)}"${String(state.draft.facet) === String(val) ? ' selected' : ''}>${escapeHtml(label)}</option>`,
      )
      .join('');
  }

  const dialectOpts = ['iab', 'ext-rtb', 'inpage-push']
    .map((d) => `<option value="${d}"${state.draft.dialect === d ? ' selected' : ''}>${d}</option>`)
    .join('');

  const schedOpts = [0, 300, 900, 3600, 21600, 86400]
    .map(
      (s) =>
        `<option value="${s}"${Number(state.draft.schedule_sec) === s ? ' selected' : ''}>${escapeHtml(scheduleText(s, lang))}</option>`,
    )
    .join('');

  return `
    <section class="mon-section" aria-label="${escapeHtml(pick(L.title, lang))}">
      <header class="mon-section__head">
        <div class="mon-head__text">
          <h1 class="mon-head__title">${escapeHtml(pick(L.title, lang))}</h1>
          <p class="mon-head__sub">${escapeHtml(pick(L.subtitle, lang))}</p>
        </div>
        <div class="mon-head__actions">
          <button type="button" class="mon-btn mon-btn--primary" id="mon-run-btn" data-mon-action="run">
            ${escapeHtml(pick(L.runNow, lang))}
          </button>
          <button type="button" class="mon-btn" id="mon-pin-btn" data-mon-action="pin">
            ${escapeHtml(pick(L.pinBaseline, lang))}
          </button>
          <button type="button" class="mon-btn" id="mon-save-btn" data-mon-action="save">
            ${escapeHtml(pick(L.saveSuite, lang))}
          </button>
        </div>
      </header>

      <div class="mon-toolbar" role="region" aria-label="${escapeHtml(pick(L.suiteNameLabel, lang))}">
        <label class="mon-field">
          <span class="mon-field__label">${escapeHtml(pick(L.suiteNameLabel, lang))}</span>
          <input
            type="text"
            class="mon-input"
            id="mon-suite-name"
            maxlength="120"
            value="${escapeHtml(state.draft.name)}"
            placeholder="${escapeHtml(pick(L.suiteNamePlaceholder, lang))}"
          />
        </label>

        <div class="mon-field">
          <span class="mon-field__label">${escapeHtml(pick(L.scopeLabel, lang))}</span>
          <div class="mon-scope-group" role="group" aria-label="${escapeHtml(pick(L.scopeLabel, lang))}">
            <button
              type="button"
              class="mon-scope-btn${!isSavedScope ? ' is-active' : ''}"
              id="mon-scope-catalog"
              data-mon-scope="catalog"
              aria-pressed="${!isSavedScope ? 'true' : 'false'}"
            >${escapeHtml(pick(L.scopeCatalog, lang))}</button>
            <button
              type="button"
              class="mon-scope-btn${isSavedScope ? ' is-active' : ''}"
              id="mon-scope-saved"
              data-mon-scope="saved"
              aria-pressed="${isSavedScope ? 'true' : 'false'}"
            >${escapeHtml(pick(L.scopeSaved, lang))}</button>
          </div>
        </div>

        <label class="mon-field">
          <span class="mon-field__label" id="mon-facet-label">${escapeHtml(facetLabel)}</span>
          <select class="mon-select" id="mon-facet-select" aria-labelledby="mon-facet-label">
            ${facetOptionsHtml}
          </select>
        </label>

        <label class="mon-field">
          <span class="mon-field__label">${escapeHtml(pick(L.dialectLabel, lang))}</span>
          <select class="mon-select" id="mon-dialect-select" aria-label="${escapeHtml(pick(L.dialectLabel, lang))}">
            ${dialectOpts}
          </select>
        </label>

        <label class="mon-field">
          <span class="mon-field__label">${escapeHtml(pick(L.scheduleLabel, lang))}</span>
          <select class="mon-select" id="mon-schedule-select" aria-label="${escapeHtml(pick(L.scheduleLabel, lang))}">
            ${schedOpts}
          </select>
        </label>
      </div>

      <div class="mon-body" id="mon-body-root" aria-live="polite"></div>

      <footer class="mon-statusbar">
        <span class="mon-status-dot" id="mon-status-dot" data-state="ok"></span>
        <span id="mon-status-state">${escapeHtml(pick(L.stReady, lang))}</span>
        <span>·</span>
        <span>${escapeHtml(pick(L.stEngine, lang))}: <strong id="mon-status-dialect">${escapeHtml(state.draft.dialect)}</strong></span>
        <span>·</span>
        <span>${escapeHtml(pick(L.stSchedule, lang))}: <strong id="mon-status-sched">${escapeHtml(scheduleText(state.draft.schedule_sec, lang))}</strong></span>
        <span class="mon-statusbar__right" id="mon-updated-label"></span>
      </footer>
    </section>
  `;
}

function renderWorkspace(lang, state) {
  const { activeRun, draft, suites, runs, catalogMap, user, errorMsg } = state;
  const sessionFacade = typeof window !== 'undefined' ? window.OrtbtoolsSession : null;
  const hasUnlockedDek = Boolean(
    sessionFacade && typeof sessionFacade.hasSession === 'function' && sessionFacade.hasSession(),
  );

  // Check if user selected 'saved' scope while anonymous or locked
  let gateBannerHtml = '';
  if (draft.scope === 'saved' && !user) {
    gateBannerHtml = `
      <div class="mon-banner mon-banner--drifted" id="mon-auth-banner" role="status">
        <div class="mon-banner__content">
          <div class="mon-banner__title">${escapeHtml(pick(L.savedSignInTitle, lang))}</div>
          <div class="mon-banner__desc">${escapeHtml(pick(L.savedSignInDesc, lang))}</div>
        </div>
        <button type="button" class="mon-btn mon-btn--primary" data-action="open-auth" data-mode="login">
          ${escapeHtml(pick(L.signInBtn, lang))}
        </button>
      </div>
    `;
  } else if (draft.scope === 'saved' && user && !hasUnlockedDek && state.hasEncryptedSaves) {
    gateBannerHtml = `
      <div class="mon-banner mon-banner--drifted" id="mon-unlock-banner" role="status">
        <div class="mon-banner__content">
          <div class="mon-banner__title">${escapeHtml(pick(L.savedUnlockTitle, lang))}</div>
          <div class="mon-banner__desc">${escapeHtml(pick(L.savedUnlockDesc, lang))}</div>
        </div>
        <button type="button" class="mon-btn mon-btn--primary" data-mon-action="unlock">
          ${escapeHtml(pick(L.unlockBtn, lang))}
        </button>
      </div>
    `;
  }

  let errorBannerHtml = '';
  if (errorMsg) {
    errorBannerHtml = `
      <div class="mon-banner mon-banner--regressed" id="mon-error-banner" role="alert">
        <div class="mon-banner__content">
          <div class="mon-banner__title">${escapeHtml(errorMsg)}</div>
        </div>
      </div>
    `;
  }

  const snap = activeRun && activeRun.snapshot ? activeRun.snapshot : draft.baseline;
  const drift = activeRun && activeRun.drift ? activeRun.drift : null;
  const driftStatus = drift ? drift.status : draft.baseline ? 'baseline_established' : 'never_run';

  // Drift alert / status banner
  let alertBannerHtml = '';
  if (drift) {
    const deltas = drift.deltas || {};
    const fmtDelta = (n) => (n > 0 ? `+${n}` : String(n || 0));
    const regCount = (drift.sampleChanges || []).filter((c) => c.kind === 'regressed').length;

    if (drift.status === 'regressed') {
      const desc = pick(L.bannerAlertDesc, lang)
        .replace('{newCount}', String((drift.addedFindings || []).length))
        .replace('{regCount}', String(regCount))
        .replace('{errDelta}', fmtDelta((deltas.errors || 0) + (deltas.crits || 0)))
        .replace('{warnDelta}', fmtDelta(deltas.warnings || 0));
      alertBannerHtml = `
        <div class="mon-banner mon-banner--regressed" id="mon-alert-banner" role="alert">
          <div class="mon-banner__content">
            <div class="mon-banner__title">${escapeHtml(pick(L.bannerAlertTitle, lang))}</div>
            <div class="mon-banner__desc">${escapeHtml(desc)}</div>
          </div>
          <button type="button" class="mon-btn mon-btn--danger" data-mon-action="rebaseline">
            ${escapeHtml(pick(L.acceptRebaseline, lang))}
          </button>
        </div>
      `;
    } else if (drift.status === 'clean') {
      alertBannerHtml = `
        <div class="mon-banner mon-banner--clean" id="mon-alert-banner" role="status">
          <div class="mon-banner__content">
            <div class="mon-banner__title">${escapeHtml(pick(L.bannerCleanTitle, lang))}</div>
            <div class="mon-banner__desc">${escapeHtml(pick(L.bannerCleanDesc, lang))}</div>
          </div>
        </div>
      `;
    } else if (drift.status === 'baseline_established') {
      alertBannerHtml = `
        <div class="mon-banner mon-banner--baseline_established" id="mon-alert-banner" role="status">
          <div class="mon-banner__content">
            <div class="mon-banner__title">${escapeHtml(pick(L.bannerBaselineTitle, lang))}</div>
            <div class="mon-banner__desc">${escapeHtml(pick(L.bannerBaselineDesc, lang))}</div>
          </div>
        </div>
      `;
    } else if (drift.status === 'improved' || drift.status === 'drifted') {
      const desc = pick(L.bannerImprovedDesc, lang).replace(
        '{resCount}',
        String((drift.removedFindings || []).length),
      );
      alertBannerHtml = `
        <div class="mon-banner mon-banner--improved" id="mon-alert-banner" role="status">
          <div class="mon-banner__content">
            <div class="mon-banner__title">${escapeHtml(pick(L.bannerImprovedTitle, lang))}</div>
            <div class="mon-banner__desc">${escapeHtml(desc)}</div>
          </div>
          <button type="button" class="mon-btn" data-mon-action="rebaseline">
            ${escapeHtml(pick(L.acceptRebaseline, lang))}
          </button>
        </div>
      `;
    }
  }

  // KPI values
  const sc = (snap && snap.statusCounts) || { clean: 0, warnings: 0, errors: 0, invalid: 0 };
  const tf = (snap && snap.totalFindings) || { errors: 0, warnings: 0, info: 0, crits: 0 };
  const totalSamples = snap ? snap.total : 0;
  const blockingCount = (tf.errors || 0) + (tf.crits || 0);
  const warningCount = tf.warnings || 0;
  const deltas = (drift && drift.deltas) || { errors: 0, warnings: 0, crits: 0 };

  const kpiSubSamples = pick(L.kpiSubClean, lang)
    .replace('{clean}', String(sc.clean || 0))
    .replace('{warn}', String(sc.warnings || 0))
    .replace('{err}', String((sc.errors || 0) + (sc.invalid || 0)));

  const driftStatusLabel = pick(L[`st_${driftStatus}`] || L.st_never_run, lang);

  // Drift diff card body
  let driftCardBodyHtml;
  if (!snap) {
    driftCardBodyHtml = `<div class="mon-empty">${escapeHtml(pick(L.noRunYet, lang))}</div>`;
  } else if (
    !drift ||
    ((drift.addedFindings || []).length === 0 &&
      (drift.removedFindings || []).length === 0 &&
      (drift.changedFindings || []).length === 0 &&
      (drift.sampleChanges || []).length === 0)
  ) {
    driftCardBodyHtml = `<div class="mon-empty">${escapeHtml(pick(L.noDriftDiffs, lang))}</div>`;
  } else {
    const sections = [];
    const renderFindingRow = (id, badgeHtml) => {
      const cat = catalogMap && catalogMap.get(id);
      const sev = (cat && cat.severity) || 'error';
      const msg = (cat && cat.message) || id;
      const href = localePath(`/docs/findings#finding-${encodeURIComponent(id)}`, lang);
      return `
        <li class="mon-diff-item">
          <div class="mon-diff-item__main">
            <div>
              <a class="mon-diff-item__id" href="${escapeHtml(href)}">${escapeHtml(id)}</a>
              <span class="mon-pill mon-pill--${escapeHtml(sev === 'error' || sev === 'crit' ? 'danger' : sev === 'warning' || sev === 'warn' ? 'warn' : 'ok')}">${escapeHtml(sev)}</span>
            </div>
            <div class="mon-diff-item__msg">${escapeHtml(msg)}</div>
          </div>
          <div>${badgeHtml}</div>
        </li>
      `;
    };

    if ((drift.addedFindings || []).length > 0) {
      const head = pick(L.addedFindingsHead, lang).replace(
        '{n}',
        String(drift.addedFindings.length),
      );
      const rows = drift.addedFindings
        .map((f) =>
          renderFindingRow(f.id, `<span class="mon-delta mon-delta--up">+${f.count}</span>`),
        )
        .join('');
      sections.push(`
        <div class="mon-diff-group" id="mon-diff-added">
          <h3 class="mon-diff-group__title">${escapeHtml(head)}</h3>
          <ul class="mon-diff-list">${rows}</ul>
        </div>
      `);
    }

    if ((drift.removedFindings || []).length > 0) {
      const head = pick(L.removedFindingsHead, lang).replace(
        '{n}',
        String(drift.removedFindings.length),
      );
      const rows = drift.removedFindings
        .map((f) =>
          renderFindingRow(
            f.id,
            `<span class="mon-delta mon-delta--down">-${f.baselineCount}</span>`,
          ),
        )
        .join('');
      sections.push(`
        <div class="mon-diff-group" id="mon-diff-removed">
          <h3 class="mon-diff-group__title">${escapeHtml(head)}</h3>
          <ul class="mon-diff-list">${rows}</ul>
        </div>
      `);
    }

    if ((drift.changedFindings || []).length > 0) {
      const head = pick(L.changedFindingsHead, lang).replace(
        '{n}',
        String(drift.changedFindings.length),
      );
      const rows = drift.changedFindings
        .map((f) =>
          renderFindingRow(
            f.id,
            `<span class="mon-pill">${f.baselineCount} → ${f.currentCount}</span> ${formatDeltaBadge(f.delta)}`,
          ),
        )
        .join('');
      sections.push(`
        <div class="mon-diff-group" id="mon-diff-changed">
          <h3 class="mon-diff-group__title">${escapeHtml(head)}</h3>
          <ul class="mon-diff-list">${rows}</ul>
        </div>
      `);
    }

    if ((drift.sampleChanges || []).length > 0) {
      const head = pick(L.sampleChangesHead, lang).replace(
        '{n}',
        String(drift.sampleChanges.length),
      );
      const rows = drift.sampleChanges
        .map((c) => {
          const pillClass =
            c.kind === 'regressed' || c.kind === 'missing' ? 'mon-pill--danger' : 'mon-pill--ok';
          return `
            <li class="mon-diff-item">
              <div class="mon-diff-item__main">
                <strong>${escapeHtml(c.label)}</strong>
              </div>
              <div>
                <span class="mon-pill ${pillClass}">${escapeHtml(c.fromStatus)} → ${escapeHtml(c.toStatus)}</span>
              </div>
            </li>
          `;
        })
        .join('');
      sections.push(`
        <div class="mon-diff-group" id="mon-diff-samples">
          <h3 class="mon-diff-group__title">${escapeHtml(head)}</h3>
          <ul class="mon-diff-list">${rows}</ul>
        </div>
      `);
    }

    driftCardBodyHtml = sections.join('');
  }

  // Samples table card body
  let samplesTableHtml;
  if (!snap || !Array.isArray(snap.samples) || snap.samples.length === 0) {
    samplesTableHtml = `<div class="mon-empty">${escapeHtml(pick(L.noRunYet, lang))}</div>`;
  } else {
    const rows = snap.samples
      .map((s) => {
        const verdictLabel = pick(L[`verdict_${s.status}`] || L.verdict_clean, lang);
        let inspectHref = localePath('/inspector', lang);
        if (String(s.key).startsWith('catalog:')) {
          const slug = String(s.key).slice('catalog:'.length);
          inspectHref = localePath(`/inspector?sample=${encodeURIComponent(slug)}`, lang);
        } else if (String(s.key).startsWith('saved:')) {
          const sid = String(s.key).slice('saved:'.length);
          inspectHref = localePath(`/inspector?saved=${encodeURIComponent(sid)}`, lang);
        }
        const codes = (s.findingIds || []).slice(0, 4).join(', ');
        const more = (s.findingIds || []).length > 4 ? ` +${s.findingIds.length - 4}` : '';
        return `
          <tr>
            <td><strong>${escapeHtml(s.label)}</strong></td>
            <td><span class="mon-pill mon-pill--${escapeHtml(s.status)}">${escapeHtml(verdictLabel)}</span></td>
            <td class="mon-table__mono">${nonNegInt(s.errorCount)}</td>
            <td class="mon-table__mono">${nonNegInt(s.warningCount)}</td>
            <td class="mon-table__mono">${nonNegInt(s.critCount)}</td>
            <td class="mon-table__mono">${escapeHtml(codes + more || '—')}</td>
            <td><a class="mon-sample-link" href="${escapeHtml(inspectHref)}">${escapeHtml(pick(L.openInspector, lang))}</a></td>
          </tr>
        `;
      })
      .join('');

    samplesTableHtml = `
      <div class="mon-table-wrap">
        <table class="mon-table" id="mon-samples-table">
          <thead>
            <tr>
              <th>${escapeHtml(pick(L.colSample, lang))}</th>
              <th>${escapeHtml(pick(L.colStatus, lang))}</th>
              <th>${escapeHtml(pick(L.colErrors, lang))}</th>
              <th>${escapeHtml(pick(L.colWarnings, lang))}</th>
              <th>${escapeHtml(pick(L.colCrits, lang))}</th>
              <th>${escapeHtml(pick(L.colFindings, lang))}</th>
              <th>${escapeHtml(pick(L.colInspect, lang))}</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  // Suites list card
  const suitesMode = user ? pick(L.suitesModeAccount, lang) : pick(L.suitesModeLocal, lang);
  let suitesListHtml;
  if (!suites || suites.length === 0) {
    suitesListHtml = `<div class="mon-empty">${escapeHtml(pick(L.emptySuites, lang))}</div>`;
  } else {
    suitesListHtml = `<ul class="mon-list" id="mon-suites-list">${suites
      .map((s) => {
        const isActive =
          state.activeSuiteId != null && String(s.id) === String(state.activeSuiteId);
        const stLabel = pick(L[`st_${s.last_status}`] || L.st_never_run, lang);
        const scopeLabel =
          s.scope === 'saved' ? pick(L.scopeSaved, lang) : pick(L.scopeCatalog, lang);
        return `
          <li class="mon-list__item${isActive ? ' is-active' : ''}" data-mon-select-suite="${escapeHtml(s.id)}">
            <div class="mon-list__main">
              <div class="mon-list__title">${escapeHtml(s.name)}</div>
              <div class="mon-list__sub">${escapeHtml(scopeLabel)} · ${escapeHtml(s.dialect)} · ${escapeHtml(scheduleText(s.schedule_sec, lang))}</div>
            </div>
            <div class="mon-list__actions">
              <span class="mon-pill mon-pill--${escapeHtml(s.last_status)}">${escapeHtml(stLabel)}</span>
              <button
                type="button"
                class="mon-btn mon-btn--sm mon-btn--danger"
                data-mon-delete-suite="${escapeHtml(s.id)}"
                title="${escapeHtml(pick(L.deleteSuiteTitle, lang))}"
                aria-label="${escapeHtml(pick(L.deleteSuiteTitle, lang))}"
              >×</button>
            </div>
          </li>
        `;
      })
      .join('')}</ul>`;
  }

  // Run history list card
  let historyListHtml;
  if (!runs || runs.length === 0) {
    historyListHtml = `<div class="mon-empty">${escapeHtml(pick(L.emptyHistory, lang))}</div>`;
  } else {
    historyListHtml = `<ul class="mon-list" id="mon-history-list">${runs
      .slice(0, 20)
      .map((r, idx) => {
        const isSelected =
          activeRun && r.id != null ? String(activeRun.id) === String(r.id) : idx === 0;
        const stLabel = pick(L[`st_${r.drift_status}`] || L.st_clean, lang);
        const trigLabel = pick(L[`trig_${r.trigger_kind}`] || L.trig_manual, lang);
        return `
          <li class="mon-list__item${isSelected ? ' is-active' : ''}" data-mon-select-run="${escapeHtml(r.id != null ? r.id : idx)}">
            <div class="mon-list__main">
              <div class="mon-list__title">${escapeHtml(formatTime(r.created_at, lang))} · ${escapeHtml(trigLabel)}</div>
              <div class="mon-list__sub">${nonNegInt(r.total_samples)} samples · ${nonNegInt(r.error_count)} err · ${nonNegInt(r.warning_count)} warn</div>
            </div>
            <div class="mon-list__actions">
              <span class="mon-pill mon-pill--${escapeHtml(r.drift_status)}">${escapeHtml(stLabel)}</span>
            </div>
          </li>
        `;
      })
      .join('')}</ul>`;
  }

  return `
    ${gateBannerHtml}
    ${errorBannerHtml}
    ${alertBannerHtml}

    <div class="mon-kpis" id="mon-kpi-strip">
      <div class="mon-kpi">
        <span class="mon-kpi__label">${escapeHtml(pick(L.kpiSamples, lang))}</span>
        <div class="mon-kpi__row">
          <span class="mon-kpi__val" id="mon-kpi-samples">${totalSamples}</span>
        </div>
        <span class="mon-kpi__sub">${escapeHtml(kpiSubSamples)}</span>
      </div>

      <div class="mon-kpi">
        <span class="mon-kpi__label">${escapeHtml(pick(L.kpiDrift, lang))}</span>
        <div class="mon-kpi__row">
          <span class="mon-pill mon-pill--${escapeHtml(driftStatus)}" id="mon-kpi-drift">${escapeHtml(driftStatusLabel)}</span>
        </div>
        <span class="mon-kpi__sub">${escapeHtml(pick(L.kpiSubVsBase, lang))}</span>
      </div>

      <div class="mon-kpi">
        <span class="mon-kpi__label">${escapeHtml(pick(L.kpiBlocking, lang))}</span>
        <div class="mon-kpi__row">
          <span class="mon-kpi__val ${blockingCount > 0 ? 'mon-kpi__val--danger' : 'mon-kpi__val--ok'}" id="mon-kpi-blocking">${blockingCount}</span>
          ${formatDeltaBadge((deltas.errors || 0) + (deltas.crits || 0))}
        </div>
        <span class="mon-kpi__sub">${escapeHtml(pick(L.kpiSubVsBase, lang))}</span>
      </div>

      <div class="mon-kpi">
        <span class="mon-kpi__label">${escapeHtml(pick(L.kpiWarnings, lang))}</span>
        <div class="mon-kpi__row">
          <span class="mon-kpi__val ${warningCount > 0 ? 'mon-kpi__val--warn' : ''}" id="mon-kpi-warnings">${warningCount}</span>
          ${formatDeltaBadge(deltas.warnings || 0)}
        </div>
        <span class="mon-kpi__sub">${escapeHtml(pick(L.kpiSubVsBase, lang))}</span>
      </div>
    </div>

    <div class="mon-grid">
      <div class="mon-col">
        <section class="mon-card" id="mon-drift-card">
          <header class="mon-card__head">
            <h2 class="mon-card__title">${escapeHtml(pick(L.driftCardTitle, lang))}</h2>
            <span class="mon-card__meta">${escapeHtml(draft.dialect)}</span>
          </header>
          <div class="mon-card__body">${driftCardBodyHtml}</div>
        </section>

        <section class="mon-card" id="mon-samples-card">
          <header class="mon-card__head">
            <h2 class="mon-card__title">${escapeHtml(pick(L.samplesCardTitle, lang))}</h2>
            <span class="mon-card__meta">${totalSamples}</span>
          </header>
          <div class="mon-card__body" style="padding:0;">${samplesTableHtml}</div>
        </section>
      </div>

      <div class="mon-col">
        <section class="mon-card" id="mon-suites-card">
          <header class="mon-card__head">
            <h2 class="mon-card__title">${escapeHtml(pick(L.suitesCardTitle, lang))}</h2>
            <div class="mon-list__actions">
              <span class="mon-pill">${escapeHtml(suitesMode)}</span>
              <button type="button" class="mon-btn mon-btn--sm" data-mon-action="new-suite">
                + ${escapeHtml(pick(L.newSuite, lang))}
              </button>
            </div>
          </header>
          <div class="mon-card__body" style="padding:0;">${suitesListHtml}</div>
        </section>

        <section class="mon-card" id="mon-history-card">
          <header class="mon-card__head">
            <h2 class="mon-card__title">${escapeHtml(pick(L.historyCardTitle, lang))}</h2>
            <span class="mon-card__meta">${runs ? runs.length : 0}</span>
          </header>
          <div class="mon-card__body" style="padding:0;">${historyListHtml}</div>
        </section>
      </div>
    </div>
  `;
}

// ── Network & Replay Helpers ───────────────────────────────────────────────

async function fetchJson(url, opts = {}) {
  const init = {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    credentials: 'same-origin',
  };
  if (opts.signal) init.signal = opts.signal;
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

export default {
  id: 'monitor',
  css: '/modules/monitor/monitor.css',
  route: '/monitor',
  manifest: {
    title: L.title,
    description: L.subtitle,
  },

  async mount(container, ctx) {
    const lang = getLang();
    const signal = ctx && ctx.signal ? ctx.signal : undefined;

    const state = {
      user: null,
      partners: [],
      catalogList: [],
      catalogMap: new Map(),
      hasEncryptedSaves: false,
      suites: [],
      activeSuiteId: null,
      runs: [],
      activeRun: null,
      lastRunAt: null,
      errorMsg: '',
      draft: {
        name: pick(L.catValid, lang),
        scope: 'catalog',
        facet: 'valid',
        sample_keys: [],
        dialect: 'iab',
        schedule_sec: 0,
        baseline: null,
      },
    };

    let scheduleTimer = null;
    let agoTimer = null;
    let running = false;

    container.innerHTML = renderShell(lang, state);
    paintCrumbs(state.draft.name);

    const bodyRoot = container.querySelector('#mon-body-root');
    const statusDot = container.querySelector('#mon-status-dot');
    const statusState = container.querySelector('#mon-status-state');
    const statusDialect = container.querySelector('#mon-status-dialect');
    const statusSched = container.querySelector('#mon-status-sched');
    const updatedLabel = container.querySelector('#mon-updated-label');

    function setFooterState(kind) {
      if (!statusDot || !statusState) return;
      statusDot.setAttribute('data-state', kind);
      const map = {
        ok: L.stReady,
        running: L.stRunning,
        alert: L.stAlert,
        error: L.stError,
      };
      statusState.textContent = pick(map[kind] || L.stReady, lang);
      if (statusDialect) statusDialect.textContent = state.draft.dialect;
      if (statusSched) statusSched.textContent = scheduleText(state.draft.schedule_sec, lang);
    }

    function updateAgoLabel() {
      if (!updatedLabel) return;
      if (!state.lastRunAt) {
        updatedLabel.textContent = '';
        return;
      }
      const secs = Math.max(0, Math.floor((Date.now() - state.lastRunAt) / 1000));
      updatedLabel.textContent =
        secs < 5 ? pick(L.updatedNow, lang) : pick(L.updatedAgo, lang).replace('{n}', String(secs));
    }

    function syncToolbarControls() {
      const nameInput = container.querySelector('#mon-suite-name');
      if (nameInput && nameInput.value !== state.draft.name) {
        nameInput.value = state.draft.name;
      }
      const catBtn = container.querySelector('#mon-scope-catalog');
      const savBtn = container.querySelector('#mon-scope-saved');
      const isSaved = state.draft.scope === 'saved';
      if (catBtn) {
        catBtn.classList.toggle('is-active', !isSaved);
        catBtn.setAttribute('aria-pressed', !isSaved ? 'true' : 'false');
      }
      if (savBtn) {
        savBtn.classList.toggle('is-active', isSaved);
        savBtn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
      }
      const facetLabelEl = container.querySelector('#mon-facet-label');
      const facetSelect = container.querySelector('#mon-facet-select');
      if (facetLabelEl) {
        facetLabelEl.textContent = isSaved
          ? pick(L.facetPartner, lang)
          : pick(L.facetCategory, lang);
      }
      if (facetSelect) {
        const opts = !isSaved
          ? [
              ['all', pick(L.catAll, lang)],
              ['valid', pick(L.catValid, lang)],
              ['iab', pick(L.catIab, lang)],
              ['attack', pick(L.catAttack, lang)],
            ]
          : [
              ['all', pick(L.partnerAll, lang)],
              ['none', pick(L.partnerNone, lang)],
              ...(state.partners || []).map((p) => [String(p.id), p.name]),
            ];
        facetSelect.innerHTML = opts
          .map(
            ([val, label]) =>
              `<option value="${escapeHtml(val)}"${String(state.draft.facet) === String(val) ? ' selected' : ''}>${escapeHtml(label)}</option>`,
          )
          .join('');
      }
      const dialectSelect = container.querySelector('#mon-dialect-select');
      if (dialectSelect) dialectSelect.value = state.draft.dialect;
      const schedSelect = container.querySelector('#mon-schedule-select');
      if (schedSelect) schedSelect.value = String(state.draft.schedule_sec || 0);
      paintCrumbs(state.draft.name);
    }

    function paintBody() {
      if (!bodyRoot) return;
      bodyRoot.innerHTML = renderWorkspace(lang, state);
      const alertActive =
        state.activeRun && state.activeRun.drift && state.activeRun.drift.alertTriggered;
      setFooterState(state.errorMsg ? 'error' : alertActive ? 'alert' : 'ok');
      updateAgoLabel();
    }

    function armScheduleTimer() {
      if (scheduleTimer) {
        clearInterval(scheduleTimer);
        scheduleTimer = null;
      }
      const sec = Number(state.draft.schedule_sec) || 0;
      if (sec <= 0) return;
      scheduleTimer = setInterval(() => {
        if (signal && signal.aborted) return;
        executeReplay({ triggerKind: 'scheduled', pinBaseline: false });
      }, sec * 1000);
    }

    async function loadFindingCatalog() {
      try {
        const data = await fetchJson(`/api/v1/finding-catalog?locale=${encodeURIComponent(lang)}`, {
          signal,
        });
        if (data && Array.isArray(data.items)) {
          const map = new Map();
          for (const item of data.items) {
            if (item && item.id) map.set(item.id, item);
          }
          state.catalogMap = map;
        }
      } catch (_) {
        /* non-fatal: finding IDs still render */
      }
    }

    async function loadSuitesAndAuth() {
      const sessionFacade = typeof window !== 'undefined' ? window.OrtbtoolsSession : null;
      if (sessionFacade && sessionFacade.user) {
        state.user = sessionFacade.user;
      } else {
        try {
          const me = await fetchJson('/api/auth/me', { signal });
          state.user = (me && me.user) || null;
        } catch (_) {
          state.user = null;
        }
      }

      if (state.user) {
        try {
          const [pRes, mRes, sRes] = await Promise.all([
            fetchJson('/api/partners', { signal }).catch(() => ({ partners: [] })),
            fetchJson('/api/monitors', { signal }).catch(() => ({ suites: [] })),
            fetchJson('/api/samples', { signal }).catch(() => ({ samples: [] })),
          ]);
          state.partners = Array.isArray(pRes.partners) ? pRes.partners : [];
          state.suites = Array.isArray(mRes.suites) ? mRes.suites : [];
          const sampleRows = Array.isArray(sRes.samples) ? sRes.samples : [];
          state.hasEncryptedSaves = sampleRows.some((s) => Boolean(s.is_encrypted));
        } catch (_) {
          state.suites = [];
        }
      } else {
        const local = loadLocalStore();
        state.suites = local.suites;
      }

      if (state.suites.length > 0 && state.activeSuiteId == null) {
        await selectSuite(state.suites[0].id);
      }
    }

    async function selectSuite(id) {
      state.errorMsg = '';
      if (state.user) {
        try {
          const detail = await fetchJson(`/api/monitors/${encodeURIComponent(id)}`, { signal });
          if (detail && detail.suite) {
            const s = detail.suite;
            state.activeSuiteId = s.id;
            state.draft = {
              name: s.name,
              scope: s.scope,
              facet: s.facet,
              sample_keys: Array.isArray(s.sample_keys) ? s.sample_keys : [],
              dialect: s.dialect || 'iab',
              schedule_sec: Number(s.schedule_sec) || 0,
              baseline: s.baseline || null,
            };
            state.runs = Array.isArray(detail.runs) ? detail.runs : [];
            state.activeRun = state.runs[0] || null;
            state.lastRunAt =
              s.last_run_at || (state.activeRun && state.activeRun.created_at) || null;
          }
        } catch (e) {
          state.errorMsg = e.message;
        }
      } else {
        const local = loadLocalStore();
        const found = local.suites.find((s) => String(s.id) === String(id));
        if (found) {
          state.activeSuiteId = found.id;
          state.draft = {
            name: found.name,
            scope: found.scope || 'catalog',
            facet: found.facet || 'all',
            sample_keys: Array.isArray(found.sample_keys) ? found.sample_keys : [],
            dialect: found.dialect || 'iab',
            schedule_sec: Number(found.schedule_sec) || 0,
            baseline: found.baseline || null,
          };
          state.runs = Array.isArray(local.runsBySuite[found.id])
            ? local.runsBySuite[found.id]
            : [];
          state.activeRun = state.runs[0] || null;
          state.lastRunAt =
            found.last_run_at || (state.activeRun && state.activeRun.created_at) || null;
        }
      }
      syncToolbarControls();
      armScheduleTimer();
      paintBody();
    }

    async function buildCatalogEnvelopes(facet) {
      if (!state.catalogList.length) {
        const listRes = await fetchJson('/api/v1/sample/list', { signal });
        state.catalogList = Array.isArray(listRes.items)
          ? listRes.items
          : Array.isArray(listRes.samples)
            ? listRes.samples
            : [];
      }
      const matched = state.catalogList.filter(
        (item) => facet === 'all' || item.category === facet,
      );
      const envelopes = [];
      for (const item of matched.slice(0, 50)) {
        const sRes = await fetchJson(`/api/v1/sample?type=${encodeURIComponent(item.slug)}`, {
          signal,
        });
        envelopes.push({
          key: `catalog:${item.slug}`,
          label: `catalog:${item.slug}`,
          bidReq: sRes.bid_request !== undefined ? sRes.bid_request : sRes.request,
          bidRes: sRes.bid_response !== undefined ? sRes.bid_response : sRes.response,
        });
      }
      return envelopes;
    }

    async function buildSavedEnvelopes(facet) {
      const sessionFacade = typeof window !== 'undefined' ? window.OrtbtoolsSession : null;
      const q =
        facet && facet !== 'all'
          ? `?partner_id=${encodeURIComponent(facet === 'none' ? 'unassigned' : facet)}`
          : '';
      const listRes = await fetchJson(`/api/samples${q}`, { signal });
      const rows = Array.isArray(listRes.samples) ? listRes.samples : [];
      state.hasEncryptedSaves = rows.some((r) => Boolean(r.is_encrypted));

      const envelopes = [];
      for (const row of rows.slice(0, 50)) {
        const fullRes = await fetchJson(`/api/samples/${encodeURIComponent(row.id)}`, { signal });
        const full = fullRes.sample;
        if (!full) continue;

        let reqStr = full.bid_req || '';
        let resStr = full.bid_res || '';

        if (full.req_iv || full.res_iv) {
          if (
            !sessionFacade ||
            typeof sessionFacade.hasSession !== 'function' ||
            !sessionFacade.hasSession()
          ) {
            const err = new Error(pick(L.savedUnlockDesc, lang));
            err.code = 'requires_browser_unlock';
            throw err;
          }
          if (full.req_iv && reqStr) {
            reqStr = await sessionFacade.decryptBlob(full.req_iv, reqStr);
          }
          if (full.res_iv && resStr) {
            resStr = await sessionFacade.decryptBlob(full.res_iv, resStr);
          }
        }

        let bidReq;
        let bidRes;
        if (reqStr && String(reqStr).trim()) {
          try {
            bidReq = JSON.parse(reqStr);
          } catch (_) {
            bidReq = reqStr;
          }
        }
        if (resStr && String(resStr).trim()) {
          try {
            bidRes = JSON.parse(resStr);
          } catch (_) {
            bidRes = resStr;
          }
        }
        if (bidReq === undefined && bidRes === undefined) continue;
        envelopes.push({
          key: `saved:${full.id}`,
          label: full.title || `Sample #${full.id}`,
          bidReq,
          bidRes,
        });
      }
      return envelopes;
    }

    async function executeReplay({ triggerKind = 'manual', pinBaseline = false } = {}) {
      if (running) return;
      running = true;
      state.errorMsg = '';
      const runBtn = container.querySelector('#mon-run-btn');
      if (runBtn) {
        runBtn.disabled = true;
        runBtn.textContent = pick(L.runningBtn, lang);
      }
      setFooterState('running');

      try {
        // Fast path for signed-in catalog suites that already exist on the server:
        // POST /api/monitors/:id/trigger runs server-side replay and records the run in 1 round-trip.
        if (state.user && state.activeSuiteId != null && state.draft.scope === 'catalog') {
          const res = await fetchJson(
            `/api/monitors/${encodeURIComponent(state.activeSuiteId)}/trigger`,
            {
              method: 'POST',
              body: { trigger_kind: triggerKind, pin_baseline: pinBaseline },
              signal,
            },
          );
          if (signal && signal.aborted) return;
          state.draft.baseline = res.suite.baseline;
          state.lastRunAt = res.run.created_at;
          state.activeRun = res.run;
          state.runs = [res.run, ...state.runs.filter((r) => r.id !== res.run.id)].slice(0, 50);
          state.suites = state.suites.map((s) => (s.id === res.suite.id ? res.suite : s));
          paintBody();
          return;
        }

        // Browser-driven replay (catalog or browser-decrypted saved samples)
        const samples =
          state.draft.scope === 'saved'
            ? await buildSavedEnvelopes(state.draft.facet)
            : await buildCatalogEnvelopes(state.draft.facet);

        if (!samples.length) {
          throw new Error(pick(L.errNoSamples, lang));
        }

        const replayOut = await fetchJson(
          `/api/v1/replay?locale=${encodeURIComponent(lang)}&dialect=${encodeURIComponent(state.draft.dialect)}`,
          {
            method: 'POST',
            body: { samples },
            signal,
          },
        );
        if (signal && signal.aborted) return;

        const snapshot = buildClientSnapshot(replayOut, state.draft.dialect);

        if (state.user && state.activeSuiteId != null) {
          const rec = await fetchJson(
            `/api/monitors/${encodeURIComponent(state.activeSuiteId)}/runs`,
            {
              method: 'POST',
              body: {
                trigger_kind: triggerKind,
                pin_baseline: pinBaseline,
                snapshot,
              },
              signal,
            },
          );
          state.draft.baseline = rec.suite.baseline;
          state.lastRunAt = rec.run.created_at;
          state.activeRun = rec.run;
          state.runs = [rec.run, ...state.runs.filter((r) => r.id !== rec.run.id)].slice(0, 50);
          state.suites = state.suites.map((s) => (s.id === rec.suite.id ? rec.suite : s));
        } else {
          const shouldPin =
            Boolean(pinBaseline) || triggerKind === 'baseline' || !state.draft.baseline;
          const effectiveBase = shouldPin ? null : state.draft.baseline;
          const drift = compareClientSnapshots(effectiveBase, snapshot);
          if (shouldPin) state.draft.baseline = snapshot;
          const now = Date.now();
          const runObj = {
            id: `local-run-${now}`,
            suite_id: state.activeSuiteId || 'draft',
            trigger_kind: triggerKind,
            drift_status: drift.status,
            alert_triggered: drift.alertTriggered,
            total_samples: snapshot.total,
            error_count: snapshot.totalFindings.errors,
            warning_count: snapshot.totalFindings.warnings,
            crit_count: snapshot.totalFindings.crits,
            snapshot,
            drift,
            created_at: now,
          };
          state.lastRunAt = now;
          state.activeRun = runObj;
          state.runs = [runObj, ...state.runs].slice(0, LOCAL_MAX_RUNS);

          if (!state.user && state.activeSuiteId != null) {
            const local = loadLocalStore();
            local.runsBySuite[state.activeSuiteId] = state.runs;
            local.suites = local.suites.map((s) =>
              String(s.id) === String(state.activeSuiteId)
                ? {
                    ...s,
                    baseline: state.draft.baseline,
                    last_status: drift.status,
                    last_alert: drift.alertTriggered,
                    last_run_at: now,
                    updated_at: now,
                  }
                : s,
            );
            saveLocalStore(local);
            state.suites = local.suites;
          }
        }
        paintBody();
      } catch (e) {
        if ((e && e.name === 'AbortError') || (signal && signal.aborted)) return;
        state.errorMsg = e.message || 'Replay failed';
        paintBody();
      } finally {
        running = false;
        if (runBtn) {
          runBtn.disabled = false;
          runBtn.textContent = pick(L.runNow, lang);
        }
      }
    }

    async function saveCurrentSuite() {
      state.errorMsg = '';
      const nameInput = container.querySelector('#mon-suite-name');
      const cleanName =
        (nameInput && nameInput.value.trim()) || state.draft.name || pick(L.catValid, lang);
      state.draft.name = cleanName;

      try {
        if (state.user) {
          if (state.activeSuiteId != null) {
            const res = await fetchJson(
              `/api/monitors/${encodeURIComponent(state.activeSuiteId)}`,
              {
                method: 'PATCH',
                body: {
                  name: state.draft.name,
                  scope: state.draft.scope,
                  facet: state.draft.facet,
                  sample_keys: state.draft.sample_keys,
                  dialect: state.draft.dialect,
                  schedule_sec: state.draft.schedule_sec,
                  baseline: state.draft.baseline,
                },
                signal,
              },
            );
            state.suites = state.suites.map((s) => (s.id === res.suite.id ? res.suite : s));
          } else {
            const res = await fetchJson('/api/monitors', {
              method: 'POST',
              body: {
                name: state.draft.name,
                scope: state.draft.scope,
                facet: state.draft.facet,
                sample_keys: state.draft.sample_keys,
                dialect: state.draft.dialect,
                schedule_sec: state.draft.schedule_sec,
                baseline: state.draft.baseline,
              },
              signal,
            });
            state.activeSuiteId = res.suite.id;
            state.suites = [res.suite, ...state.suites];
          }
        } else {
          const local = loadLocalStore();
          const now = Date.now();
          if (
            state.activeSuiteId != null &&
            local.suites.some((s) => String(s.id) === String(state.activeSuiteId))
          ) {
            local.suites = local.suites.map((s) =>
              String(s.id) === String(state.activeSuiteId)
                ? {
                    ...s,
                    name: state.draft.name,
                    scope: state.draft.scope,
                    facet: state.draft.facet,
                    dialect: state.draft.dialect,
                    schedule_sec: state.draft.schedule_sec,
                    baseline: state.draft.baseline,
                    updated_at: now,
                  }
                : s,
            );
          } else {
            const id = `local-${local.nextId++}`;
            const suiteObj = {
              id,
              name: state.draft.name,
              scope: state.draft.scope,
              facet: state.draft.facet,
              sample_keys: state.draft.sample_keys,
              dialect: state.draft.dialect,
              schedule_sec: state.draft.schedule_sec,
              baseline: state.draft.baseline,
              last_status: state.activeRun
                ? state.activeRun.drift_status
                : state.draft.baseline
                  ? 'baseline_established'
                  : 'never_run',
              last_alert: Boolean(state.activeRun && state.activeRun.alert_triggered),
              last_run_at: state.lastRunAt,
              created_at: now,
              updated_at: now,
            };
            state.activeSuiteId = id;
            local.suites = [suiteObj, ...local.suites].slice(0, LOCAL_MAX_SUITES);
            local.runsBySuite[id] = state.runs.slice(0, LOCAL_MAX_RUNS);
          }
          saveLocalStore(local);
          state.suites = local.suites;
        }
        syncToolbarControls();
        armScheduleTimer();
        paintBody();
      } catch (e) {
        state.errorMsg = e.message;
        paintBody();
      }
    }

    async function deleteSuite(id) {
      state.errorMsg = '';
      try {
        if (state.user) {
          await fetchJson(`/api/monitors/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            signal,
          });
          state.suites = state.suites.filter((s) => String(s.id) !== String(id));
        } else {
          const local = loadLocalStore();
          local.suites = local.suites.filter((s) => String(s.id) !== String(id));
          delete local.runsBySuite[id];
          saveLocalStore(local);
          state.suites = local.suites;
        }
        if (String(state.activeSuiteId) === String(id)) {
          state.activeSuiteId = null;
          state.runs = [];
          state.activeRun = null;
          state.draft.baseline = null;
          if (state.suites.length > 0) {
            await selectSuite(state.suites[0].id);
            return;
          }
        }
        paintBody();
      } catch (e) {
        state.errorMsg = e.message;
        paintBody();
      }
    }

    async function pinCurrentAsBaseline() {
      const snap = state.activeRun && state.activeRun.snapshot ? state.activeRun.snapshot : null;
      if (!snap) {
        await executeReplay({ triggerKind: 'baseline', pinBaseline: true });
        return;
      }
      if (state.user && state.activeSuiteId != null) {
        await executeReplay({ triggerKind: 'baseline', pinBaseline: true });
        return;
      }
      state.draft.baseline = snap;
      const drift = compareClientSnapshots(null, snap);
      if (state.activeRun) {
        state.activeRun = {
          ...state.activeRun,
          drift_status: 'baseline_established',
          alert_triggered: false,
          drift,
        };
        state.runs = [state.activeRun, ...state.runs.slice(1)];
      }
      if (!state.user && state.activeSuiteId != null) {
        await saveCurrentSuite();
      } else {
        paintBody();
      }
    }

    // ── Event wiring ───────────────────────────────────────────────────────

    const onContainerClick = (ev) => {
      const target = ev.target;
      if (!target || typeof target.closest !== 'function') return;

      const scopeBtn = target.closest('[data-mon-scope]');
      if (scopeBtn) {
        const nextScope = scopeBtn.getAttribute('data-mon-scope');
        if (nextScope && nextScope !== state.draft.scope) {
          state.draft.scope = nextScope;
          state.draft.facet = nextScope === 'catalog' ? 'valid' : 'all';
          syncToolbarControls();
          paintBody();
        }
        return;
      }

      const delBtn = target.closest('[data-mon-delete-suite]');
      if (delBtn) {
        ev.stopPropagation();
        const id = delBtn.getAttribute('data-mon-delete-suite');
        if (id) deleteSuite(id);
        return;
      }

      const selSuite = target.closest('[data-mon-select-suite]');
      if (selSuite) {
        const id = selSuite.getAttribute('data-mon-select-suite');
        if (id) selectSuite(id);
        return;
      }

      const selRun = target.closest('[data-mon-select-run]');
      if (selRun) {
        const rId = selRun.getAttribute('data-mon-select-run');
        const found =
          state.runs.find((r) => String(r.id) === String(rId)) || state.runs[Number(rId)];
        if (found) {
          state.activeRun = found;
          paintBody();
        }
        return;
      }

      const actBtn = target.closest('[data-mon-action]');
      if (actBtn) {
        const act = actBtn.getAttribute('data-mon-action');
        if (act === 'run') executeReplay({ triggerKind: 'manual', pinBaseline: false });
        else if (act === 'pin' || act === 'rebaseline') pinCurrentAsBaseline();
        else if (act === 'save') saveCurrentSuite();
        else if (act === 'new-suite') {
          state.activeSuiteId = null;
          state.runs = [];
          state.activeRun = null;
          state.draft = {
            name: pick(L.newSuite, lang),
            scope: 'catalog',
            facet: 'valid',
            sample_keys: [],
            dialect: 'iab',
            schedule_sec: 0,
            baseline: null,
          };
          syncToolbarControls();
          armScheduleTimer();
          paintBody();
        } else if (act === 'unlock') {
          if (typeof window.openUnlockModal === 'function') window.openUnlockModal();
          else if (typeof window.lazyOpenUnlock === 'function') window.lazyOpenUnlock();
        }
      }
    };

    const onContainerChange = (ev) => {
      const t = ev.target;
      if (!t) return;
      if (t.id === 'mon-suite-name') {
        state.draft.name = t.value.trim() || state.draft.name;
        paintCrumbs(state.draft.name);
      } else if (t.id === 'mon-facet-select') {
        state.draft.facet = t.value;
      } else if (t.id === 'mon-dialect-select') {
        state.draft.dialect = t.value;
        setFooterState('ok');
      } else if (t.id === 'mon-schedule-select') {
        state.draft.schedule_sec = Number(t.value) || 0;
        armScheduleTimer();
        setFooterState('ok');
      }
    };

    container.addEventListener('click', onContainerClick);
    container.addEventListener('change', onContainerChange);

    const onAuthChanged = () => {
      if (signal && signal.aborted) return;
      state.activeSuiteId = null;
      loadSuitesAndAuth().then(() => paintBody());
    };
    window.addEventListener('auth:changed', onAuthChanged);

    agoTimer = setInterval(updateAgoLabel, 5000);

    if (ctx && typeof ctx.addCleanup === 'function') {
      ctx.addCleanup(() => {
        clearInterval(scheduleTimer);
        clearInterval(agoTimer);
        container.removeEventListener('click', onContainerClick);
        container.removeEventListener('change', onContainerChange);
        window.removeEventListener('auth:changed', onAuthChanged);
        paintCrumbs('');
      });
    }

    await Promise.all([loadFindingCatalog(), loadSuitesAndAuth()]);
    if (signal && signal.aborted) return;
    paintBody();
  },

  unmount(container) {
    paintCrumbs('');
    container.innerHTML = '';
  },
};
