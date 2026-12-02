// @ts-check
'use strict';

/**
 * OpenRTB 2.5 / 2.6 / 3.0 & AdCOM numeric enum decoder ("Human View").
 *
 * Pure, synchronous, zero-network module shared across backend/CLI and tests.
 * Walks BidRequest (2.x & 3.0), BidResponse (2.x & 3.0), and embedded
 * Native 1.x JSON payloads, decoding every standard numeric enum field
 * actually present into grouped, localized human-readable entries.
 *
 * Unknown / vendor-specific numeric codes (e.g. 501) are never dropped: they
 * are returned with `unknown: true` and a localized non-standard label.
 */

const { isObj, isNum } = require('./helpers');

/**
 * @typedef {'en' | 'uk' | 'ru'} SupportedLocale
 */

/**
 * @typedef {Object} DecodedEnumCode
 * @property {number} code
 * @property {string} label
 * @property {boolean} [unknown]
 */

/**
 * @typedef {Object} DecodedEnumItem
 * @property {'request' | 'response'} side
 * @property {string} path
 * @property {string} field
 * @property {number | number[]} raw
 * @property {DecodedEnumCode[]} decoded
 */

/**
 * @typedef {Object} DecodedEnumGroup
 * @property {string} id
 * @property {string} title
 * @property {DecodedEnumItem[]} items
 */

/**
 * @typedef {Object} DecodedEnumsResult
 * @property {number} total
 * @property {DecodedEnumGroup[]} groups
 */

/**
 * @typedef {Record<number, { en: string, uk: string, ru: string }>} EnumTable
 */

/** @type {Record<string, { en: string, uk: string, ru: string }>} */
const GROUP_TITLES = {
  auction: {
    en: 'Auction',
    uk: 'Аукціон',
    ru: 'Аукцион',
  },
  impression: {
    en: 'Impression & Placement',
    uk: 'Імпресія та розміщення',
    ru: 'Импрессия и размещение',
  },
  media: {
    en: 'Video & Audio',
    uk: 'Відео та аудіо',
    ru: 'Видео и аудио',
  },
  native: {
    en: 'Native',
    uk: 'Нативна реклама',
    ru: 'Нативная реклама',
  },
  device: {
    en: 'Device & Network',
    uk: 'Пристрій та мережа',
    ru: 'Устройство и сеть',
  },
  regs: {
    en: 'Regulations',
    uk: 'Регуляції та приватність',
    ru: 'Регуляции и приватность',
  },
  response: {
    en: 'Response & Loss',
    uk: 'Відповідь та причини відмови',
    ru: 'Ответ и причины отказа',
  },
};

const GROUP_ORDER = ['auction', 'impression', 'media', 'native', 'device', 'regs', 'response'];

/** @type {EnumTable} */
const TABLE_AT = {
  1: { en: 'First Price', uk: 'Перша ціна (First Price)', ru: 'Первая цена (First Price)' },
  2: {
    en: 'Second Price Plus',
    uk: 'Друга ціна плюс (Second Price Plus)',
    ru: 'Вторая цена плюс (Second Price Plus)',
  },
  3: {
    en: 'Fixed Deal Price',
    uk: 'Фіксована ціна угоди (Fixed Deal)',
    ru: 'Фиксированная цена сделки (Fixed Deal)',
  },
};

/** @type {EnumTable} */
const TABLE_TEST = {
  0: { en: 'Live Traffic', uk: 'Бойовий трафік (Live)', ru: 'Боевой трафик (Live)' },
  1: { en: 'Test Mode', uk: 'Тестовий режим (Test)', ru: 'Тестовый режим (Test)' },
};

/** @type {EnumTable} */
const TABLE_ALLIMPS = {
  0: {
    en: 'Partial / Selected Impressions',
    uk: 'Часткові / вибрані імпресії',
    ru: 'Частичные / выбранные импрессии',
  },
  1: {
    en: 'All Impressions',
    uk: 'Усі імпресії сторінки',
    ru: 'Все импрессии страницы',
  },
};

/** @type {EnumTable} */
const TABLE_SOURCE_FD = {
  0: {
    en: 'Exchange Final Decision',
    uk: 'Фінальне рішення біржі (Exchange)',
    ru: 'Финальное решение биржи (Exchange)',
  },
  1: {
    en: 'Upstream / Downstream Final Decision',
    uk: 'Фінальне рішення вищого/нижчого джерела',
    ru: 'Финальное решение вышестоящего/нижестоящего источника',
  },
};

/** @type {EnumTable} */
const TABLE_INSTL = {
  0: {
    en: 'In-Page / Not Interstitial',
    uk: 'На сторінці (не інтерстиціал)',
    ru: 'На странице (не интерстициал)',
  },
  1: {
    en: 'Full-Screen / Interstitial',
    uk: 'Повноекранний / Інтерстиціал',
    ru: 'Полноэкранный / Интерстициал',
  },
};

/** @type {EnumTable} */
const TABLE_SECURE = {
  0: {
    en: 'Non-Secure HTTP Allowed',
    uk: 'Дозволено небезпечний HTTP',
    ru: 'Разрешён небезопасный HTTP',
  },
  1: { en: 'HTTPS Required', uk: 'Вимагається HTTPS', ru: 'Требуется HTTPS' },
};

/** @type {EnumTable} */
const TABLE_RWDD = {
  0: { en: 'Standard', uk: 'Звичайне розміщення', ru: 'Обычное размещение' },
  1: { en: 'Rewarded', uk: 'З винагородою (Rewarded)', ru: 'С вознаграждением (Rewarded)' },
};

/** @type {EnumTable} */
const TABLE_SSAI = {
  0: { en: 'SSAI Status Unknown', uk: 'Статус SSAI невідомий', ru: 'Статус SSAI неизвестен' },
  1: {
    en: 'Server-Side Ad Insertion (Stitching + Tracking)',
    uk: 'Серверна вставка реклами (SSAI: відео + трекінг)',
    ru: 'Серверная вставка рекламы (SSAI: видео + трекинг)',
  },
  2: {
    en: 'Server-Side Stitching Only (Client Tracking)',
    uk: 'Лише серверна склейка (клієнтський трекінг)',
    ru: 'Только серверная склейка (клиентский трекинг)',
  },
  3: {
    en: 'Client-Side Insertion Only (No SSAI)',
    uk: 'Лише клієнтська вставка (без SSAI)',
    ru: 'Только клиентская вставка (без SSAI)',
  },
};

