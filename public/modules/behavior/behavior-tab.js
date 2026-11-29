/* ============================================================
   public/modules/behavior/index.js — Behavior tab UI module.

   Phase 1 of the Behavior epic. Renders findings (engine output)
   above a raw event timeline (probe output) inside the inspector's
   `tBehavior` tab.

   Architecture (see Behavior R&D doc):
     - public/creative-probe.js         → captures events INSIDE sandbox
     - public/ortbtools.app.js           → receives postMessage, validates
                                          source, stores in
                                          __ortbtoolsBehavior.events,
                                          calls our render()
     - this module                      → fetches engine analysis,
                                          renders findings + timeline
     - packages/core/behavior/          → pure analysis (Node + browser
                                          via /api/analyze-behavior)

   Module contract: classic <script>, exposes window.OrtbtoolsBehavior =
   { render }. Loaded alongside the legacy script chain (share.js,
   shortcuts.js, embed.js, export.js) — no ES-module ceremony, runs as
   soon as parsed.

   Why a fetch round-trip per render: keeps a single source of truth for
   analysis logic. The engine in packages/core/behavior/ runs identically
   server-side (Stream-pivot specimen replay) and via this endpoint.
   Render is debounced 150ms so a burst of probe events collapses to one
   request.
   ============================================================ */
