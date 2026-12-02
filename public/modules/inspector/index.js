/* ============================================================
   public/modules/inspector/index.js — Inspector module (ES module).

   Phase C-2 + C-3 of the modular-architecture migration.
   The inspector is now a self-contained "vanilla LEGO" module:

     /modules/inspector/
       index.js              ← this file (lifecycle + asset wiring)
       template.en.html      ← inspector body markup, EN locale
       template.uk.html      ← UK locale
       template.ru.html      ← RU locale
       inspector.css         ← component styles (extracted from inline <style>)

   Lifecycle on mount:
     1. Append <link rel="stylesheet" href="./inspector.css"> to <head>,
        await its load event so injected markup paints with full chrome
        (no FOUC). Removed from head on unmount via ctx.addCleanup.
     2. fetch the locale-matched template (ctx.lang → template.${lang}.html),
        fall back to template.en.html if the locale file is missing.
     3. Inject template HTML into root.innerHTML.
     4. Hand off to legacy mountInspector() in /ortbtools.app.js — it
        binds handlers / dispatcher / DEK state to the now-existing DOM.
     5. emit('kt:inspector-ready', { lang }) so classic <script> files
        (share.js etc.) that need #bidReq / #bidRes can boot without
        racing the async mount.
   ============================================================ */
'use strict';

// Note: ?v=… is auto-injected by server.js rewriteAssetVersions() — no manual bump needed.
import { mountInspector } from '/ortbtools.app.js';
import { loadSpecimenIntoEditor } from '/modules/inspector/specimen-handoff.js';
import { extractSmartPayload } from './smart-paste.js';
import { formatXmlPretty, summarizeVastXml } from './vast-inspect.js';
import { isVastXmlInput, isUnambiguousResponseJson } from './request-input.js';

// Bundle hash for the inspector module. The literal `__INSPECTOR_BUNDLE_HASH__`
// is replaced at serve time by server.js → injectModuleBundleHashes() with the
// SHA-256 identity of module filenames, byte boundaries and dependencies.
// CSS and templates share this validated revision; obsolete revisions fail
// before the registry tears down the current editor. No manual knob.
const ASSET_VERSION = '__INSPECTOR_BUNDLE_HASH__';

async function loadStylesheet(href, ctx) {
  ctx.signal.throwIfAborted();
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  // Prepare without changing an already-visible section. On an empty initial
  // #app-root, load at normal media='all' so Chrome fetches at Highest priority
  // instead of deferring media='not all' behind lower-priority assets.
  const appRoot = document.getElementById('app-root');
  if (appRoot && appRoot.childElementCount > 0) {
    link.media = 'not all';
  }
  ctx.addCleanup(() => link.remove());
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      link.removeEventListener('load', loaded);
      link.removeEventListener('error', failed);
      ctx.signal.removeEventListener('abort', aborted);
      if (error) reject(error);
      else resolve();
    };
    const loaded = () => finish(null);
    const failed = () => finish(new Error('Inspector stylesheet unavailable'));
    const aborted = () => finish(ctx.signal.reason);
    link.addEventListener('load', loaded, { once: true });
    link.addEventListener('error', failed, { once: true });
    ctx.signal.addEventListener('abort', aborted, { once: true });
    document.head.appendChild(link);
  });
  ctx.signal.throwIfAborted();
  return link;
}

async function fetchTemplate(lang, signal) {
  const url = `/modules/inspector/template.${lang}.html?v=${ASSET_VERSION}`;
  const resp = await fetch(url, { signal });
  if (!resp.ok) {
    const error = new Error(`template ${lang} HTTP ${resp.status}`);
    error.status = resp.status;
    throw error;
  }
  const html = await resp.text();
  signal.throwIfAborted();
  return html;
}

/* ============================================================
   setupWorkbenchPolish(root, ctx) — Phase C-4 micro-interactions.
   Implements five tactile / interactive features:
     1. Confirmed-action flash on paste/format/copy buttons
     2. Dirty-indicator dot on #analyzeBtn
     3. Verdict fade-in + clean-badge pulse
     4. Editor empty-state quick-start CTA overlay
     5. Findings filter-bar with severity chips
   All listeners use { signal: ctx.signal }; all timers/observers
   are registered via ctx.addCleanup for safe teardown.
   ============================================================ */