/** @type {EnumTable} */
const TABLE_POS = {
  0: { en: 'Unknown', uk: 'Невідома позиція', ru: 'Неизвестная позиция' },
  1: {
    en: 'Above the Fold',
    uk: 'Перший екран (Above the Fold)',
    ru: 'Первый экран (Above the Fold)',
  },
  2: { en: 'Deprecated', uk: 'Застаріле значення', ru: 'Устаревшее значение' },
  3: {
    en: 'Below the Fold',
    uk: 'Нижче згину (Below the Fold)',
    ru: 'Ниже сгиба (Below the Fold)',
  },
  4: { en: 'Header', uk: 'Шапка сайту (Header)', ru: 'Шапка сайта (Header)' },
  5: { en: 'Footer', uk: 'Підвал (Footer)', ru: 'Подвал (Footer)' },
  6: { en: 'Sidebar', uk: 'Бічна панель (Sidebar)', ru: 'Боковая панель (Sidebar)' },
  7: { en: 'Full Screen', uk: 'На весь екран (Full Screen)', ru: 'На весь экран (Full Screen)' },
};

/** @type {EnumTable} */
const TABLE_BTYPE = {
  1: { en: 'XHTML Text Ad', uk: 'XHTML текстове оголошення', ru: 'XHTML текстовое объявление' },
  2: { en: 'XHTML Banner Ad', uk: 'XHTML банерне оголошення', ru: 'XHTML баннерное объявление' },
  3: { en: 'JavaScript Ad', uk: 'JavaScript-реклама', ru: 'JavaScript-реклама' },
  4: { en: 'iframe', uk: 'iframe', ru: 'iframe' },
};

/** @type {EnumTable} */
const TABLE_BATTR = {
  1: {
    en: 'Audio Ad (Auto-Play)',
    uk: 'Аудіореклама (автозапуск)',
    ru: 'Аудиореклама (автозапуск)',
  },
  2: {
    en: 'Audio Ad (User-Initiated)',
    uk: 'Аудіореклама (за дією користувача)',
    ru: 'Аудиореклама (по действию пользователя)',
  },
  3: {
    en: 'Expandable (Automatic)',
    uk: 'Розгортувана (автоматично)',
    ru: 'Раскрывающаяся (автоматически)',
  },
  4: {
    en: 'Expandable (User-Initiated - Click)',
    uk: 'Розгортувана (за кліком)',
    ru: 'Раскрывающаяся (по клику)',
  },
  5: {
    en: 'Expandable (User-Initiated - Rollover)',
    uk: 'Розгортувана (за наведенням)',
    ru: 'Раскрывающаяся (по наведению)',
  },
  6: {
    en: 'In-Banner Video (Auto-Play)',
    uk: 'Відео в банері (автозапуск)',
    ru: 'Видео в баннере (автозапуск)',
  },
  7: {
    en: 'In-Banner Video (User-Initiated)',
    uk: 'Відео в банері (за дією користувача)',
    ru: 'Видео в баннере (по действию пользователя)',
  },
  8: {
    en: 'Pop (Over/Under/Exit)',
    uk: 'Pop-формат (Popunder/Popup)',
    ru: 'Pop-формат (Popunder/Popup)',
  },
  9: {
    en: 'Provocative or Suggestive Imagery',
    uk: 'Провокативні чи двозначні зображення',
    ru: 'Провокативные или двусмысленные изображения',
  },
  10: {
    en: 'Shaky, Flashing, Flickering, Extreme Animation',
    uk: 'Мерехтіння, трясіння, надмірна анімація',
    ru: 'Мерцание, тряска, чрезмерная анимация',
  },
  11: { en: 'Surveys', uk: 'Опитування', ru: 'Опросы' },
  12: { en: 'Text Only', uk: 'Лише текст', ru: 'Только текст' },
  13: {
    en: 'User Interactive (Embedded Games)',
    uk: 'Інтерактивна (вбудовані ігри тощо)',
    ru: 'Интерактивная (встроенные игры и т. п.)',
  },
  14: {
    en: 'Windows Dialog or Alert Style',
    uk: 'Стиль системних діалогів / попереджень',
    ru: 'Стиль системных диалогов / предупреждений',
  },
  15: {
    en: 'Has Audio On/Off Button',
    uk: 'Є кнопка ввімкнення/вимкнення звуку',
    ru: 'Есть кнопка включения/выключения звука',
  },
  16: {
    en: 'Ad Can be Skipped',
    uk: 'Можна пропустити (Skippable)',
    ru: 'Можно пропустить (Skippable)',
  },
  17: { en: 'Adobe Flash', uk: 'Adobe Flash', ru: 'Adobe Flash' },
};

/** @type {EnumTable} */
const TABLE_API = {
  1: { en: 'VPAID 1.0', uk: 'VPAID 1.0', ru: 'VPAID 1.0' },
  2: { en: 'VPAID 2.0', uk: 'VPAID 2.0', ru: 'VPAID 2.0' },
  3: { en: 'MRAID-1', uk: 'MRAID-1', ru: 'MRAID-1' },
  4: { en: 'ORMMA', uk: 'ORMMA', ru: 'ORMMA' },
  5: { en: 'MRAID-2', uk: 'MRAID-2', ru: 'MRAID-2' },
  6: { en: 'MRAID-3', uk: 'MRAID-3', ru: 'MRAID-3' },
  7: { en: 'OMID-1', uk: 'OMID-1 (Open Measurement)', ru: 'OMID-1 (Open Measurement)' },
  8: { en: 'SIMID 1.0', uk: 'SIMID 1.0', ru: 'SIMID 1.0' },
  9: { en: 'SIMID 1.1', uk: 'SIMID 1.1', ru: 'SIMID 1.1' },
};

