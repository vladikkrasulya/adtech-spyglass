'use strict';

/**
 * consent-inspector.js — Unified Privacy & Consent Inspector.
 *
 * Inspects OpenRTB 2.x and 3.0 BidRequest payloads across regulations (GDPR,
 * COPPA, LMT, DNT), consent frameworks (TCF v2.x via tcstring-sanity, IAB US
 * Privacy, IAB GPP), and wire-level identifier/geolocation exposure, then runs
 * deterministic cross-layer conflict checks.
 */

const { checkTcString } = require('./tcstring-sanity');

/** @typedef {'en' | 'uk' | 'ru'} ConsentLocale */
/** @typedef {'error' | 'warning' | 'info'} ConflictSeverity */

/**
 * @typedef {object} ConsentRegulations
 * @property {0 | 1 | null} gdpr
 * @property {string | null} gdprPath
 * @property {0 | 1 | null} coppa
 * @property {0 | 1 | null} lmt
 * @property {0 | 1 | null} dnt
 */

/**
 * @typedef {object} TcfPurposeEntry
 * @property {number} id
 * @property {string} name
 * @property {boolean} consent
 * @property {boolean} legitimateInterest
 */

/**
 * @typedef {object} TcfSpecialFeatureEntry
 * @property {1 | 2} id
 * @property {string} name
 * @property {boolean} optedIn
 */

/**
 * @typedef {object} TcfInspection
 * @property {string} path
 * @property {number} rawLength
 * @property {boolean} valid
 * @property {Array<object>} sanityFindings
 * @property {number | null} version
 * @property {number | null} cmpId
 * @property {number | null} cmpVersion
 * @property {number | null} tcfPolicyVersion
 * @property {string | null} consentLanguage
 * @property {string | null} publisherCC
 * @property {boolean} isServiceSpecific
 * @property {boolean} purposeOneTreatment
 * @property {boolean} useNonStandardTexts
 * @property {TcfPurposeEntry[]} purposes
 * @property {TcfSpecialFeatureEntry[]} specialFeatures
 * @property {number} vendorConsentCount
 * @property {number[]} vendorConsentSample
 * @property {number} vendorLiCount
 * @property {number} publisherRestrictionCount
 */

/**
 * @typedef {object} UsPrivacyInspection
 * @property {string} raw
 * @property {string} path
 * @property {boolean} valid
 * @property {number | null} version
 * @property {'Y' | 'N' | '-' | null} explicitNotice
 * @property {string} explicitNoticeLabel
 * @property {'Y' | 'N' | '-' | null} optOutSale
 * @property {string} optOutSaleLabel
 * @property {'Y' | 'N' | '-' | null} lspaCovered
 * @property {string} lspaCoveredLabel
 */

/**
 * @typedef {object} GppSectionEntry
 * @property {number} id
 * @property {string} name
 */

/**
 * @typedef {object} GppInspection
 * @property {string} rawPreview
 * @property {number} rawLength
 * @property {string} path
 * @property {number} segmentCount
 * @property {number[]} gppSid
 * @property {GppSectionEntry[]} sections
 */

/**
 * @typedef {object} ExposureInspection
 * @property {boolean} hasIfa
 * @property {boolean} ifaAllZeros
 * @property {boolean} hasUserId
 * @property {boolean} hasBuyerUid
 * @property {number} eidsCount
 * @property {'full-ipv4' | 'masked-ipv4' | 'ipv6' | 'none'} ipKind
 * @property {'precise-gps' | 'coarse' | 'none'} geoPrecision
 */

/**
 * @typedef {object} PrivacyConflict
 * @property {string} id
 * @property {ConflictSeverity} severity
 * @property {string} title
 * @property {string} detail
 * @property {string[]} paths
 */

/**
 * @typedef {object} PrivacyConsentReport
 * @property {ConsentLocale} locale
 * @property {boolean} hasAnySignal
 * @property {ConsentRegulations} regulations
 * @property {TcfInspection | null} tcf
 * @property {UsPrivacyInspection | null} usPrivacy
 * @property {GppInspection | null} gpp
 * @property {ExposureInspection} exposure
 * @property {PrivacyConflict[]} conflicts
 */

