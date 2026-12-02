/* ============================================================
   public/modules/dialects/index.js — /dialects section module.

   One home for rule sets, in two blocks (per the v2 mockup):

     1. SHIPPED OVERLAYS — the three built-in dialects as cards.
        The card that is currently in effect carries an ACTIVE eyebrow,
        an accent outline and four corner marks; the others say
        AVAILABLE. Clicking a card makes it the active dialect (the
        same `ortbtools_dialect_v1` key the inspector's footer picker
        writes), which is what the old per-card "Copy slug" button was
        a roundabout way of doing.

     2. DISCOVERED IN YOUR TRAFFIC — the field clusters Discovery
        found locally, one row each: title, the field paths, how many
        payloads carried the whole cluster, a confidence word, and a
        "Build overlay" button that opens the Discovery builder with
        that cluster preselected. This is the surface the footer chip
        (modules/intel/banner.js) and the builder modal
        (modules/intel/builder.js) used to be the only way into.

     3. YOUR OVERLAYS — only rendered when the browser actually holds
        temporary dialects built from (2). Not in the mockup, which
        had no way to know the feature exists; same card language as
        block 1 so it does not read as a new idea.

   Data sources:
     - GET /api/v1/finding-catalog        → rule counts per dialect
     - window.OrtbtoolsIntelStorage       → local Discovery index (IDB)
     - localStorage `ortbtools_dialect_v1`→ active dialect
   ============================================================ */
'use strict';

const FALLBACK_LANG = 'en';

function pick(map, lang) {
  if (!map) return '';
  return map[lang] || map[FALLBACK_LANG] || Object.values(map)[0] || '';
}