/** @type {EnumTable} */
const TABLE_PROTOCOLS = {
  1: { en: 'VAST 1.0', uk: 'VAST 1.0', ru: 'VAST 1.0' },
  2: { en: 'VAST 2.0', uk: 'VAST 2.0', ru: 'VAST 2.0' },
  3: { en: 'VAST 3.0', uk: 'VAST 3.0', ru: 'VAST 3.0' },
  4: { en: 'VAST 1.0 Wrapper', uk: 'VAST 1.0 Wrapper', ru: 'VAST 1.0 Wrapper' },
  5: { en: 'VAST 2.0 Wrapper', uk: 'VAST 2.0 Wrapper', ru: 'VAST 2.0 Wrapper' },
  6: { en: 'VAST 3.0 Wrapper', uk: 'VAST 3.0 Wrapper', ru: 'VAST 3.0 Wrapper' },
  7: { en: 'VAST 4.0', uk: 'VAST 4.0', ru: 'VAST 4.0' },
  8: { en: 'VAST 4.0 Wrapper', uk: 'VAST 4.0 Wrapper', ru: 'VAST 4.0 Wrapper' },
  9: { en: 'DAAST 1.0', uk: 'DAAST 1.0', ru: 'DAAST 1.0' },
  10: { en: 'DAAST 1.0 Wrapper', uk: 'DAAST 1.0 Wrapper', ru: 'DAAST 1.0 Wrapper' },
  11: { en: 'VAST 4.1', uk: 'VAST 4.1', ru: 'VAST 4.1' },
  12: { en: 'VAST 4.1 Wrapper', uk: 'VAST 4.1 Wrapper', ru: 'VAST 4.1 Wrapper' },
  13: { en: 'VAST 4.2', uk: 'VAST 4.2', ru: 'VAST 4.2' },
  14: { en: 'VAST 4.2 Wrapper', uk: 'VAST 4.2 Wrapper', ru: 'VAST 4.2 Wrapper' },
};

/** @type {EnumTable} */
const TABLE_LINEARITY = {
  1: { en: 'Linear / In-Stream', uk: 'Лінійне (In-Stream)', ru: 'Линейное (In-Stream)' },
  2: { en: 'Non-Linear / Overlay', uk: 'Нелінійне / Оверлей', ru: 'Нелинейное / Оверлей' },
};

/** @type {EnumTable} */
const TABLE_VIDEO_PLACEMENT = {
  1: { en: 'In-Stream', uk: 'In-Stream (у відеопотоці)', ru: 'In-Stream (в видеопотоке)' },
  2: { en: 'In-Banner', uk: 'In-Banner (у банері)', ru: 'In-Banner (в баннере)' },
  3: { en: 'In-Article', uk: 'In-Article (у статті)', ru: 'In-Article (в статье)' },
  4: { en: 'In-Feed', uk: 'In-Feed (у стрічці)', ru: 'In-Feed (в ленте)' },
  5: {
    en: 'Interstitial / Slider / Floating',
    uk: 'Інтерстиціал / Слайдер / Плаваючий',
    ru: 'Интерстициал / Слайдер / Плавающий',
  },
};

/** @type {EnumTable} */
const TABLE_VIDEO_PLCMT = {
  1: { en: 'Instream', uk: 'Instream (основний відеопотік)', ru: 'Instream (основной видеопоток)' },
  2: {
    en: 'Accompanying Content',
    uk: 'Супровідний контент (Accompanying Content)',
    ru: 'Сопровождающий контент (Accompanying Content)',
  },
  3: { en: 'Interstitial', uk: 'Інтерстиціал', ru: 'Интерстициал' },
  4: {
    en: 'No Content / Standalone',
    uk: 'Без контенту / Окремий плеєр',
    ru: 'Без контента / Отдельный плеер',
  },
};

/** @type {EnumTable} */
const TABLE_PLAYBACK_METHOD = {
  1: {
    en: 'Page Load, Sound On',
    uk: 'Завантаження сторінки, зі звуком',
    ru: 'Загрузка страницы, со звуком',
  },
  2: {
    en: 'Page Load, Sound Off',
    uk: 'Завантаження сторінки, без звуку',
    ru: 'Загрузка страницы, без звука',
  },
  3: { en: 'Click, Sound On', uk: 'Клік, зі звуком', ru: 'Клик, со звуком' },
  4: {
    en: 'Mouse-Over, Sound On',
    uk: 'Наведення миші, зі звуком',
    ru: 'Наведение мыши, со звуком',
  },
  5: {
    en: 'Enter Viewport, Sound On',
    uk: 'Поява в області перегляду, зі звуком',
    ru: 'Появление в области просмотра, со звуком',
  },
  6: {
    en: 'Enter Viewport, Sound Off',
    uk: 'Поява в області перегляду, без звуку',
    ru: 'Появление в области просмотра, без звука',
  },
};

/** @type {EnumTable} */
const TABLE_DELIVERY = {
  1: {
    en: 'Streaming',
    uk: 'Потокове передавання (Streaming)',
    ru: 'Потоковая передача (Streaming)',
  },
  2: { en: 'Progressive', uk: 'Прогресивне завантаження', ru: 'Прогрессивная загрузка' },
  3: { en: 'Download', uk: 'Повне завантаження (Download)', ru: 'Полная загрузка (Download)' },
};

/** @type {EnumTable} */
const TABLE_COMPANION_TYPE = {
  1: {
    en: 'Static Resource',
    uk: 'Статичний ресурс (зображення)',
    ru: 'Статический ресурс (изображение)',
  },
  2: { en: 'HTML Resource', uk: 'HTML-ресурс', ru: 'HTML-ресурс' },
  3: { en: 'iframe Resource', uk: 'iframe-ресурс', ru: 'iframe-ресурс' },
};

/** @type {EnumTable} */
const TABLE_AUDIO_FEED = {
  1: { en: 'Music Service', uk: 'Музичний сервіс', ru: 'Музыкальный сервис' },
  2: { en: 'FM/AM Broadcast', uk: 'FM/AM радіомовлення', ru: 'FM/AM радиовещание' },
  3: { en: 'Podcast', uk: 'Подкаст', ru: 'Подкаст' },
};

/** @type {EnumTable} */
const TABLE_NATIVE_CONTEXT = {
  1: { en: 'Content-Centric', uk: 'Контентний контекст', ru: 'Контентный контекст' },
  2: { en: 'Social-Centric', uk: 'Соціальний контекст', ru: 'Социальный контекст' },
  3: { en: 'Product Context', uk: 'Товарний контекст', ru: 'Товарный контекст' },
};

/** @type {EnumTable} */
const TABLE_NATIVE_PLCMTTYPE = {
  1: { en: 'In-Feed', uk: 'У стрічці контенту (In-Feed)', ru: 'В ленте контента (In-Feed)' },
  2: {
    en: 'Atomic Content Unit',
    uk: 'Атомарна одиниця контенту',
    ru: 'Атомарная единица контента',
  },
  3: {
    en: 'Outside Core Content',
    uk: 'Поза основним контентом',
    ru: 'Вне основного контента',
  },
  4: {
    en: 'Recommendation Widget',
    uk: 'Віджет рекомендацій',
    ru: 'Виджет рекомендаций',
  },
};

/** @type {EnumTable} */
const TABLE_NATIVE_IMG_TYPE = {
  1: { en: 'Icon', uk: 'Іконка', ru: 'Иконка' },
  2: { en: 'Brand Logo', uk: 'Логотип бренду', ru: 'Логотип бренда' },
  3: { en: 'Main Image', uk: 'Головне зображення', ru: 'Главное изображение' },
};