/** @type {Record<ConsentLocale, Record<number, string>>} */
const TCF_PURPOSES = {
  en: {
    1: 'Store and/or access information on a device',
    2: 'Use limited data to select advertising',
    3: 'Create profiles for personalised advertising',
    4: 'Use profiles to select personalised advertising',
    5: 'Create profiles to personalise content',
    6: 'Use profiles to select personalised content',
    7: 'Measure advertising performance',
    8: 'Measure content performance',
    9: 'Understand audiences through statistics or combinations of data from different sources',
    10: 'Develop and improve services',
    11: 'Use limited data to select content',
  },
  uk: {
    1: 'Зберігання та/або доступ до інформації на пристрої',
    2: 'Використання обмежених даних для вибору реклами',
    3: 'Створення профілів для персоналізованої реклами',
    4: 'Використання профілів для вибору персоналізованої реклами',
    5: 'Створення профілів для персоналізації контенту',
    6: 'Використання профілів для вибору персоналізованого контенту',
    7: 'Вимірювання ефективності реклами',
    8: 'Вимірювання ефективності контенту',
    9: 'Розуміння аудиторій за допомогою статистики або поєднання даних із різних джерел',
    10: 'Розробка та вдосконалення сервісів',
    11: 'Використання обмежених даних для вибору контенту',
  },
  ru: {
    1: 'Хранение и/или доступ к информации на устройстве',
    2: 'Использование ограниченных данных для подбора рекламы',
    3: 'Создание профилей для персонализированной рекламы',
    4: 'Использование профилей для подбора персонализированной рекламы',
    5: 'Создание профилей для персонализации контента',
    6: 'Использование профилей для подбора персонализированного контента',
    7: 'Измерение эффективности рекламы',
    8: 'Измерение эффективности контента',
    9: 'Изучение аудитории с помощью статистики или объединения данных из разных источников',
    10: 'Разработка и улучшение сервисов',
    11: 'Использование ограниченных данных для подбора контента',
  },
};

/** @type {Record<ConsentLocale, Record<1 | 2, string>>} */
const TCF_SPECIAL_FEATURES = {
  en: {
    1: 'Use precise geolocation data',
    2: 'Actively scan device characteristics for identification',
  },
  uk: {
    1: 'Використання точних даних геолокації',
    2: 'Активне сканування характеристик пристрою для ідентифікації',
  },
  ru: {
    1: 'Использование точных данных геолокации',
    2: 'Активное сканування характеристик устройства для идентификации',
  },
};

/** @type {Record<ConsentLocale, Record<number, string>>} */
const GPP_SECTION_NAMES = {
  en: {
    2: 'EU TCF v2',
    5: 'Canada TCF',
    6: 'US Privacy v1',
    7: 'US National',
    8: 'California (USCA)',
    9: 'Virginia (USVA)',
    10: 'Colorado (USCO)',
    11: 'Utah (USUT)',
    12: 'Connecticut (USCT)',
    13: 'Florida (USFL)',
    14: 'Montana (USMT)',
    15: 'Oregon (USOR)',
    16: 'Texas (USTX)',
    17: 'Delaware (USDE)',
    18: 'Iowa (USIA)',
    19: 'Nebraska (USNE)',
    20: 'New Hampshire (USNH)',
    21: 'New Jersey (USNJ)',
    22: 'Tennessee (USTN)',
  },
  uk: {
    2: 'EU TCF v2',
    5: 'Канада TCF',
    6: 'US Privacy v1',
    7: 'США (Національна, US National)',
    8: 'Каліфорнія (USCA)',
    9: 'Вірджинія (USVA)',
    10: 'Колорадо (USCO)',
    11: 'Юта (USUT)',
    12: 'Коннектикут (USCT)',
    13: 'Флорида (USFL)',
    14: 'Монтана (USMT)',
    15: 'Орегон (USOR)',
    16: 'Техас (USTX)',
    17: 'Делавер (USDE)',
    18: 'Айова (USIA)',
    19: 'Небраска (USNE)',
    20: 'Нью-Гемпшир (USNH)',
    21: 'Нью-Джерсі (USNJ)',
    22: 'Теннессі (USTN)',
  },
  ru: {
    2: 'EU TCF v2',
    5: 'Канада TCF',
    6: 'US Privacy v1',
    7: 'США (Национальная, US National)',
    8: 'Калифорния (USCA)',
    9: 'Вирджиния (USVA)',
    10: 'Колорадо (USCO)',
    11: 'Юта (USUT)',
    12: 'Коннектикут (USCT)',
    13: 'Флорида (USFL)',
    14: 'Монтана (USMT)',
    15: 'Орегон (USOR)',
    16: 'Техас (USTX)',
    17: 'Делавэр (USDE)',
    18: 'Айова (USIA)',
    19: 'Небраска (USNE)',
    20: 'Нью-Гэмпшир (USNH)',
    21: 'Нью-Джерси (USNJ)',
    22: 'Теннесси (USTN)',
  },
};