(function () {
  'use strict';

  let _pendingTimer = null;
  let _lastEventCount = -1;
  let _renderGeneration = 0;
  let _updatingBadges = false;
  let _lastDangerCount = 0;
  let _lastLocale = '';
  let _observedBehaviorBadge = null;
  let _observedVerdict = null;

  const BADGE_SEVERITY_CLASSES = ['danger', 'warn', 'info', 'ok', 'sev-danger', 'sev-warning'];

  function classifyFindingSeverity(finding) {
    const raw = String((finding && (finding.level || finding.severity)) || '').toLowerCase();
    if (
      raw === 'error' ||
      raw === 'danger' ||
      raw === 'crit' ||
      raw === 'critical' ||
      raw === 'high'
    ) {
      return 'danger';
    }
    if (raw === 'warning' || raw === 'warn' || raw === 'medium') {
      return 'warning';
    }
    const id = String((finding && finding.id) || '');
    if (id.indexOf('behavior.malicious.') === 0 && raw !== 'info') {
      return 'danger';
    }
    return 'info';
  }

  function applyBadgeState(el, text, severity, dataSeverity) {
    if (!el) return;
    for (let i = 0; i < BADGE_SEVERITY_CLASSES.length; i++) {
      el.classList.remove(BADGE_SEVERITY_CLASSES[i]);
    }
    const str = text == null ? '' : String(text).trim();
    if (!str || str === '0') {
      el.textContent = '';
      el.hidden = true;
      if (el.dataset) delete el.dataset.severity;
      return;
    }
    el.textContent = str;
    el.hidden = false;
    if (severity === 'danger') {
      el.classList.add('danger', 'sev-danger');
    } else if (severity === 'warning') {
      el.classList.add('warn', 'sev-warning');
    } else if (severity === 'info') {
      el.classList.add('info');
    }
    if (el.dataset) {
      if (dataSeverity) el.dataset.severity = dataSeverity;
      else delete el.dataset.severity;
    }
  }

  function resolveLocale(locale) {
    const raw = String(
      locale ||
        _lastLocale ||
        (typeof document !== 'undefined' &&
          document.documentElement &&
          document.documentElement.lang) ||
        '',
    ).toLowerCase();
    if (raw.indexOf('uk') === 0) return 'uk';
    if (raw.indexOf('ru') === 0) return 'ru';
    return 'en';
  }

  function criticalQualityLabel(locale) {
    const loc = resolveLocale(locale);
    if (loc === 'uk' || loc === 'ru') return 'КРИТИЧНО';
    return 'CRITICAL';
  }

  function verdictThreatText(dangerCount, locale) {
    const loc = resolveLocale(locale);
    if (loc === 'uk') {
      return 'Виявлено загрозу поведінки (' + dangerCount + ') — див. Ще → поведінка';
    }
    if (loc === 'ru') {
      return 'Обнаружена угроза поведения (' + dangerCount + ') — см. Ещё → поведение';
    }
    return 'Behavior threat detected (' + dangerCount + ') — see More → behavior';
  }

  function bindVerdictAlertAction(alertEl) {
    if (!alertEl || (alertEl.dataset && alertEl.dataset.bound === '1')) return;
    if (alertEl.dataset) alertEl.dataset.bound = '1';
    alertEl.addEventListener('click', function () {
      const more = document.querySelector('.tab-more');
      const behaviorBtn = document.querySelector(
        '[data-action="switch-tab"][data-target="tBehavior"]',
      );
      if (behaviorBtn) {
        if (more && !more.open) more.open = true;
        behaviorBtn.click();
      }
      const panel = document.getElementById('tBehavior');
      if (panel && typeof panel.scrollIntoView === 'function') {
        let smooth = true;
        try {
          smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        } catch (_e) {
          /* no matchMedia — default to smooth */
        }
        try {
          panel.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'nearest' });
        } catch (_e) {
          panel.scrollIntoView({ block: 'nearest' });
        }
      }
    });
  }

  const QUALITY_TIER_CLASSES = [
    'q-excellent',
    'q-good',
    'q-needs-attention',
    'q-critical',
    'quality-excellent',
    'quality-good',
    'quality-warn',
    'quality-warning',
    'quality-critical',
  ];

  function getAnalysisQualityPill() {
    const strip = document.getElementById('analysisStrip');
    return strip ? strip.querySelector('.analysis-strip-quality .quality-pill') : null;
  }

  function applyQualityBehaviorCap(locale) {
    const pill = getAnalysisQualityPill();
    if (!pill) return;
    const scoreEl = pill.querySelector('.quality-score');
    const statusEl = pill.querySelector('.quality-status');
    if (pill.dataset.behaviorCapped !== '1') {
      pill.dataset.origClass = pill.className;
      pill.dataset.origText = pill.textContent;
      pill.dataset.origScore =
        pill.dataset.score !== undefined
          ? pill.dataset.score
          : scoreEl
            ? scoreEl.textContent.trim()
            : '';
      pill.dataset.origStatus = statusEl ? statusEl.textContent : '';
      pill.dataset.origTitle = pill.getAttribute('title') || '';
    }
    const rawScore = pill.dataset.origScore || pill.textContent.trim();
    const numScore = Number(rawScore);
    const parsedScore =
      Number.isFinite(numScore) && rawScore !== '' ? numScore : parseInt(rawScore, 10);
    const capped = Math.min(Number.isFinite(parsedScore) ? parsedScore : 0, 25);

    for (let i = 0; i < QUALITY_TIER_CLASSES.length; i++) {
      pill.classList.remove(QUALITY_TIER_CLASSES[i]);
    }
    pill.classList.add('q-critical');
    pill.dataset.score = String(capped);
    pill.dataset.behaviorCapped = '1';

    const label = criticalQualityLabel(locale);
    if (scoreEl && statusEl) {
      // Replace .quality-score so any in-flight tickQuality() count-up
      // animation in ortbtools.app.js writes to the detached node instead.
      const freshScoreEl = document.createElement('span');
      freshScoreEl.className = 'quality-score';
      freshScoreEl.textContent = String(capped);
      scoreEl.replaceWith(freshScoreEl);
      statusEl.textContent = label;
    } else {
      pill.textContent = capped + '/100 ' + label;
    }
  }

  function restoreQualityBehaviorCap() {
    const pill = getAnalysisQualityPill();
    if (!pill || pill.dataset.behaviorCapped !== '1') return;
    if (pill.dataset.origClass !== undefined) {
      pill.className = pill.dataset.origClass;
    }
    if (pill.dataset.origScore) {
      pill.dataset.score = pill.dataset.origScore;
    } else {
      delete pill.dataset.score;
    }
    if (pill.dataset.origTitle) {
      pill.setAttribute('title', pill.dataset.origTitle);
    } else {
      pill.removeAttribute('title');
    }
    const scoreEl = pill.querySelector('.quality-score');
    const statusEl = pill.querySelector('.quality-status');
    if (scoreEl && statusEl && pill.dataset.origStatus !== undefined) {
      scoreEl.textContent = pill.dataset.origScore || '0';
      statusEl.textContent = pill.dataset.origStatus;
    } else if (pill.dataset.origText !== undefined) {
      pill.textContent = pill.dataset.origText;
    }
    delete pill.dataset.behaviorCapped;
    delete pill.dataset.origClass;
    delete pill.dataset.origText;
    delete pill.dataset.origScore;
    delete pill.dataset.origStatus;
    delete pill.dataset.origTitle;
  }

  function updateVerdictThreat(dangerCount, locale) {
    const verdict = document.getElementById('verdict');
    const detail = document.getElementById('verdictDetail');
    if (detail) {
      const existing = detail.querySelectorAll('.verdict-behavior-alert');
      for (let i = 0; i < existing.length; i++) existing[i].remove();
    }
    if (!verdict) {
      if (!(dangerCount > 0)) restoreQualityBehaviorCap();
      return;
    }
    if (dangerCount > 0 && !verdict.hidden) {
      verdict.dataset.behaviorThreat = '1';
      if (detail) {
        const alertEl = document.createElement('button');
        alertEl.type = 'button';
        alertEl.className = 'verdict-behavior-alert';
        alertEl.textContent = verdictThreatText(dangerCount, locale);
        bindVerdictAlertAction(alertEl);
        detail.appendChild(alertEl);
        detail.hidden = false;
      }
      applyQualityBehaviorCap(locale);
    } else {
      delete verdict.dataset.behaviorThreat;
      restoreQualityBehaviorCap();
    }
  }

  function updateBehaviorIndicators(findings, eventCount, opts) {
    const list = Array.isArray(findings) ? findings : [];
    let dangerCount = 0;
    let warningCount = 0;
    let infoCount = 0;
    for (let i = 0; i < list.length; i++) {
      const sev = classifyFindingSeverity(list[i]);
      if (sev === 'danger') dangerCount++;
      else if (sev === 'warning') warningCount++;
      else infoCount++;
    }
    const alertCount = dangerCount + warningCount;
    const worstSev =
      dangerCount > 0 ? 'danger' : warningCount > 0 ? 'warning' : infoCount > 0 ? 'info' : '';
    const dataSev = dangerCount > 0 ? 'error' : warningCount > 0 ? 'warning' : '';
    const locale = (opts && opts.locale) || _lastLocale;

    _lastDangerCount = dangerCount;
    if (opts && opts.locale) _lastLocale = opts.locale;

    _updatingBadges = true;
    try {
      const behaviorBadge = document.getElementById('behaviorBadge');
      const moreBadge = document.getElementById('moreTabsBadge');
      if (list.length > 0) {
        applyBadgeState(behaviorBadge, list.length, worstSev, dataSev);
      } else if (eventCount > 0) {
        applyBadgeState(behaviorBadge, eventCount, '', '');
      } else {
        applyBadgeState(behaviorBadge, '', '', '');
      }
      if (alertCount > 0) {
        applyBadgeState(moreBadge, alertCount, worstSev, dataSev);
      } else {
        applyBadgeState(moreBadge, '', '', '');
      }
      updateVerdictThreat(dangerCount, locale);
    } finally {
      _updatingBadges = false;
    }
  }

  function ensureLifecycleObservers() {
    if (typeof MutationObserver !== 'function') return;
    const behaviorBadge = document.getElementById('behaviorBadge');
    if (behaviorBadge && behaviorBadge !== _observedBehaviorBadge) {
      _observedBehaviorBadge = behaviorBadge;
      const badgeObs = new MutationObserver(function () {
        if (_updatingBadges) return;
        if (behaviorBadge.hidden && !String(behaviorBadge.textContent || '').trim()) {
          _lastDangerCount = 0;
          applyBadgeState(document.getElementById('moreTabsBadge'), '', '', '');
          updateVerdictThreat(0, '');
        }
      });
      badgeObs.observe(behaviorBadge, { attributes: true, attributeFilter: ['hidden'] });
    }
    const verdict = document.getElementById('verdict');
    if (verdict && verdict !== _observedVerdict) {
      _observedVerdict = verdict;
      const verdictObs = new MutationObserver(function () {
        if (verdict.hidden) {
          updateVerdictThreat(0, '');
        } else if (_lastDangerCount > 0) {
          updateVerdictThreat(_lastDangerCount, _lastLocale);
        }
      });
      verdictObs.observe(verdict, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function severityForKind(kind) {
    // ERROR-tier patterns: clear fraud signal, no plausible legitimate cause.
    if (
      kind === 'click_skim_suspect' ||
      kind === 'invisible_overlay_click' ||
      kind === 'center_synth_click' ||
      kind === 'click_burst' ||
      kind === 'frame_bust_form' ||
      kind === 'heavy_ad_cpu' ||
      kind === 'heavy_ad_network' ||
      kind === 'frozen_thread'
    ) {
      return 'danger';
    }
    // WARNING-tier patterns: suspicious but with rare legitimate edge cases.
    // frame_bust_anchor severity actually depends on gesture context — the
    // engine finding splits ERROR vs WARNING — but the timeline marker
    // stays warning-level since the event itself isn't unambiguous.
    if (kind === 'auto_navigate' || kind === 'phantom_click' || kind === 'frame_bust_anchor') {
      return 'warning';
    }
    return 'info';
  }

  function severityForLevel(level) {
    if (level === 'error') return 'danger';
    if (level === 'warning') return 'warning';
    return 'info';
  }

  function severityIcon(sev) {
    if (sev === 'danger') return '✕';
    if (sev === 'warning') return '!';
    return 'i';
  }

  function renderFindings(findings, opts) {
    if (!findings || !findings.length) return '';
    const items = findings
      .map(function (f) {
        const sev = severityForLevel(f.level);
        const ic = severityIcon(sev);
        const id = escapeHtml(f.id || '');
        const msg = escapeHtml(f.msg || '');
        return (
          '<div class="validation-item ' +
          sev +
          '">' +
          '<span class="validation-icon">' +
          ic +
          '</span>' +
          '<span><strong>' +
          id +
          '</strong><br>' +
          msg +
          '</span></div>'
        );
      })
      .join('');
    const heading = opts.findingsHeading
      ? '<div class="behavior-section-heading">' + escapeHtml(opts.findingsHeading) + '</div>'
      : '';
    return '<div class="behavior-findings">' + heading + items + '</div>';
  }

  function renderTimeline(events, opts) {
    if (!events.length) return '';
    const labels = opts.kindLabels || {};
    const triggerLabel = opts.triggerLabel || 'trigger';
    const items = events
      .map(function (ev) {
        const sev = severityForKind(ev.kind);
        const ic = severityIcon(sev);
        const label = labels[ev.kind] || ev.kind;
        const url = ev.url ? String(ev.url) : '';
        const urlSnip = url.length > 90 ? escapeHtml(url.slice(0, 90)) + '…' : escapeHtml(url);
        return (
          '<div class="validation-item ' +
          sev +
          '">' +
          '<span class="validation-icon">' +
          ic +
          '</span>' +
          '<span><strong>' +
          escapeHtml(label) +
          '</strong>' +
          ' <span style="color:var(--text-dim);font-family:var(--font-mono);font-size:10px">' +
          escapeHtml(ev.method || '') +
          '</span>' +
          (url
            ? ' → <span style="font-family:var(--font-mono);font-size:11px;color:var(--text)">' +
              urlSnip +
              '</span>'
            : '') +
          (ev.trigger
            ? ' <span style="color:var(--text-dim);font-family:var(--font-mono);font-size:10px">[' +
              escapeHtml(triggerLabel) +
              ': ' +
              escapeHtml(ev.trigger) +
              ']</span>'
            : '') +
          '</span></div>'
        );
      })
      .join('');
    const heading = opts.timelineHeading
      ? '<div class="behavior-section-heading">' + escapeHtml(opts.timelineHeading) + '</div>'
      : '';
    return '<div class="behavior-timeline">' + heading + items + '</div>';
  }

  /**
   * Replace the tab body, but keep the corpus capture bar alive.
   *
   * The bar is not ours: ortbtools.app.js's injectCorpusBar() prepends it to
   * the same container immediately AFTER our synchronous first paint, and it
   * is re-injected only from renderBehaviorTab() — which nothing calls on a
   * tab switch. So a plain `innerHTML =` here deleted the ONLY entry point to
   * the corpus flow ~155ms after it appeared (measured: inserted t=1ms,
   * destroyed t=155ms, when the debounced /api/analyze-behavior response
   * landed) and it never came back. The bar survived only when the analysis
   * FAILED — i.e. exactly when it was least useful.
   *
   * Detaching the live node instead of re-rendering it keeps the parent the
   * sole owner of the bar's markup, count and listeners; we only carry it
   * across the wipe. When the tab goes empty (render()'s no-events branch)
   * the bar is dropped on purpose — there is nothing left to save.
   */
  function paint(container, findings, events, opts) {
    const bar = container.querySelector(':scope > .kt-corpus-bar');
    if (bar) bar.remove();
    container.innerHTML = renderFindings(findings, opts) + renderTimeline(events, opts);
    if (bar) container.insertAdjacentElement('afterbegin', bar);
  }

  function fetchAnalysis(events, locale, admB64, admTruncated) {
    // Phase 6: piggy-back the exact bounded UTF-8 creative window so the
    // engine can run static-payload scans. Base64 keeps JSON escaping from
    // turning quote/control-heavy markup into a request over the 2 MiB cap.
    return fetch(
      '/api/analyze-behavior' + (locale ? '?locale=' + encodeURIComponent(locale) : ''),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          events: events,
          adm_b64: admB64,
          adm_truncated: admTruncated === true,
        }),
      },
    )
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .catch(function () {
        return null;
      });
  }

  /**
   * Render the Behavior tab body.
   *
   * Called from ortbtools.app.js's renderBehaviorTab on every probe event
   * arrival + every preview reset. The first render paints the timeline
   * synchronously (no findings yet) so users see *something* before the
   * engine round-trip resolves; the engine response then re-paints with
   * findings on top.
   *
   * @param {HTMLElement} container  the #tBehavior tab body
   * @param {Array<object>} allEvents  raw events including probe_ready
   * @param {object} opts  i18n labels + headings
   *   - emptyMessage:    string shown when there are no user-visible events
   *   - findingsHeading: section title for the findings list
   *   - timelineHeading: section title for the raw event log
   *   - triggerLabel:    label for the per-event "trigger: …" marker
   *   - kindLabels:      map of probe-event kind → localized string
   *   - locale:          (optional) explicit locale for engine i18n
   */
  function render(container, allEvents, opts) {
    if (!container) return;
    opts = opts || {};
    ensureLifecycleObservers();
    const generation = ++_renderGeneration;
    const events = (allEvents || []).filter(function (e) {
      return e && e.kind !== 'probe_ready';
    });
    let admB64 = '';
    let admTruncated = false;
    let creativeRevision = 0;
    try {
      const ctx = window.__ortbtoolsBehavior;
      if (ctx && typeof ctx.creative_adm_b64 === 'string') admB64 = ctx.creative_adm_b64;
      if (ctx) {
        admTruncated = ctx.creative_adm_truncated === true;
        creativeRevision = Number(ctx.creative_revision) || 0;
      }
    } catch (_e) {
      /* noop */
    }

    if (!events.length) {
      container.innerHTML =
        '<div class="empty-hint">' + escapeHtml(opts.emptyMessage || '') + '</div>';
      _lastEventCount = 0;
      updateBehaviorIndicators([], 0, opts);
      if (!admB64) {
        if (_pendingTimer) clearTimeout(_pendingTimer);
        _pendingTimer = null;
        return;
      }
    } else {
      // Clear stale alert indicators synchronously while fresh analysis runs.
      updateBehaviorIndicators([], events.length, opts);
      // Fast path: render timeline first, before the fetch resolves.
      paint(container, [], events, opts);
    }

    // Debounce the engine call. Multiple probe events can fire in quick
    // succession (e.g. addEventListener wrap + click on the same trap);
    // collapse them into one request.
    if (_pendingTimer) clearTimeout(_pendingTimer);
    const eventsSnapshot = (allEvents || []).slice();
    _pendingTimer = setTimeout(function () {
      _pendingTimer = null;
      fetchAnalysis(eventsSnapshot, opts.locale, admB64, admTruncated).then(function (data) {
        if (!data || !data.success) return;
        // A newer render may have the same event count (the 500-entry ring can
        // replace one-for-one) or a new creative with zero events. Generation
        // + creative revision close both stale-response races.
        const current = window.__ortbtoolsBehavior || {};
        if (generation !== _renderGeneration) return;
        if ((Number(current.creative_revision) || 0) !== creativeRevision) return;
        const findings = data.findings || [];
        updateBehaviorIndicators(findings, events.length, opts);
        if (!findings.length && !events.length) {
          container.innerHTML =
            '<div class="empty-hint">' + escapeHtml(opts.emptyMessage || '') + '</div>';
          return;
        }
        paint(container, findings, events, opts);
      });
    }, 150);

    _lastEventCount = events.length;
  }

  window.OrtbtoolsBehavior = { render: render };
})();
