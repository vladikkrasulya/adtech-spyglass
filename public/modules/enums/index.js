/* ============================================================
   modules/enums/index.js — ortbtools Human View Enum Decoder UI.

   Pure in-memory renderer for decoded OpenRTB / AdCOM numeric
   enums produced by `extractDecodedEnums(req, res, locale)`.
   Zero network calls.
   ============================================================ */
(function () {
  'use strict';

  const COPY = {
    en: {
      title: 'Human View — Enum Decoder',
      filterPlaceholder: 'Filter field path or meaning…',
      filterAriaLabel: 'Filter decoded enums by field path or meaning',
      countLabel: '{n} decoded',
      filteredCountLabel: '{shown} of {total} decoded',
      emptyTitle: 'No numeric enum fields found',
      emptyHint: 'Paste an OpenRTB 2.x/3.0 or Native 1.x payload to see decoded enum values here.',
      noMatch: 'No enum fields match "{query}".',
      sideReqTitle: 'BidRequest',
      sideResTitle: 'BidResponse',
      unknownBadge: 'non-standard',
    },
    uk: {
      title: 'Людяний вигляд — розшифровка кодів',
      filterPlaceholder: 'Фільтр за шляхом або значенням…',
      filterAriaLabel: 'Фільтрувати розшифровані коди за шляхом або значенням',
      countLabel: '{n} розшифровано',
      filteredCountLabel: '{shown} з {total} розшифровано',
      emptyTitle: 'Числових enum-полів не знайдено',
      emptyHint:
        'Вставте OpenRTB 2.x/3.0 або Native 1.x payload, щоб побачити зрозумілі значення кодів.',
      noMatch: 'Жодне поле не відповідає запиту «{query}».',
      sideReqTitle: 'Запит (BidRequest)',
      sideResTitle: 'Відповідь (BidResponse)',
      unknownBadge: 'нестандартний',
    },
    ru: {
      title: 'Человекочитаемый вид — расшифровка кодов',
      filterPlaceholder: 'Фильтр по пути или значению…',
      filterAriaLabel: 'Фильтровать расшифрованные коды по пути или значению',
      countLabel: '{n} расшифровано',
      filteredCountLabel: '{shown} из {total} расшифровано',
      emptyTitle: 'Числовых enum-полей не найдено',
      emptyHint:
        'Вставьте OpenRTB 2.x/3.0 или Native 1.x payload, чтобы увидеть понятные значения кодов.',
      noMatch: 'Нет полей, соответствующих запросу «{query}».',
      sideReqTitle: 'Запрос (BidRequest)',
      sideResTitle: 'Ответ (BidResponse)',
      unknownBadge: 'нестандартный',
    },
  };

  let _filterQuery = '';

  function pickLocale(locale) {
    if (locale === 'uk' || locale === 'ru' || locale === 'en') return locale;
    const docLang =
      typeof document !== 'undefined' && document.documentElement
        ? String(document.documentElement.lang || '').slice(0, 2)
        : '';
    if (docLang === 'uk' || docLang === 'ru') return docLang;
    return 'en';
  }

  function msg(loc, key, params) {
    const dict = COPY[loc] || COPY.en;
    let text = dict[key] || COPY.en[key] || key;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replace(`{${k}}`, String(v));
      }
    }
    return text;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatRawValue(raw) {
    if (Array.isArray(raw)) return `[${raw.join(', ')}]`;
    return String(raw);
  }

  function itemMatchesQuery(item, groupTitle, queryLower) {
    if (!queryLower) return true;
    if (
      String(item.path || '')
        .toLowerCase()
        .includes(queryLower)
    )
      return true;
    if (
      String(item.field || '')
        .toLowerCase()
        .includes(queryLower)
    )
      return true;
    if (
      String(groupTitle || '')
        .toLowerCase()
        .includes(queryLower)
    )
      return true;
    if (formatRawValue(item.raw).toLowerCase().includes(queryLower)) return true;
    if (
      String(item.side || '')
        .toLowerCase()
        .includes(queryLower)
    )
      return true;
    if (Array.isArray(item.decoded)) {
      for (const d of item.decoded) {
        if (String(d.code).toLowerCase().includes(queryLower)) return true;
        if (
          String(d.label || '')
            .toLowerCase()
            .includes(queryLower)
        )
          return true;
      }
    }
    return false;
  }

  function filterGroups(groups, query) {
    const q = String(query || '')
      .trim()
      .toLowerCase();
    if (!q) {
      let totalCodes = 0;
      for (const g of groups) {
        for (const it of g.items || []) {
          totalCodes += Array.isArray(it.decoded) ? it.decoded.length : 0;
        }
      }
      return { groups, shownCodes: totalCodes };
    }
    const out = [];
    let shownCodes = 0;
    for (const g of groups) {
      const matchedItems = (g.items || []).filter((it) => itemMatchesQuery(it, g.title, q));
      if (matchedItems.length) {
        for (const it of matchedItems) {
          shownCodes += Array.isArray(it.decoded) ? it.decoded.length : 0;
        }
        out.push({ id: g.id, title: g.title, items: matchedItems });
      }
    }
    return { groups: out, shownCodes };
  }

  function renderDecodedBadges(item, loc) {
    const list = Array.isArray(item.decoded) ? item.decoded : [];
    const isArray = Array.isArray(item.raw);
    return list
      .map((d) => {
        const isUnknown = Boolean(d.unknown);
        const cls = isUnknown
          ? 'enums-meaning-badge enums-meaning-badge--unknown'
          : 'enums-meaning-badge';
        const codePrefix = isArray
          ? `<span class="enums-badge-code">${escapeHtml(d.code)}</span>`
          : '';
        const unknownTag = isUnknown
          ? `<span class="enums-unknown-tag">${escapeHtml(msg(loc, 'unknownBadge'))}</span>`
          : '';
        return `<span class="${cls}">${codePrefix}<span class="enums-badge-label">${escapeHtml(d.label)}</span>${unknownTag}</span>`;
      })
      .join('');
  }

  function renderRowHtml(item, loc) {
    const side = item.side === 'response' ? 'res' : 'req';
    const sideTitle = side === 'res' ? msg(loc, 'sideResTitle') : msg(loc, 'sideReqTitle');
    const hasUnknown =
      Array.isArray(item.decoded) && item.decoded.some((d) => Boolean(d && d.unknown));
    const rowCls = hasUnknown ? 'enums-row enums-row--unknown' : 'enums-row';
    const rawStr = formatRawValue(item.raw);

    return `
      <div class="${rowCls}" data-path="${escapeHtml(item.path)}" data-side="${escapeHtml(item.side)}">
        <span class="enums-side-pill enums-side-pill--${side}" title="${escapeHtml(sideTitle)}">${side}</span>
        <code class="enums-path" title="${escapeHtml(item.path)}">${escapeHtml(item.path)}</code>
        <code class="enums-raw-chip">${escapeHtml(rawStr)}</code>
        <div class="enums-meanings">${renderDecodedBadges(item, loc)}</div>
      </div>
    `;
  }

  function renderGroupsHtml(filteredGroups, loc, query) {
    if (!filteredGroups.length) {
      return `
        <div class="enums-empty enums-empty--filtered">
          <p class="enums-empty-title">${escapeHtml(msg(loc, 'noMatch', { query: query.trim() }))}</p>
        </div>
      `;
    }

    return filteredGroups
      .map((g) => {
        const rowsHtml = g.items.map((item) => renderRowHtml(item, loc)).join('');
        const groupCodes = g.items.reduce(
          (acc, it) => acc + (Array.isArray(it.decoded) ? it.decoded.length : 0),
          0,
        );
        return `
          <section class="enums-group" data-group-id="${escapeHtml(g.id)}">
            <header class="enums-group-head">
              <h4 class="enums-group-title">${escapeHtml(g.title)}</h4>
              <span class="enums-group-count">${groupCodes}</span>
            </header>
            <div class="enums-group-rows">${rowsHtml}</div>
          </section>
        `;
      })
      .join('');
  }

  /**
   * Render decoded enum groups into `container`.
   *
   * @param {HTMLElement | null} container
   * @param {{ total?: number, groups?: Array<any> } | null | undefined} decoded
   * @param {string} [locale]
   */
  function render(container, decoded, locale) {
    if (!container) return;
    const loc = pickLocale(locale);
    const total = decoded && typeof decoded.total === 'number' ? decoded.total : 0;
    const groups = decoded && Array.isArray(decoded.groups) ? decoded.groups : [];

    if (total === 0 || !groups.length) {
      container.innerHTML = `
        <div class="enums-view">
          <div class="enums-empty">
            <p class="enums-empty-title">${escapeHtml(msg(loc, 'emptyTitle'))}</p>
            <p class="enums-empty-hint">${escapeHtml(msg(loc, 'emptyHint'))}</p>
          </div>
        </div>
      `;
      return;
    }

    const { groups: filteredGroups, shownCodes } = filterGroups(groups, _filterQuery);
    const isFiltered = Boolean(_filterQuery.trim());
    const countText = isFiltered
      ? msg(loc, 'filteredCountLabel', { shown: shownCodes, total })
      : msg(loc, 'countLabel', { n: total });

    container.innerHTML = `
      <div class="enums-view">
        <div class="enums-toolbar">
          <div class="enums-toolbar-meta">
            <span class="enums-toolbar-title">${escapeHtml(msg(loc, 'title'))}</span>
            <span class="enums-count-pill" data-enums-count>${escapeHtml(countText)}</span>
          </div>
          <div class="enums-filter-wrap">
            <input
              type="search"
              class="enums-filter-input"
              value="${escapeHtml(_filterQuery)}"
              placeholder="${escapeHtml(msg(loc, 'filterPlaceholder'))}"
              aria-label="${escapeHtml(msg(loc, 'filterAriaLabel'))}"
            />
          </div>
        </div>
        <div class="enums-groups" data-enums-groups>
          ${renderGroupsHtml(filteredGroups, loc, _filterQuery)}
        </div>
      </div>
    `;

    const inputEl = container.querySelector('.enums-filter-input');
    const groupsEl = container.querySelector('[data-enums-groups]');
    const countEl = container.querySelector('[data-enums-count]');

    if (inputEl && groupsEl && countEl) {
      inputEl.addEventListener('input', () => {
        _filterQuery = inputEl.value || '';
        const next = filterGroups(groups, _filterQuery);
        const hasFilter = Boolean(_filterQuery.trim());
        countEl.textContent = hasFilter
          ? msg(loc, 'filteredCountLabel', { shown: next.shownCodes, total })
          : msg(loc, 'countLabel', { n: total });
        groupsEl.innerHTML = renderGroupsHtml(next.groups, loc, _filterQuery);
      });
    }
  }

  function resetState() {
    _filterQuery = '';
  }

  window.OrtbtoolsEnums = {
    render,
    resetState,
  };
})();