/** @type {Record<ConsentLocale, Record<'Y' | 'N' | '-' | 'invalid', { notice: string, optOut: string, lspa: string }>>} */
const USP_LABELS = {
  en: {
    Y: {
      notice: 'Notice provided (Y)',
      optOut: 'Opted out of sale (Y)',
      lspa: 'LSPA applies (Y)',
    },
    N: {
      notice: 'No notice provided (N)',
      optOut: 'Did not opt out (N)',
      lspa: 'LSPA does not apply (N)',
    },
    '-': {
      notice: 'Not applicable (-)',
      optOut: 'Not applicable (-)',
      lspa: 'Not applicable (-)',
    },
    invalid: {
      notice: 'Invalid flag',
      optOut: 'Invalid flag',
      lspa: 'Invalid flag',
    },
  },
  uk: {
    Y: {
      notice: 'Повідомлення надано (Y)',
      optOut: 'Відмова від продажу (Y)',
      lspa: 'Діє LSPA (Y)',
    },
    N: {
      notice: 'Повідомлення не надано (N)',
      optOut: 'Відмови немає (N)',
      lspa: 'LSPA не діє (N)',
    },
    '-': {
      notice: 'Не застосовується (-)',
      optOut: 'Не застосовується (-)',
      lspa: 'Не застосовується (-)',
    },
    invalid: {
      notice: 'Некоректний прапорець',
      optOut: 'Некоректний прапорець',
      lspa: 'Некоректний прапорець',
    },
  },
  ru: {
    Y: {
      notice: 'Уведомление показано (Y)',
      optOut: 'Отказ от продажи (Y)',
      lspa: 'Действует LSPA (Y)',
    },
    N: {
      notice: 'Уведомление не показано (N)',
      optOut: 'Отказа нет (N)',
      lspa: 'LSPA не действует (N)',
    },
    '-': {
      notice: 'Не применимо (-)',
      optOut: 'Не применимо (-)',
      lspa: 'Не применимо (-)',
    },
    invalid: {
      notice: 'Некорректный флаг',
      optOut: 'Некорректный флаг',
      lspa: 'Некорректный флаг',
    },
  },
};

