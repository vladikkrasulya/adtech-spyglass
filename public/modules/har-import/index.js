/* ============================================================
   public/modules/har-import/index.js — HAR & NDJSON Batch Importer
   modal + Prebid Server (ext.prebid) diagnostic panel.

   ES module that also exposes window.OrtbtoolsHarImport for
   cross-module compatibility.
   ============================================================ */
import { $, escapeHtml, toast } from '/core/utils.js';
import { parseTrafficBundle, inspectPrebidExt } from '/modules/har-import/parser.js';

const STRINGS = {
  en: {
    modal_title: 'Import HAR / NDJSON Bundle',
    close_label: 'Close',
    privacy_note:
      'Parsed in browser memory — only the transaction you load is sent to /api/analyze',
    dropzone_title: 'Drop a .har, .ndjson, .jsonl, .log, or .json file here',
    dropzone_btn: 'Choose file',
    paste_label: 'Or paste HAR JSON / NDJSON / log lines',
    paste_placeholder: 'Paste HAR 1.2 JSON or NDJSON / timestamp-prefixed OpenRTB log lines…',
    btn_parse: 'Parse bundle',
    btn_clear: 'Clear',
    btn_load: 'Load',
    filter_placeholder: 'Filter by host, path, bidder, req id…',
    filter_all: 'All',
    kind_ortb_pair: 'OpenRTB',
    kind_prebid_pbs: 'Prebid PBS',
    kind_vast: 'VAST',
    kind_no_bid: 'No-Bid',
    kind_request_only: 'Req only',
    kind_response_only: 'Res only',
    summary_stats: '{count} transactions from {scanned} {format} entries',
    col_host: 'Host / Path',
    col_kind: 'Kind & Bidders',
    col_counts: 'Imps / Bids',
    col_status: 'HTTP Status',
    col_latency: 'Latency',
    col_action: 'Action',
    no_matches: 'No AdTech, OpenRTB, Prebid, or VAST transactions matched in this bundle.',
    no_filtered_rows: 'No transactions match the active filter.',
    err_empty: 'Paste a HAR / NDJSON bundle or drop a file first.',
    err_read_file: 'Unable to read the selected file.',
    toast_loaded: 'Transaction loaded into Inspector',
    prebid_title: 'Prebid Server / ext.prebid Diagnostics',
    prebid_empty:
      'No Prebid.js or Prebid Server (ext.prebid, responsetimemillis, or bidder errors) detected in this transaction.',
    prebid_latencies: 'Bidder Latencies',
    prebid_errors: 'Bidder Errors & Timeouts',
    prebid_warnings: 'Bidder Warnings',
    prebid_matrix: 'Impression → Bidder Matrix',
    prebid_targeting: 'Ad-Server Targeting (hb_*)',
    prebid_aliases: 'Aliases',
    prebid_stored_req: 'Stored Request',
    prebid_cache_on: 'Cache: On',
    prebid_cache_off: 'Cache: Off',
    prebid_targeting_on: 'Targeting: On',
    prebid_targeting_off: 'Targeting: Off',
    prebid_no_bidders: 'No bidders configured',
    prebid_no_targeting_keys: 'No hb_* targeting keys attached',
    prebid_deal: 'Deal',
  },
  uk: {
    modal_title: 'Імпорт пакету HAR / NDJSON',
    close_label: 'Закрити',
    privacy_note:
      'Розбирається в пам’яті браузера — на /api/analyze надсилається лише обрана транзакція',
    dropzone_title: 'Перетягніть файл .har, .ndjson, .jsonl, .log або .json сюди',
    dropzone_btn: 'Обрати файл',
    paste_label: 'Або вставте HAR JSON / NDJSON / рядки логів',
    paste_placeholder: 'Вставте HAR 1.2 JSON або NDJSON / рядки серверних логів з OpenRTB…',
    btn_parse: 'Розібрати пакет',
    btn_clear: 'Очистити',
    btn_load: 'Завантажити',
    filter_placeholder: 'Фільтр за хостом, шляхом, бідером, id…',
    filter_all: 'Усі',
    kind_ortb_pair: 'OpenRTB',
    kind_prebid_pbs: 'Prebid PBS',
    kind_vast: 'VAST',
    kind_no_bid: 'No-Bid',
    kind_request_only: 'Лише запит',
    kind_response_only: 'Лише відповідь',
    summary_stats: '{count} транзакцій з {scanned} записів ({format})',
    col_host: 'Хост / Шлях',
    col_kind: 'Тип і бідери',
    col_counts: 'Imps / Bids',
    col_status: 'HTTP Статус',
    col_latency: 'Затримка',
    col_action: 'Дія',
    no_matches: 'У цьому пакеті не знайдено транзакцій AdTech, OpenRTB, Prebid або VAST.',
    no_filtered_rows: 'Жодна транзакція не відповідає фільтру.',
    err_empty: 'Спочатку вставте текст HAR / NDJSON або оберіть файл.',
    err_read_file: 'Не вдалося прочитати вибраний файл.',
    toast_loaded: 'Транзакцію завантажено в Інспектор',
    prebid_title: 'Діагностика Prebid Server / ext.prebid',
    prebid_empty:
      'У цій транзакції не виявлено маркерів Prebid.js або Prebid Server (ext.prebid, responsetimemillis, помилок бідерів).',
    prebid_latencies: 'Затримки бідерів',
    prebid_errors: 'Помилки та таймаути бідерів',
    prebid_warnings: 'Попередження бідерів',
    prebid_matrix: 'Матриця Impression → Bidder',
    prebid_targeting: 'Таргетинг Ad-Server (hb_*)',
    prebid_aliases: 'Аліаси',
    prebid_stored_req: 'Stored Request',
    prebid_cache_on: 'Кеш: Увімк.',
    prebid_cache_off: 'Кеш: Вимк.',
    prebid_targeting_on: 'Таргетинг: Увімк.',
    prebid_targeting_off: 'Таргетинг: Вимк.',
    prebid_no_bidders: 'Бідери не налаштовані',
    prebid_no_targeting_keys: 'Ключі hb_* відсутні',
    prebid_deal: 'Угода',
  },
  ru: {
    modal_title: 'Импорт пакета HAR / NDJSON',
    close_label: 'Закрыть',
    privacy_note:
      'Разбирается в памяти браузера — на /api/analyze отправляется только выбранная транзакция',
    dropzone_title: 'Перетащите файл .har, .ndjson, .jsonl, .log или .json сюда',
    dropzone_btn: 'Выбрать файл',
    paste_label: 'Или вставьте HAR JSON / NDJSON / строки логов',
    paste_placeholder: 'Вставьте HAR 1.2 JSON или NDJSON / строки серверных логов с OpenRTB…',
    btn_parse: 'Разобрать пакет',
    btn_clear: 'Очистить',
    btn_load: 'Загрузить',
    filter_placeholder: 'Фильтр по хосту, пути, биддеру, id…',
    filter_all: 'Все',
    kind_ortb_pair: 'OpenRTB',
    kind_prebid_pbs: 'Prebid PBS',
    kind_vast: 'VAST',
    kind_no_bid: 'No-Bid',
    kind_request_only: 'Только запрос',
    kind_response_only: 'Только ответ',
    summary_stats: '{count} транзакций из {scanned} записей ({format})',
    col_host: 'Хост / Путь',
    col_kind: 'Тип и биддеры',
    col_counts: 'Imps / Bids',
    col_status: 'HTTP Статус',
    col_latency: 'Задержка',
    col_action: 'Действие',
    no_matches: 'В этом пакете не найдено транзакций AdTech, OpenRTB, Prebid или VAST.',
    no_filtered_rows: 'Ни одна транзакция не соответствует фильтру.',
    err_empty: 'Сначала вставьте текст HAR / NDJSON или выберите файл.',
    err_read_file: 'Не удалось прочитать выбранный файл.',
    toast_loaded: 'Транзакция загружена в Инспектор',
    prebid_title: 'Диагностика Prebid Server / ext.prebid',
    prebid_empty:
      'В этой транзакции не обнаружены маркеры Prebid.js или Prebid Server (ext.prebid, responsetimemillis, ошибки биддеров).',
    prebid_latencies: 'Задержки биддеров',
    prebid_errors: 'Ошибки и таймауты биддеров',
    prebid_warnings: 'Предупреждения биддеров',
    prebid_matrix: 'Матрица Impression → Bidder',
    prebid_targeting: 'Таргетинг Ad-Server (hb_*)',
    prebid_aliases: 'Алиасы',
    prebid_stored_req: 'Stored Request',
    prebid_cache_on: 'Кэш: Вкл.',
    prebid_cache_off: 'Кэш: Выкл.',
    prebid_targeting_on: 'Таргетинг: Вкл.',
    prebid_targeting_off: 'Таргетинг: Выкл.',
    prebid_no_bidders: 'Биддеры не настроены',
    prebid_no_targeting_keys: 'Ключи hb_* отсутствуют',
    prebid_deal: 'Сделка',
  },
};