/** @type {EnumTable} */
const TABLE_NATIVE_DATA_TYPE = {
  1: { en: 'Sponsored By', uk: 'Спонсор (Sponsored By)', ru: 'Спонсор (Sponsored By)' },
  2: { en: 'Description', uk: 'Опис', ru: 'Описание' },
  3: { en: 'Rating', uk: 'Рейтинг', ru: 'Рейтинг' },
  4: { en: 'Likes', uk: 'Вподобання (Likes)', ru: 'Лайки (Likes)' },
  5: { en: 'Downloads', uk: 'Завантаження (Downloads)', ru: 'Загрузки (Downloads)' },
  6: { en: 'Price', uk: 'Ціна', ru: 'Цена' },
  7: { en: 'Sale Price', uk: 'Акційна ціна', ru: 'Акционная цена' },
  8: { en: 'Phone', uk: 'Телефон', ru: 'Телефон' },
  9: { en: 'Address', uk: 'Адреса', ru: 'Адрес' },
  10: { en: 'Additional Description', uk: 'Додатковий опис', ru: 'Дополнительное описание' },
  11: { en: 'Display URL', uk: 'Відображуваний URL', ru: 'Отображаемый URL' },
  12: { en: 'CTA Text', uk: 'Текст заклику до дії (CTA)', ru: 'Текст призыва к действию (CTA)' },
};

/** @type {EnumTable} */
const TABLE_DEVICE_TYPE = {
  1: {
    en: 'Mobile / Tablet General',
    uk: 'Мобільний / Планшет (загальне)',
    ru: 'Мобильный / Планшет (общее)',
  },
  2: {
    en: 'Personal Computer',
    uk: 'Персональний комп’ютер (ПК)',
    ru: 'Персональный компьютер (ПК)',
  },
  3: { en: 'Connected TV', uk: 'Connected TV (Smart TV)', ru: 'Connected TV (Smart TV)' },
  4: { en: 'Phone', uk: 'Смартфон', ru: 'Смартфон' },
  5: { en: 'Tablet', uk: 'Планшет', ru: 'Планшет' },
  6: { en: 'Connected Device', uk: 'Підключений пристрій', ru: 'Подключённое устройство' },
  7: { en: 'Set-Top Box', uk: 'ТВ-приставка (Set-Top Box)', ru: 'ТВ-приставка (Set-Top Box)' },
  8: { en: 'OOH Device', uk: 'Зовнішній екран (DOOH)', ru: 'Наружный экран (DOOH)' },
};

/** @type {EnumTable} */
const TABLE_CONNECTION_TYPE = {
  0: { en: 'Unknown', uk: 'Невідомо', ru: 'Неизвестно' },
  1: { en: 'Ethernet', uk: 'Ethernet (дротове)', ru: 'Ethernet (проводное)' },
  2: { en: 'WiFi', uk: 'Wi-Fi', ru: 'Wi-Fi' },
  3: {
    en: 'Cellular Unknown',
    uk: 'Стільникова мережа (невідомо)',
    ru: 'Сотовая сеть (неизвестно)',
  },
  4: { en: 'Cellular 2G', uk: 'Стільникова мережа 2G', ru: 'Сотовая сеть 2G' },
  5: { en: 'Cellular 3G', uk: 'Стільникова мережа 3G', ru: 'Сотовая сеть 3G' },
  6: { en: 'Cellular 4G/LTE', uk: 'Стільникова мережа 4G/LTE', ru: 'Сотовая сеть 4G/LTE' },
  7: { en: 'Cellular 5G', uk: 'Стільникова мережа 5G', ru: 'Сотовая сеть 5G' },
};

/** @type {EnumTable} */
const TABLE_GEO_TYPE = {
  1: {
    en: 'GPS / Location Services',
    uk: 'GPS / Сервіси геолокації',
    ru: 'GPS / Сервисы геолокации',
  },
  2: { en: 'IP Address', uk: 'За IP-адресою', ru: 'По IP-адресу' },
  3: { en: 'User Provided', uk: 'Надано користувачем', ru: 'Указано пользователем' },
};

/** @type {EnumTable} */
const TABLE_IP_SERVICE = {
  1: { en: 'ip2location', uk: 'ip2location', ru: 'ip2location' },
  2: { en: 'Neustar', uk: 'Neustar', ru: 'Neustar' },
  3: { en: 'MaxMind', uk: 'MaxMind', ru: 'MaxMind' },
  4: { en: 'NetAcuity', uk: 'NetAcuity', ru: 'NetAcuity' },
};

/** @type {EnumTable} */
const TABLE_JS = {
  0: { en: 'JS Disabled', uk: 'JavaScript вимкнено', ru: 'JavaScript отключён' },
  1: { en: 'JS Enabled', uk: 'JavaScript увімкнено', ru: 'JavaScript включён' },
};

/** @type {EnumTable} */
const TABLE_DNT = {
  0: { en: 'Do Not Track Off', uk: 'Do Not Track вимкнено', ru: 'Do Not Track отключён' },
  1: { en: 'Do Not Track Enabled', uk: 'Do Not Track увімкнено', ru: 'Do Not Track включён' },
};

/** @type {EnumTable} */
const TABLE_LMT = {
  0: {
    en: 'Limit Ad Tracking Off',
    uk: 'Обмеження трекінгу (LMT) вимкнено',
    ru: 'Ограничение трекинга (LMT) отключено',
  },
  1: {
    en: 'Limit Ad Tracking Enabled',
    uk: 'Обмеження трекінгу (LMT) увімкнено',
    ru: 'Ограничение трекинга (LMT) включено',
  },
};

/** @type {EnumTable} */
const TABLE_COPPA = {
  0: {
    en: 'Not Child-Directed',
    uk: 'Не для дитячої аудиторії (COPPA = 0)',
    ru: 'Не для детской аудитории (COPPA = 0)',
  },
  1: {
    en: 'COPPA Child-Directed',
    uk: 'Дитяча аудиторія (COPPA)',
    ru: 'Детская аудитория (COPPA)',
  },
};

/** @type {EnumTable} */
const TABLE_GDPR = {
  0: { en: 'GDPR Does Not Apply', uk: 'GDPR не застосовується', ru: 'GDPR не применяется' },
  1: { en: 'GDPR Applies', uk: 'Застосовується GDPR', ru: 'Применяется GDPR' },
};