/** @type {Record<ConsentLocale, Record<string, { title: string, detail: string }>>} */
const CONFLICT_COPY = {
  en: {
    gdpr_missing_consent: {
      title: 'GDPR active without consent string',
      detail:
        'regs.gdpr is set to 1, but neither a TCF consent string nor GPP EU TCF v2 (section 2) is present.',
    },
    consent_without_gdpr: {
      title: 'TCF consent string sent with GDPR disabled',
      detail:
        'A TCF consent string is present while regs.gdpr is 0. Verify whether GDPR applies or remove stale consent.',
    },
    coppa_id_leak: {
      title: 'Personal identifiers or precise GPS sent under COPPA',
      detail:
        'regs.coppa is 1 (child-directed traffic), yet device/user identifiers or precise GPS coordinates are transmitted.',
    },
    lmt_ifa_leak: {
      title: 'Non-zero IFA transmitted with LMT enabled',
      detail:
        'device.lmt is 1 (Limit Ad Tracking), yet device.ifa contains a non-zero advertising identifier.',
    },
    usp_optout_id_sale: {
      title: 'User identifiers sent despite US Privacy opt-out',
      detail:
        'US Privacy signals opt-out of sale (position 3 = Y), while device.ifa, user.buyeruid, or user.eids are present.',
    },
    tcf_p1_no_consent_id_leak: {
      title: 'Identifiers transmitted without TCF Purpose 1 consent',
      detail:
        'GDPR applies and the TCF string lacks Purpose 1 consent (device storage/access), yet device.ifa or user.buyeruid is present.',
    },
    tcf_sf1_no_optin_precise_geo: {
      title: 'Precise GPS transmitted without TCF Special Feature 1 opt-in',
      detail:
        'GDPR applies and the TCF string lacks Special Feature 1 opt-in (precise geolocation), yet high-precision coordinates are sent.',
    },
    gpp_missing_sid: {
      title: 'Incomplete GPP signal (string and section IDs mismatch)',
      detail:
        'GPP consent string and regs.gpp_sid must travel together: one is present while the other is missing or empty.',
    },
  },
  uk: {
    gdpr_missing_consent: {
      title: 'GDPR активний без рядка згоди',
      detail:
        'regs.gdpr має значення 1, але немає ні TCF-рядка згоди, ні секції GPP EU TCF v2 (id 2).',
    },
    consent_without_gdpr: {
      title: 'Передано TCF-рядок при вимкненому GDPR',
      detail:
        'У запиті присутній TCF-рядок згоди, тоді як regs.gdpr дорівнює 0. Перевірте застосовність GDPR або приберіть застарілу згоду.',
    },
    coppa_id_leak: {
      title: 'Передача ідентифікаторів або точної геолокації при COPPA',
      detail:
        'regs.coppa дорівнює 1 (трафік для дітей), але в запиті передаються ідентифікатори пристрою/користувача або точні GPS-координати.',
    },
    lmt_ifa_leak: {
      title: 'Ненульовий IFA передано при увімкненому LMT',
      detail:
        'device.lmt дорівнює 1 (обмеження відстеження), але device.ifa містить ненульовий рекламний ідентифікатор.',
    },
    usp_optout_id_sale: {
      title: 'Ідентифікатори передаються попри відмову US Privacy',
      detail:
        'Рядок US Privacy містить відмову від продажу даних (позиція 3 = Y), але присутні device.ifa, user.buyeruid або user.eids.',
    },
    tcf_p1_no_consent_id_leak: {
      title: 'Ідентифікатори передано без згоди на TCF Purpose 1',
      detail:
        'Діє GDPR і в TCF-рядку немає згоди на Purpose 1 (зберігання/доступ на пристрої), але передається device.ifa або user.buyeruid.',
    },
    tcf_sf1_no_optin_precise_geo: {
      title: 'Точні GPS-координати без згоди на TCF Special Feature 1',
      detail:
        'Діє GDPR і в TCF-рядку немає дозволу на Special Feature 1 (точна геолокація), але передаються точні координати.',
    },
    gpp_missing_sid: {
      title: 'Неповний сигнал GPP (рядок і gpp_sid не узгоджені)',
      detail:
        'Рядок GPP і regs.gpp_sid повинні передаватися разом: одне поле заповнене, а інше відсутнє або порожнє.',
    },
  },
  ru: {
    gdpr_missing_consent: {
      title: 'GDPR активен без строки согласия',
      detail:
        'regs.gdpr равен 1, но отсутствует как TCF-строка согласия, так и секция GPP EU TCF v2 (id 2).',
    },
    consent_without_gdpr: {
      title: 'Передана TCF-строка при выключенном GDPR',
      detail:
        'В запросе присутствует TCF-строка согласия, хотя regs.gdpr равен 0. Проверьте применимость GDPR или удалите устаревшее согласие.',
    },
    coppa_id_leak: {
      title: 'Передача идентификаторов или точной геолокации при COPPA',
      detail:
        'regs.coppa равен 1 (детский трафик), но в запросе передаются идентификаторы устройства/пользователя или точные GPS-координаты.',
    },
    lmt_ifa_leak: {
      title: 'Ненулевой IFA передан при включённом LMT',
      detail:
        'device.lmt равен 1 (ограничение отслеживания), но device.ifa содержит ненулевой рекламный идентификатор.',
    },
    usp_optout_id_sale: {
      title: 'Идентификаторы передаются несмотря на отказ US Privacy',
      detail:
        'Строка US Privacy содержит отказ от продажи данных (позиция 3 = Y), но присутствуют device.ifa, user.buyeruid или user.eids.',
    },
    tcf_p1_no_consent_id_leak: {
      title: 'Идентификаторы переданы без согласия на TCF Purpose 1',
      detail:
        'Действует GDPR и в TCF-строке нет согласия на Purpose 1 (хранение/доступ на устройстве), но передаётся device.ifa или user.buyeruid.',
    },
    tcf_sf1_no_optin_precise_geo: {
      title: 'Точные GPS-координаты без согласия на TCF Special Feature 1',
      detail:
        'Действует GDPR и в TCF-строке нет разрешения на Special Feature 1 (точная геолокация), но передаются точные координаты.',
    },
    gpp_missing_sid: {
      title: 'Неполный сигнал GPP (строка и gpp_sid не согласованы)',
      detail:
        'Строка GPP и regs.gpp_sid должны передаваться вместе: одно поле заполнено, а другое отсутствует или пустое.',
    },
  },
};

/**
 * @param {unknown} v
 * @returns {v is Record<string, any>}
 */
function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * @param {unknown} locale
 * @returns {ConsentLocale}
 */
function normalizeLocale(locale) {
  if (locale === 'uk' || locale === 'ru') return locale;
  return 'en';
}

/**
 * @param {unknown} v
 * @returns {boolean}
 */
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

/**
 * @param {string} ifa
 * @returns {boolean}
 */
function isAllZeroIfa(ifa) {
  const trimmed = ifa.trim();
  return trimmed.length > 0 && /^0+(-0+)*$/i.test(trimmed);
}

/**
 * @param {unknown} val
 * @returns {number}
 */
function decimalPlaces(val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return -1;
  const s = String(val);
  const dot = s.indexOf('.');
  if (dot === -1) return 0;
  const exp = s.indexOf('e-');
  if (exp !== -1) {
    const frac = exp - dot - 1;
    const pow = Number(s.slice(exp + 2));
    return Math.max(0, frac) + (Number.isFinite(pow) ? pow : 0);
  }
  return s.length - dot - 1;
}

/**
 * @param {Record<string, any>} device
 * @returns {'full-ipv4' | 'masked-ipv4' | 'ipv6' | 'none'}
 */
