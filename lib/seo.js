'use strict';

/**
 * lib/seo.js — per-route SEO metadata + sitemap generation (pure, no I/O).
 *
 * server.js serves ONE static index.{en,uk,ru}.html for every SPA route, all
 * carrying the homepage's canonical/title/meta. Google therefore consolidated
 * every section + blog post into the homepage ("Alternate page with proper
 * canonical tag") and indexed nothing else.
 *
 * This module computes the correct per-route canonical / hreflang / title /
 * description / OG-Twitter tags, rewrites them into the served HTML, and
 * server-renders blog-post bodies into #app-root so crawlers get real content
 * without running JS (and without depending on the /api/v1/blog fetch that was
 * 499-ing during render).
 *
 * Pure by design: callers (server.js) pass in already-fetched post data so
 * this file has zero ClickHouse/fs coupling and is fully unit-testable.
 */

// Canonical PUBLIC domain — deliberately NOT process.env.PUBLIC_BASE_URL: that
// is set to the internal kyivtech proxy host (used for email/verify links),
// whereas SEO canonicals must point at the public brand domain (ortbtools.com,
// matching the hardcoded tags in index.{en,uk,ru}.html). Override only via the
// SEO-specific SEO_ORIGIN if the public domain ever changes.
const ORIGIN = (process.env.SEO_ORIGIN || 'https://ortbtools.com').replace(/\/+$/, '');
const LANGS = ['en', 'uk', 'ru'];
const OG_LOCALE = { en: 'en_US', uk: 'uk_UA', ru: 'ru_RU' };