/** @type {EnumTable} */
const TABLE_NBR = {
  0: { en: 'Unknown Error', uk: 'Невідома помилка', ru: 'Неизвестная ошибка' },
  1: { en: 'Technical Error', uk: 'Технічна помилка', ru: 'Техническая ошибка' },
  2: { en: 'Invalid Request', uk: 'Некоректний запит', ru: 'Некорректный запрос' },
  3: { en: 'Known Web Spider', uk: 'Відомий веб-павук / бот', ru: 'Известный веб-паук / бот' },
  4: {
    en: 'Suspected Non-Human Traffic',
    uk: 'Підозра на нелюдський трафік (IVT)',
    ru: 'Подозрение на нечеловеческий трафик (IVT)',
  },
  5: {
    en: 'Cloud / Data Center / Proxy IP',
    uk: 'IP дата-центру / хмари / проксі',
    ru: 'IP дата-центра / облака / прокси',
  },
  6: {
    en: 'Unsupported Device',
    uk: 'Непідтримуваний пристрій',
    ru: 'Неподдерживаемое устройство',
  },
  7: {
    en: 'Blocked Publisher or Site',
    uk: 'Заблокований паблішер або сайт',
    ru: 'Заблокированный паблишер или сайт',
  },
  8: {
    en: 'Unmatched User',
    uk: 'Користувача не зіставлено (No Cookie Match)',
    ru: 'Пользователь не сопоставлен (No Cookie Match)',
  },
  9: {
    en: 'Daily User Cap Met',
    uk: 'Досягнуто денного ліміту на користувача',
    ru: 'Достигнут дневной лимит на пользователя',
  },
  10: {
    en: 'Daily Domain Cap Met',
    uk: 'Досягнуто денного ліміту на домен',
    ru: 'Достигнут дневной лимит на домен',
  },
};

/** @type {EnumTable} */
const TABLE_MTYPE = {
  1: { en: 'Banner', uk: 'Банер', ru: 'Баннер' },
  2: { en: 'Video', uk: 'Відео', ru: 'Видео' },
  3: { en: 'Audio', uk: 'Аудіо', ru: 'Аудио' },
  4: { en: 'Native', uk: 'Нативна реклама', ru: 'Нативная реклама' },
};

/**
 * Normalize locale to 'en' | 'uk' | 'ru'.
 * @param {string} [locale]
 * @returns {SupportedLocale}
 */
function normalizeLocale(locale) {
  if (locale === 'uk' || locale === 'ru' || locale === 'en') return locale;
  return 'en';
}

/**
 * Format unknown / vendor-specific numeric code label.
 * @param {number} code
 * @param {SupportedLocale} loc
 * @returns {string}
 */
function formatUnknownLabel(code, loc) {
  if (loc === 'uk') return `Нестандартний / вендорний код (${code})`;
  if (loc === 'ru') return `Нестандартный / вендорный код (${code})`;
  return `Vendor / non-standard code (${code})`;
}

/**
 * Decode a single numeric code via lookup table.
 * @param {number} code
 * @param {EnumTable} table
 * @param {SupportedLocale} loc
 * @returns {DecodedEnumCode}
 */
function decodeFromTable(code, table, loc) {
  const entry = Object.prototype.hasOwnProperty.call(table, code) ? table[code] : null;
  if (entry) {
    return { code, label: entry[loc] || entry.en };
  }
  return { code, label: formatUnknownLabel(code, loc), unknown: true };
}

/**
 * Special decoder for video/audio startdelay.
 * @param {number} code
 * @param {SupportedLocale} loc
 * @returns {DecodedEnumCode}
 */
function decodeStartDelay(code, loc) {
  if (code === 0) {
    return {
      code,
      label:
        loc === 'uk' ? 'Пре-рол (перед відео)' : loc === 'ru' ? 'Пре-ролл (до видео)' : 'Pre-Roll',
    };
  }
  if (code === -1) {
    return {
      code,
      label:
        loc === 'uk' ? 'Загальний мід-рол' : loc === 'ru' ? 'Общий мид-ролл' : 'Generic Mid-Roll',
    };
  }
  if (code === -2) {
    return {
      code,
      label:
        loc === 'uk'
          ? 'Загальний пост-рол'
          : loc === 'ru'
            ? 'Общий пост-ролл'
            : 'Generic Post-Roll',
    };
  }
  if (code > 0) {
    return {
      code,
      label:
        loc === 'uk'
          ? `Мід-рол на ${code} с`
          : loc === 'ru'
            ? `Мид-ролл на ${code} с`
            : `Mid-Roll at ${code}s`,
    };
  }
  return { code, label: formatUnknownLabel(code, loc), unknown: true };
}

/**
 * Safely parse JSON when given a JSON object string.
 * @param {unknown} val
 * @returns {Record<string, any> | null}
 */
function tryParseJsonObj(val) {
  if (isObj(val)) return val;
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return isObj(parsed) ? parsed : null;
  } catch (_err) {
    return null;
  }
}

/**
 * Join JSON path segments cleanly.
 * @param {string} base
 * @param {string} rel
 * @returns {string}
 */
function joinPath(base, rel) {
  return base ? `${base}.${rel}` : rel;
}

/**
 * Build collector helper bound to locale and group buckets.
 * @param {SupportedLocale} loc
 */