const KIND_ORDER = [
  'all',
  'prebid-pbs',
  'ortb-pair',
  'vast',
  'no-bid',
  'request-only',
  'response-only',
];

/** @type {AbortController | null} */
let activeModalController = null;

function normalizeLocale(raw) {
  if (raw === 'en' || raw === 'uk' || raw === 'ru') return raw;
  return 'en';
}

function detectLocale() {
  if (typeof window !== 'undefined' && typeof window.tLocale === 'function') {
    return normalizeLocale(window.tLocale());
  }
  if (typeof document !== 'undefined' && document.documentElement) {
    const lang =
      document.documentElement.getAttribute('lang') ||
      document.documentElement.getAttribute('data-lang');
    if (lang === 'en' || lang === 'uk' || lang === 'ru') return lang;
  }
  return 'en';
}

function tr(locale, key, params) {
  const dict = STRINGS[normalizeLocale(locale)] || STRINGS.en;
  const tpl = dict[key] || STRINGS.en[key] || key;
  if (!params) return tpl;
  return tpl.replace(/\{(\w+)\}/g, (_, k) => (params[k] != null ? String(params[k]) : `{${k}}`));
}

function kindLabel(locale, kind) {
  const map = {
    'ortb-pair': 'kind_ortb_pair',
    'prebid-pbs': 'kind_prebid_pbs',
    vast: 'kind_vast',
    'no-bid': 'kind_no_bid',
    'request-only': 'kind_request_only',
    'response-only': 'kind_response_only',
  };
  return tr(locale, map[kind] || 'kind_ortb_pair');
}