export function setupWorkbenchPolish(root, ctx) {
  const btnSelector =
    '[data-action="paste-input"], [data-action="format-json"], [data-action="copy-text"]';
  const analyzeBtn = document.getElementById('analyzeBtn');
  const verdictEl = document.getElementById('verdict');
  const cardReq = document.getElementById('cardReq');
  const bidReq = document.getElementById('bidReq');
  const bidRes = document.getElementById('bidRes');
  const emptyCtaReq = document.getElementById('emptyCtaReq');
  const tValidation = document.getElementById('tValidation');
  const tCreative = document.getElementById('tCreative');

  // ── 1. Confirmed-action flash ────────────────────────────────────────
  // Pure class toggle (no innerHTML/style mutation) so we never race with
  // ortbtools.app.js's own icon status flash on copy-text / format-json.
  const confirmTimers = new Map();

  function restoreConfirmButton(btn) {
    btn.classList.remove('is-confirmed');
  }

  ctx.addCleanup(() => {
    for (const [btn, timerId] of confirmTimers) {
      clearTimeout(timerId);
      restoreConfirmButton(btn);
    }
    confirmTimers.clear();
  });

  function flashConfirm(btn) {
    if (ctx.signal.aborted) return;

    const existingTimer = confirmTimers.get(btn);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      confirmTimers.delete(btn);
    }

    btn.classList.add('is-confirmed');

    const timerId = setTimeout(() => {
      confirmTimers.delete(btn);
      if (ctx.signal.aborted) return;
      restoreConfirmButton(btn);
    }, 1200);
    confirmTimers.set(btn, timerId);
  }

  root.addEventListener(
    'click',
    (e) => {
      if (ctx.signal.aborted) return;
      const target = e.target.closest(btnSelector);
      if (!target) return;
      flashConfirm(target);
    },
    { signal: ctx.signal },
  );

  // ── 2. Dirty indicator on #analyzeBtn ────────────────────────────────
  function updateDirtyState() {
    if (ctx.signal.aborted || !analyzeBtn) return;
    const hasContent =
      Boolean(bidReq && bidReq.value.trim().length > 0) ||
      Boolean(bidRes && bidRes.value.trim().length > 0);
    analyzeBtn.classList.toggle('is-dirty', hasContent);
  }

  updateDirtyState();

  // Listen on both textareas for input & change
  [bidReq, bidRes].forEach((el) => {
    if (!el) return;
    for (const evt of ['input', 'change']) {
      el.addEventListener(
        evt,
        () => {
          if (ctx.signal.aborted) return;
          updateDirtyState();
        },
        { signal: ctx.signal },
      );
    }
  });

  // Remove dirty when analyze is clicked
  if (analyzeBtn) {
    analyzeBtn.addEventListener(
      'click',
      () => {
        if (ctx.signal.aborted) return;
        analyzeBtn.classList.remove('is-dirty');
      },
      { signal: ctx.signal },
    );
  }

  // ── 3. Verdict fade-in + clean-badge pulse ───────────────────────────
  let pulseTimerId = null;

  function onVerdictChange() {
    if (ctx.signal.aborted || !verdictEl) return;
    if (verdictEl.hidden) return;
    analyzeBtn?.classList.remove('is-dirty');
    // Check for clean verdict and trigger one-shot pulse
    if (verdictEl.dataset.verdict === 'clean') {
      const badge = document.getElementById('verdictIcon');
      if (badge) {
        if (pulseTimerId !== null) {
          clearTimeout(pulseTimerId);
          pulseTimerId = null;
        }
        badge.classList.add('is-clean-pulse');
        // Remove after animation completes so it can fire again
        pulseTimerId = setTimeout(() => {
          pulseTimerId = null;
          if (ctx.signal.aborted) return;
          badge.classList.remove('is-clean-pulse');
        }, 520);
      }
    }
  }

  if (verdictEl) {
    const verdictMo = new MutationObserver((records) => {
      for (const r of records) {
        if (r.attributeName === 'hidden' || r.attributeName === 'data-verdict') {
          onVerdictChange();
          break;
        }
      }
    });
    verdictMo.observe(verdictEl, { attributes: true });
    ctx.addCleanup(() => {
      verdictMo.disconnect();
      if (pulseTimerId !== null) {
        clearTimeout(pulseTimerId);
        pulseTimerId = null;
      }
      document.getElementById('verdictIcon')?.classList.remove('is-clean-pulse');
    });
  }

  // ── 4. Editor empty-state CTA overlay + smart paste + chip auto-analyze ──
  const SMART_PASTE_I18N = {
    en: {
      curl: 'Extracted JSON from cURL command',
      'escaped-json': 'Unescaped JSON payload',
      'log-line': 'Extracted JSON from log line',
    },
    uk: {
      curl: 'JSON витягнуто з cURL-команди',
      'escaped-json': 'JSON розекрановано',
      'log-line': 'JSON витягнуто з рядка логу',
    },
    ru: {
      curl: 'JSON извлечён из cURL-команды',
      'escaped-json': 'JSON разэкранирован',
      'log-line': 'JSON извлечён из строки лога',
    },
  };

  function notifySmartPaste(extractedFrom) {
    const docLang = (ctx?.lang || document.documentElement.lang || '').toLowerCase().split('-')[0];
    const dict = SMART_PASTE_I18N[docLang] || SMART_PASTE_I18N.en;
    const msg = dict[extractedFrom];
    if (!msg) return;
    if (typeof window.showToast === 'function') {
      window.showToast(msg, 'info');
    } else if (typeof ctx?.toast === 'function') {
      ctx.toast(msg, 'info');
    } else {
      window.toast?.(msg, 'info');
    }
  }

  let chipAnalyzeTimerId = null;
  let pendingChipAutoAnalyze = false;
  let pendingChipDeadline = 0;

  function scheduleChipAutoAnalyze() {
    if (ctx.signal.aborted || !pendingChipAutoAnalyze) return;
    if (chipAnalyzeTimerId !== null) {
      clearTimeout(chipAnalyzeTimerId);
      chipAnalyzeTimerId = null;
    }
    chipAnalyzeTimerId = setTimeout(() => {
      chipAnalyzeTimerId = null;
      if (ctx.signal.aborted || !pendingChipAutoAnalyze) return;
      if (Date.now() > pendingChipDeadline) {
        pendingChipAutoAnalyze = false;
        return;
      }
      if (bidReq && bidReq.value.trim().length > 0) {
        pendingChipAutoAnalyze = false;
        if (analyzeBtn && !analyzeBtn.disabled) {
          analyzeBtn.click();
        }
      }
    }, 150);
  }

  ctx.addCleanup(() => {
    pendingChipAutoAnalyze = false;
    if (chipAnalyzeTimerId !== null) {
      clearTimeout(chipAnalyzeTimerId);
      chipAnalyzeTimerId = null;
    }
  });

  function updateEmptyCta() {
    if (ctx.signal.aborted || !emptyCtaReq) return;
    const hasContent = Boolean(bidReq && bidReq.value.trim().length > 0);
    emptyCtaReq.hidden = hasContent;
    cardReq?.classList.toggle('has-content', hasContent);
  }

  // Initial sync
  updateEmptyCta();

  // Listen for content changes on bidReq
  if (bidReq) {
    for (const evt of ['input', 'change']) {
      bidReq.addEventListener(
        evt,
        () => {
          if (ctx.signal.aborted) return;
          updateEmptyCta();
          if (pendingChipAutoAnalyze && bidReq.value.trim().length > 0) {
            scheduleChipAutoAnalyze();
          }
        },
        { signal: ctx.signal },
      );
    }
  }

  function shouldAutoRouteToResponse(candidateText) {
    if (!bidRes || bidRes.value.trim().length > 0) return false;
    if (isVastXmlInput(candidateText)) return true;
    try {
      return isUnambiguousResponseJson(JSON.parse(candidateText));
    } catch {
      return false;
    }
  }

  function routePayloadToResponse(text, extractedFrom) {
    if (!bidRes) return false;
    if (bidReq && bidReq.value !== '') {
      bidReq.value = '';
      bidReq.dispatchEvent(new Event('input', { bubbles: true }));
    }
    bidRes.value = text;
    bidRes.dispatchEvent(new Event('input', { bubbles: true }));
    if (typeof window.showPayloadSide === 'function') {
      window.showPayloadSide('res');
    }
    if (extractedFrom) notifySmartPaste(extractedFrom);
    const routedMsg =
      typeof window.t === 'function'
        ? window.t('toast.routed_to_response')
        : 'Moved to Response pane';
    if (typeof window.showToast === 'function') window.showToast(routedMsg, 'info');
    else if (typeof ctx?.toast === 'function') ctx.toast(routedMsg, 'info');
    else window.toast?.(routedMsg, 'info');
    return true;
  }

  // Smart paste + response auto-routing on #bidReq and #bidRes
  [bidReq, bidRes].forEach((el) => {
    if (!el) return;
    el.addEventListener(
      'paste',
      (e) => {
        if (ctx.signal.aborted) return;
        const pasted = e.clipboardData?.getData('text');
        if (!pasted) return;
        const res = extractSmartPayload(pasted);
        const candidate = res ? res.text : pasted;
        const replacingAll =
          !el.value.trim() || (el.selectionStart === 0 && el.selectionEnd === el.value.length);
        if (el === bidReq && replacingAll && shouldAutoRouteToResponse(candidate)) {
          e.preventDefault();
          routePayloadToResponse(candidate, res?.extractedFrom || null);
          return;
        }
        if (!res) return;
        e.preventDefault();
        el.value = res.text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        notifySmartPaste(res.extractedFrom);
      },
      { signal: ctx.signal },
    );
  });

  // Handle [data-action="paste-input"] (not wired in ortbtools.app.js)
  root.addEventListener(
    'click',
    async (e) => {
      if (ctx.signal.aborted) return;
      const target = e.target.closest('[data-action="paste-input"]');
      if (!target) return;
      const targetId = target.dataset.target || 'bidReq';
      const el = document.getElementById(targetId);
      if (!el) return;
      try {
        const text = await navigator.clipboard?.readText();
        if (ctx.signal.aborted) return;
        if (text) {
          const res = extractSmartPayload(text);
          const candidate = res ? res.text : text;
          if (el === bidReq && shouldAutoRouteToResponse(candidate)) {
            routePayloadToResponse(candidate, res?.extractedFrom || null);
            bidRes?.focus();
            return;
          }
          el.value = candidate;
          el.focus();
          el.dispatchEvent(new Event('input', { bubbles: true }));
          if (res) notifySmartPaste(res.extractedFrom);
        } else {
          el.focus();
        }
      } catch {
        if (ctx.signal.aborted) return;
        el.focus();
      }
    },
    { signal: ctx.signal },
  );

  // Auto-analyze when clicking a quick-start demo chip in #emptyCtaReq
  root.addEventListener(
    'click',
    (e) => {
      if (ctx.signal.aborted) return;
      const chip = e.target.closest('#emptyCtaReq .editor-empty-chip[data-action="load-demo"]');
      if (!chip) return;
      pendingChipAutoAnalyze = true;
      pendingChipDeadline = Date.now() + 5000;
      scheduleChipAutoAnalyze();
    },
    { signal: ctx.signal },
  );

  // Observe #reqCount / #resCount so programmatic loads/clears stay in sync
  const reqCount = document.getElementById('reqCount');
  const resCount = document.getElementById('resCount');
  if (reqCount || resCount) {
    const countMo = new MutationObserver(() => {
      if (ctx.signal.aborted) return;
      updateEmptyCta();
      updateDirtyState();
      if (pendingChipAutoAnalyze && bidReq && bidReq.value.trim().length > 0) {
        scheduleChipAutoAnalyze();
      }
    });
    const observeOpts = { childList: true, characterData: true, subtree: true };
    if (reqCount) countMo.observe(reqCount, observeOpts);
    if (resCount) countMo.observe(resCount, observeOpts);
    ctx.addCleanup(() => {
      countMo.disconnect();
    });
  }

  // ── 5. Findings filter bar ───────────────────────────────────────────
  const FILTER_I18N = {
    en: {
      all: 'All',
      danger: 'Errors',
      warning: 'Warnings',
      info: 'Info',
      aria: 'Filter findings by severity',
    },
    uk: {
      all: 'Всі',
      danger: 'Помилки',
      warning: 'Попередження',
      info: 'Інфо',
      aria: 'Фільтрувати знахідки за важливістю',
    },
    ru: {
      all: 'Все',
      danger: 'Ошибки',
      warning: 'Предупреждения',
      info: 'Инфо',
      aria: 'Фильтровать находки по важности',
    },
  };

  function insertFilterBar() {
    if (!tValidation || tValidation.querySelector('.findings-filter-bar')) return;
    const container = tValidation;
    const docLang = (document.documentElement.lang || '').toLowerCase().split('-')[0];
    const labels = FILTER_I18N[docLang] || FILTER_I18N.en;

    const filterBar = document.createElement('div');
    filterBar.className = 'findings-filter-bar';
    filterBar.setAttribute('role', 'toolbar');
    filterBar.setAttribute('aria-label', labels.aria);

    const chips = [
      { key: 'all', label: labels.all },
      { key: 'danger', label: labels.danger },
      { key: 'warning', label: labels.warning },
      { key: 'info', label: labels.info },
    ];

    function updateCounts() {
      const items = container.querySelectorAll('.validation-item');
      const counts = { all: items.length, danger: 0, warning: 0, info: 0 };
      for (const item of items) {
        if (item.classList.contains('danger')) counts.danger++;
        else if (item.classList.contains('warning')) counts.warning++;
        else if (item.classList.contains('info') || item.classList.contains('question')) {
          counts.info++;
        }
      }
      return counts;
    }

    function applyFilter(filterKey) {
      const items = container.querySelectorAll('.validation-item');
      for (const item of items) {
        let show = false;
        if (filterKey === 'all') {
          show = true;
        } else if (filterKey === 'danger' && item.classList.contains('danger')) {
          show = true;
        } else if (filterKey === 'warning' && item.classList.contains('warning')) {
          show = true;
        } else if (
          filterKey === 'info' &&
          (item.classList.contains('info') || item.classList.contains('question'))
        ) {
          show = true;
        }
        item.classList.toggle('is-filtered-out', !show);
      }

      // Hide empty group wrappers without matching .validation-item itself
      const groups = container.querySelectorAll(
        'section, .finding-group, details:not(.validation-item)',
      );
      for (const group of groups) {
        const groupItems = group.querySelectorAll('.validation-item');
        let anyVisible = false;
        for (const gi of groupItems) {
          if (!gi.classList.contains('is-filtered-out')) {
            anyVisible = true;
            break;
          }
        }
        if (groupItems.length > 0 && !anyVisible) {
          group.classList.add('is-filtered-out');
        } else {
          group.classList.remove('is-filtered-out');
        }
      }
    }

    const counts = updateCounts();

    chips.forEach((chip) => {
      const isInitialActive = chip.key === 'all';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'findings-filter-chip' + (isInitialActive ? ' is-active' : '');
      btn.setAttribute('data-filter', chip.key);
      btn.setAttribute('aria-pressed', String(isInitialActive));

      const displayCount = counts[chip.key] ?? 0;
      const isHidden = displayCount === 0 && chip.key !== 'all';
      btn.hidden = isHidden;
      btn.style.display = isHidden ? 'none' : '';

      const labelSpan = document.createElement('span');
      labelSpan.textContent = chip.label;

      const countSpan = document.createElement('span');
      countSpan.className = 'findings-filter-count';
      countSpan.textContent = `(${displayCount})`;

      btn.appendChild(labelSpan);
      btn.appendChild(countSpan);

      btn.addEventListener(
        'click',
        () => {
          if (ctx.signal.aborted) return;
          filterBar.querySelectorAll('.findings-filter-chip').forEach((b) => {
            b.classList.remove('is-active');
            b.setAttribute('aria-pressed', 'false');
          });
          btn.classList.add('is-active');
          btn.setAttribute('aria-pressed', 'true');
          applyFilter(chip.key);
        },
        { signal: ctx.signal },
      );

      filterBar.appendChild(btn);
    });

    container.insertBefore(filterBar, container.firstChild);
  }

  // MutationObserver to watch for findings appearing in tValidation
  if (tValidation) {
    let observerRunning = false;
    const findingsMo = new MutationObserver((mutations) => {
      if (observerRunning || ctx.signal.aborted) return;
      observerRunning = true;

      let foundItems = false;
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (
            node.nodeType === Node.ELEMENT_NODE &&
            (node.classList?.contains('validation-item') ||
              node.querySelector?.('.validation-item'))
          ) {
            foundItems = true;
            break;
          }
        }
        if (foundItems) break;
      }

      if (foundItems && !tValidation.querySelector('.findings-filter-bar')) {
        insertFilterBar();
      }

      observerRunning = false;
    });

    findingsMo.observe(tValidation, { childList: true, subtree: true });
    ctx.addCleanup(() => {
      findingsMo.disconnect();
    });
  }

  // ── 6. VAST creative pretty-print & summary card ───────────────────────
  const VAST_I18N = {
    en: {
      region: 'VAST summary',
      vast: 'VAST',
      inline: 'InLine',
      wrapper: 'Wrapper',
      duration: 'Duration',
      media: 'Media',
      click: 'ClickThrough',
      tagUri: 'Tag URI',
      tracking: 'Tracking',
      impressions: 'imp',
      events: 'events',
    },
    uk: {
      region: 'Зведення VAST',
      vast: 'VAST',
      inline: 'InLine',
      wrapper: 'Wrapper',
      duration: 'Тривалість',
      media: 'Медіа',
      click: 'ClickThrough',
      tagUri: 'Tag URI',
      tracking: 'Трекінг',
      impressions: 'показів',
      events: 'подій',
    },
    ru: {
      region: 'Сводка VAST',
      vast: 'VAST',
      inline: 'InLine',
      wrapper: 'Wrapper',
      duration: 'Длительность',
      media: 'Медиа',
      click: 'ClickThrough',
      tagUri: 'Tag URI',
      tracking: 'Трекинг',
      impressions: 'показов',
      events: 'событий',
    },
  };

  function extractVastHostname(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    try {
      return new URL(trimmed).hostname || trimmed;
    } catch {
      return trimmed.replace(/^https?:\/\//i, '').split(/[/?#]/)[0] || trimmed;
    }
  }

  function buildVastSummaryCard(summary) {
    const docLang = (ctx?.lang || document.documentElement.lang || '').toLowerCase().split('-')[0];
    const labels = VAST_I18N[docLang] || VAST_I18N.en;

    const card = document.createElement('div');
    card.className = 'vast-summary-card';
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', labels.region);

    const head = document.createElement('div');
    head.className = 'vast-summary-head';

    const verChip = document.createElement('span');
    verChip.className = 'vast-summary-chip vast-summary-chip--version';
    verChip.textContent = summary.version ? `${labels.vast} ${summary.version}` : labels.vast;
    head.appendChild(verChip);

    const typeChip = document.createElement('span');
    typeChip.className = 'vast-summary-chip vast-summary-chip--type';
    typeChip.textContent =
      summary.type === 'Wrapper'
        ? labels.wrapper
        : summary.type === 'InLine'
          ? labels.inline
          : labels.vast;
    head.appendChild(typeChip);

    const titleText = [summary.adSystem, summary.adTitle].filter(Boolean).join(' · ');
    if (titleText) {
      const titleSpan = document.createElement('span');
      titleSpan.className = 'vast-summary-title';
      titleSpan.textContent = titleText;
      head.appendChild(titleSpan);
    }

    card.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'vast-summary-grid';

    const addKv = (key, val) => {
      const kv = document.createElement('div');
      kv.className = 'vast-summary-kv';
      const k = document.createElement('span');
      k.className = 'vast-summary-k';
      k.textContent = key;
      const v = document.createElement('span');
      v.className = 'vast-summary-v';
      v.textContent = val;
      kv.appendChild(k);
      kv.appendChild(v);
      grid.appendChild(kv);
    };

    if (summary.duration) {
      addKv(labels.duration, summary.duration);
    }

    if (summary.mediaFiles.length > 0) {
      const primary = summary.mediaFiles.find((m) => m.width && m.height) || summary.mediaFiles[0];
      const dims = primary.width && primary.height ? `${primary.width}×${primary.height}` : '';
      const detail = [dims, primary.type].filter(Boolean).join(' · ');
      const mediaVal = detail
        ? `${summary.mediaFiles.length} (${detail})`
        : String(summary.mediaFiles.length);
      addKv(labels.media, mediaVal);
    } else if (summary.type === 'InLine') {
      addKv(labels.media, '0');
    }

    const clickHost = extractVastHostname(summary.clickThrough);
    if (clickHost) {
      addKv(labels.click, clickHost);
    }

    const tagHost = extractVastHostname(summary.vastAdTagUri);
    if (tagHost) {
      addKv(labels.tagUri, tagHost);
    }

    addKv(
      labels.tracking,
      `${summary.impressionCount} ${labels.impressions} · ${summary.trackingCount} ${labels.events}`,
    );

    card.appendChild(grid);
    return card;
  }

  if (tCreative) {
    let isVastMutating = false;

    const enhanceVastBlocks = () => {
      if (isVastMutating || ctx.signal.aborted) return;
      const candidates = Array.from(tCreative.querySelectorAll('pre, code')).filter((el) => {
        if (el.tagName === 'CODE' && el.closest('pre')) return false;
        if (el.dataset.vastEnhanced === '1') return false;
        const text = el.textContent || '';
        return /<vast/i.test(text);
      });
      if (!candidates.length) return;

      isVastMutating = true;
      try {
        for (const block of candidates) {
          const rawText = block.textContent || '';
          block.dataset.vastEnhanced = '1';
          const pretty = formatXmlPretty(rawText);
          if (pretty && pretty !== rawText) {
            block.textContent = pretty;
          }
          const summary = summarizeVastXml(rawText);
          if (summary && block.parentNode) {
            for (const prev of tCreative.querySelectorAll('.vast-summary-card')) {
              prev.remove();
            }
            block.parentNode.insertBefore(buildVastSummaryCard(summary), block);
          }
        }
      } finally {
        isVastMutating = false;
      }
    };

    enhanceVastBlocks();

    const vastMo = new MutationObserver(() => {
      enhanceVastBlocks();
    });
    vastMo.observe(tCreative, { childList: true, subtree: true });
    ctx.addCleanup(() => {
      vastMo.disconnect();
    });
  }
}