// Per-section SEO copy. Titles ~50-60 chars, descriptions ~150. en is the
// source of truth; uk/ru are natural (not calqued) translations.
const SECTION_SEO = {
  '/inspector': {
    title: {
      en: 'OpenRTB Inspector — validate BidRequest/BidResponse | ortbtools',
      uk: 'OpenRTB-інспектор — валідація BidRequest/BidResponse | ortbtools',
      ru: 'OpenRTB-инспектор — валидация BidRequest/BidResponse | ortbtools',
    },
    description: {
      en: 'Paste an OpenRTB BidRequest/BidResponse and get human-readable validation, request↔response crosscheck, IAB decoding and creative preview. Analyzed on the server, never stored. Free, no signup.',
      uk: 'Встав OpenRTB BidRequest/BidResponse і отримай зрозумілу валідацію, crosscheck запиту↔відповіді, IAB-декодування й прев’ю креативу. Аналізується на сервері, не зберігається. Безкоштовно.',
      ru: 'Вставь OpenRTB BidRequest/BidResponse и получи понятную валидацию, crosscheck запроса↔ответа, IAB-декодирование и превью креатива. Анализируется на сервере, не сохраняется. Бесплатно.',
    },
  },
  '/live': {
    title: {
      en: 'Live oRTB Stream — synthetic bid feed | ortbtools',
      uk: 'Живий oRTB-стрім — синтетичний потік ставок | ortbtools',
      ru: 'Живой oRTB-стрим — синтетический поток ставок | ortbtools',
    },
    description: {
      en: 'A live feed of synthetic OpenRTB specimens — click any to inspect its format, version and findings. Filter by format, version and severity.',
      uk: 'Живий потік синтетичних OpenRTB-зразків — клікни будь-який, щоб переглянути формат, версію й знахідки. Фільтри за форматом, версією, серйозністю.',
      ru: 'Живой поток синтетических OpenRTB-образцов — кликни любой, чтобы изучить формат, версию и находки. Фильтры по формату, версии и серьёзности.',
    },
  },
  '/behavior': {
    title: {
      en: 'Behavior Scenarios — curated AdTech test cases | ortbtools',
      uk: 'Behavior-сценарії — підібрані AdTech тест-кейси | ortbtools',
      ru: 'Behavior-сценарии — подобранные AdTech тест-кейсы | ortbtools',
    },
    description: {
      en: 'Curated OpenRTB test scenarios — valid bids, privacy gaps, VAST issues, crosscheck violations and malicious creatives. Run any in the inspector.',
      uk: 'Підібрані OpenRTB-сценарії — валідні ставки, прогалини приватності, VAST-проблеми, crosscheck-порушення й шкідливі креативи. Запусти будь-який в інспекторі.',
      ru: 'Подобранные OpenRTB-сценарии — валидные ставки, пробелы приватности, VAST-проблемы, crosscheck-нарушения и вредоносные креативы. Запусти любой в инспекторе.',
    },
  },
  '/library': {
    title: {
      en: 'Sample Library — saved OpenRTB specimens | ortbtools',
      uk: 'Бібліотека зразків — збережені OpenRTB-приклади | ortbtools',
      ru: 'Библиотека образцов — сохранённые OpenRTB-примеры | ortbtools',
    },
    description: {
      en: 'A catalog of curated valid and invalid OpenRTB samples plus your own saves with browser-encrypted bid bodies. Copy, download and load into the inspector.',
      uk: 'Каталог валідних і невалідних OpenRTB-зразків плюс твої збереження з bid-тілами, зашифрованими у браузері. Копіюй, завантажуй і відкривай в інспекторі.',
      ru: 'Каталог валидных и невалидных OpenRTB-образцов плюс твои сохранения с bid-телами, зашифрованными в браузере. Копируй, скачивай и открывай в инспекторе.',
    },
  },
  '/dialects': {
    title: {
      en: 'Dialect Catalog — vendor OpenRTB overlays | ortbtools',
      uk: 'Каталог діалектів — вендорні OpenRTB-оверлеї | ortbtools',
      ru: 'Каталог диалектов — вендорные OpenRTB-оверлеи | ortbtools',
    },
    description: {
      en: 'Browse the built-in OpenRTB dialects (iab, ext-rtb, inpage-push) and build your own vendor-extension mappings layered on the IAB base.',
      uk: 'Переглянь вбудовані OpenRTB-діалекти (iab, ext-rtb, inpage-push) і створи власні мапінги vendor-розширень поверх IAB-бази.',
      ru: 'Просмотри встроенные OpenRTB-диалекты (iab, ext-rtb, inpage-push) и создай свои мэппинги vendor-расширений поверх IAB-базы.',
    },
  },
  // NOT a personal workspace. The summary endpoint aggregates
  // analytics.validation_logs platform-wide and that table carries no user_id
  // or session_id at all (lib/validation-log.js), so per-user figures are
  // structurally impossible today — an anonymous visitor and a signed-in one see
  // byte-identical numbers. The copy therefore promises what the page actually
  // shows: the last hour across everything the platform validated. Restore the
  // "your sessions" wording only together with a user_id column and a filtered
  // query, never before.
  '/insights': {
    title: {
      en: 'Insights — last hour of OpenRTB validations | ortbtools',
      uk: 'Insights — остання година OpenRTB-валідацій | ortbtools',
      ru: 'Insights — последний час OpenRTB-валидаций | ortbtools',
    },
    description: {
      en: 'What the last hour of payloads on ortbtools keeps getting wrong: platform-wide format mix, version mix and error/warning/info totals. Derived counts only — no bid bodies.',
      uk: 'Що остання година payload’ів на ortbtools робить не так: загальний по платформі розподіл форматів і версій та підсумки помилок/попереджень/інфо. Лише похідні лічильники — без тіл ставок.',
      ru: 'Что последний час payload’ов на ortbtools делает не так: общий по платформе микс форматов и версий и итоги ошибок/предупреждений/инфо. Только производные счётчики — без тел ставок.',
    },
  },
  '/monitor': {
    title: {
      en: 'Replay Monitor — scheduled OpenRTB drift alerts | ortbtools',
      uk: 'Монітор реплею — розклад перевірок і сповіщення про дрейф | ortbtools',
      ru: 'Монитор реплея — расписание проверок и уведомления о дрейфе | ortbtools',
    },
    description: {
      en: 'Schedule recurring batch replays over curated or saved OpenRTB samples, pin a baseline snapshot and detect validation regressions and finding drift. Derived counts only — no bid bodies.',
      uk: 'Плануй періодичні пакетні реплеї за каталогом чи власними OpenRTB-зразками, фіксуй базовий знімок і виявляй регресії валідації та дрейф знахідок. Лише похідні лічильники — без тіл ставок.',
      ru: 'Планируй периодические пакетные реплеи по каталогу или своим OpenRTB-образцам, фиксируй базовый снимок и выявляй регрессии валидации и дрейф находок. Только производные счётчики — без тел ставок.',
    },
  },
  '/blog': {
    title: {
      en: 'Blog — OpenRTB internals & AdTech news | ortbtools',
      uk: 'Блог — внутрішня кухня OpenRTB та AdTech-новини | ortbtools',
      ru: 'Блог — внутренняя кухня OpenRTB и AdTech-новости | ortbtools',
    },
    description: {
      en: 'OpenRTB internals, programmatic-advertising news and integration guides — technical deep-dives for AdTech engineers.',
      uk: 'Внутрішня кухня OpenRTB, новини programmatic-реклами та гайди з інтеграції — технічні розбори для AdTech-інженерів.',
      ru: 'Внутренняя кухня OpenRTB, новости programmatic-рекламы и гайды по интеграции — технические разборы для AdTech-инженеров.',
    },
  },
  '/docs': {
    title: {
      en: 'Docs — OpenRTB spec coverage & finding reference | ortbtools',
      uk: 'Документація — покриття oRTB-специфікації та довідник знахідок | ortbtools',
      ru: 'Документация — покрытие oRTB-спецификации и справочник находок | ortbtools',
    },
    description: {
      en: 'Reference for the validator: OpenRTB 2.5/2.6/3.0 spec coverage, every finding ID with severity and spec link, plus the integration guide.',
      uk: 'Довідник валідатора: покриття oRTB 2.5/2.6/3.0, кожен finding-ID із серйозністю й посиланням на спеку, плюс гайд з інтеграції.',
      ru: 'Справочник валидатора: покрытие oRTB 2.5/2.6/3.0, каждый finding-ID с серьёзностью и ссылкой на спеку, плюс гайд по интеграции.',
    },
  },
  // /docs/findings is a routable sub-page (locale-routes SPA_SUBROUTES) holding
  // the whole finding catalog. Without its own key it fell through to the shell
  // default and shipped the INSPECTOR's title plus canonical
  // https://ortbtools.com/inspector — i.e. it told Google the page does not
  // exist separately from the inspector — and, since renderSitemap iterates
  // these keys, it was missing from the sitemap too. Both are fixed by the entry.
  '/docs/findings': {
    title: {
      en: 'Finding Catalog — every OpenRTB validator check | ortbtools',
      uk: 'Каталог знахідок — усі перевірки OpenRTB-валідатора | ortbtools',
      ru: 'Каталог находок — все проверки OpenRTB-валидатора | ortbtools',
    },
    description: {
      en: 'Every finding the validator can emit: stable ID, severity, the object and field it fires on, and the OpenRTB spec section behind it. Searchable reference.',
      uk: 'Кожна знахідка, яку може видати валідатор: стабільний ID, серйозність, обʼєкт і поле, на якому вона спрацьовує, та розділ специфікації OpenRTB. Довідник із пошуком.',
      ru: 'Каждая находка, которую может выдать валидатор: стабильный ID, серьёзность, объект и поле срабатывания и раздел спецификации OpenRTB. Справочник с поиском.',
    },
  },

  // ── programmatic-SEO landings (Track B) ──────────────────────────────────
  // Content + SSR body live in lib/landings.js. Listed here so the dynamic
  // sitemap (renderSitemap iterates these keys) and per-route canonical/
  // hreflang/title (sectionSeo + applySeoToHtml) cover them with no extra
  // wiring. Keep '/inspector' first — it is the site home (Track A).
  '/openrtb/2-6': {
    title: {
      en: 'OpenRTB 2.6 Validator — BidRequest/BidResponse | ortbtools',
      uk: 'Валідатор OpenRTB 2.6 — BidRequest/BidResponse | ortbtools',
      ru: 'Валидатор OpenRTB 2.6 — BidRequest/BidResponse | ortbtools',
    },
    description: {
      en: 'Validate OpenRTB 2.6 BidRequest/BidResponse online. What 2.6 adds over 2.5 — ad pods, SupplyChain, CTV — and the fields that trip validators. Free, no signup.',
      uk: 'Валідуй OpenRTB 2.6 BidRequest/BidResponse онлайн. Що 2.6 додає до 2.5 — ad pods, SupplyChain, CTV — і які поля валять валідацію. Безкоштовно, без реєстрації.',
      ru: 'Валидируй OpenRTB 2.6 BidRequest/BidResponse онлайн. Что 2.6 добавляет к 2.5 — ad pods, SupplyChain, CTV — и какие поля валят валидацию. Бесплатно, без регистрации.',
    },
  },
  '/openrtb/2-5': {
    title: {
      en: 'OpenRTB 2.5 Validator — BidRequest/BidResponse | ortbtools',
      uk: 'Валідатор OpenRTB 2.5 — BidRequest/BidResponse | ortbtools',
      ru: 'Валидатор OpenRTB 2.5 — BidRequest/BidResponse | ortbtools',
    },
    description: {
      en: 'Validate OpenRTB 2.5 BidRequest/BidResponse online — the de-facto RTB baseline. The objects that matter and the fields that trip validators. Free, no signup.',
      uk: 'Валідуй OpenRTB 2.5 BidRequest/BidResponse онлайн — фактичний базовий стандарт RTB. Об’єкти, що мають значення, і поля, які валять валідацію. Безкоштовно, без реєстрації.',
      ru: 'Валидируй OpenRTB 2.5 BidRequest/BidResponse онлайн — фактический базовый стандарт RTB. Объекты, которые важны, и поля, которые валят валидацию. Бесплатно, без регистрации.',
    },
  },
  '/openrtb/3-0': {
    title: {
      en: 'OpenRTB 3.0 Validator — layered AdCOM model | ortbtools',
      uk: 'Валідатор OpenRTB 3.0 — шарова модель AdCOM | ortbtools',
      ru: 'Валидатор OpenRTB 3.0 — слоистая модель AdCOM | ortbtools',
    },
    description: {
      en: 'Validate OpenRTB 3.0 online — the layered transport envelope + AdCOM model. What changed from 2.x and where 3.0 payloads break. Free, no signup.',
      uk: 'Валідуй OpenRTB 3.0 онлайн — шаровий транспортний конверт + модель AdCOM. Що змінилось із 2.x і де ламаються 3.0-payload-и. Безкоштовно, без реєстрації.',
      ru: 'Валидируй OpenRTB 3.0 онлайн — слоистый транспортный конверт + модель AdCOM. Что изменилось с 2.x и где ломаются 3.0-payload-ы. Бесплатно, без регистрации.',
    },
  },
  '/vast': {
    title: {
      en: 'VAST Validator — video ad XML (InLine/Wrapper) | ortbtools',
      uk: 'Валідатор VAST — XML відеореклами (InLine/Wrapper) | ortbtools',
      ru: 'Валидатор VAST — XML видеорекламы (InLine/Wrapper) | ortbtools',
    },
    description: {
      en: 'Validate VAST video creatives online. InLine vs Wrapper, where wrapper chains break, and common errors crosschecked against the bid. Free, no signup.',
      uk: 'Валідуй VAST-відеокреативи онлайн. InLine проти Wrapper, де ламаються wrapper-ланцюги, і часті помилки, звірені зі ставкою. Безкоштовно, без реєстрації.',
      ru: 'Валидируй VAST-видеокреативы онлайн. InLine против Wrapper, где ломаются wrapper-цепочки, и частые ошибки, сверенные со ставкой. Бесплатно, без регистрации.',
    },
  },
  '/native': {
    title: {
      en: 'OpenRTB Native Validator — asset crosscheck | ortbtools',
      uk: 'Валідатор OpenRTB Native — crosscheck ассетів | ortbtools',
      ru: 'Валидатор OpenRTB Native — crosscheck ассетов | ortbtools',
    },
    description: {
      en: 'Validate OpenRTB Native requests online. Decode the stringified native markup and crosscheck assets request↔response. Free, no signup.',
      uk: 'Валідуй OpenRTB Native-запити онлайн. Декодуй рядкову native-розмітку і звір ассети запит↔відповідь. Безкоштовно, без реєстрації.',
      ru: 'Валидируй OpenRTB Native-запросы онлайн. Декодируй строковую native-разметку и сверь ассеты запрос↔ответ. Бесплатно, без регистрации.',
    },
  },
  '/iab-categories': {
    title: {
      en: 'IAB Content Taxonomy — category code reference | ortbtools',
      uk: 'Контент-таксономія IAB — довідник кодів категорій | ortbtools',
      ru: 'Контент-таксономия IAB — справочник кодов категорий | ortbtools',
    },
    description: {
      en: 'IAB Content Taxonomy tier-1 category codes (IAB1–IAB26) that appear in cat/bcat/pcat. A filterable reference, decoded inline in the validator. Free.',
      uk: 'Коди категорій першого рівня контент-таксономії IAB (IAB1–IAB26), що з’являються в cat/bcat/pcat. Фільтрований довідник, розшифровується inline у валідаторі. Безкоштовно.',
      ru: 'Коды категорий первого уровня контент-таксономии IAB (IAB1–IAB26), появляющиеся в cat/bcat/pcat. Фильтруемый справочник, расшифровывается inline в валидаторе. Бесплатно.',
    },
  },
};