function createCollector(loc) {
  /** @type {Record<string, DecodedEnumItem[]>} */
  const buckets = Object.create(null);
  for (const id of GROUP_ORDER) buckets[id] = [];

  /**
   * @param {string} groupId
   * @param {'request' | 'response'} side
   * @param {string} path
   * @param {string} field
   * @param {unknown} rawVal
   * @param {(code: number, loc: SupportedLocale) => DecodedEnumCode} decoder
   * @param {{ allowArray?: boolean, allowScalar?: boolean }} [opts]
   */
  function pushField(groupId, side, path, field, rawVal, decoder, opts) {
    if (rawVal === undefined || rawVal === null) return;
    const allowArray = !opts || opts.allowArray !== false;
    const allowScalar = !opts || opts.allowScalar !== false;

    if (Array.isArray(rawVal)) {
      if (!allowArray) return;
      const nums = rawVal.filter((v) => isNum(v));
      if (!nums.length) return;
      const decoded = nums.map((code) => decoder(code, loc));
      buckets[groupId].push({ side, path, field, raw: nums, decoded });
      return;
    }

    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && allowScalar) {
      const decoded = [decoder(rawVal, loc)];
      buckets[groupId].push({ side, path, field, raw: rawVal, decoded });
    }
  }

  /**
   * @param {string} groupId
   * @param {'request' | 'response'} side
   * @param {string} path
   * @param {string} field
   * @param {unknown} rawVal
   * @param {EnumTable} table
   * @param {{ allowArray?: boolean, allowScalar?: boolean }} [opts]
   */
  function add(groupId, side, path, field, rawVal, table, opts) {
    pushField(groupId, side, path, field, rawVal, (c, l) => decodeFromTable(c, table, l), opts);
  }

  /**
   * @param {string} groupId
   * @param {'request' | 'response'} side
   * @param {string} path
   * @param {string} field
   * @param {unknown} rawVal
   */
  function addStartDelay(groupId, side, path, field, rawVal) {
    pushField(groupId, side, path, field, rawVal, decodeStartDelay, {
      allowArray: false,
      allowScalar: true,
    });
  }

  /** @returns {DecodedEnumsResult} */
  function build() {
    /** @type {DecodedEnumGroup[]} */
    const groups = [];
    let total = 0;
    for (const id of GROUP_ORDER) {
      const items = buckets[id];
      if (!items.length) continue;
      for (const item of items) {
        total += item.decoded.length;
      }
      const titles = GROUP_TITLES[id];
      groups.push({
        id,
        title: (titles && (titles[loc] || titles.en)) || id,
        items,
      });
    }
    return { total, groups };
  }

  return { add, addStartDelay, build };
}

/**
 * Walk a Native 1.x request or response object.
 * @param {ReturnType<createCollector>} col
 * @param {'request' | 'response'} side
 * @param {Record<string, any>} rawNative
 * @param {string} basePath
 */
function walkNativeObject(col, side, rawNative, basePath) {
  if (!isObj(rawNative)) return;
  const hasWrapper = isObj(rawNative.native);
  const inner = hasWrapper ? rawNative.native : rawNative;
  const innerPath = hasWrapper ? joinPath(basePath, 'native') : basePath;

  if (side === 'request') {
    col.add(
      'native',
      side,
      joinPath(innerPath, 'context'),
      'context',
      inner.context,
      TABLE_NATIVE_CONTEXT,
    );
    col.add(
      'native',
      side,
      joinPath(innerPath, 'plcmttype'),
      'plcmttype',
      inner.plcmttype,
      TABLE_NATIVE_PLCMTTYPE,
    );
  }

  const assets = Array.isArray(inner.assets)
    ? inner.assets
    : Array.isArray(inner.asset)
      ? inner.asset
      : null;
  if (!assets) return;

  const assetsKey = Array.isArray(inner.assets) ? 'assets' : 'asset';
  assets.forEach((asset, idx) => {
    if (!isObj(asset)) return;
    const ap = joinPath(innerPath, `${assetsKey}[${idx}]`);
    if (isObj(asset.img)) {
      col.add(
        'native',
        side,
        joinPath(ap, 'img.type'),
        'type',
        asset.img.type,
        TABLE_NATIVE_IMG_TYPE,
      );
    }
    if (isObj(asset.data)) {
      col.add(
        'native',
        side,
        joinPath(ap, 'data.type'),
        'type',
        asset.data.type,
        TABLE_NATIVE_DATA_TYPE,
      );
    }
    if (isObj(asset.video)) {
      walkVideoObject(col, side, asset.video, joinPath(ap, 'video'));
    }
  });
}

/**
 * Walk a 2.x or AdCOM video object.
 * @param {ReturnType<createCollector>} col
 * @param {'request' | 'response'} side
 * @param {Record<string, any>} video
 * @param {string} vp
 */
function walkVideoObject(col, side, video, vp) {
  if (!isObj(video)) return;
  col.add('impression', side, joinPath(vp, 'pos'), 'pos', video.pos, TABLE_POS);
  col.add('media', side, joinPath(vp, 'protocols'), 'protocols', video.protocols, TABLE_PROTOCOLS);
  col.add('media', side, joinPath(vp, 'protocol'), 'protocol', video.protocol, TABLE_PROTOCOLS);
  col.add('media', side, joinPath(vp, 'ctype'), 'ctype', video.ctype, TABLE_PROTOCOLS);
  col.add('media', side, joinPath(vp, 'linearity'), 'linearity', video.linearity, TABLE_LINEARITY);
  col.add('media', side, joinPath(vp, 'linear'), 'linear', video.linear, TABLE_LINEARITY);
  col.addStartDelay('media', side, joinPath(vp, 'startdelay'), 'startdelay', video.startdelay);
  col.addStartDelay('media', side, joinPath(vp, 'delay'), 'delay', video.delay);
  col.add(
    'media',
    side,
    joinPath(vp, 'placement'),
    'placement',
    video.placement,
    TABLE_VIDEO_PLACEMENT,
  );
  col.add('media', side, joinPath(vp, 'ptype'), 'ptype', video.ptype, TABLE_VIDEO_PLACEMENT);
  col.add('media', side, joinPath(vp, 'plcmt'), 'plcmt', video.plcmt, TABLE_VIDEO_PLCMT);
  col.add(
    'media',
    side,
    joinPath(vp, 'playbackmethod'),
    'playbackmethod',
    video.playbackmethod,
    TABLE_PLAYBACK_METHOD,
  );
  col.add(
    'media',
    side,
    joinPath(vp, 'playmethod'),
    'playmethod',
    video.playmethod,
    TABLE_PLAYBACK_METHOD,
  );
  col.add('media', side, joinPath(vp, 'delivery'), 'delivery', video.delivery, TABLE_DELIVERY);
  col.add(
    'media',
    side,
    joinPath(vp, 'companiontype'),
    'companiontype',
    video.companiontype,
    TABLE_COMPANION_TYPE,
  );
  col.add(
    'media',
    side,
    joinPath(vp, 'comptype'),
    'comptype',
    video.comptype,
    TABLE_COMPANION_TYPE,
  );
  col.add('impression', side, joinPath(vp, 'battr'), 'battr', video.battr, TABLE_BATTR);
  col.add('impression', side, joinPath(vp, 'api'), 'api', video.api, TABLE_API);
}

/**
 * Walk a 2.x or AdCOM audio object.
 * @param {ReturnType<createCollector>} col
 * @param {'request' | 'response'} side
 * @param {Record<string, any>} audio
 * @param {string} ap
 */