export default {
  id: 'inspector',
  // Stage 0 multi-section site: client router maps /inspector to this
  // module via core/router.js. Locale-prefixed variants (/uk/inspector,
  // /ru/inspector) are handled by the boot script — it strips /uk or /ru
  // before calling router.match().
  route: '/inspector',
  manifest: {
    title: { en: 'Inspector', uk: 'Інспектор', ru: 'Инспектор' },
    description: {
      en: 'OpenRTB BidRequest / BidResponse inspector + validator',
      uk: 'OpenRTB-інспектор з валідацією BidRequest / BidResponse',
      ru: 'OpenRTB-инспектор с валидацией BidRequest / BidResponse',
    },
  },

  async prepare(ctx) {
    const lang = ['en', 'uk', 'ru'].includes(ctx.lang) ? ctx.lang : 'en';
    const fetchWithFallback = async () => {
      try {
        return await fetchTemplate(lang, ctx.signal);
      } catch (error) {
        if (error.status !== 404 || lang === 'en') throw error;
        return await fetchTemplate('en', ctx.signal);
      }
    };
    const [cssLink, html] = await Promise.all([
      loadStylesheet(`/modules/inspector/inspector.css?v=${ASSET_VERSION}`, ctx),
      fetchWithFallback(),
    ]);
    return { cssLink, html, lang };
  },

  async mount(root, ctx, prepared) {
    const { cssLink, html, lang } = prepared || (await this.prepare(ctx));
    ctx.signal.throwIfAborted();
    // 0. Stage 0 multi-section shell: the shell HTML provides a bare
    //    <main id="app-root"> root. Inspector layout (the .workbench
    //    grid in inspector.css) requires the workbench class on root.
    //    Add it on mount; clean it up on unmount.
    root.classList.add('workbench');
    ctx.addCleanup(() => root.classList.remove('workbench'));

    cssLink.media = 'all';

    // 3. Inject markup. From this point on, #bidReq / #bidRes / #modalRoot
    //    et al. exist and can be queried by legacy code.
    root.innerHTML = html;

    // Kick off ?sample=SLUG fetch in parallel with mountInspector() so the
    // sample payload is ready as soon as the editor finishes wiring.
    const initialParams = new URLSearchParams(location.search);
    const initialSample = initialParams.get('sample');
    const prefetchedSample =
      initialSample && /^[a-z0-9-]+$/.test(initialSample)
        ? fetch(`/api/v1/sample?type=${encodeURIComponent(initialSample)}`, {
            signal: ctx.signal,
          }).catch((err) => {
            if (err && err.name === 'AbortError') throw err;
            return null;
          })
        : null;

    // 4. Hand off to legacy mountInspector — it wires the central
    //    dispatcher, auth widget, history list, etc. against the
    //    DOM we just injected.
    await mountInspector(root, ctx);

    // 4b. Tactile polish — micro-interactions, dirty indicator, empty-state CTA,
    //     findings filter bar. All listeners scoped to ctx.signal and cleaned up.
    setupWorkbenchPolish(root, ctx);

    // 5. Notify classic <script> files (share.js etc.) that the
    //    inspector DOM is ready. Listeners use { once: true } so a
    //    later remount that fires the event again won't double-bind
    //    on the same script instance — but a fresh re-bind would
    //    require those scripts to handle re-entry, which is out of
    //    scope here (they boot once per page).
    ctx.emit('kt:inspector-ready', { lang });

    // 6. ?sample=SLUG handoff (Stage 1 — Library section sends users
    //    here pre-loaded with a curated sample). Fetch via the public
    //    catalog endpoint, fill request + response editors, strip the
    //    query so reloads don't re-trigger the fetch.
    try {
      const params = new URLSearchParams(location.search);
      const sample = params.get('sample');
      if (sample && /^[a-z0-9-]+$/.test(sample)) {
        const resp =
          (prefetchedSample && sample === initialSample ? await prefetchedSample : null) ||
          (await fetch(`/api/v1/sample?type=${encodeURIComponent(sample)}`, {
            signal: ctx.signal,
          }));
        if (resp && resp.ok) {
          const data = await resp.json();
          const reqEl = document.getElementById('bidReq');
          const resEl = document.getElementById('bidRes');
          if (reqEl && data.bid_request && Object.keys(data.bid_request).length) {
            reqEl.value = JSON.stringify(data.bid_request, null, 2);
            reqEl.dispatchEvent(new Event('input', { bubbles: true }));
          }
          if (resEl && data.bid_response && Object.keys(data.bid_response).length) {
            resEl.value = JSON.stringify(data.bid_response, null, 2);
            resEl.dispatchEvent(new Event('input', { bubbles: true }));
          }
          // Strip ?sample so reload doesn't loop. keepalive: future Stage
          // 2 specimen permalinks (/r/{hash}) use the same pattern.
          params.delete('sample');
          const newUrl =
            location.pathname + (params.toString() ? '?' + params : '') + location.hash;
          history.replaceState(history.state, '', newUrl);
        } else {
          console.warn('[inspector] sample handoff fetch failed:', resp.status);
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        console.warn('[inspector] sample handoff:', e.message);
      }
    }

    // 7. /r/:hash specimen permalink handoff (Stage 2).
    //    shell-boot.js sets window.__pendingSpecimenHash when routing /r/<hash>.
    //    We fetch the envelope, fill the appropriate editor, then clean up.
    try {
      const pendingHash = window.__pendingSpecimenHash;
      if (pendingHash) {
        delete window.__pendingSpecimenHash;
        const resp = await fetch('/api/v1/specimen/' + pendingHash, { signal: ctx.signal });
        if (resp.ok) {
          const data = await resp.json();
          const specimen = data.specimen;
          if (specimen) loadSpecimenIntoEditor(specimen);
          // Replace /r/<hash> with /<lang>/inspector for a clean URL state.
          const cleanUrl = location.pathname.replace(/\/r\/[0-9a-f]+/i, '/inspector');
          history.replaceState(history.state, '', cleanUrl);
        } else {
          console.warn('[inspector] specimen handoff fetch failed:', resp.status);
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        console.warn('[inspector] specimen hash handoff:', e.message);
      }
    }
  },

  async unmount(_root) {
    // No-op. Cleanup runs through:
    //   1. ctx.signal — listeners with {signal} detach automatically
    //   2. ctx.addCleanup queue — sweeps window globals, the dynamic
    //      <link> appended in mount(), EventSources, anything else
    //      mountInspector registered.
    //   3. Registry's root.innerHTML = '' clears injected template DOM.
  },
};