function classifyIp(device) {
  const ip = typeof device.ip === 'string' ? device.ip.trim() : '';
  const ipv6 = typeof device.ipv6 === 'string' ? device.ipv6.trim() : '';

  if (ip) {
    if (ip.includes(':')) return 'ipv6';
    const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
    if (ipv4Match) {
      return ipv4Match[4] === '0' ? 'masked-ipv4' : 'full-ipv4';
    }
    if (/^\d{1,3}(?:\.[\dx*]{1,3}){1,3}$/i.test(ip) || ip.includes('*') || /x/i.test(ip)) {
      return 'masked-ipv4';
    }
    return 'full-ipv4';
  }
  if (ipv6) return 'ipv6';
  return 'none';
}

/**
 * @param {Record<string, any>} device
 * @param {Record<string, any>} user
 * @param {string} prefix
 * @returns {{ precision: 'precise-gps' | 'coarse' | 'none', path: string | null }}
 */
function classifyGeo(device, user, prefix) {
  let geo = null;
  let basePath = '';
  if (isPlainObject(device.geo)) {
    geo = device.geo;
    basePath = `${prefix}device.geo`;
  } else if (isPlainObject(user.geo)) {
    geo = user.geo;
    basePath = `${prefix}user.geo`;
  }
  if (!geo) return { precision: 'none', path: null };

  const latDecimals = decimalPlaces(geo.lat);
  const lonDecimals = decimalPlaces(geo.lon);
  const hasLatLon = latDecimals >= 0 || lonDecimals >= 0;

  if (hasLatLon) {
    const precision = Math.max(latDecimals, lonDecimals) >= 3 ? 'precise-gps' : 'coarse';
    const coordPath = latDecimals >= 0 ? `${basePath}.lat` : `${basePath}.lon`;
    return { precision, path: coordPath };
  }

  const hasCoarseField =
    isNonEmptyString(geo.country) ||
    isNonEmptyString(geo.region) ||
    isNonEmptyString(geo.metro) ||
    isNonEmptyString(geo.city) ||
    isNonEmptyString(geo.zip);
  if (hasCoarseField) return { precision: 'coarse', path: basePath };

  return { precision: 'none', path: null };
}

/**
 * @param {string} rawConsent
 * @param {string} path
 * @param {ConsentLocale} loc
 * @returns {TcfInspection}
 */
function inspectTcf(rawConsent, path, loc) {
  const sanity = checkTcString(rawConsent);
  const core = sanity && sanity.core ? sanity.core : null;
  const hasError = Boolean(
    sanity && Array.isArray(sanity.findings) && sanity.findings.some((f) => f.level === 'error'),
  );
  const roundTripFailed = Boolean(
    sanity && sanity.roundTrip && sanity.roundTrip.attempted && !sanity.roundTrip.matched,
  );
  const valid = Boolean(core && !hasError && !roundTripFailed);

  if (!core) {
    return {
      path,
      rawLength: rawConsent.length,
      valid: false,
      sanityFindings: sanity && Array.isArray(sanity.findings) ? sanity.findings : [],
      version: null,
      cmpId: null,
      cmpVersion: null,
      tcfPolicyVersion: null,
      consentLanguage: null,
      publisherCC: null,
      isServiceSpecific: false,
      purposeOneTreatment: false,
      useNonStandardTexts: false,
      purposes: [],
      specialFeatures: [],
      vendorConsentCount: 0,
      vendorConsentSample: [],
      vendorLiCount: 0,
      publisherRestrictionCount: 0,
    };
  }

  const consentSet = new Set(Array.isArray(core.purposesConsent) ? core.purposesConsent : []);
  const liSet = new Set(
    Array.isArray(core.purposesLITransparency) ? core.purposesLITransparency : [],
  );
  const sfSet = new Set(Array.isArray(core.specialFeatureOptIns) ? core.specialFeatureOptIns : []);

  /** @type {TcfPurposeEntry[]} */
  const purposes = [];
  for (let id = 1; id <= 11; id += 1) {
    purposes.push({
      id,
      name: TCF_PURPOSES[loc][id],
      consent: consentSet.has(id),
      legitimateInterest: liSet.has(id),
    });
  }

  /** @type {TcfSpecialFeatureEntry[]} */
  const specialFeatures = [
    {
      id: 1,
      name: TCF_SPECIAL_FEATURES[loc][1],
      optedIn: sfSet.has(1),
    },
    {
      id: 2,
      name: TCF_SPECIAL_FEATURES[loc][2],
      optedIn: sfSet.has(2),
    },
  ];

  const vendorConsentIds =
    core.vendorConsent && Array.isArray(core.vendorConsent.ids) ? core.vendorConsent.ids : [];
  const vendorLiIds =
    core.vendorLegitimateInterest && Array.isArray(core.vendorLegitimateInterest.ids)
      ? core.vendorLegitimateInterest.ids
      : [];
  const restrictions = Array.isArray(core.publisherRestrictions) ? core.publisherRestrictions : [];

  return {
    path,
    rawLength: rawConsent.length,
    valid,
    sanityFindings: sanity && Array.isArray(sanity.findings) ? sanity.findings : [],
    version: core.version,
    cmpId: core.cmpId,
    cmpVersion: core.cmpVersion,
    tcfPolicyVersion: core.policyVersion,
    consentLanguage: core.consentLanguage,
    publisherCC: core.publisherCC,
    isServiceSpecific: Boolean(core.isServiceSpecific),
    purposeOneTreatment: Boolean(core.purposeOneTreatment),
    useNonStandardTexts: Boolean(core.useNonStandardTexts),
    purposes,
    specialFeatures,
    vendorConsentCount: vendorConsentIds.length,
    vendorConsentSample: vendorConsentIds.slice(0, 20),
    vendorLiCount: vendorLiIds.length,
    publisherRestrictionCount: restrictions.length,
  };
}