/** `{n}` style interpolation. Always feed the result through escapeHtml. */
function fmt(str, params) {
  return String(str).replace(/\{(\w+)\}/g, (m, k) =>
    params && params[k] != null ? String(params[k]) : m,
  );
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function tx(map, lang, params) {
  return escapeHtml(fmt(pick(map, lang), params));
}

/**
 * Which agreement form a count takes. Same rule as pluralKey() in
 * public/ortbtools.app.js — Ukrainian and Russian want three (1 поле,
 * 2 поля, 5 полів) and the teens are the trap: 11 takes the 5+ form while
 * 21 takes the singular. English needs two, so it never asks for `few`.
 *
 * The rule is duplicated rather than imported because this module carries
 * its own string table (there is no i18n key here to hang forms off), and
 * because ortbtools.app.js is a browser IIFE with no export surface. The
 * rule is what must not drift; tests/plural-forms.test.js pins it.
 */
function pluralForm(lang, n) {
  if (lang !== 'uk' && lang !== 'ru') return n === 1 ? 'one' : 'many';
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'one';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few';
  return 'many';
}

/**
 * `pick()` for a counted string. The locale entry is `{one, few, many}`
 * instead of a bare string; a plain string still works so uncounted keys
 * need no change.
 */
function pickCounted(map, lang, n) {
  const forms = pick(map, lang);
  if (typeof forms === 'string') return forms;
  if (!forms) return '';
  const key = pluralForm(lang, n);
  return forms[key] || forms.many || forms.one || '';
}

// ── Localised strings ─────────────────────────────────────────────

const L = {
  title: { en: 'Dialects', uk: 'Діалекти', ru: 'Диалекты' },
  subtitle: {
    en: 'One home for rule sets — the overlays that ship with ortbtools, and the field clusters Discovery found in your own traffic.',
    uk: 'Одне місце для наборів правил — overlay, що йдуть у комплекті, і кластери полів, які Discovery знайшов у твоєму трафіку.',
    ru: 'Одно место для наборов правил — overlay, которые идут в комплекте, и кластеры полей, которые Discovery нашёл в твоём трафике.',
  },

  shippedHeading: {
    en: 'Shipped overlays',
    uk: 'Вбудовані overlay',
    ru: 'Встроенные overlay',
  },
  discoveredHeading: {
    en: 'Discovered in your traffic',
    uk: 'Знайдено у твоєму трафіку',
    ru: 'Найдено в твоём трафике',
  },
  customHeading: {
    en: 'Your overlays',
    uk: 'Твої overlay',
    ru: 'Твои overlay',
  },
  accountHeading: {
    en: 'Saved account dialects',
    uk: 'Збережені діалекти акаунта',
    ru: 'Сохранённые диалекты аккаунта',
  },
  accountNote: {
    en: 'synced across devices · applied on validation',
    uk: 'синхронізовано між пристроями · застосовується під час валідації',
    ru: 'синхронизировано между устройствами · применяется при валидации',
  },
  accountSignedOutDesc: {
    en: 'Shipped and Discovery overlays work locally without signing in. Sign in to save permanent custom dialects and sync them across devices.',
    uk: 'Вбудовані та Discovery overlay працюють локально без входу. Увійди в акаунт, щоб зберігати постійні власні діалекти та синхронізувати їх між пристроями.',
    ru: 'Встроенные и Discovery overlay работают локально без входа. Войди в аккаунт, чтобы сохранять постоянные пользовательские диалекты и синхронизировать их между устройствами.',
  },
  signIn: { en: 'Sign in', uk: 'Увійти', ru: 'Войти' },
  accountEmpty: {
    en: 'No saved account dialects yet. Save a Discovery overlay below or label unknown ext.* signals in the inspector to create one.',
    uk: 'Збережених діалектів акаунта ще немає. Збережи Discovery overlay нижче або розміть невідомі сигнали ext.* в інспекторі, щоб створити перший.',
    ru: 'Сохранённых диалектов аккаунта пока нет. Сохрани Discovery overlay ниже или разметь неизвестные сигналы ext.* в инспекторе, чтобы создать первый.',
  },
  accountLoadError: {
    en: 'Could not load saved account dialects.',
    uk: 'Не вдалося завантажити збережені діалекти акаунта.',
    ru: 'Не удалось загрузить сохранённые диалекты аккаунта.',
  },
  eyebrowDefault: { en: 'default', uk: 'за замовчуванням', ru: 'по умолчанию' },
  mappingsMeta: {
    en: { one: '{n} mapping', many: '{n} mappings' },
    uk: { one: '{n} мапінг', few: '{n} мапінги', many: '{n} мапінгів' },
    ru: { one: '{n} маппинг', few: '{n} маппинга', many: '{n} маппингов' },
  },
  setDefault: { en: 'Set as default', uk: 'Зробити за замовчуванням', ru: 'Сделать по умолчанию' },
  deactivateDefault: { en: 'Deactivate', uk: 'Вимкнути', ru: 'Отключить' },
  showMappings: { en: 'Mappings', uk: 'Мапінги', ru: 'Маппинги' },
  hideMappings: { en: 'Hide mappings', uk: 'Сховати мапінги', ru: 'Скрыть маппинги' },
  mappingsLoading: {
    en: 'Loading mappings…',
    uk: 'Завантаження мапінгів…',
    ru: 'Загрузка маппингов…',
  },
  mappingsEmpty: {
    en: 'No mappings in this dialect yet.',
    uk: 'У цьому діалекті ще немає мапінгів.',
    ru: 'В этом диалекте пока нет маппингов.',
  },
  mappingsError: {
    en: 'Failed to load mappings.',
    uk: 'Не вдалося завантажити мапінги.',
    ru: 'Не удалось загрузить маппинги.',
  },
  scopePath: { en: 'field role', uk: 'роль поля', ru: 'роль поля' },
  exportJson: { en: 'Export JSON', uk: 'Експорт JSON', ru: 'Экспорт JSON' },
  deleteAccountDialect: { en: 'Delete', uk: 'Видалити', ru: 'Удалить' },
  confirmDeleteAccount: {
    en: 'Delete saved dialect “{name}” and all its mappings?',
    uk: 'Видалити збережений діалект «{name}» та всі його мапінги?',
    ru: 'Удалить сохранённый диалект «{name}» и все его маппинги?',
  },
  toastDefaultOn: {
    en: '{name} is now your default account dialect',
    uk: '{name} — тепер твій діалект за замовчуванням',
    ru: '{name} — теперь твой диалект по умолчанию',
  },
  toastDefaultOff: {
    en: '{name} is no longer the default dialect',
    uk: '{name} більше не є діалектом за замовчуванням',
    ru: '{name} больше не является диалектом по умолчанию',
  },
  toastAccountDeleted: { en: '{name} deleted', uk: '{name} видалено', ru: '{name} удалён' },
  toastActionFailed: {
    en: 'Action failed. Please try again.',
    uk: 'Не вдалося виконати дію. Спробуй ще раз.',
    ru: 'Не удалось выполнить действие. Попробуй ещё раз.',
  },
  saveToAccount: { en: 'Save to account', uk: 'Зберегти в акаунт', ru: 'Сохранить в аккаунт' },
  savingToAccount: { en: 'Saving…', uk: 'Зберігаю…', ru: 'Сохраняю…' },
  toastSavedToAccount: {
    en: 'Saved “{name}” to your account',
    uk: 'Збережено «{name}» в акаунт',
    ru: 'Сохранено «{name}» в аккаунт',
  },
  toastSaveFailed: {
    en: 'Could not save “{name}” to account',
    uk: 'Не вдалося зберегти «{name}» в акаунт',
    ru: 'Не удалось сохранить «{name}» в аккаунт',
  },

  discoveredNote: {
    en: 'field paths only — values never leave your browser',
    uk: 'лише шляхи полів — значення не залишають браузер',
    ru: 'только пути полей — значения не покидают браузер',
  },
  /* The badge counts clusters, so the uk/ru adjective agrees with an
     implied masculine noun: 1 новий кластер, 2 нові, 5 нових. */
  newBadge: {
    en: { one: '{n} new', many: '{n} new' },
    uk: { one: '{n} новий', few: '{n} нові', many: '{n} нових' },
    ru: { one: '{n} новый', few: '{n} новых', many: '{n} новых' },
  },

  eyebrowActive: { en: 'active', uk: 'активний', ru: 'активный' },
  eyebrowAvailable: { en: 'available', uk: 'доступний', ru: 'доступный' },
  eyebrowExpired: { en: 'expired', uk: 'протермінований', ru: 'просроченный' },

  maintained: { en: 'maintained', uk: 'підтримується', ru: 'поддерживается' },
  rulesMeta: {
    en: { one: '{n} rule', many: '{n} rules' },
    uk: { one: '{n} правило', few: '{n} правила', many: '{n} правил' },
    ru: { one: '{n} правило', few: '{n} правила', many: '{n} правил' },
  },
  fieldsMeta: {
    en: { one: '{n} field', many: '{n} fields' },
    uk: { one: '{n} поле', few: '{n} поля', many: '{n} полів' },
    ru: { one: '{n} поле', few: '{n} поля', many: '{n} полей' },
  },

  /* `payload` stays a bare Latin term in uk/ru, as it is everywhere else
     in i18n.js; declining it ("PAYLOAD’ІВ") reads worse than leaving the
     unit undeclined the way MB or ms would be. */
  payloadsLabel: { en: 'payloads', uk: 'payload', ru: 'payload' },
  confidenceLabel: { en: 'confidence', uk: 'впевненість', ru: 'уверенность' },
  confHigh: { en: 'high', uk: 'висока', ru: 'высокая' },
  confMedium: { en: 'medium', uk: 'середня', ru: 'средняя' },
  confLow: { en: 'low', uk: 'низька', ru: 'низкая' },

  buildOverlay: { en: 'Build overlay', uk: 'Зібрати overlay', ru: 'Собрать overlay' },
  groupTitle: { en: '{name} group', uk: 'Група {name}', ru: 'Группа {name}' },

  discoveredEmpty: {
    en: 'Nothing yet. Discovery watches the ext.* field paths in payloads you analyse, entirely in this browser — run a few through the inspector and the clusters show up here.',
    uk: 'Поки порожньо. Discovery дивиться на шляхи ext.* полів у payload, які ти аналізуєш, повністю в цьому браузері — прожени кілька через інспектор, і кластери зʼявляться тут.',
    ru: 'Пока пусто. Discovery смотрит на пути ext.* полей в payload, которые ты анализируешь, полностью в этом браузере — прогони несколько через инспектор, и кластеры появятся здесь.',
  },

  toastActivated: {
    en: '{name} is the active dialect',
    uk: '{name} — активний діалект',
    ru: '{name} — активный диалект',
  },

  /* An expired overlay is still applied by the runtime — it just adds a
     `temp.dialect_expired` note to every analysis. So this is a warning
     about what the reader will see next, not a refusal. */
  toastActivatedExpired: {
    en: '{name} is active, but it expired on {date} — rebuild it from a cluster',
    uk: '{name} активний, але протермінований {date} — збери його заново з кластера',
    ru: '{name} активен, но просрочен {date} — собери его заново из кластера',
  },

  expiredOn: { en: 'expired {date}', uk: 'протерміновано {date}', ru: 'просрочен {date}' },
  validUntil: { en: 'until {date}', uk: 'до {date}', ru: 'до {date}' },

  untitledOverlay: {
    en: 'Untitled overlay',
    uk: 'Overlay без назви',
    ru: 'Overlay без названия',
  },
  noFields: {
    en: 'no field paths — this overlay checks nothing',
    uk: 'жодного шляху поля — цей overlay нічого не перевіряє',
    ru: 'ни одного пути поля — этот overlay ничего не проверяет',
  },

  removeOverlay: { en: 'Remove', uk: 'Видалити', ru: 'Удалить' },
  confirmRemove: {
    en: 'Remove the overlay “{name}”? Discovery can build it again from the same cluster.',
    uk: 'Видалити overlay «{name}»? Discovery збере його знову з того ж кластера.',
    ru: 'Удалить overlay «{name}»? Discovery соберёт его снова из того же кластера.',
  },
  toastRemoved: { en: '{name} removed', uk: '{name} видалено', ru: '{name} удалён' },
  toastRemoveFailed: {
    en: 'Could not remove {name}',
    uk: 'Не вдалося видалити {name}',
    ru: 'Не удалось удалить {name}',
  },

  loading: { en: 'Loading…', uk: 'Завантаження…', ru: 'Загрузка…' },
  error: {
    en: 'Failed to load catalog.',
    uk: 'Помилка завантаження каталогу.',
    ru: 'Ошибка загрузки каталога.',
  },
};

// ── Built-in dialect definitions ──────────────────────────────────
//
// Titles match what the inspector's footer picker prints for the same
// dialect (paintFooterDialect in ortbtools.app.js), so the card and the
// footer name the same thing.
//
// `{n}` in a description is the live rule count from the catalog — the
// mockup carries the number in the baseline's description ("214 finding
// ids"), and reading it off the catalog keeps it from going stale.

const BUILTIN_DIALECTS = [
  {
    slug: 'iab',
    /* the baseline is "maintained" rather than a rule count — the count
       is in its description, where the mockup puts it. */
    meta: 'maintained',
    title: { en: 'Standard IAB', uk: 'Standard IAB', ru: 'Standard IAB' },
    desc: {
      en: 'Baseline oRTB 2.5 / 2.6 / 3.0 rules — required fields, types, enums, payload integrity. {n} finding ids, all with spec references.',
      uk: 'Базові правила oRTB 2.5 / 2.6 / 3.0 — обовʼязкові поля, типи, enum, цілісність payload. {n} finding id, усі з посиланнями на специфікацію.',
      ru: 'Базовые правила oRTB 2.5 / 2.6 / 3.0 — обязательные поля, типы, enum, целостность payload. {n} finding id, все со ссылками на спецификацию.',
    },
  },
  {
    slug: 'ext-rtb',
    meta: 'rules',
    title: { en: 'Vendor · RTB', uk: 'Vendor · RTB', ru: 'Vendor · RTB' },
    desc: {
      en: 'Extra rules for extended-RTB vendors: ext.bsection / ext.btags blocking arrays, ext.subage push detection, restricted macro set.',
      uk: 'Додаткові правила для extended-RTB вендорів: блокуючі масиви ext.bsection / ext.btags, виявлення push через ext.subage, обмежений набір макросів.',
      ru: 'Дополнительные правила для extended-RTB вендоров: блокирующие массивы ext.bsection / ext.btags, обнаружение push через ext.subage, ограниченный набор макросов.',
    },
  },
  {
    slug: 'inpage-push',
    meta: 'rules',
    title: {
      en: 'Vendor · In-Page Push',
      uk: 'Vendor · In-Page Push',
      ru: 'Vendor · In-Page Push',
    },
    desc: {
      en: 'In-page push shapes that never pass IAB validation as-is — bid.ext.title / image / url instead of adm/nurl.',
      uk: 'Формати in-page push, які не проходять IAB-валідацію як є — bid.ext.title / image / url замість adm/nurl.',
      ru: 'Форматы in-page push, которые не проходят IAB-валидацию как есть — bid.ext.title / image / url вместо adm/nurl.',
    },
  },
];

// ── Active dialect ────────────────────────────────────────────────
//
// Shares the storage key and the temp-dialect rules with activeDialect() /
// setActiveDialect() in ortbtools.app.js. It is duplicated rather than
// imported because ortbtools.app.js is a classic script with no exports;
// KEEP IN SYNC with its DIALECT_STORAGE_KEY block.
//
// The one place the two deliberately DIVERGE is `?dialect=`. In the
// inspector the parameter is part of the page's own state — its
// setActiveDialect writes the URL back on every change, so reading the URL
// first is self-consistent there. Here it is not: this page's
// setActiveDialect leaves the URL alone (a ?dialect on /dialects would
// describe a page that does no validating), so a URL-first read made the
// page immovable — every card click wrote localStorage and toasted, while
// the ACTIVE eyebrow and aria-pressed stayed on whatever the URL said.
// Measured on /dialects?dialect=ext-rtb: two clicks, two toasts naming two
// different dialects, storage on a third, and not one pixel changed.
//
// So on this page the parameter is a REQUEST to change the setting, taken
// once at mount (takeUrlDialect below) and then removed from the URL;
// everything after that reads the stored value, which is also the value the
// inspector will validate against. The page can no longer contradict itself.

const DIALECT_STORAGE_KEY = 'ortbtools_dialect_v1';
const KNOWN_DIALECTS = new Set(window.OrtbtoolsDialectRegistry.ids);

function isTempDialect(value) {
  return typeof value === 'string' && value.startsWith('temp:');
}

function isKnownDialect(value) {
  return KNOWN_DIALECTS.has(value) || isTempDialect(value);
}

/** The dialect actually in effect: the stored choice, or the baseline. */
function activeDialect() {
  try {
    const fromStorage = localStorage.getItem(DIALECT_STORAGE_KEY);
    if (fromStorage && isKnownDialect(fromStorage)) return fromStorage;
  } catch (_e) {
    /* private mode */
  }
  return 'iab';
}

/**
 * Reads `?dialect=` once and strips it from the URL, so a reload (or the
 * next repaint) cannot resurrect a value the reader has since changed.
 * Returns the requested slug when it names something we can activate, else
 * null. Stripping happens for any `?dialect`, valid or not — leaving an
 * unusable one in the address bar is the same lie in slower motion.
 */
function takeUrlDialect() {
  let requested;
  try {
    const url = new URL(location.href);
    requested = url.searchParams.get('dialect');
    if (requested == null) return null;
    url.searchParams.delete('dialect');
    const query = url.searchParams.toString();
    history.replaceState(history.state, '', url.pathname + (query ? '?' + query : '') + url.hash);
  } catch (_e) {
    return null;
  }
  return isKnownDialect(requested) ? requested : null;
}

function setActiveDialect(slug) {
  if (!isKnownDialect(slug)) return;
  try {
    localStorage.setItem(DIALECT_STORAGE_KEY, slug);
  } catch (_e) {
    /* quota / private mode — best effort */
  }
  // Keep the inspector's footer label and the intel spec cache in step.
  // The URL is deliberately NOT rewritten here: ?dialect on /dialects
  // would describe a page that is not the one doing the validating.
  if (typeof window.paintFooterDialect === 'function') window.paintFooterDialect();
  if (window.OrtbtoolsIntel && typeof window.OrtbtoolsIntel.activate === 'function') {
    window.OrtbtoolsIntel.activate(isTempDialect(slug) ? slug : null);
  }
}

// ── Discovery clusters ────────────────────────────────────────────
//
// Trimmed copy of packages/core/intel/cluster.js — KEEP IN SYNC. Same
// inlining convention (and the same thresholds) as
// modules/intel/builder.js, so the `fields.join('|')` signature this
// produces matches the one the builder modal renders, which is what
// lets "Build overlay" preselect a row's cluster in that modal.

const MS_PER_DAY = 24 * 3600 * 1000;
const MIN_FIELD_SCORE = 5;
const MIN_COOCCURRENCE = 3;
const MAX_CLUSTER_SIZE = 8;
/** Same window modules/intel/observer.js calls a "new" observation. */
const NEW_WITHIN_MS = 24 * 3600 * 1000;

function applyDecay(prev, lastSeenAt, now) {
  if (typeof prev !== 'number' || !Number.isFinite(prev) || prev <= 0) return 0;
  if (typeof lastSeenAt !== 'number' || lastSeenAt <= 0) return prev;
  const elapsed = now - lastSeenAt;
  if (elapsed <= 0) return prev;
  const halfLives = elapsed / MS_PER_DAY;
  if (halfLives >= 30) return 0;
  return prev * Math.pow(0.5, halfLives);
}

function pushMap(map, key, value) {
  let arr = map.get(key);
  if (!arr) {
    arr = [];
    map.set(key, arr);
  }
  arr.push(value);
}

/**
 * `payloads` is the smallest raw co-occurrence count between the anchor
 * and any of its partners: a lower bound on how many payloads carried
 * the whole cluster. `cohesion` divides that by the rarest member's own
 * observation count — 1.0 means those fields have never been seen apart.
 * Both are counts of payloads seen in THIS browser; nothing about them
 * is sent anywhere.
 */
function detectClusters(observations, coOccurrences, now) {
  const fieldScores = new Map();
  const fieldCounts = new Map();
  for (const r of observations || []) {
    const decayed = applyDecay(r.decayedScore || 0, r.lastSeenAt || 0, now);
    if (decayed > 0) {
      fieldScores.set(r.path, decayed);
      fieldCounts.set(r.path, Math.max(fieldCounts.get(r.path) || 0, r.count || 0));
    }
  }

  const adjacency = new Map();
  const rawPairCount = new Map();
  for (const c of coOccurrences || []) {
    const decayed = applyDecay(
      c.decayedScore != null ? c.decayedScore : c.count || 0,
      c.lastSeenAt || 0,
      now,
    );
    if (decayed < MIN_COOCCURRENCE) continue;
    pushMap(adjacency, c.pathA, { partner: c.pathB, weight: decayed });
    pushMap(adjacency, c.pathB, { partner: c.pathA, weight: decayed });
    rawPairCount.set(c.pathA + '\u241F' + c.pathB, c.count || 0);
    rawPairCount.set(c.pathB + '\u241F' + c.pathA, c.count || 0);
  }

  const anchors = Array.from(fieldScores.entries())
    .filter(([, score]) => score >= MIN_FIELD_SCORE)
    .sort((a, b) => b[1] - a[1])
    .map(([path]) => path);

  const clusters = [];
  const seenSig = new Set();
  for (const anchor of anchors) {
    const partners = (adjacency.get(anchor) || [])
      .filter(({ partner }) => (fieldScores.get(partner) || 0) >= MIN_FIELD_SCORE)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, MAX_CLUSTER_SIZE - 1)
      .map((p) => p.partner);
    if (partners.length < 2) continue;

    const fields = [anchor, ...partners].sort();
    const sig = fields.join('|');
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);

    let totalCount = 0;
    for (const f of fields) totalCount += fieldScores.get(f) || 0;

    let payloads = Infinity;
    for (const partner of partners) {
      payloads = Math.min(payloads, rawPairCount.get(anchor + '\u241F' + partner) || 0);
    }
    if (!Number.isFinite(payloads)) payloads = 0;

    let rarest = Infinity;
    for (const f of fields) rarest = Math.min(rarest, fieldCounts.get(f) || 0);
    const cohesion = rarest > 0 ? payloads / rarest : 0;

    const isNew = fields.some((f) => {
      const rec = (observations || []).find((r) => r.path === f);
      return rec && rec.firstSeenAt && now - rec.firstSeenAt <= NEW_WITHIN_MS;
    });

    clusters.push({
      anchorPath: anchor,
      fields,
      sig,
      totalCount,
      payloads,
      cohesion,
      isNew,
    });
  }

  clusters.sort((a, b) => b.totalCount - a.totalCount);
  return clusters;
}