// ── escaping ─────────────────────────────────────────────────────────────
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

// ── path helpers ───────────────────────────────────────────────────────────
function localizedPath(sectionPath, lang) {
  // sectionPath like '/blog' (en canonical, no prefix). '/' is home.
  if (sectionPath === '/') return lang === 'en' ? '/' : `/${lang}/`;
  return lang === 'en' ? sectionPath : `/${lang}${sectionPath}`;
}

/**
 * Drop trailing slashes. A loop, not `/\/+$/`: that regex rescans the whole run
 * of slashes from every starting slash when the string does not end in one, so
 * a long run of slashes followed by one other character is quadratic.
 *
 * @param {string} s
 * @returns {string}
 */
function stripTrailingSlashes(s) {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 0x2f) end -= 1;
  return end === s.length ? s : s.slice(0, end);
}

/**
 * Parse a requested path into its routing dimensions.
 * @param {string} reqPath
 * @returns {{uiLang:string, isPost:boolean, postLang?:string, slug?:string, sectionPath:string}}
 */
function parseRoute(reqPath) {
  let p = stripTrailingSlashes((reqPath || '/').split('?')[0]) || '/';
  let uiLang = 'en';
  const loc = p.match(/^\/(uk|ru)(\/.*)?$/);
  if (loc) {
    uiLang = loc[1];
    p = loc[2] || '/';
  }
  const post = p.match(/^\/blog\/(en|uk|ru)\/([a-z0-9][a-z0-9-]{0,120})$/i);
  if (post) {
    return {
      uiLang,
      isPost: true,
      postLang: post[1].toLowerCase(),
      slug: post[2],
      sectionPath: '/blog',
    };
  }
  return { uiLang, isPost: false, sectionPath: p };
}