/**
 * @param {string} raw
 * @param {string} path
 * @param {ConsentLocale} loc
 * @returns {UsPrivacyInspection}
 */
function inspectUsPrivacy(raw, path, loc) {
  const valid = /^[1][YN-][YN-][YN-]$/i.test(raw);
  const dict = USP_LABELS[loc];
  if (!valid) {
    return {
      raw,
      path,
      valid: false,
      version: null,
      explicitNotice: null,
      explicitNoticeLabel: dict.invalid.notice,
      optOutSale: null,
      optOutSaleLabel: dict.invalid.optOut,
      lspaCovered: null,
      lspaCoveredLabel: dict.invalid.lspa,
    };
  }

  const notice = /** @type {'Y' | 'N' | '-'} */ (raw[1].toUpperCase());
  const optOut = /** @type {'Y' | 'N' | '-'} */ (raw[2].toUpperCase());
  const lspa = /** @type {'Y' | 'N' | '-'} */ (raw[3].toUpperCase());

  return {
    raw,
    path,
    valid: true,
    version: Number(raw[0]),
    explicitNotice: notice,
    explicitNoticeLabel: dict[notice].notice,
    optOutSale: optOut,
    optOutSaleLabel: dict[optOut].optOut,
    lspaCovered: lspa,
    lspaCoveredLabel: dict[lspa].lspa,
  };
}

/**
 * @param {number} id
 * @param {ConsentLocale} loc
 * @returns {string}
 */
function getGppSectionName(id, loc) {
  const names = GPP_SECTION_NAMES[loc];
  if (Object.hasOwn(names, id)) return names[id];
  if (loc === 'uk') return `Секція #${id}`;
  if (loc === 'ru') return `Секция #${id}`;
  return `Section #${id}`;
}

/**
 * Inspect an OpenRTB 2.x or 3.0 BidRequest for privacy regulations, consent
 * strings, wire-level identifier/geolocation exposure, and cross-layer conflicts.
 *
 * @param {unknown} req Parsed OpenRTB BidRequest object
 * @param {string} [locale='en'] UI locale ('en' | 'uk' | 'ru')
 * @returns {PrivacyConsentReport}
 */