/**
 * A cluster seen in fewer than MIN_FIELD_SCORE payloads is never called
 * more than "low", however tightly its fields travel together — a
 * perfect ratio over four payloads is a coincidence, not a pattern.
 */
function confidenceKey(cluster) {
  if (cluster.payloads < MIN_FIELD_SCORE) return 'confLow';
  if (cluster.cohesion >= 0.8) return 'confHigh';
  if (cluster.cohesion >= 0.5) return 'confMedium';
  return 'confLow';
}

/** `imp.ext.viewability_provider` → `Viewability provider`. */
function prettifyLeaf(path) {
  const leaf = String(path).split('.').pop() || String(path);
  const words = leaf.replace(/[_-]+/g, ' ').trim();
  if (!words) return String(path);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

async function fetchClusters() {
  const storage = window.OrtbtoolsIntelStorage;
  if (!storage) return [];
  try {
    const [observations, coOccurrences] = await Promise.all([
      storage.listObservations(),
      storage.listCoOccurrences(),
    ]);
    return detectClusters(observations || [], coOccurrences || [], Date.now());
  } catch (_e) {
    // Discovery is best-effort; an IDB hiccup must not take the page down.
    return [];
  }
}

async function fetchCustomDialects() {
  const storage = window.OrtbtoolsIntelStorage;
  if (!storage) return [];
  try {
    return (await storage.listTempDialects()) || [];
  } catch (_e) {
    return [];
  }
}

// ── Catalog counts ────────────────────────────────────────────────

/**
 * Counts EVERY row the catalog returns for a dialect, not just the rows
 * on the validator's error/warning/info scale — crosscheck rows and
 * mirror notes are rules too, and a count that quietly drops 58 of 330
 * is the defect the severity registry was built to remove.
 */
async function fetchCatalogStats(signal) {
  const r = await fetch('/api/v1/finding-catalog', { signal });
  if (!r.ok) throw new Error('catalog HTTP ' + r.status);
  const data = await r.json();
  const items = data.items || [];
  const extrtb = items.filter((f) => f.id.startsWith('extrtb.'));
  const inpage = items.filter((f) => f.id.startsWith('inpage-push.'));
  const iab = items.filter((f) => !f.id.startsWith('extrtb.') && !f.id.startsWith('inpage-push.'));
  return {
    iab: iab.length,
    'ext-rtb': extrtb.length,
    'inpage-push': inpage.length,
  };
}

// ── Saved account dialects (/api/dialects) ────────────────────────

async function fetchAccountDialects(signal) {
  const sess = typeof window !== 'undefined' ? window.OrtbtoolsSession : null;
  if (sess && typeof sess.ensureBooted === 'function') {
    const bootState = await sess.ensureBooted();
    if (!bootState || !bootState.user) return { status: 'signed-out', dialects: [] };
  }
  const r = await fetch('/api/dialects', { signal, credentials: 'same-origin' });
  if (r.status === 401) return { status: 'signed-out', dialects: [] };
  if (!r.ok) throw new Error('dialects HTTP ' + r.status);
  const data = await r.json();
  return {
    status: 'signed-in',
    dialects: Array.isArray(data && data.dialects) ? data.dialects : [],
  };
}

function normalizeDiscoveryPath(rawPath) {
  const p = String(rawPath || '').trim();
  if (/^req\.imp(?:\[\d*\])?\.ext\./.test(p)) {
    return p.replace(/^req\.imp(?:\[\d*\])?\.ext\./, 'imp[].ext.');
  }
  if (/^imp\.ext\./.test(p)) {
    return p.replace(/^imp\.ext\./, 'imp[].ext.');
  }
  if (/^imp\[\d+\]\.ext\./.test(p)) {
    return p.replace(/^imp\[\d+\]\.ext\./, 'imp[].ext.');
  }
  if (/^req\.ext\./.test(p)) {
    return p.replace(/^req\.ext\./, 'ext.');
  }
  return p;
}

const PATH_SCOPE_RX = /^(?:imp\[\d*\]\.ext|ext)(?:\.[a-zA-Z_][a-zA-Z0-9_]*|\[\d*\])+$/;
const SIGNAL_PATH_RX = /^[a-zA-Z_][a-zA-Z0-9_.[\]]*$/;

function buildImportPayloadFromTempSpec(spec, lang) {
  const name =
    ((spec && spec.name) || pick(L.untitledOverlay, lang)).trim().slice(0, 80) ||
    'Discovery overlay';
  const fields = Array.isArray(spec && spec.fields) ? spec.fields : [];
  const mappings = [];
  const seenPathScope = new Set();

  for (const entry of fields) {
    const rawPath = typeof entry === 'string' ? entry : entry && entry.path;
    if (!rawPath || typeof rawPath !== 'string') continue;
    const norm = normalizeDiscoveryPath(rawPath);
    if (PATH_SCOPE_RX.test(norm)) {
      if (seenPathScope.has(norm)) continue;
      seenPathScope.add(norm);
      mappings.push({
        version: 2,
        match_scope: 'path',
        signal_path: norm,
        signal_value: '',
        semantic_label: 'metadata',
        notes: 'Imported from Discovery overlay',
      });
    } else if (SIGNAL_PATH_RX.test(rawPath.trim())) {
      mappings.push({
        version: 1,
        match_scope: 'value',
        signal_path: rawPath.trim(),
        signal_value: '*',
        semantic_label: 'metadata',
        notes: 'Imported from Discovery overlay',
      });
    }
  }

  return {
    schema_version: 2,
    name,
    mappings,
  };
}

function downloadDialectJson(filename, data) {
  const safe =
    String(filename || 'dialect')
      .replace(/[/\\?%*:|"<>]/g, '_')
      .slice(0, 120) || 'dialect';
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safe.endsWith('.json') ? safe : safe + '.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ── HTML renderers ────────────────────────────────────────────────

function renderShell(lang) {
  return `
    <div class="dlc-page">
      <div class="dlc-band">
        <h1 class="dlc-band__title">${tx(L.title, lang)}</h1>
        <p class="dlc-band__sub">${tx(L.subtitle, lang)}</p>
      </div>
      <div class="dlc-scroll">
        <section class="dlc-block" id="dlc-shipped-root">
          <p class="dlc-loading">${tx(L.loading, lang)}</p>
        </section>
        <section class="dlc-block" id="dlc-account-root">
          <p class="dlc-loading">${tx(L.loading, lang)}</p>
        </section>
        <section class="dlc-block" id="dlc-custom-root" hidden></section>
        <section class="dlc-block" id="dlc-discovered-root">
          <p class="dlc-loading">${tx(L.loading, lang)}</p>
        </section>
      </div>
    </div>
  `;
}

function renderBlockHead(lang, headingKey, opts) {
  const o = opts || {};
  const badge = o.badge
    ? `<span class="dlc-badge">${escapeHtml(
        fmt(pickCounted(L.newBadge, lang, o.badge), { n: o.badge }),
      )}</span>`
    : '';
  const noteKey = o.noteKey || (o.note ? 'discoveredNote' : '');
  const note = noteKey ? `<span class="dlc-block__note">${tx(L[noteKey], lang)}</span>` : '';
  return `
    <div class="dlc-block__head">
      <span class="dlc-block__eyebrow">${tx(L[headingKey], lang)}</span>
      ${badge}
      <span class="dlc-block__rule"></span>
      ${note}
    </div>
  `;
}

const CORNER_MARKS = ['tl', 'tr', 'bl', 'br']
  .map((pos) => `<i class="dlc-card__mark dlc-card__mark--${pos}" aria-hidden="true">+</i>`)
  .join('');

function renderCard(lang, opts) {
  const isActive = opts.isActive;
  // EXPIRED outranks AVAILABLE but not ACTIVE: an expired overlay that is in
  // effect is still in effect, and the eyebrow's job is to name the state the
  // reader is in. The expiry is then carried by the meta line, which shows it
  // for the active card too.
  const eyebrow = isActive
    ? tx(L.eyebrowActive, lang)
    : opts.isExpired
      ? tx(L.eyebrowExpired, lang)
      : tx(L.eyebrowAvailable, lang);
  return `
    <button type="button"
            class="dlc-card${isActive ? ' dlc-card--active' : ''}${
              opts.isExpired ? ' dlc-card--expired' : ''
            }"
            data-action="activate"
            data-slug="${escapeHtml(opts.slug)}"
            aria-pressed="${isActive ? 'true' : 'false'}">
      ${isActive ? CORNER_MARKS : ''}
      <span class="dlc-card__eyebrow">${eyebrow}</span>
      <span class="dlc-card__title">${escapeHtml(opts.title)}</span>
      <span class="dlc-card__desc">${opts.descHtml}</span>
      <span class="dlc-card__meta">${opts.metaHtml}</span>
    </button>
  `;
}

/**
 * Escapes the copy first, then substitutes `{n}` for a marked-up count, so
 * the rule count is one addressable element wherever a card puts it —
 * mid-sentence in the baseline's description, at the end of an overlay's
 * footer. The count is the card's one load-bearing number; leaving it as
 * loose digits inside a paragraph makes it unassertable.
 */
function countedHtml(template, n) {
  const value = n == null ? '—' : n;
  return escapeHtml(template).replace(
    '{n}',
    '<span class="dlc-card__count">' + escapeHtml(value) + '</span>',
  );
}

function renderShipped(lang, counts, active) {
  const cards = BUILTIN_DIALECTS.map((d) => {
    const n = counts[d.slug];
    const metaHtml =
      d.meta === 'maintained'
        ? escapeHtml(d.slug + ' · ' + pick(L.maintained, lang))
        : escapeHtml(d.slug + ' · ') + countedHtml(pickCounted(L.rulesMeta, lang, n), n);
    return renderCard(lang, {
      slug: d.slug,
      isActive: active === d.slug,
      title: pick(d.title, lang),
      descHtml: countedHtml(pick(d.desc, lang), n),
      metaHtml,
    });
  }).join('');
  return renderBlockHead(lang, 'shippedHeading') + `<div class="dlc-grid">${cards}</div>`;
}

/**
 * A temporary overlay carries `validUntil` (the builder sets it 30 days
 * out). Past that moment the runtime still applies the overlay, but every
 * analysis it touches carries a `temp.dialect_expired` note — see
 * applyTempDialect in modules/intel/index.js. So an expired overlay is not
 * dead, it is spent, and the card has to say which of the two it is instead
 * of reading exactly like a fresh one.
 */
function isExpiredSpec(spec, now) {
  return !!(spec && spec.validUntil && now > spec.validUntil);
}

function shortDate(ts, lang) {
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';
  const loc = lang === 'uk' ? 'uk-UA' : lang === 'ru' ? 'ru-RU' : 'en-GB';
  return d.toLocaleDateString(loc, { year: 'numeric', month: 'short', day: 'numeric' });
}

function renderMappingRows(lang, entry) {
  if (!entry || !entry.open) return '';
  if (entry.loading) {
    return `<div class="dlc-mappings"><p class="dlc-mappings__msg">${tx(L.mappingsLoading, lang)}</p></div>`;
  }
  if (entry.error) {
    return `<div class="dlc-mappings"><p class="dlc-mappings__msg dlc-mappings__msg--err">${tx(L.mappingsError, lang)}</p></div>`;
  }
  const rows = entry.mappings || [];
  if (!rows.length) {
    return `<div class="dlc-mappings"><p class="dlc-mappings__msg">${tx(L.mappingsEmpty, lang)}</p></div>`;
  }
  const items = rows
    .map((m) => {
      const scope = m.match_scope || (m.version === 2 ? 'path' : 'value');
      const detail =
        scope === 'path' ? tx(L.scopePath, lang) : '= ' + escapeHtml(m.signal_value || '');
      return `
        <li class="dlc-mappings__item">
          <span class="dlc-mappings__label">${escapeHtml(m.semantic_label || '')}</span>
          <code class="dlc-mappings__path">${escapeHtml(m.signal_path || '')}</code>
          <span class="dlc-mappings__val">${detail}</span>
        </li>
      `;
    })
    .join('');
  return `<div class="dlc-mappings"><ul class="dlc-mappings__list">${items}</ul></div>`;
}

function renderAccountDialects(lang, accountState, expandedMappings) {
  const head = renderBlockHead(lang, 'accountHeading', { noteKey: 'accountNote' });
  if (!accountState || accountState.status === 'signed-out') {
    // The left rail (.kt-nav__account) already provides the single Sign In
    // control on the page (enforced by single-chrome-control-browser.test.js).
    return head + `<p class="dlc-empty dlc-account-gate">${tx(L.accountSignedOutDesc, lang)}</p>`;
  }
  if (accountState.status === 'error') {
    return head + `<p class="dlc-error">${tx(L.accountLoadError, lang)}</p>`;
  }
  const dialects = accountState.dialects || [];
  if (!dialects.length) {
    return head + `<p class="dlc-empty">${tx(L.accountEmpty, lang)}</p>`;
  }
  const cards = dialects
    .map((d) => {
      const isDefault = !!d.is_default;
      const count = Number(d.mapping_count) || 0;
      const entry = expandedMappings.get(String(d.id));
      const isOpen = !!(entry && entry.open);
      const eyebrow = isDefault ? tx(L.eyebrowDefault, lang) : tx(L.eyebrowAvailable, lang);
      return `
        <div class="dlc-saved-card${isDefault ? ' dlc-saved-card--default' : ''}" data-dialect-id="${escapeHtml(d.id)}">
          ${isDefault ? CORNER_MARKS : ''}
          <div class="dlc-saved-card__head">
            <div>
              <span class="dlc-card__eyebrow">${eyebrow}</span>
              <div class="dlc-card__title">${escapeHtml(d.name || '')}</div>
            </div>
            <div class="dlc-saved-card__meta">
              ${countedHtml(pickCounted(L.mappingsMeta, lang, count), count)}
            </div>
          </div>
          <div class="dlc-saved-card__actions">
            <button type="button"
                    class="dlc-btn${isDefault ? ' dlc-btn--active' : ''}"
                    data-action="toggle-default-dialect"
                    data-id="${escapeHtml(d.id)}"
                    data-default="${isDefault ? '1' : '0'}">
              ${tx(isDefault ? L.deactivateDefault : L.setDefault, lang)}
            </button>
            <button type="button"
                    class="dlc-btn"
                    data-action="toggle-mappings"
                    data-id="${escapeHtml(d.id)}"
                    aria-expanded="${isOpen ? 'true' : 'false'}">
              ${tx(isOpen ? L.hideMappings : L.showMappings, lang)}
            </button>
            <button type="button"
                    class="dlc-btn"
                    data-action="export-account-dialect"
                    data-id="${escapeHtml(d.id)}">
              ${tx(L.exportJson, lang)}
            </button>
            <button type="button"
                    class="dlc-btn dlc-btn--danger"
                    data-action="delete-account-dialect"
                    data-id="${escapeHtml(d.id)}">
              ${tx(L.deleteAccountDialect, lang)}
            </button>
          </div>
          ${renderMappingRows(lang, entry)}
        </div>
      `;
    })
    .join('');
  return head + `<div class="dlc-saved-grid">${cards}</div>`;
}

function renderCustom(lang, specs, active, now, isSignedIn) {
  const cards = specs
    .map((spec) => {
      const fields = spec.fields || [];
      const expired = isExpiredSpec(spec, now);
      const name = spec.name || pick(L.untitledOverlay, lang);
      // A spec with no field paths validates nothing. "custom · 0 fields"
      // over an empty description let that read as a card that had simply
      // not loaded yet.
      const descHtml = fields.length
        ? escapeHtml(fields.map((f) => f.path).join(' · '))
        : tx(L.noFields, lang);
      const life = spec.validUntil
        ? ' · ' +
          tx(expired ? L.expiredOn : L.validUntil, lang, { date: shortDate(spec.validUntil, lang) })
        : '';
      const card = renderCard(lang, {
        slug: spec.id,
        isActive: active === spec.id,
        isExpired: expired,
        title: name,
        descHtml,
        metaHtml:
          escapeHtml('custom · ') +
          countedHtml(pickCounted(L.fieldsMeta, lang, fields.length), fields.length) +
          life,
      });
      // The remove control sits UNDER the card rather than inside it: the
      // card is itself a <button>, and a button inside a button is not
      // markup a browser will honour. It is also the only way to get rid of
      // an overlay from the UI — storage.deleteTempDialect() had no caller
      // anywhere in public/ before this.
      const saveBtn = isSignedIn
        ? `<button type="button" class="dlc-cardsave" data-action="save-to-account"` +
          ` data-slug="${escapeHtml(spec.id)}">${tx(L.saveToAccount, lang)}</button>`
        : '';
      const remove =
        `<button type="button" class="dlc-cardx" data-action="delete-temp"` +
        ` data-slug="${escapeHtml(spec.id)}"` +
        ` aria-label="${tx(L.confirmRemove, lang, { name })}">${tx(L.removeOverlay, lang)}</button>`;
      return `<div class="dlc-cardwrap">${card}<div class="dlc-cardactions">${saveBtn}${remove}</div></div>`;
    })
    .join('');
  return renderBlockHead(lang, 'customHeading') + `<div class="dlc-grid">${cards}</div>`;
}

function renderDiscovered(lang, clusters) {
  const newCount = clusters.filter((c) => c.isNew).length;
  const head = renderBlockHead(lang, 'discoveredHeading', { badge: newCount || 0, note: true });
  if (!clusters.length) {
    return head + `<p class="dlc-empty">${tx(L.discoveredEmpty, lang)}</p>`;
  }
  const rows = clusters
    .map((c) => {
      const confidence = tx(L[confidenceKey(c)], lang);
      return `
      <div class="dlc-row">
        <div class="dlc-row__main">
          <div class="dlc-row__title">${tx(L.groupTitle, lang, { name: prettifyLeaf(c.anchorPath) })}</div>
          <div class="dlc-row__paths" title="${escapeHtml(c.fields.join(' · '))}">${escapeHtml(c.fields.join(' · '))}</div>
        </div>
        <div class="dlc-row__stat">
          <div class="dlc-row__stat-num">${c.payloads}</div>
          <div class="dlc-row__stat-label">${tx(L.payloadsLabel, lang)}</div>
        </div>
        <div class="dlc-row__stat dlc-row__stat--conf">
          <div class="dlc-row__stat-num">${confidence}</div>
          <div class="dlc-row__stat-label">${tx(L.confidenceLabel, lang)}</div>
        </div>
        <button type="button" class="dlc-ghost" data-action="build-overlay" data-sig="${escapeHtml(c.sig)}">
          ${tx(L.buildOverlay, lang)}
        </button>
      </div>
    `;
    })
    .join('');
  return head + `<div class="dlc-rows">${rows}</div>`;
}

// ── Toast helper ─────────────────────────────────────────────────

/**
 * Shows one toast and returns the element it created, so the caller can take
 * it back down again. The shell's toast() (ctx.toast) appends into
 * #toastContainer and returns nothing, so the element is identified by
 * comparing the container's last child before and after the call — the only
 * handle available without reaching into shell-owned code.
 */
function showToast(message, type, ctxToast) {
  const host = document.getElementById('toastContainer');
  if (ctxToast) {
    const before = host ? host.lastElementChild : null;
    ctxToast(message, type || 'success');
    const after = host ? host.lastElementChild : null;
    return after && after !== before ? after : null;
  }
  const el = document.createElement('div');
  el.textContent = message;
  el.className = 'dlc-toast';
  document.body.appendChild(el);
  setTimeout(() => {
    el.classList.add('is-out');
    setTimeout(() => el.remove(), 320);
  }, 2400);
  return el;
}

/**
 * Announcing the active dialect is a statement about the CURRENT state, not
 * an entry in a log — so this page keeps at most one of them on screen.
 *
 * Measured before this existed: twelve quick card clicks queued twelve
 * toasts, seventeen after a few more, stacking 912px down the right-hand
 * column and burying the third card behind toasts that contradicted each
 * other (audit/dialects-04-toast-stack.png). Two mechanisms fix that:
 * activations inside COALESCE_MS collapse into one announcement (rapid
 * switching says only where you landed), and a new announcement removes the
 * previous one if it is still standing.
 */
const TOAST_COALESCE_MS = 320;

function createAnnouncer(ctxToast) {
  let timer = null;
  let pending = null;
  let live = null;

  function flush() {
    timer = null;
    const next = pending;
    pending = null;
    if (!next) return;
    if (live && live.isConnected) live.remove();
    live = showToast(next.message, next.type, ctxToast);
  }

  return {
    say(message, type) {
      pending = { message, type: type || 'success' };
      clearTimeout(timer);
      timer = setTimeout(flush, TOAST_COALESCE_MS);
    },
    cancel() {
      clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}

// ── Module export ─────────────────────────────────────────────────

export default {
  id: 'dialects',
  css: '/modules/dialects/dialects.css',
  route: '/dialects',
  manifest: {
    title: L.title,
  },

  async mount(root, ctx) {
    const lang = ctx.lang || FALLBACK_LANG;
    root.innerHTML = renderShell(lang);

    const shippedRoot = root.querySelector('#dlc-shipped-root');
    const accountRoot = root.querySelector('#dlc-account-root');
    const customRoot = root.querySelector('#dlc-custom-root');
    const discoveredRoot = root.querySelector('#dlc-discovered-root');

    let counts = {};
    let countsFailed = false;
    let clusters = [];
    let customSpecs = [];
    let accountState = { status: 'signed-out', dialects: [] };
    const expandedMappings = new Map();

    async function refreshAccountDialects() {
      try {
        accountState = await fetchAccountDialects(ctx.signal);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        accountState = { status: 'error', dialects: [] };
      }
    }

    async function loadAll() {
      const [statsResult, clusterResult, customResult, accountResult] = await Promise.allSettled([
        fetchCatalogStats(ctx.signal),
        fetchClusters(),
        fetchCustomDialects(),
        fetchAccountDialects(ctx.signal),
      ]);
      if (statsResult.status === 'fulfilled') {
        counts = statsResult.value;
      } else if (statsResult.reason && statsResult.reason.name !== 'AbortError') {
        countsFailed = true;
      }
      clusters = clusterResult.status === 'fulfilled' ? clusterResult.value : [];
      customSpecs = customResult.status === 'fulfilled' ? customResult.value : [];
      if (accountResult.status === 'fulfilled') {
        accountState = accountResult.value;
      } else if (accountResult.reason && accountResult.reason.name === 'AbortError') {
        accountState = { status: 'signed-out', dialects: [] };
      } else {
        accountState = { status: 'error', dialects: [] };
      }
    }

    function paint() {
      const active = activeDialect();
      const now = Date.now();
      const isSignedIn = accountState.status === 'signed-in';
      if (shippedRoot) {
        shippedRoot.innerHTML = countsFailed
          ? renderShipped(lang, counts, active) + `<p class="dlc-error">${tx(L.error, lang)}</p>`
          : renderShipped(lang, counts, active);
      }
      if (accountRoot) {
        accountRoot.innerHTML = renderAccountDialects(lang, accountState, expandedMappings);
      }
      if (customRoot) {
        customRoot.hidden = customSpecs.length === 0;
        customRoot.innerHTML = customSpecs.length
          ? renderCustom(lang, customSpecs, active, now, isSignedIn)
          : '';
      }
      if (discoveredRoot) discoveredRoot.innerHTML = renderDiscovered(lang, clusters);
    }

    const announcer = createAnnouncer(ctx.toast);
    ctx.addCleanup(() => announcer.cancel());

    await loadAll();
    if (ctx.signal && ctx.signal.aborted) return;

    // `?dialect=` is honoured ONCE, here, as a request to change the stored
    // setting — see takeUrlDialect. A temp overlay that this browser has no
    // record of is dropped rather than activated: the runtime would find no
    // spec behind it, and the page would name an overlay nobody can see.
    const requested = takeUrlDialect();
    if (
      requested &&
      requested !== activeDialect() &&
      (!isTempDialect(requested) || customSpecs.some((s) => s && s.id === requested))
    ) {
      setActiveDialect(requested);
    }
    paint();

    // A dialect built in the Discovery modal becomes active immediately —
    // repaint so the new overlay shows up under "Your overlays" wearing
    // the ACTIVE eyebrow instead of the page lying until the next visit.
    window.addEventListener(
      'ortbtools:intel-dialect-changed',
      async () => {
        customSpecs = await fetchCustomDialects();
        paint();
      },
      { signal: ctx.signal },
    );

    window.addEventListener(
      'auth:changed',
      async () => {
        expandedMappings.clear();
        await refreshAccountDialects();
        if (ctx.signal && ctx.signal.aborted) return;
        paint();
      },
      { signal: ctx.signal },
    );

    root.addEventListener(
      'click',
      async (e) => {
        const btn = e.target.closest('[data-action]');
        if (!btn || !root.contains(btn)) return;
        const action = btn.dataset.action;

        if (action === 'activate') {
          e.preventDefault();
          const slug = btn.dataset.slug || '';
          if (activeDialect() === slug) return;
          setActiveDialect(slug);
          paint();
          const spec = customSpecs.find((s) => s && s.id === slug) || null;
          const label =
            (BUILTIN_DIALECTS.find((d) => d.slug === slug) || {}).title ||
            ((spec || {}).name ?? pick(L.untitledOverlay, lang));
          const name = typeof label === 'string' ? label : pick(label, lang);
          // An expired overlay is applied with a `temp.dialect_expired` note
          // on every analysis. Saying "✓ active" and nothing else is how the
          // reader ends up reading that note as a surprise.
          if (isExpiredSpec(spec, Date.now())) {
            announcer.say(
              fmt(pick(L.toastActivatedExpired, lang), {
                name,
                date: shortDate(spec.validUntil, lang),
              }),
              'error',
            );
          } else {
            announcer.say(fmt(pick(L.toastActivated, lang), { name }), 'success');
          }
          return;
        }

        if (action === 'delete-temp') {
          e.preventDefault();
          const slug = btn.dataset.slug || '';
          const spec = customSpecs.find((s) => s && s.id === slug);
          const storage = window.OrtbtoolsIntelStorage;
          if (!spec || !storage || typeof storage.deleteTempDialect !== 'function') return;
          const name = spec.name || pick(L.untitledOverlay, lang);
          if (!window.confirm(fmt(pick(L.confirmRemove, lang), { name }))) return;
          try {
            await storage.deleteTempDialect(slug);
          } catch (_err) {
            announcer.say(fmt(pick(L.toastRemoveFailed, lang), { name }), 'error');
            return;
          }
          if (ctx.signal && ctx.signal.aborted) return;
          // Deleting the overlay that was in effect must not leave the app
          // pointed at a spec nothing can resolve any more — fall back to the
          // dialect it was built on top of, or the baseline.
          if (activeDialect() === slug) {
            const parent = spec.parentDialect;
            setActiveDialect(KNOWN_DIALECTS.has(parent) ? parent : 'iab');
          }
          customSpecs = await fetchCustomDialects();
          if (ctx.signal && ctx.signal.aborted) return;
          paint();
          announcer.say(fmt(pick(L.toastRemoved, lang), { name }), 'success');
          return;
        }

        if (action === 'open-auth') {
          e.preventDefault();
          const mode = btn.dataset.mode || 'login';
          if (typeof window.openAuthModal === 'function') {
            window.openAuthModal(mode);
          } else if (typeof window.lazyOpenAuth === 'function') {
            window.lazyOpenAuth(mode);
          } else {
            const prefix = lang === 'en' ? '' : '/' + lang;
            const target = prefix + '/inspector?auth=' + encodeURIComponent(mode);
            if (window.OrtbtoolsShell && typeof window.OrtbtoolsShell.navigateTo === 'function') {
              window.OrtbtoolsShell.navigateTo(target);
            } else {
              window.location.assign(target);
            }
          }
          return;
        }

        if (action === 'toggle-default-dialect') {
          e.preventDefault();
          const id = btn.dataset.id || '';
          const nextDefault = btn.dataset.default !== '1';
          const d = (accountState.dialects || []).find((item) => String(item.id) === String(id));
          const name = (d && d.name) || id;
          btn.disabled = true;
          try {
            const r = await fetch('/api/dialects/' + encodeURIComponent(id), {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              signal: ctx.signal,
              body: JSON.stringify({ is_default: nextDefault }),
            });
            const data = await r.json().catch(() => null);
            if (!r.ok || !data || !data.success) throw new Error('patch_failed');
            await refreshAccountDialects();
            if (ctx.signal && ctx.signal.aborted) return;
            paint();
            announcer.say(
              fmt(pick(nextDefault ? L.toastDefaultOn : L.toastDefaultOff, lang), { name }),
              'success',
            );
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            btn.disabled = false;
            announcer.say(pick(L.toastActionFailed, lang), 'error');
          }
          return;
        }

        if (action === 'toggle-mappings') {
          e.preventDefault();
          const id = String(btn.dataset.id || '');
          const prev = expandedMappings.get(id);
          if (prev && prev.open) {
            expandedMappings.set(id, { ...prev, open: false });
            paint();
            return;
          }
          if (prev && !prev.error && Array.isArray(prev.mappings)) {
            expandedMappings.set(id, { ...prev, open: true });
            paint();
            return;
          }
          expandedMappings.set(id, { open: true, loading: true, error: false, mappings: [] });
          paint();
          try {
            const r = await fetch('/api/dialects/' + encodeURIComponent(id) + '/mappings', {
              credentials: 'same-origin',
              signal: ctx.signal,
            });
            const data = await r.json().catch(() => null);
            if (!r.ok || !data || !data.success) throw new Error('mappings_failed');
            expandedMappings.set(id, {
              open: true,
              loading: false,
              error: false,
              mappings: Array.isArray(data.mappings) ? data.mappings : [],
            });
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            expandedMappings.set(id, { open: true, loading: false, error: true, mappings: [] });
          }
          if (ctx.signal && ctx.signal.aborted) return;
          paint();
          return;
        }

        if (action === 'export-account-dialect') {
          e.preventDefault();
          const id = btn.dataset.id || '';
          const d = (accountState.dialects || []).find((item) => String(item.id) === String(id));
          btn.disabled = true;
          try {
            const r = await fetch('/api/dialects/' + encodeURIComponent(id) + '/export', {
              credentials: 'same-origin',
              signal: ctx.signal,
            });
            if (!r.ok) throw new Error('export_failed');
            const data = await r.json();
            downloadDialectJson((d && d.name) || 'dialect-' + id, data);
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            announcer.say(pick(L.toastActionFailed, lang), 'error');
          } finally {
            btn.disabled = false;
          }
          return;
        }

        if (action === 'delete-account-dialect') {
          e.preventDefault();
          const id = btn.dataset.id || '';
          const d = (accountState.dialects || []).find((item) => String(item.id) === String(id));
          const name = (d && d.name) || id;
          if (!window.confirm(fmt(pick(L.confirmDeleteAccount, lang), { name }))) return;
          btn.disabled = true;
          try {
            const r = await fetch('/api/dialects/' + encodeURIComponent(id), {
              method: 'DELETE',
              credentials: 'same-origin',
              signal: ctx.signal,
            });
            const data = await r.json().catch(() => null);
            if (!r.ok || !data || !data.success) throw new Error('delete_failed');
            expandedMappings.delete(String(id));
            await refreshAccountDialects();
            if (ctx.signal && ctx.signal.aborted) return;
            paint();
            announcer.say(fmt(pick(L.toastAccountDeleted, lang), { name }), 'success');
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            btn.disabled = false;
            announcer.say(pick(L.toastActionFailed, lang), 'error');
          }
          return;
        }

        if (action === 'save-to-account') {
          e.preventDefault();
          const slug = btn.dataset.slug || '';
          const spec = customSpecs.find((s) => s && s.id === slug);
          if (!spec) return;
          const name = spec.name || pick(L.untitledOverlay, lang);
          btn.disabled = true;
          btn.textContent = pick(L.savingToAccount, lang);
          try {
            const payload = buildImportPayloadFromTempSpec(spec, lang);
            const r = await fetch('/api/dialects/import', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              signal: ctx.signal,
              body: JSON.stringify(payload),
            });
            const data = await r.json().catch(() => null);
            if (!r.ok || !data || !data.success) throw new Error('import_failed');
            await refreshAccountDialects();
            if (ctx.signal && ctx.signal.aborted) return;
            paint();
            announcer.say(fmt(pick(L.toastSavedToAccount, lang), { name }), 'success');
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            btn.disabled = false;
            btn.textContent = pick(L.saveToAccount, lang);
            announcer.say(fmt(pick(L.toastSaveFailed, lang), { name }), 'error');
          }
          return;
        }

        if (action === 'build-overlay') {
          e.preventDefault();
          const builder = window.OrtbtoolsIntelBuilder;
          if (!builder || typeof builder.open !== 'function') return;
          await builder.open();
          // The modal lists the same clusters under the same signature;
          // clicking its "use" button for ours preselects the fields the
          // reader was actually looking at. Purely a convenience — the
          // modal is perfectly usable if the row is not among its top 5.
          try {
            const sig = btn.dataset.sig || '';
            const pickBtn = document.querySelector(
              '#ortbtoolsIntelBuilder [data-cluster-pick="' + CSS.escape(sig) + '"]',
            );
            if (pickBtn) pickBtn.click();
          } catch (_e) {
            /* preselection is best-effort */
          }
        }
      },
      { signal: ctx.signal },
    );
  },

  async unmount(_root) {
    /* registry sweeps DOM; section CSS persists (loaded once via mod.css) */
  },
};