function ensureStylesheet() {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.querySelector('link[href*="har-import/styles.css"]');
  if (existing) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/modules/har-import/styles.css';
  link.setAttribute('data-har-import-css', '1');
  document.head.appendChild(link);
}

function safeParseMaybeJson(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function dispatchInputEvent(el) {
  if (!el) return;
  const Ctor =
    (el.ownerDocument && el.ownerDocument.defaultView && el.ownerDocument.defaultView.Event) ||
    (typeof Event === 'function' ? Event : null);
  if (Ctor) {
    el.dispatchEvent(new Ctor('input', { bubbles: true }));
  }
}

async function readFileAsText(file) {
  if (!file) return '';
  if (typeof file.text === 'function') {
    return file.text();
  }
  const ReaderCtor =
    (typeof window !== 'undefined' && window.FileReader) ||
    (typeof FileReader === 'function' ? FileReader : null);
  if (!ReaderCtor) return '';
  return new Promise((resolve, reject) => {
    const reader = new ReaderCtor();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsText(file);
  });
}

function closeHarModal() {
  if (activeModalController) {
    activeModalController.abort();
    activeModalController = null;
  }
  if (typeof window !== 'undefined' && typeof window.closeModal === 'function') {
    window.closeModal();
    return;
  }
  const root = $('modalRoot');
  if (root) root.innerHTML = '';
}

function statusClass(status) {
  if (status == null) return 'is-muted';
  if (status >= 200 && status < 300 && status !== 204) return 'is-ok';
  if (status === 204 || (status >= 300 && status < 400)) return 'is-warn';
  if (status >= 400) return 'is-danger';
  return 'is-muted';
}

function kindBadgeClass(kind) {
  switch (kind) {
    case 'prebid-pbs':
      return 'har-kind--prebid';
    case 'ortb-pair':
      return 'har-kind--ortb';
    case 'vast':
      return 'har-kind--vast';
    case 'no-bid':
      return 'har-kind--nobid';
    default:
      return 'har-kind--single';
  }
}

function formatPrice(topPrice, currency) {
  if (topPrice == null || !Number.isFinite(topPrice)) return '';
  const num = topPrice.toFixed(topPrice >= 10 ? 2 : 3).replace(/\.?0+$/, '');
  return currency ? `${num} ${currency}` : `$${num}`;
}

/**
 * Open the HAR / NDJSON batch importer modal inside `#modalRoot`.
 *
 * @param {{ onSelect?: (tx: any) => void, locale?: string }} [options]
 */
export function openModal(options = {}) {
  const modalRoot = $('modalRoot');
  if (!modalRoot) return;

  ensureStylesheet();

  if (activeModalController) {
    activeModalController.abort();
    activeModalController = null;
  }
  const controller = new AbortController();
  activeModalController = controller;
  const { signal } = controller;

  const locale = normalizeLocale(options.locale || detectLocale());
  const onSelect = typeof options.onSelect === 'function' ? options.onSelect : null;

  modalRoot.innerHTML =
    '<div class="modal-backdrop har-modal-backdrop" data-action="modal-backdrop-close">' +
    '<div class="modal-card modal-card-wide har-modal-card" role="dialog" aria-modal="true" aria-labelledby="harModalTitle">' +
    '<div class="har-modal-header">' +
    '<div class="har-modal-heading">' +
    '<h2 class="modal-title har-modal-title" id="harModalTitle">' +
    escapeHtml(tr(locale, 'modal_title')) +
    '</h2>' +
    '<p class="har-privacy-note">' +
    escapeHtml(tr(locale, 'privacy_note')) +
    '</p>' +
    '</div>' +
    '<button type="button" class="btn btn-ghost btn-sm har-close-btn" data-har-action="close" data-action="modal-close" aria-label="' +
    escapeHtml(tr(locale, 'close_label')) +
    '">×</button>' +
    '</div>' +
    '<div class="har-dropzone" id="harDropzone">' +
    '<input type="file" id="harFileInput" class="har-file-input" accept=".har,.ndjson,.jsonl,.log,.json,application/json,text/plain" />' +
    '<div class="har-dropzone-text">' +
    escapeHtml(tr(locale, 'dropzone_title')) +
    '</div>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-har-action="pick-file">' +
    escapeHtml(tr(locale, 'dropzone_btn')) +
    '</button>' +
    '</div>' +
    '<div class="modal-row har-paste-row">' +
    '<label for="harPasteInput">' +
    escapeHtml(tr(locale, 'paste_label')) +
    '</label>' +
    '<textarea id="harPasteInput" class="har-paste-input" rows="5" placeholder="' +
    escapeHtml(tr(locale, 'paste_placeholder')) +
    '"></textarea>' +
    '<div class="har-toolbar">' +
    '<button type="button" class="btn btn-primary btn-sm" data-har-action="parse">' +
    escapeHtml(tr(locale, 'btn_parse')) +
    '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-har-action="clear">' +
    escapeHtml(tr(locale, 'btn_clear')) +
    '</button>' +
    '</div>' +
    '</div>' +
    '<div id="harErrorBanner" class="har-error-banner" hidden></div>' +
    '<div id="harResults" class="har-results" hidden>' +
    '<div class="har-results-controls">' +
    '<div id="harSummaryStats" class="har-summary-stats"></div>' +
    '<input type="search" id="harFilterInput" class="har-filter-input" placeholder="' +
    escapeHtml(tr(locale, 'filter_placeholder')) +
    '" />' +
    '</div>' +
    '<div id="harKindFilters" class="har-kind-filters"></div>' +
    '<div class="har-table-wrap">' +
    '<table class="har-tx-table">' +
    '<thead><tr>' +
    '<th>' +
    escapeHtml(tr(locale, 'col_host')) +
    '</th>' +
    '<th>' +
    escapeHtml(tr(locale, 'col_kind')) +
    '</th>' +
    '<th>' +
    escapeHtml(tr(locale, 'col_counts')) +
    '</th>' +
    '<th>' +
    escapeHtml(tr(locale, 'col_status')) +
    '</th>' +
    '<th>' +
    escapeHtml(tr(locale, 'col_latency')) +
    '</th>' +
    '<th>' +
    escapeHtml(tr(locale, 'col_action')) +
    '</th>' +
    '</tr></thead>' +
    '<tbody id="harTxTbody"></tbody>' +
    '</table>' +
    '</div>' +
    '</div>' +
    '</div>' +
    '</div>';

  const backdrop = modalRoot.querySelector('.har-modal-backdrop');
  const dropzone = modalRoot.querySelector('#harDropzone');
  const fileInput = modalRoot.querySelector('#harFileInput');
  const pasteInput = modalRoot.querySelector('#harPasteInput');
  const errorBanner = modalRoot.querySelector('#harErrorBanner');
  const resultsWrap = modalRoot.querySelector('#harResults');
  const summaryStatsEl = modalRoot.querySelector('#harSummaryStats');
  const filterInput = modalRoot.querySelector('#harFilterInput');
  const kindFiltersEl = modalRoot.querySelector('#harKindFilters');
  const tbody = modalRoot.querySelector('#harTxTbody');

  /** @type {{ format: string, totalScanned: number, transactions: any[] } | null} */
  let currentBundle = null;
  let activeKind = 'all';
  let activeQuery = '';

  function showError(msg) {
    if (!errorBanner) return;
    errorBanner.textContent = msg;
    errorBanner.hidden = false;
  }

  function hideError() {
    if (!errorBanner) return;
    errorBanner.textContent = '';
    errorBanner.hidden = true;
  }

  function loadTransaction(tx) {
    if (!tx) return;
    const reqEl = $('bidReq');
    const resEl = $('bidRes');
    if (reqEl) {
      reqEl.value = tx.requestText || '';
      dispatchInputEvent(reqEl);
    }
    if (resEl) {
      resEl.value = tx.responseText || '';
      dispatchInputEvent(resEl);
    }

    const targetSide = (tx.requestText || '').trim() ? 'req' : 'res';
    const switchBtns = document.querySelectorAll('.payload-switch-btn');
    let switchedViaButton = false;
    switchBtns.forEach((btn) => {
      if (btn.getAttribute('data-payload') === targetSide) {
        btn.click();
        if (btn.classList.contains('is-active')) {
          switchedViaButton = true;
        }
      }
    });
    if (!switchedViaButton && switchBtns.length > 0) {
      switchBtns.forEach((btn) => {
        const isActive = btn.getAttribute('data-payload') === targetSide;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
      const cardReq = $('cardReq');
      const cardRes = $('cardRes');
      if (cardReq) cardReq.classList.toggle('is-shown', targetSide === 'req');
      if (cardRes) cardRes.classList.toggle('is-shown', targetSide === 'res');
    }

    closeHarModal();
    toast(tr(locale, 'toast_loaded'));
    if (onSelect) onSelect(tx);
    if (typeof window !== 'undefined' && typeof window.runAnalysis === 'function') {
      window.runAnalysis();
    }
  }

  function renderKindFilters() {
    if (!kindFiltersEl || !currentBundle) return;
    const counts = new Map();
    for (const tx of currentBundle.transactions) {
      counts.set(tx.summary.kind, (counts.get(tx.summary.kind) || 0) + 1);
    }
    const chips = [];
    for (const k of KIND_ORDER) {
      const count = k === 'all' ? currentBundle.transactions.length : counts.get(k) || 0;
      if (k !== 'all' && count === 0) continue;
      const label = k === 'all' ? tr(locale, 'filter_all') : kindLabel(locale, k);
      const isSelected = activeKind === k;
      chips.push(
        '<button type="button" class="har-kind-chip' +
          (isSelected ? ' is-active' : '') +
          '" data-har-kind="' +
          escapeHtml(k) +
          '">' +
          escapeHtml(label) +
          ' <span class="har-kind-count">' +
          count +
          '</span></button>',
      );
    }
    kindFiltersEl.innerHTML = chips.join('');
  }

  function renderTableRows() {
    if (!tbody || !currentBundle) return;
    const q = activeQuery.trim().toLowerCase();
    const rows = currentBundle.transactions.filter((tx) => {
      if (activeKind !== 'all' && tx.summary.kind !== activeKind) return false;
      if (!q) return true;
      const haystack = [
        tx.host,
        tx.pathname,
        tx.url,
        tx.method,
        tx.summary.reqId || '',
        tx.summary.kind,
        kindLabel(locale, tx.summary.kind),
        ...tx.summary.bidders,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    if (rows.length === 0) {
      tbody.innerHTML =
        '<tr class="har-empty-row"><td colspan="6">' +
        escapeHtml(tr(locale, 'no_filtered_rows')) +
        '</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map((tx) => {
        const s = tx.summary;
        const bidderHtml = s.bidders.length
          ? s.bidders
              .slice(0, 6)
              .map((b) => '<span class="har-bidder-chip">' + escapeHtml(b) + '</span>')
              .join('') +
            (s.bidders.length > 6
              ? '<span class="har-bidder-more">+' + (s.bidders.length - 6) + '</span>'
              : '')
          : '';
        const priceStr = formatPrice(s.topPrice, s.currency);
        const statusStr = tx.status != null ? String(tx.status) : '—';
        const latencyStr = tx.latencyMs != null ? `${tx.latencyMs} ms` : '—';

        return (
          '<tr class="har-tx-row" data-tx-index="' +
          tx.index +
          '">' +
          '<td class="har-cell-host">' +
          '<div class="har-host-line">' +
          (tx.method ? '<span class="har-method-pill">' + escapeHtml(tx.method) + '</span>' : '') +
          '<span class="har-host-name">' +
          escapeHtml(tx.host || '—') +
          '</span>' +
          '</div>' +
          '<div class="har-path-line">' +
          escapeHtml(tx.pathname || '/') +
          (s.reqId ? ' · #' + escapeHtml(s.reqId) : '') +
          '</div>' +
          '</td>' +
          '<td class="har-cell-kind">' +
          '<div class="har-kind-stack">' +
          '<span class="har-kind-badge ' +
          kindBadgeClass(s.kind) +
          '">' +
          escapeHtml(kindLabel(locale, s.kind)) +
          '</span>' +
          (bidderHtml ? '<div class="har-bidders-wrap">' + bidderHtml + '</div>' : '') +
          '</div>' +
          '</td>' +
          '<td class="har-cell-counts">' +
          '<span class="har-counts-main">' +
          s.impCount +
          ' / ' +
          s.bidCount +
          '</span>' +
          (priceStr ? '<span class="har-price-chip">' + escapeHtml(priceStr) + '</span>' : '') +
          '</td>' +
          '<td class="har-cell-status">' +
          '<span class="har-status-pill ' +
          statusClass(tx.status) +
          '">' +
          escapeHtml(statusStr) +
          '</span>' +
          '</td>' +
          '<td class="har-cell-latency">' +
          escapeHtml(latencyStr) +
          '</td>' +
          '<td class="har-cell-action">' +
          '<button type="button" class="btn btn-ghost btn-sm har-load-btn" data-har-action="load" data-tx-index="' +
          tx.index +
          '">' +
          escapeHtml(tr(locale, 'btn_load')) +
          '</button>' +
          '</td>' +
          '</tr>'
        );
      })
      .join('');
  }

  function parseAndRender() {
    hideError();
    const text = pasteInput ? pasteInput.value : '';
    if (!text.trim()) {
      if (resultsWrap) resultsWrap.hidden = true;
      showError(tr(locale, 'err_empty'));
      return null;
    }

    const res = parseTrafficBundle(text);
    if (!res.ok) {
      if (resultsWrap) resultsWrap.hidden = true;
      showError(res.error);
      return res;
    }

    if (res.transactions.length === 0) {
      if (resultsWrap) resultsWrap.hidden = true;
      showError(tr(locale, 'no_matches'));
      return res;
    }

    currentBundle = res;
    activeKind = 'all';
    activeQuery = '';
    if (filterInput) filterInput.value = '';
    if (summaryStatsEl) {
      summaryStatsEl.textContent = tr(locale, 'summary_stats', {
        count: res.transactions.length,
        scanned: res.totalScanned,
        format: res.format.toUpperCase(),
      });
    }
    if (resultsWrap) resultsWrap.hidden = false;
    renderKindFilters();
    renderTableRows();
    return res;
  }

  async function handleFileSelection(file) {
    if (!file) return;
    try {
      const content = await readFileAsText(file);
      if (pasteInput) pasteInput.value = content;
      parseAndRender();
    } catch {
      showError(tr(locale, 'err_read_file'));
    }
  }

  document.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Escape') {
        closeHarModal();
      }
    },
    { signal },
  );

  if (backdrop) {
    backdrop.addEventListener(
      'click',
      (ev) => {
        if (ev.target === backdrop) {
          closeHarModal();
          return;
        }
        const actionEl =
          ev.target && typeof ev.target.closest === 'function'
            ? ev.target.closest('[data-har-action]')
            : null;
        if (!actionEl) return;
        const action = actionEl.getAttribute('data-har-action');
        if (action === 'close') {
          closeHarModal();
        } else if (action === 'pick-file') {
          if (fileInput) fileInput.click();
        } else if (action === 'parse') {
          parseAndRender();
        } else if (action === 'clear') {
          if (pasteInput) pasteInput.value = '';
          if (fileInput) fileInput.value = '';
          currentBundle = null;
          hideError();
          if (resultsWrap) resultsWrap.hidden = true;
        } else if (action === 'load') {
          const idx = Number(actionEl.getAttribute('data-tx-index'));
          if (currentBundle && Number.isInteger(idx) && currentBundle.transactions[idx]) {
            loadTransaction(currentBundle.transactions[idx]);
          }
        }
      },
      { signal },
    );
  }

  if (tbody) {
    tbody.addEventListener(
      'click',
      (ev) => {
        const loadBtn =
          ev.target && typeof ev.target.closest === 'function'
            ? ev.target.closest('[data-har-action="load"]')
            : null;
        if (loadBtn) return; // Handled by backdrop action listener
        const row =
          ev.target && typeof ev.target.closest === 'function'
            ? ev.target.closest('tr[data-tx-index]')
            : null;
        if (!row || !currentBundle) return;
        const idx = Number(row.getAttribute('data-tx-index'));
        if (Number.isInteger(idx) && currentBundle.transactions[idx]) {
          loadTransaction(currentBundle.transactions[idx]);
        }
      },
      { signal },
    );
  }

  if (kindFiltersEl) {
    kindFiltersEl.addEventListener(
      'click',
      (ev) => {
        const chip =
          ev.target && typeof ev.target.closest === 'function'
            ? ev.target.closest('[data-har-kind]')
            : null;
        if (!chip) return;
        activeKind = chip.getAttribute('data-har-kind') || 'all';
        renderKindFilters();
        renderTableRows();
      },
      { signal },
    );
  }

  if (filterInput) {
    filterInput.addEventListener(
      'input',
      () => {
        activeQuery = filterInput.value || '';
        renderTableRows();
      },
      { signal },
    );
  }

  if (fileInput) {
    fileInput.addEventListener(
      'change',
      () => {
        const file = fileInput.files && fileInput.files[0];
        if (file) handleFileSelection(file);
      },
      { signal },
    );
  }

  if (dropzone) {
    dropzone.addEventListener(
      'dragenter',
      (ev) => {
        ev.preventDefault();
        dropzone.classList.add('is-dragover');
      },
      { signal },
    );
    dropzone.addEventListener(
      'dragover',
      (ev) => {
        ev.preventDefault();
        dropzone.classList.add('is-dragover');
      },
      { signal },
    );
    dropzone.addEventListener(
      'dragleave',
      () => {
        dropzone.classList.remove('is-dragover');
      },
      { signal },
    );
    dropzone.addEventListener(
      'drop',
      (ev) => {
        ev.preventDefault();
        dropzone.classList.remove('is-dragover');
        const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
        if (file) handleFileSelection(file);
      },
      { signal },
    );
  }
}

/**
 * Render the Prebid Server / `ext.prebid` diagnostic card into `container`.
 *
 * @param {HTMLElement | null} container
 * @param {Record<string, any> | string | null | undefined} req
 * @param {Record<string, any> | string | null | undefined} res
 * @param {string} [locale]
 */
export function renderPrebidPanel(container, req, res, locale) {
  if (!container) return null;

  ensureStylesheet();

  const loc = normalizeLocale(locale || detectLocale());
  const parsedReq = safeParseMaybeJson(req);
  const parsedRes = safeParseMaybeJson(res);
  const diag = inspectPrebidExt(parsedReq, parsedRes);

  if (!diag.detected) {
    container.innerHTML =
      '<div class="prebid-panel prebid-panel--empty">' +
      '<div class="prebid-empty-title">' +
      escapeHtml(tr(loc, 'prebid_title')) +
      '</div>' +
      '<p class="prebid-empty-hint">' +
      escapeHtml(tr(loc, 'prebid_empty')) +
      '</p>' +
      '</div>';
    return diag;
  }

  const aliasEntries = Object.entries(diag.config.aliases || {});
  const configFlagsHtml = [
    diag.config.storedRequestId
      ? '<span class="prebid-flag-chip prebid-flag--info">' +
        escapeHtml(tr(loc, 'prebid_stored_req')) +
        ': ' +
        escapeHtml(diag.config.storedRequestId) +
        '</span>'
      : '',
    '<span class="prebid-flag-chip ' +
      (diag.config.hasTargeting ? 'prebid-flag--ok' : 'prebid-flag--muted') +
      '">' +
      escapeHtml(
        tr(loc, diag.config.hasTargeting ? 'prebid_targeting_on' : 'prebid_targeting_off'),
      ) +
      '</span>',
    '<span class="prebid-flag-chip ' +
      (diag.config.hasCache ? 'prebid-flag--ok' : 'prebid-flag--muted') +
      '">' +
      escapeHtml(tr(loc, diag.config.hasCache ? 'prebid_cache_on' : 'prebid_cache_off')) +
      '</span>',
    ...aliasEntries.map(
      ([alias, target]) =>
        '<span class="prebid-flag-chip prebid-flag--alias">' +
        escapeHtml(tr(loc, 'prebid_aliases')) +
        ': ' +
        escapeHtml(alias) +
        ' → ' +
        escapeHtml(target) +
        '</span>',
    ),
  ]
    .filter(Boolean)
    .join('');

  const errorsHtml = diag.errors.length
    ? '<section class="prebid-section">' +
      '<h4 class="prebid-section-title">' +
      escapeHtml(tr(loc, 'prebid_errors')) +
      '</h4>' +
      '<div class="prebid-alert-list">' +
      diag.errors
        .map(
          (err) =>
            '<div class="prebid-alert prebid-alert--danger">' +
            '<span class="prebid-alert-bidder">' +
            escapeHtml(err.bidder) +
            '</span>' +
            '<span class="prebid-alert-msg">' +
            escapeHtml(err.messages.join(' · ')) +
            '</span>' +
            '</div>',
        )
        .join('') +
      '</div></section>'
    : '';

  const warningsHtml = diag.warnings.length
    ? '<section class="prebid-section">' +
      '<h4 class="prebid-section-title">' +
      escapeHtml(tr(loc, 'prebid_warnings')) +
      '</h4>' +
      '<div class="prebid-alert-list">' +
      diag.warnings
        .map(
          (warn) =>
            '<div class="prebid-alert prebid-alert--warn">' +
            '<span class="prebid-alert-bidder">' +
            escapeHtml(warn.bidder) +
            '</span>' +
            '<span class="prebid-alert-msg">' +
            escapeHtml(warn.messages.join(' · ')) +
            '</span>' +
            '</div>',
        )
        .join('') +
      '</div></section>'
    : '';

  const errorBidders = new Set(diag.errors.map((e) => e.bidder));
  const maxLatency = diag.latencies.reduce((m, item) => Math.max(m, item.ms), 1);

  const latenciesHtml = diag.latencies.length
    ? '<section class="prebid-section">' +
      '<h4 class="prebid-section-title">' +
      escapeHtml(tr(loc, 'prebid_latencies')) +
      '</h4>' +
      '<div class="prebid-latency-list">' +
      diag.latencies
        .map((item) => {
          const pct = Math.max(4, Math.min(100, Math.round((item.ms / maxLatency) * 100)));
          const barTone = errorBidders.has(item.bidder)
            ? 'is-danger'
            : item.ms >= 800
              ? 'is-warn'
              : 'is-accent';
          return (
            '<div class="prebid-latency-row">' +
            '<span class="prebid-latency-bidder">' +
            escapeHtml(item.bidder) +
            '</span>' +
            '<div class="prebid-latency-track">' +
            '<div class="prebid-latency-fill ' +
            barTone +
            '" style="width:' +
            pct +
            '%"></div>' +
            '</div>' +
            '<span class="prebid-latency-ms">' +
            item.ms +
            ' ms</span>' +
            '</div>'
          );
        })
        .join('') +
      '</div></section>'
    : '';

  const matrixHtml = diag.bidders.length
    ? '<section class="prebid-section">' +
      '<h4 class="prebid-section-title">' +
      escapeHtml(tr(loc, 'prebid_matrix')) +
      '</h4>' +
      '<div class="prebid-matrix">' +
      diag.bidders
        .map(
          (row) =>
            '<div class="prebid-matrix-row">' +
            '<span class="prebid-matrix-imp">' +
            escapeHtml(row.impId) +
            '</span>' +
            '<div class="prebid-matrix-bidders">' +
            (row.bidders.length
              ? row.bidders
                  .map((b) => '<span class="har-bidder-chip">' + escapeHtml(b) + '</span>')
                  .join('')
              : '<span class="prebid-muted-text">' +
                escapeHtml(tr(loc, 'prebid_no_bidders')) +
                '</span>') +
            '</div>' +
            '</div>',
        )
        .join('') +
      '</div></section>'
    : '';

  const targetingHtml = diag.winningTargeting.length
    ? '<section class="prebid-section">' +
      '<h4 class="prebid-section-title">' +
      escapeHtml(tr(loc, 'prebid_targeting')) +
      '</h4>' +
      '<div class="prebid-targeting-list">' +
      diag.winningTargeting
        .map((win) => {
          const kvEntries = Object.entries(win.targeting || {});
          const kvHtml = kvEntries.length
            ? kvEntries
                .map(
                  ([k, v]) =>
                    '<span class="prebid-kv-chip">' +
                    '<span class="prebid-kv-key">' +
                    escapeHtml(k) +
                    '</span>' +
                    '<span class="prebid-kv-sep">=</span>' +
                    '<span class="prebid-kv-val">' +
                    escapeHtml(v) +
                    '</span>' +
                    '</span>',
                )
                .join('')
            : '<span class="prebid-muted-text">' +
              escapeHtml(tr(loc, 'prebid_no_targeting_keys')) +
              '</span>';

          return (
            '<div class="prebid-targeting-card">' +
            '<div class="prebid-targeting-meta">' +
            '<span class="har-bidder-chip">' +
            escapeHtml(win.seat || win.bidId || 'bid') +
            '</span>' +
            '<span class="prebid-meta-item">imp: ' +
            escapeHtml(win.impId || '—') +
            '</span>' +
            '<span class="prebid-meta-item">$' +
            win.price.toFixed(3).replace(/\.?0+$/, '') +
            '</span>' +
            (win.mediaType
              ? '<span class="prebid-meta-pill">' + escapeHtml(win.mediaType) + '</span>'
              : '') +
            (win.dealId
              ? '<span class="prebid-meta-pill">' +
                escapeHtml(tr(loc, 'prebid_deal')) +
                ': ' +
                escapeHtml(win.dealId) +
                '</span>'
              : '') +
            '</div>' +
            '<div class="prebid-kv-wrap">' +
            kvHtml +
            '</div>' +
            '</div>'
          );
        })
        .join('') +
      '</div></section>'
    : '';

  container.innerHTML =
    '<div class="prebid-panel">' +
    '<div class="prebid-panel-header">' +
    '<h3 class="prebid-panel-title">' +
    escapeHtml(tr(loc, 'prebid_title')) +
    '</h3>' +
    '<div class="prebid-flag-row">' +
    configFlagsHtml +
    '</div>' +
    '</div>' +
    errorsHtml +
    warningsHtml +
    latenciesHtml +
    matrixHtml +
    targetingHtml +
    '</div>';

  return diag;
}

if (typeof window !== 'undefined') {
  window.OrtbtoolsHarImport = {
    openModal,
    renderPrebidPanel,
    parseTrafficBundle,
    inspectPrebidExt,
  };
}