// Sections that stay routable (sectionSeo keeps a per-route canonical so they
// never fall back to the homepage canonical) but must NOT be indexed: the thin
// blog hub (/blog), the personal analytics workspace (/insights) and the
// synthetic stream (/live). Their SECTION_SEO keys are deliberately retained.
const NOINDEX_SECTIONS = new Set(['/blog', '/insights', '/live', '/monitor']);

// Indexable pages served by their OWN static shell (NOT via SECTION_SEO /
// applySeoToHtml): the /about docs page already ships its own self-canonical +
// index,follow, so here we only ensure it appears in the dynamic sitemap.
const EXTRA_SITEMAP_PATHS = ['/about'];

function alternatesFor(sectionPath) {
  const alts = LANGS.map((l) => ({ hreflang: l, href: ORIGIN + localizedPath(sectionPath, l) }));
  alts.push({ hreflang: 'x-default', href: ORIGIN + (sectionPath === '/' ? '/' : sectionPath) });
  return alts;
}

/**
 * SEO for a known section route, or null if the path isn't a SEO'd section
 * (caller then leaves the static homepage tags untouched).
 */
function sectionSeo(sectionPath, uiLang) {
  const cfg = SECTION_SEO[sectionPath];
  if (!cfg) return null;
  const lang = LANGS.includes(uiLang) ? uiLang : 'en';
  const canonical = ORIGIN + localizedPath(sectionPath, lang);
  return {
    title: cfg.title[lang] || cfg.title.en,
    description: cfg.description[lang] || cfg.description.en,
    canonical,
    lang,
    ogUrl: canonical,
    ogType: 'website',
    ogLocale: OG_LOCALE[lang],
    robots: NOINDEX_SECTIONS.has(sectionPath) ? 'noindex,follow' : 'index,follow',
    alternates: alternatesFor(sectionPath),
  };
}