function walkAudioObject(col, side, audio, ap) {
  if (!isObj(audio)) return;
  col.add('media', side, joinPath(ap, 'protocols'), 'protocols', audio.protocols, TABLE_PROTOCOLS);
  col.add('media', side, joinPath(ap, 'ctype'), 'ctype', audio.ctype, TABLE_PROTOCOLS);
  col.add('media', side, joinPath(ap, 'delivery'), 'delivery', audio.delivery, TABLE_DELIVERY);
  col.add('media', side, joinPath(ap, 'feed'), 'feed', audio.feed, TABLE_AUDIO_FEED);
  col.addStartDelay('media', side, joinPath(ap, 'startdelay'), 'startdelay', audio.startdelay);
  col.addStartDelay('media', side, joinPath(ap, 'delay'), 'delay', audio.delay);
  col.add(
    'media',
    side,
    joinPath(ap, 'companiontype'),
    'companiontype',
    audio.companiontype,
    TABLE_COMPANION_TYPE,
  );
  col.add('impression', side, joinPath(ap, 'battr'), 'battr', audio.battr, TABLE_BATTR);
  col.add('impression', side, joinPath(ap, 'api'), 'api', audio.api, TABLE_API);
}

/**
 * Walk device & regs context (shared by 2.x root and 3.0 context).
 * @param {ReturnType<createCollector>} col
 * @param {Record<string, any>} ctx
 * @param {string} base
 */
function walkContext(col, ctx, base) {
  if (!isObj(ctx)) return;

  if (isObj(ctx.device)) {
    const dev = ctx.device;
    const dp = joinPath(base, 'device');
    col.add(
      'device',
      'request',
      joinPath(dp, 'devicetype'),
      'devicetype',
      dev.devicetype,
      TABLE_DEVICE_TYPE,
    );
    col.add('device', 'request', joinPath(dp, 'type'), 'type', dev.type, TABLE_DEVICE_TYPE);
    col.add(
      'device',
      'request',
      joinPath(dp, 'connectiontype'),
      'connectiontype',
      dev.connectiontype,
      TABLE_CONNECTION_TYPE,
    );
    col.add(
      'device',
      'request',
      joinPath(dp, 'conntype'),
      'conntype',
      dev.conntype,
      TABLE_CONNECTION_TYPE,
    );
    col.add('device', 'request', joinPath(dp, 'js'), 'js', dev.js, TABLE_JS);
    col.add('device', 'request', joinPath(dp, 'dnt'), 'dnt', dev.dnt, TABLE_DNT);
    col.add('device', 'request', joinPath(dp, 'lmt'), 'lmt', dev.lmt, TABLE_LMT);

    if (isObj(dev.geo)) {
      const gp = joinPath(dp, 'geo');
      col.add('device', 'request', joinPath(gp, 'type'), 'type', dev.geo.type, TABLE_GEO_TYPE);
      col.add(
        'device',
        'request',
        joinPath(gp, 'ipservice'),
        'ipservice',
        dev.geo.ipservice,
        TABLE_IP_SERVICE,
      );
    }
  }

  if (isObj(ctx.regs)) {
    const regs = ctx.regs;
    const rp = joinPath(base, 'regs');
    col.add('regs', 'request', joinPath(rp, 'coppa'), 'coppa', regs.coppa, TABLE_COPPA);
    col.add('regs', 'request', joinPath(rp, 'gdpr'), 'gdpr', regs.gdpr, TABLE_GDPR);
    if (isObj(regs.ext)) {
      col.add('regs', 'request', joinPath(rp, 'ext.gdpr'), 'gdpr', regs.ext.gdpr, TABLE_GDPR);
    }
  }
}

/**
 * Walk a BidRequest (OpenRTB 2.x or 3.0).
 * @param {ReturnType<createCollector>} col
 * @param {Record<string, any>} req
 */
function walkRequest(col, req) {
  if (!isObj(req)) return;

  const is30Env = isObj(req.openrtb) && isObj(req.openrtb.request);
  const body = is30Env ? req.openrtb.request : req;
  const base = is30Env ? 'openrtb.request' : '';

  col.add('auction', 'request', joinPath(base, 'at'), 'at', body.at, TABLE_AT);
  col.add('auction', 'request', joinPath(base, 'test'), 'test', body.test, TABLE_TEST);
  col.add('auction', 'request', joinPath(base, 'allimps'), 'allimps', body.allimps, TABLE_ALLIMPS);

  if (isObj(body.source)) {
    col.add(
      'auction',
      'request',
      joinPath(base, 'source.fd'),
      'fd',
      body.source.fd,
      TABLE_SOURCE_FD,
    );
  }

  // 2.x impressions
  if (Array.isArray(body.imp)) {
    body.imp.forEach((imp, idx) => {
      if (!isObj(imp)) return;
      const ip = joinPath(base, `imp[${idx}]`);
      col.add('impression', 'request', joinPath(ip, 'instl'), 'instl', imp.instl, TABLE_INSTL);
      col.add('impression', 'request', joinPath(ip, 'secure'), 'secure', imp.secure, TABLE_SECURE);
      col.add('impression', 'request', joinPath(ip, 'rwdd'), 'rwdd', imp.rwdd, TABLE_RWDD);
      col.add('impression', 'request', joinPath(ip, 'ssai'), 'ssai', imp.ssai, TABLE_SSAI);

      if (isObj(imp.banner)) {
        const bp = joinPath(ip, 'banner');
        col.add('impression', 'request', joinPath(bp, 'pos'), 'pos', imp.banner.pos, TABLE_POS);
        col.add(
          'impression',
          'request',
          joinPath(bp, 'btype'),
          'btype',
          imp.banner.btype,
          TABLE_BTYPE,
        );
        col.add(
          'impression',
          'request',
          joinPath(bp, 'battr'),
          'battr',
          imp.banner.battr,
          TABLE_BATTR,
        );
        col.add('impression', 'request', joinPath(bp, 'api'), 'api', imp.banner.api, TABLE_API);
      }

      if (isObj(imp.video)) {
        walkVideoObject(col, 'request', imp.video, joinPath(ip, 'video'));
      }

      if (isObj(imp.audio)) {
        walkAudioObject(col, 'request', imp.audio, joinPath(ip, 'audio'));
      }

      if (isObj(imp.native)) {
        const np = joinPath(ip, 'native');
        col.add(
          'impression',
          'request',
          joinPath(np, 'battr'),
          'battr',
          imp.native.battr,
          TABLE_BATTR,
        );
        col.add('impression', 'request', joinPath(np, 'api'), 'api', imp.native.api, TABLE_API);
        const parsedNative = tryParseJsonObj(imp.native.request);
        if (parsedNative) {
          walkNativeObject(col, 'request', parsedNative, joinPath(np, 'request'));
        }
      }
    });
  }

  // 3.0 AdCOM items
  if (Array.isArray(body.item)) {
    body.item.forEach((item, idx) => {
      if (!isObj(item) || !isObj(item.spec) || !isObj(item.spec.placement)) return;
      const pl = item.spec.placement;
      const pp = joinPath(base, `item[${idx}].spec.placement`);

      col.add('impression', 'request', joinPath(pp, 'secure'), 'secure', pl.secure, TABLE_SECURE);
      col.add('impression', 'request', joinPath(pp, 'ssai'), 'ssai', pl.ssai, TABLE_SSAI);
      col.add('impression', 'request', joinPath(pp, 'reward'), 'reward', pl.reward, TABLE_RWDD);

      if (isObj(pl.display)) {
        const dp = joinPath(pp, 'display');
        col.add(
          'impression',
          'request',
          joinPath(dp, 'instl'),
          'instl',
          pl.display.instl,
          TABLE_INSTL,
        );
        col.add('impression', 'request', joinPath(dp, 'pos'), 'pos', pl.display.pos, TABLE_POS);
        col.add(
          'impression',
          'request',
          joinPath(dp, 'btype'),
          'btype',
          pl.display.btype,
          TABLE_BTYPE,
        );
        col.add(
          'impression',
          'request',
          joinPath(dp, 'battr'),
          'battr',
          pl.display.battr,
          TABLE_BATTR,
        );
        col.add('impression', 'request', joinPath(dp, 'api'), 'api', pl.display.api, TABLE_API);
        if (isObj(pl.display.nativefmt)) {
          walkNativeObject(col, 'request', pl.display.nativefmt, joinPath(dp, 'nativefmt'));
        }
      }

      if (isObj(pl.video)) {
        walkVideoObject(col, 'request', pl.video, joinPath(pp, 'video'));
      }

      if (isObj(pl.audio)) {
        walkAudioObject(col, 'request', pl.audio, joinPath(pp, 'audio'));
      }

      if (isObj(pl.native)) {
        const np = joinPath(pp, 'native');
        if (pl.native.request !== undefined) {
          const parsedNative = tryParseJsonObj(pl.native.request);
          if (parsedNative) walkNativeObject(col, 'request', parsedNative, joinPath(np, 'request'));
        } else {
          walkNativeObject(col, 'request', pl.native, np);
        }
      }
    });
  }

  // Root-level context (2.x device/regs) and 3.0 context object
  walkContext(col, body, base);
  if (isObj(body.context)) {
    walkContext(col, body.context, joinPath(base, 'context'));
  }
}