function inspectPrivacyAndConsent(req, locale = 'en') {
  const loc = normalizeLocale(locale);

  /** @type {ExposureInspection} */
  const emptyExposure = {
    hasIfa: false,
    ifaAllZeros: false,
    hasUserId: false,
    hasBuyerUid: false,
    eidsCount: 0,
    ipKind: 'none',
    geoPrecision: 'none',
  };

  if (!isPlainObject(req)) {
    return {
      locale: loc,
      hasAnySignal: false,
      regulations: { gdpr: null, gdprPath: null, coppa: null, lmt: null, dnt: null },
      tcf: null,
      usPrivacy: null,
      gpp: null,
      exposure: emptyExposure,
      conflicts: [],
    };
  }

  const is30 =
    isPlainObject(req.openrtb) &&
    isPlainObject(req.openrtb.request) &&
    isPlainObject(req.openrtb.request.context);
  const root = is30 ? req.openrtb.request.context : req;
  const prefix = is30 ? 'openrtb.request.context.' : '';

  const regs = isPlainObject(root.regs) ? root.regs : {};
  const regsExt = isPlainObject(regs.ext) ? regs.ext : {};
  const user = isPlainObject(root.user) ? root.user : {};
  const userExt = isPlainObject(user.ext) ? user.ext : {};
  const device = isPlainObject(root.device) ? root.device : {};

  // ── Regulations ──────────────────────────────────────────────────────────
  /** @type {0 | 1 | null} */
  let gdpr = null;
  /** @type {string | null} */
  let gdprPath = null;
  if (regs.gdpr === 0 || regs.gdpr === 1) {
    gdpr = regs.gdpr;
    gdprPath = `${prefix}regs.gdpr`;
  } else if (regsExt.gdpr === 0 || regsExt.gdpr === 1) {
    gdpr = regsExt.gdpr;
    gdprPath = `${prefix}regs.ext.gdpr`;
  }

  /** @type {0 | 1 | null} */
  const coppa = regs.coppa === 0 || regs.coppa === 1 ? regs.coppa : null;
  /** @type {0 | 1 | null} */
  const lmt = device.lmt === 0 || device.lmt === 1 ? device.lmt : null;
  /** @type {0 | 1 | null} */
  const dnt = device.dnt === 0 || device.dnt === 1 ? device.dnt : null;

  const regulations = { gdpr, gdprPath, coppa, lmt, dnt };

  // ── TCF v2.x ─────────────────────────────────────────────────────────────
  let tcf = null;
  if (typeof user.consent === 'string' && user.consent.length > 0) {
    tcf = inspectTcf(user.consent, `${prefix}user.consent`, loc);
  } else if (typeof userExt.consent === 'string' && userExt.consent.length > 0) {
    tcf = inspectTcf(userExt.consent, `${prefix}user.ext.consent`, loc);
  }

  // ── US Privacy (CCPA) ────────────────────────────────────────────────────
  let usPrivacy = null;
  if (typeof regs.us_privacy === 'string' && regs.us_privacy.length > 0) {
    usPrivacy = inspectUsPrivacy(regs.us_privacy, `${prefix}regs.us_privacy`, loc);
  } else if (typeof regsExt.us_privacy === 'string' && regsExt.us_privacy.length > 0) {
    usPrivacy = inspectUsPrivacy(regsExt.us_privacy, `${prefix}regs.ext.us_privacy`, loc);
  }

  // ── GPP ──────────────────────────────────────────────────────────────────
  let rawGpp = '';
  let gppStrPath = `${prefix}regs.gpp`;
  if (isNonEmptyString(regs.gpp)) {
    rawGpp = regs.gpp.trim();
    gppStrPath = `${prefix}regs.gpp`;
  } else if (isNonEmptyString(regsExt.gpp)) {
    rawGpp = regsExt.gpp.trim();
    gppStrPath = `${prefix}regs.ext.gpp`;
  }

  let rawSids = null;
  let gppSidPath = `${prefix}regs.gpp_sid`;
  if (Array.isArray(regs.gpp_sid)) {
    rawSids = regs.gpp_sid;
    gppSidPath = `${prefix}regs.gpp_sid`;
  } else if (Array.isArray(regsExt.gpp_sid)) {
    rawSids = regsExt.gpp_sid;
    gppSidPath = `${prefix}regs.ext.gpp_sid`;
  }

  const gppSid = rawSids
    ? rawSids
        .map((n) => (typeof n === 'number' || typeof n === 'string' ? Number(n) : NaN))
        .filter((n) => Number.isInteger(n) && n > 0)
    : [];

  /** @type {GppInspection | null} */
  let gpp = null;
  if (rawGpp.length > 0 || gppSid.length > 0) {
    gpp = {
      rawPreview: rawGpp ? (rawGpp.length > 64 ? `${rawGpp.slice(0, 61)}...` : rawGpp) : '',
      rawLength: rawGpp.length,
      path: rawGpp.length > 0 ? gppStrPath : gppSidPath,
      segmentCount: rawGpp ? rawGpp.split('~').length : 0,
      gppSid,
      sections: gppSid.map((id) => ({ id, name: getGppSectionName(id, loc) })),
    };
  }

  // ── Exposure ─────────────────────────────────────────────────────────────
  const ifaStr = typeof device.ifa === 'string' ? device.ifa.trim() : '';
  const hasIfa = Boolean(ifaStr.length > 0);
  const ifaAllZeros = hasIfa && isAllZeroIfa(ifaStr);
  const hasUserId = isNonEmptyString(user.id);
  const hasBuyerUid = isNonEmptyString(user.buyeruid);

  let eidsCount = 0;
  let eidsPath = '';
  if (Array.isArray(user.eids) && user.eids.length > 0) {
    eidsCount = user.eids.length;
    eidsPath = `${prefix}user.eids`;
  } else if (Array.isArray(userExt.eids) && userExt.eids.length > 0) {
    eidsCount = userExt.eids.length;
    eidsPath = `${prefix}user.ext.eids`;
  }

  const ipKind = classifyIp(device);
  const geoInfo = classifyGeo(device, user, prefix);

  /** @type {ExposureInspection} */
  const exposure = {
    hasIfa,
    ifaAllZeros,
    hasUserId,
    hasBuyerUid,
    eidsCount,
    ipKind,
    geoPrecision: geoInfo.precision,
  };

  // ── Cross-Layer Conflicts ────────────────────────────────────────────────
  /** @type {PrivacyConflict[]} */
  const conflicts = [];
  const copy = CONFLICT_COPY[loc];
  const pushConflict = (id, severity, paths) => {
    const cleanPaths = [];
    for (const p of paths) {
      if (p && !cleanPaths.includes(p)) cleanPaths.push(p);
    }
    conflicts.push({
      id,
      severity,
      title: copy[id].title,
      detail: copy[id].detail,
      paths: cleanPaths,
    });
  };

  const hasGppEuTcf = Boolean(gpp && gpp.rawLength > 0 && gpp.gppSid.includes(2));

  // 1. gdpr_missing_consent
  if (gdpr === 1 && !tcf && !hasGppEuTcf) {
    pushConflict('gdpr_missing_consent', 'error', [gdprPath, `${prefix}user.consent`]);
  }

  // 2. consent_without_gdpr
  if (tcf && gdpr === 0) {
    pushConflict('consent_without_gdpr', 'warning', [tcf.path, gdprPath]);
  }

  // 3. coppa_id_leak
  if (coppa === 1) {
    const leakPaths = [];
    if (hasIfa) leakPaths.push(`${prefix}device.ifa`);
    if (hasUserId) leakPaths.push(`${prefix}user.id`);
    if (hasBuyerUid) leakPaths.push(`${prefix}user.buyeruid`);
    if (eidsCount > 0) leakPaths.push(eidsPath);
    if (geoInfo.precision === 'precise-gps' && geoInfo.path) leakPaths.push(geoInfo.path);
    if (leakPaths.length > 0) {
      pushConflict('coppa_id_leak', 'error', [`${prefix}regs.coppa`, ...leakPaths]);
    }
  }

  // 4. lmt_ifa_leak
  if (lmt === 1 && hasIfa && !ifaAllZeros) {
    pushConflict('lmt_ifa_leak', 'warning', [`${prefix}device.lmt`, `${prefix}device.ifa`]);
  }

  // 5. usp_optout_id_sale
  if (usPrivacy && usPrivacy.optOutSale === 'Y') {
    const salePaths = [];
    if (hasIfa) salePaths.push(`${prefix}device.ifa`);
    if (hasBuyerUid) salePaths.push(`${prefix}user.buyeruid`);
    if (eidsCount > 0) salePaths.push(eidsPath);
    if (salePaths.length > 0) {
      pushConflict('usp_optout_id_sale', 'warning', [usPrivacy.path, ...salePaths]);
    }
  }

  // 6. tcf_p1_no_consent_id_leak
  if (gdpr === 1 && tcf && tcf.valid) {
    const p1 = tcf.purposes.find((p) => p.id === 1);
    if (p1 && p1.consent === false && (hasIfa || hasBuyerUid)) {
      const idPaths = [];
      if (hasIfa) idPaths.push(`${prefix}device.ifa`);
      if (hasBuyerUid) idPaths.push(`${prefix}user.buyeruid`);
      pushConflict('tcf_p1_no_consent_id_leak', 'error', [tcf.path, gdprPath, ...idPaths]);
    }
  }

  // 7. tcf_sf1_no_optin_precise_geo
  if (gdpr === 1 && tcf && tcf.valid) {
    const sf1 = tcf.specialFeatures.find((sf) => sf.id === 1);
    if (sf1 && sf1.optedIn === false && geoInfo.precision === 'precise-gps') {
      pushConflict('tcf_sf1_no_optin_precise_geo', 'error', [tcf.path, gdprPath, geoInfo.path]);
    }
  }

  // 8. gpp_missing_sid
  if (
    gpp &&
    ((gpp.rawLength > 0 && gpp.gppSid.length === 0) ||
      (gpp.gppSid.length > 0 && gpp.rawLength === 0))
  ) {
    pushConflict('gpp_missing_sid', 'warning', [gppStrPath, gppSidPath]);
  }

  const hasAnySignal = Boolean(
    gdpr !== null ||
    coppa !== null ||
    lmt !== null ||
    dnt !== null ||
    tcf !== null ||
    usPrivacy !== null ||
    gpp !== null ||
    hasIfa ||
    hasUserId ||
    hasBuyerUid ||
    eidsCount > 0 ||
    ipKind !== 'none' ||
    geoInfo.precision !== 'none',
  );

  return {
    locale: loc,
    hasAnySignal,
    regulations,
    tcf,
    usPrivacy,
    gpp,
    exposure,
    conflicts,
  };
}

module.exports = {
  inspectPrivacyAndConsent,
  TCF_PURPOSES,
  TCF_SPECIAL_FEATURES,
  GPP_SECTION_NAMES,
};