/**
 * SEO for a blog post. `post` may be null (CH unavailable) — we still return a
 * per-post canonical so the page isn't consolidated into the homepage.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.indexable=false] caller's indexability decision
 *   (blog-service.isIndexable). Default-deny.
 * @param {string[]} [opts.existingLangs=[]] locales that actually exist for the
 *   slug (blog-service.langsForSlug) — used for existing-only hreflang.
 *
 * A NON-indexable post (the default, incl. every firehose/DB post and any
 * CH-unavailable shell) emits robots=noindex,follow and NO hreflang cluster — it
 * must never advertise an indexable alternate cluster. An indexable post emits
 * hreflang only for the locales that truly exist.
 */
function postSeo(slug, postLang, post, opts = {}) {
  const lang = LANGS.includes(postLang) ? postLang : 'en';
  const indexable = opts.indexable === true;
  const canonical = `${ORIGIN}/blog/${lang}/${slug}`;
  const title = post && post.title ? `${post.title} — ortbtools blog` : 'Blog — ortbtools';
  const description = (post && (post.summary || post.title)) || '';
  let alternates = [];
  if (indexable) {
    const langs = (opts.existingLangs || []).filter((l) => LANGS.includes(l));
    alternates = langs.map((l) => ({ hreflang: l, href: `${ORIGIN}/blog/${l}/${slug}` }));
    if (langs.includes('en')) {
      alternates.push({ hreflang: 'x-default', href: `${ORIGIN}/blog/en/${slug}` });
    }
  }
  return {
    title,
    description,
    canonical,
    lang,
    ogUrl: canonical,
    ogType: 'article',
    ogLocale: OG_LOCALE[lang],
    robots: indexable ? 'index,follow' : 'noindex,follow',
    alternates,
  };
}