/**
 * Walk a BidResponse (OpenRTB 2.x or 3.0).
 * @param {ReturnType<createCollector>} col
 * @param {Record<string, any>} res
 */
function walkResponse(col, res) {
  if (!isObj(res)) return;

  const is30Env = isObj(res.openrtb) && isObj(res.openrtb.response);
  const body = is30Env ? res.openrtb.response : res;
  const base = is30Env ? 'openrtb.response' : '';

  col.add('response', 'response', joinPath(base, 'nbr'), 'nbr', body.nbr, TABLE_NBR);

  if (!Array.isArray(body.seatbid)) return;
  body.seatbid.forEach((sb, sbi) => {
    if (!isObj(sb) || !Array.isArray(sb.bid)) return;
    sb.bid.forEach((bid, bi) => {
      if (!isObj(bid)) return;
      const bp = joinPath(base, `seatbid[${sbi}].bid[${bi}]`);

      col.add('impression', 'response', joinPath(bp, 'attr'), 'attr', bid.attr, TABLE_BATTR);
      col.add('impression', 'response', joinPath(bp, 'apis'), 'apis', bid.apis, TABLE_API);
      col.add('impression', 'response', joinPath(bp, 'api'), 'api', bid.api, TABLE_API);
      col.add(
        'media',
        'response',
        joinPath(bp, 'protocol'),
        'protocol',
        bid.protocol,
        TABLE_PROTOCOLS,
      );
      col.add('response', 'response', joinPath(bp, 'mtype'), 'mtype', bid.mtype, TABLE_MTYPE);

      // 3.0 AdCOM bid.media.ad
      if (isObj(bid.media) && isObj(bid.media.ad)) {
        const ad = bid.media.ad;
        const adp = joinPath(bp, 'media.ad');
        col.add('impression', 'response', joinPath(adp, 'attr'), 'attr', ad.attr, TABLE_BATTR);
        if (isObj(ad.display)) {
          col.add(
            'impression',
            'response',
            joinPath(adp, 'display.api'),
            'api',
            ad.display.api,
            TABLE_API,
          );
          if (isObj(ad.display.native)) {
            walkNativeObject(col, 'response', ad.display.native, joinPath(adp, 'display.native'));
          }
        }
        if (isObj(ad.video)) {
          col.add(
            'media',
            'response',
            joinPath(adp, 'video.ctype'),
            'ctype',
            ad.video.ctype,
            TABLE_PROTOCOLS,
          );
          col.add(
            'impression',
            'response',
            joinPath(adp, 'video.api'),
            'api',
            ad.video.api,
            TABLE_API,
          );
        }
        if (isObj(ad.audio)) {
          col.add(
            'media',
            'response',
            joinPath(adp, 'audio.ctype'),
            'ctype',
            ad.audio.ctype,
            TABLE_PROTOCOLS,
          );
          col.add(
            'impression',
            'response',
            joinPath(adp, 'audio.api'),
            'api',
            ad.audio.api,
            TABLE_API,
          );
        }
      }

      // Structured bid.native
      if (isObj(bid.native)) {
        walkNativeObject(col, 'response', bid.native, joinPath(bp, 'native'));
      }

      // Embedded JSON Native inside bid.adm
      const parsedAdm = tryParseJsonObj(bid.adm);
      if (parsedAdm) {
        walkNativeObject(col, 'response', parsedAdm, joinPath(bp, 'adm'));
      }
    });
  });
}

/**
 * Extract and decode all standard OpenRTB / AdCOM numeric enum fields
 * present in a BidRequest and/or BidResponse.
 *
 * @param {unknown} req
 * @param {unknown} [res]
 * @param {string} [locale='en']
 * @returns {DecodedEnumsResult}
 */
function extractDecodedEnums(req, res, locale = 'en') {
  const loc = normalizeLocale(locale);
  const col = createCollector(loc);

  if (isObj(req)) walkRequest(col, req);
  if (isObj(res)) walkResponse(col, res);

  return col.build();
}

module.exports = {
  extractDecodedEnums,
  GROUP_ORDER,
  GROUP_TITLES,
};