// ── HTML rewriting ──────────────────────────────────────────────────────────
function applySeoToHtml(html, seo) {
  if (!seo) return html;
  const a = escapeHtml;
  // canonical
  html = html.replace(
    /<link\s+rel="canonical"[\s\S]*?\/>/i,
    () => `<link rel="canonical" href="${a(seo.canonical)}" />`,
  );
  // drop existing hreflang alternates, then inject the new set right after canonical
  html = html.replace(/\n?\s*<link\s+rel="alternate"\s+hreflang="[^"]*"[\s\S]*?\/>/gi, '');
  const altLinks = (seo.alternates || [])
    .map(
      (alt) => `    <link rel="alternate" hreflang="${a(alt.hreflang)}" href="${a(alt.href)}" />`,
    )
    .join('\n');
  html = html.replace(
    /<link\s+rel="canonical"[\s\S]*?\/>/i,
    (canonical) => `${canonical}\n${altLinks}`,
  );
  // title + descriptions
  html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${a(seo.title)}</title>`);
  html = html.replace(
    /<meta\s+name="description"[\s\S]*?\/>/i,
    () => `<meta name="description" content="${a(seo.description)}" />`,
  );
  // robots — REPLACE the existing tag (every served shell ships a robots meta),
  // never append, so the output always carries EXACTLY ONE robots meta. Matched
  // by the name attribute only, so it overrides regardless of the shell default.
  if (seo.robots) {
    html = html.replace(
      /<meta\s+name="robots"[^>]*\/?>/i,
      () => `<meta name="robots" content="${a(seo.robots)}" />`,
    );
  }
  // Open Graph
  html = html.replace(
    /<meta\s+property="og:url"[\s\S]*?\/>/i,
    () => `<meta property="og:url" content="${a(seo.ogUrl)}" />`,
  );
  html = html.replace(
    /<meta\s+property="og:title"[\s\S]*?\/>/i,
    () => `<meta property="og:title" content="${a(seo.title)}" />`,
  );
  html = html.replace(
    /<meta\s+property="og:description"[\s\S]*?\/>/i,
    () => `<meta property="og:description" content="${a(seo.description)}" />`,
  );
  if (seo.ogType) {
    html = html.replace(
      /<meta\s+property="og:type"[\s\S]*?\/>/i,
      () => `<meta property="og:type" content="${a(seo.ogType)}" />`,
    );
  }
  if (seo.ogLocale) {
    html = html.replace(
      /<meta\s+property="og:locale"\s+content="[^"]*"\s*\/>/i,
      () => `<meta property="og:locale" content="${a(seo.ogLocale)}" />`,
    );
  }
  // Twitter
  html = html.replace(
    /<meta\s+name="twitter:title"[\s\S]*?\/>/i,
    () => `<meta name="twitter:title" content="${a(seo.title)}" />`,
  );
  html = html.replace(
    /<meta\s+name="twitter:description"[\s\S]*?\/>/i,
    () => `<meta name="twitter:description" content="${a(seo.description)}" />`,
  );
  html = applyJsonLd(html, seo);
  return html;
}

// ── JSON-LD ────────────────────────────────────────────────────────────────
// The shells ship ONE static ld+json block describing the inspector: @type
// WebApplication, url https://ortbtools.com/inspector, English name and
// description. Every rewritten route kept shipping that block verbatim, so 18
// landings + every section declared a canonical of their own while their
// structured data claimed to be a different page — and uk/ru pages announced
// themselves in English. Since applySeoToHtml already knows the real identity of
// the page, it now carries it into the structured data too.
//
// Deliberately conservative: the existing object is PARSED and only the identity
// fields are overridden. Anything unparseable is left exactly as it was — bad
// structured data is worse than stale structured data.
const JSON_LD_RE = /(<script[^>]*type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script>)/i;

// A JSON string embedded in HTML must not be able to close the script element.
function jsonForScriptTag(value) {
  return JSON.stringify(value, null, 2).replace(/</g, '\\u003c');
}

function applyJsonLd(html, seo) {
  const m = html.match(JSON_LD_RE);
  if (!m) return html;
  let data;
  try {
    data = JSON.parse(m[2]);
  } catch {
    return html;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return html;
  // Annotated because the article branch below builds a literal and then adds
  // optional keys to it; without this TS pins `next` to the literal's exact
  // shape and rejects `description` / `inLanguage` as unknown properties.
  /** @type {Record<string, any>} */
  let next;
  if (seo.ogType === 'article') {
    // A blog post is not a WebApplication with a different name — describing it
    // as one was the other half of the same lie. Build the article node fresh
    // and keep only the publisher identity from the shell's block.
    next = {
      '@context': data['@context'] || 'https://schema.org',
      '@type': 'BlogPosting',
      headline: seo.title,
      name: seo.title,
      url: seo.canonical,
      isAccessibleForFree: true,
      publisher: data.creator || { '@type': 'Organization', name: 'ortbtools.com', url: ORIGIN },
    };
    if (seo.description) next.description = seo.description;
    if (seo.lang) next.inLanguage = seo.lang;
  } else {
    next = { ...data };
    next.url = seo.canonical;
    next.name = seo.title;
    if (seo.description) next.description = seo.description;
    if (seo.lang) next.inLanguage = seo.lang;
    // `creator.url` stays as-is: it identifies the organisation, not this page.
  }
  return html.replace(JSON_LD_RE, (_all, open, _body, close) => {
    return open + '\n' + jsonForScriptTag(next) + '\n' + close;
  });
}

// Minimal, SAFE Markdown → HTML. Escapes first (so any HTML/`<script>` in the
// post body is inert), then applies a few inline/block rules on the escaped text.
//
// Lists and code spans are handled here because every editorial post uses them
// and the crawler/no-JS rendering used to flatten a bulleted block into one
// paragraph of literal "- " dashes joined by <br />, with backticks printed as
// backticks. The client renderer shows real <ul>/<code>, so the SSR copy was
// visibly the poorer twin of the same post.
function renderBodyHtml(src) {
  const s = escapeHtml(String(src || '')).trim();
  if (!s) return '';
  return s
    .split(/\n{2,}/)
    .map((block) => {
      const b = block.trim();
      if (!b) return '';
      const h = b.match(/^(#{1,3})\s+(.*)$/);
      if (h) {
        const lvl = Math.min(h[1].length + 1, 4); // # → h2, ## → h3, ### → h4
        return `<h${lvl}>${inlineMd(h[2])}</h${lvl}>`;
      }
      const list = renderListBlock(b);
      if (list) return list;
      return `<p>${inlineMd(b).replace(/\n/g, '<br />')}</p>`;
    })
    .filter(Boolean)
    .join('\n');
}

// A block whose every line starts with a bullet / ordinal marker becomes a real
// list. Mixed blocks fall through to the paragraph path unchanged.
const UL_ITEM_RE = /^[-*+]\s+(.*)$/;
const OL_ITEM_RE = /^\d{1,3}[.)]\s+(.*)$/;
function renderListBlock(block) {
  const lines = block.split('\n').map((l) => l.trim());
  if (lines.length === 0) return '';
  const ordered = lines.every((l) => OL_ITEM_RE.test(l));
  const unordered = !ordered && lines.every((l) => UL_ITEM_RE.test(l));
  if (!ordered && !unordered) return '';
  const re = ordered ? OL_ITEM_RE : UL_ITEM_RE;
  const items = lines.map((l) => `<li>${inlineMd(l.match(re)[1].trim())}</li>`).join('');
  return ordered ? `<ol>${items}</ol>` : `<ul>${items}</ul>`;
}

function inlineMd(s) {
  // operates on already-escaped text → safe
  return s
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" rel="nofollow noopener">$1</a>',
    );
}

// ── SSR blog chrome, in the reader's language ───────────────────────────────
// Mirrors modules/blog/index.js (CATEGORY_LABELS / L.backToList / L.notFound).
// The client rendering has always been localized; the server one was not, so on
// /uk/blog/uk/<slug> the crawler and every no-JS reader got an English "← Blog"
// pointing at /blog — a link that drops a Ukrainian reader out of the Ukrainian
// shell — above a raw category key like "guide".
const BLOG_CATEGORY_LABELS = {
  news: { en: 'News', uk: 'Новини', ru: 'Новости' },
  analysis: { en: 'Deep-dives', uk: 'Розбори', ru: 'Разборы' },
  guide: { en: 'Guides', uk: 'Гайди', ru: 'Гайды' },
};
const BLOG_BACK_LABEL = {
  en: '← Back to blog',
  uk: '← До блогу',
  ru: '← К блогу',
};
const BLOG_NOT_FOUND_LABEL = {
  en: 'Post not found.',
  uk: 'Пост не знайдено.',
  ru: 'Пост не найден.',
};

function uiLangOf(lang) {
  return LANGS.includes(lang) ? lang : 'en';
}

function categoryLabel(category, lang) {
  const map = BLOG_CATEGORY_LABELS[category];
  if (!map) return category || '';
  return map[lang] || map.en;
}

/** The locale's blog index — /blog, /uk/blog, /ru/blog. */
function blogIndexPath(lang) {
  return localizedPath('/blog', uiLangOf(lang));
}

// Only http(s) survives. `post.url` reaches us from external RSS through the
// news crawler, so it is attacker-controlled text — and escaping is the wrong
// tool for it: escapeHtml keeps the value INSIDE the attribute (no quote break,
// no tag injection) but says nothing about the scheme, so `javascript:…` came
// out as a live href. The client half has filtered this since it was written
// (public/modules/blog/index.js safeHref); the server half — which is what a
// crawler and a no-JS reader get, and what stays on screen until the blog
// module replaces #app-root — had not caught up. Empty → caller omits the link.
function safeHref(url) {
  const u = String(url == null ? '' : url).trim();
  return /^https?:\/\//i.test(u) ? u : '';
}

function renderBackLink(lang) {
  const l = uiLangOf(lang);
  return `<a class="blog-back" href="${escapeHtml(blogIndexPath(l))}">${escapeHtml(BLOG_BACK_LABEL[l])}</a>`;
}

// Collapse whitespace so "summary repeated as the body's opening paragraph"
// is recognised regardless of wrapping.
function normalizeForCompare(s) {
  return String(s == null ? '' : s)
    .replace(/\s+/g, ' ')
    .trim();
}

// Server-render a blog post into the #app-root shell (escaped). The client
// blog module overwrites this on the JS path — it exists purely so crawlers
// (and no-JS) get the article content + first paint.
//
// @param {object} post
// @param {string} [uiLang='en'] the SHELL locale (/uk/blog/... → 'uk'), not the
//   post's own language: the chrome around the article belongs to the page the
//   reader is on, while the article text stays in whatever language it was
//   written in.
function renderPostArticle(post, uiLang) {
  const lang = uiLangOf(uiLang);
  const title = escapeHtml(post.title || '');
  const cat = escapeHtml(categoryLabel(post.category || '', lang));
  const rawBody = post.body || post.summary || '';
  const body = renderBodyHtml(rawBody);
  // Most editorial posts open with their own summary, and the frontmatter-less
  // ones get `summary = firstLine(body)` from blog-service — so printing both
  // showed the same paragraph twice, on top of each other. Print the standalone
  // summary only when the body does not already start with it.
  const summaryText = normalizeForCompare(post.summary);
  const bodyOpening = normalizeForCompare(String(rawBody).split(/\n{2,}/)[0]);
  const summary =
    summaryText && summaryText !== bodyOpening && !bodyOpening.startsWith(summaryText)
      ? escapeHtml(post.summary)
      : '';
  const srcHref = safeHref(post.url);
  const src = srcHref
    ? `<a class="blog-post__source" href="${escapeHtml(srcHref)}" rel="nofollow noopener">original ↗</a>`
    : '';
  return (
    `<section class="blog-section"><article class="blog-post">` +
    renderBackLink(lang) +
    (cat ? `<div class="blog-post__cat">${cat}</div>` : '') +
    `<h1>${title}</h1>` +
    (summary ? `<p class="blog-post__summary">${summary}</p>` : '') +
    `<div class="blog-post__body">${body}</div>${src}</article></section>`
  );
}

/** The no-JS / pre-hydration twin of the client's 404 screen. */
function renderPostNotFound(uiLang) {
  const lang = uiLangOf(uiLang);
  return (
    `<section class="blog-section blog-post-section">` +
    renderBackLink(lang) +
    `<p class="blog-empty">${escapeHtml(BLOG_NOT_FOUND_LABEL[lang])}</p>` +
    `</section>`
  );
}

function injectAppRoot(html, markup) {
  html = html.replace(
    /<main id="app-root">[\s\S]*?<\/main>/i,
    () => `<main id="app-root">${markup}</main>`,
  );
  if (!/\/modules\/blog\/blog\.css/.test(html)) {
    html = html.replace(
      /<\/head>/i,
      () => `    <link rel="stylesheet" href="/modules/blog/blog.css" />\n  </head>`,
    );
  }
  return html;
}

function injectPostSsr(html, post, uiLang) {
  if (!post) return html;
  return injectAppRoot(html, renderPostArticle(post, uiLang));
}

/**
 * Render the localized "post not found" screen into the shell. The caller still
 * answers 404 — this only replaces the bare `Not Found` body a visitor used to
 * get when they opened a dead post link directly.
 */
function injectPostNotFoundSsr(html, uiLang) {
  return injectAppRoot(html, renderPostNotFound(uiLang));
}

// ── sitemap ──────────────────────────────────────────────────────────────
/**
 * Build sitemap.xml. ONE flat <loc> per indexable locale URL — NO xhtml:link
 * and NO xhtml namespace. hreflang lives ONLY in each page's HTML <head> (single
 * source of reciprocity); Google treats sitemap-xhtml and HTML hreflang as
 * equivalent, so emitting both is redundant maintenance, not a ranking gain.
 *
 * Members: every indexable SECTION_SEO section ×3 locales (noindex sections are
 * skipped — they keep a per-route canonical via sectionSeo but are not
 * advertised) + EXTRA_SITEMAP_PATHS (/about) ×3 + approved indexable blog posts.
 * '/' is excluded (it 302-redirects to /inspector). `indexablePostRefs` comes
 * from blog-service.listIndexablePostRefs() (approved markdown only; pure here).
 */
function renderSitemap(indexablePostRefs) {
  const locs = [];
  for (const sectionPath of Object.keys(SECTION_SEO)) {
    if (NOINDEX_SECTIONS.has(sectionPath)) continue;
    for (const l of LANGS) locs.push(ORIGIN + localizedPath(sectionPath, l));
  }
  for (const p of EXTRA_SITEMAP_PATHS) {
    for (const l of LANGS) locs.push(ORIGIN + localizedPath(p, l));
  }
  for (const ref of indexablePostRefs || []) {
    if (ref && ref.slug && LANGS.includes(ref.lang)) {
      locs.push(`${ORIGIN}/blog/${ref.lang}/${ref.slug}`);
    }
  }
  const body = locs.map((loc) => `  <url>\n    <loc>${escapeHtml(loc)}</loc>\n  </url>`).join('\n');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    body +
    '\n</urlset>\n'
  );
}

module.exports = {
  ORIGIN,
  SECTION_SEO,
  parseRoute,
  sectionSeo,
  postSeo,
  applySeoToHtml,
  injectPostSsr,
  injectPostNotFoundSsr,
  renderPostArticle,
  renderPostNotFound,
  renderBodyHtml,
  renderSitemap,
  escapeHtml,
  safeHref,
  localizedPath,
};
