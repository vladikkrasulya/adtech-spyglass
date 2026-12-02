/* ============================================================
   lang-switch.js — seamless language switch (DOM morph)

   Used by both the inspector (index.{en,uk,ru}.html) and the docs
   surface (about.{en,uk,ru}.html). Each locale is its own static HTML
   file (kept for SEO), but naive <a href> navigation reloads the page
   and dumps any in-progress state. This file:

     1. Intercepts clicks on .kt-lang-menu-list a
     2. Fetches the target locale's HTML
     3. Walks both DOMs in parallel and copies textContent / selected
        attributes (title, placeholder, aria-label, aria-current, href)
        of *parallel* elements WITHOUT replacing nodes — preserves all
        bound handlers and user state.
     4. Updates <html lang>, <title>, meta tags, canonical URL, and
        pushes new URL via History API.
     5. Fires kt:lang-change CustomEvent so subscribers (e.g. the
        inspector's runAnalysis re-run) can refresh their dynamic
        chrome.

   Theme-toggle tooltip is also re-applied here from i18n keys (the
   inline <head> IIFE bakes per-locale strings at parse-time).

   Loose dependencies (all optional):
     - window.t  (from i18n.js) — used to localise theme-toggle tooltip;
       no-ops on surfaces that don't load i18n.js (e.g. about pages).
     - window.closeModal — closed when present so modals re-render in
       the new locale; safe to omit on surfaces without modals.
   ============================================================ */
(function () {
  'use strict';

  // ── Canonical route builder ──────────────────────────────────────
  // This file is a CLASSIC script (<script src="/lang-switch.js">, no
  // type="module") because it also runs on the non-SPA about/account pages,
  // which load no module graph at all. So it can't `import` at the top —
  // it pulls /core/routes.js in dynamically and keeps the namespace here.
  //
  // Everything URL-shaped goes through that module. Pre-fix this file owned
  // a private localizePath() with a hardcoded allowlist of single-segment
  // paths, which is why every deep route (/docs/findings, /r/<hash>,
  // /blog/en/<slug>, /admin/blog) collapsed to the bare locale root on a
  // language switch (F-09).
  //
  // Until the import resolves, Routes is null and we deliberately do NOT
  // fall back to a second implementation — a second implementation is the
  // bug we are removing. Instead the lang links keep their server-rendered
  // hrefs and clicks navigate natively; bindLangLinks() re-runs the moment
  // the module lands, which in practice is long before a human clicks.
  let Routes = null;
  const routesReady = import('/core/routes.js')
    .then((mod) => {
      Routes = mod;
      return mod;
    })
    .catch((err) => {
      console.warn('lang-switch: /core/routes.js failed to load, links stay static:', err);
      return null;
    });

  // A language picker is a native disclosure, not an ARIA menu: its links
  // stay in the ordinary Tab order. Add the two pieces native <details>
  // intentionally does not provide so every shell and standalone page feels
  // like the same dropdown — outside-click dismissal and Escape with focus
  // restoration. Delegation survives SPA chrome re-renders and locale morphs.
  function closeLangDisclosures(except, restoreFocus) {
    const opened = Array.from(document.querySelectorAll('details.kt-lang-menu[open]'));
    const active = document.activeElement;
    const owner =
      opened.find((menu) => active && menu.contains(active)) || opened[opened.length - 1];
    opened.forEach((menu) => {
      if (menu !== except) menu.removeAttribute('open');
    });
    if (!restoreFocus || !owner || owner === except) return;
    const summary = owner.querySelector(':scope > summary');
    if (!summary) return;
    try {
      summary.focus({ preventScroll: true });
    } catch (_e) {
      summary.focus();
    }
  }

  document.addEventListener('click', (event) => {
    const current = event.target.closest && event.target.closest('details.kt-lang-menu');
    closeLangDisclosures(current, false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!document.querySelector('details.kt-lang-menu[open]')) return;
    event.preventDefault();
    closeLangDisclosures(null, true);
  });

  // Selectors whose contents are dynamic / user-state — never morph these.
  // Most are inspector-specific; on surfaces that don't have them (e.g.
  // /about) the matches just return false and the morph proceeds normally.
  //
  // Synced with current ortbtools.app.js DOM 2026-05-05. Previous list had
  // 11 stale IDs (#historyList, #libList, #partnersList, #savedSamplesList,
  // #partnerOptions, #tCrosscheck, #tSlots, #tSummary, #tRaw, #crosscheckBadge,
  // #slotsBadge) that no longer matched anything — meaning the morph was
  // walking through dynamic regions and aborting on child-count mismatch
  // (e.g. 50 history rows in current DOM vs 1 in fetched-locale doc),
  // which silently broke text translation for sibling subtrees.
  const LANG_PRESERVE = [
    // User-editable inputs (preserve their value/state across lang swaps)
    '#bidReq',
    '#bidRes',
    '#simPrice',
    '#bidReqChars',
    '#bidResChars',
    // Auth + status chrome (re-rendered via kt:lang-change handler in app)
    '#authWidget',
    '#stEntity',
    '#statusText',
    '#statusDot',
    // Tab badges (counts populated by analyze; .danger/.warn/.info classes
    // applied by setTabBadge — should not be reset by morph)
    '#inspectorBadge',
    '#validationBadge',
    '#categoriesBadge',
    '#behaviorBadge',
    '#crossBadge',
    '#enumsBadge',
    '#consentBadge',
    '#prebidBadge',
    // Format / status pills near the top of inspector
    '#formatBar',
    // Tab content panes — populated dynamically by analyze() / runAnalysis().
    // Empty-state hints inside them stay in the loaded-page locale until
    // analyze fires; that's an accepted tradeoff (fix would require a
    // kt:lang-change listener that re-renders empty state).
    '#tInspector',
    '#tValidation',
    '#tCross',
    '#tCategories',
    '#tBehavior',
    '#tRef',
    '#tEnums',
    '#tConsent',
    '#tPrebid',
    // Persisted lists driven by localStorage (history) and signed-in API
    // (saved samples). Counts diverge between sessions — must not morph.
    '#hList',
    '#savedList',
    // Modal + toast surfaces — rendered on the fly with locale at fire-time
    '#modalRoot',
    '.toast-container',
    '#toastRoot',
  ];
  const LANG_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'NOSCRIPT', 'TEMPLATE']);
  const LANG_ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'aria-current', 'href'];

  function langShouldPreserve(el) {
    if (!el || !el.matches) return false;
    for (let i = 0; i < LANG_PRESERVE.length; i++) {
      if (el.matches(LANG_PRESERVE[i])) return true;
    }
    return false;
  }

  function langMorphAttrs(curEl, newEl) {
    for (let i = 0; i < LANG_ATTRS.length; i++) {
      const attr = LANG_ATTRS[i];
      const nw = newEl.getAttribute(attr);
      const cur = curEl.getAttribute(attr);
      if (nw !== null && cur !== nw) curEl.setAttribute(attr, nw);
      else if (nw === null && cur !== null) curEl.removeAttribute(attr);
    }
  }

  function langMorphTextSiblings(curEl, newEl) {
    const curText = [];
    const newText = [];
    curEl.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) curText.push(n);
    });
    newEl.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) newText.push(n);
    });
    if (curText.length !== newText.length) return;
    for (let i = 0; i < curText.length; i++) {
      if (curText[i].nodeValue !== newText[i].nodeValue) {
        curText[i].nodeValue = newText[i].nodeValue;
      }
    }
  }

  function langMorph(curEl, newEl) {
    if (!curEl || !newEl) return;
    if (curEl.tagName !== newEl.tagName) return;
    if (LANG_SKIP_TAGS.has(curEl.tagName)) return;
    if (langShouldPreserve(curEl)) return;

    langMorphAttrs(curEl, newEl);

    const curKids = curEl.childNodes;
    const newKids = newEl.childNodes;
    const allText = (nl) => {
      if (nl.length === 0) return false;
      for (let i = 0; i < nl.length; i++) {
        if (nl[i].nodeType !== Node.TEXT_NODE) return false;
      }
      return true;
    };
    if (allText(curKids) && allText(newKids)) {
      if (curEl.textContent !== newEl.textContent) {
        curEl.textContent = newEl.textContent;
      }
      return;
    }

    const curChildren = curEl.children;
    const newChildren = newEl.children;
    if (curChildren.length !== newChildren.length) return;
    for (let i = 0; i < curChildren.length; i++) {
      langMorph(curChildren[i], newChildren[i]);
    }
    langMorphTextSiblings(curEl, newEl);
  }

  function langMorphHead(newDoc) {
    document.title = newDoc.title;
    document.documentElement.lang = newDoc.documentElement.lang || '';

    const newMetas = newDoc.head.querySelectorAll('meta[name], meta[property]');
    newMetas.forEach((nm) => {
      const name = nm.getAttribute('name');
      const prop = nm.getAttribute('property');
      const sel = name ? 'meta[name="' + name + '"]' : 'meta[property="' + prop + '"]';
      const cur = document.head.querySelector(sel);
      if (cur && nm.getAttribute('content') !== null) {
        cur.setAttribute('content', nm.getAttribute('content'));
      }
    });

    const canon = newDoc.head.querySelector('link[rel="canonical"]');
    if (canon) {
      const cur = document.head.querySelector('link[rel="canonical"]');
      if (cur) cur.setAttribute('href', canon.getAttribute('href'));
    }
  }

  // Theme-toggle tooltip stays stale after lang swap because the inline
  // <head> IIFE bakes per-locale strings at parse-time and re-applies them
  // on every theme-button click. We override:
  //   - At init (after i18n.js loaded) we set a localized tooltip
  //   - On every click we re-apply in a microtask, so we run *after* the
  //     IIFE's sync click-handler has clobbered the title
  function applyThemeTooltipI18n() {
    if (typeof window.t !== 'function') return;
    const btn = document.querySelector('.kt-theme-toggle');
    if (!btn) return;
    let saved = null;
    try {
      saved = localStorage.getItem('kt-theme');
    } catch (_) {
      /* storage may be disabled */
    }
    btn.title =
      saved === null
        ? window.t('theme.tooltip.auto')
        : saved === 'light'
          ? window.t('theme.tooltip.light')
          : window.t('theme.tooltip.dark');
  }

  function bindThemeTooltipI18n() {
    const btn = document.querySelector('.kt-theme-toggle');
    if (!btn || btn.dataset.themeTooltipBound) return;
    btn.dataset.themeTooltipBound = '1';
    btn.addEventListener('click', () => {
      Promise.resolve().then(applyThemeTooltipI18n);
    });
    applyThemeTooltipI18n();
  }

  function hasSignedInSession() {
    try {
      const s = window.ktSession || window.OrtbtoolsSession;
      if (!s) return false;
      const user = typeof s.getUser === 'function' ? s.getUser() : s.user;
      return !!user;
    } catch (_) {
      return false;
    }
  }

  function persistLocalePreference(lang, opts) {
    // Only POST when a signed-in user session exists; anonymous visitors
    // persist via cookie + localStorage without triggering 401 noise.
    if (!hasSignedInSession()) return;
    try {
      const fetchOpts = {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ locale: lang }),
      };
      if (opts && opts.keepalive) fetchOpts.keepalive = true;
      fetch('/api/auth/preferences', fetchOpts).catch(() => {
        /* non-fatal — cookie + localStorage already carried the choice */
      });
    } catch (_) {
      /* ignore */
    }
  }

  async function switchLang(targetUrl, opts) {
    const push = !(opts && opts.push === false);

    // Wait for the route module rather than keeping a second, divergent copy
    // of the locale-prefix rules in this file — a duplicate spelling is the
    // root cause we are removing, and by the time anything calls switchLang
    // this promise is already settled. If it never loads, hard-navigate:
    // the server will resolve the locale from targetUrl on its own.
    await routesReady;
    if (!Routes) {
      location.assign(targetUrl);
      return;
    }

    // Modals are constructed on-open via t() at fire-time; their already-
    // rendered text doesn't auto-update. Close any open modal so it
    // re-opens (if user re-triggers) in the new locale.
    try {
      const modalRoot = document.getElementById('modalRoot');
      if (modalRoot && modalRoot.children.length > 0 && typeof window.closeModal === 'function') {
        window.closeModal();
      }
    } catch (_) {
      /* don't block the swap on modal-close failure */
    }

    // Derive newLang from targetUrl (/, /uk, /uk/about, /ru/account, …)
    // so the cookie write that PRE-EMPTS the fetch carries the right value.
    // Pre-fix the fetch went out with the OLD cookie; server's
    // LOCALE_REDIRECT_TABLE then bounced /  → /uk for a UK-cookie user, and
    // the JS got UK content back, leaving the page Ukrainian regardless of
    // which lang the user clicked. Setting the cookie BEFORE the fetch
    // means the server reads the new locale and serves the correct file.
    const newLangFromUrl = Routes.stripLocale(targetUrl).lang;
    try {
      const isHttps = location.protocol === 'https:';
      document.cookie =
        'kt-lang=' +
        encodeURIComponent(newLangFromUrl) +
        '; Path=/; Max-Age=31536000; SameSite=Lax' +
        (isHttps ? '; Secure' : '');
    } catch (_) {
      /* cookie disabled — fetch may still bounce; we'll fall through */
    }

    // SPA shell detection: every section page uses the multi-section SPA
    // shell (.kt-shell). When the shell is present we do an in-place SPA
    // lang switch: update metadata + localStorage/cookie, snapshot textarea
    // content, navigate via OrtbtoolsShell.navigateTo(), then fire
    // kt:lang-change so nav + topbar + the current section all re-render in
    // the new locale. No server roundtrip or hard reload needed.
    //
    // The legacy fetch+morph path (below) is preserved for non-SPA pages
    // such as about.html where .kt-shell is absent.
    const hasSpaShell = !!document.querySelector('.kt-shell');
    // Programmatic-SEO landings are server-rendered ONLY — their body lives in
    // the SSR HTML, not in a client module. An in-place SPA lang switch sweeps
    // #app-root and the landing module renders nothing → blank page. So for a
    // landing route, hard-navigate to the localized URL and let the server
    // render it fresh (mirrors the shell-boot.js landing guard).
    if (hasSpaShell && Routes.isLandingRoute(location.pathname)) {
      location.assign(targetUrl);
      return;
    }
    if (hasSpaShell) {
      // Update document-level lang attributes immediately.
      document.documentElement.lang = newLangFromUrl;
      document.documentElement.setAttribute('data-lang', newLangFromUrl);
      try {
        localStorage.setItem('kt-lang', newLangFromUrl);
      } catch (_) {
        /* ignore */
      }
      // Best-effort POST so cross-device preference updates for signed-in users.
      persistLocalePreference(newLangFromUrl, { keepalive: true });
      // Snapshot textarea content so the inspector module can restore it
      // after kt:inspector-ready (same pattern as the old hard-nav branch).
      try {
        const reqEl = document.getElementById('bidReq');
        const resEl = document.getElementById('bidRes');
        if (reqEl && reqEl.value) sessionStorage.setItem('_ot_restore_bidReq', reqEl.value);
        else sessionStorage.removeItem('_ot_restore_bidReq');
        if (resEl && resEl.value) sessionStorage.setItem('_ot_restore_bidRes', resEl.value);
        else sessionStorage.removeItem('_ot_restore_bidRes');
      } catch (_) {
        /* storage disabled — acceptable */
      }
      // Close lang dropdown.
      const menuEl = document.querySelector('.kt-lang-menu');
      if (menuEl) menuEl.removeAttribute('open');
      // SPA navigation: updates URL without server roundtrip, fires
      // kt:pushstate so shell listeners re-activate the correct section.
      if (window.OrtbtoolsShell && typeof window.OrtbtoolsShell.navigateTo === 'function') {
        window.OrtbtoolsShell.navigateTo(targetUrl);
      } else {
        // Shell not ready yet (extremely unlikely) — fall back to hard nav.
        location.assign(targetUrl);
        return;
      }
      // Fire kt:lang-change so nav + topbar re-render in the new locale,
      // and shell-boot re-activates the current section (see shell-boot.js).
      // doc is undefined here (no fetch), which is fine — subscribers that
      // need doc should only be on non-SPA surfaces.
      window.dispatchEvent(new CustomEvent('kt:lang-change', { detail: { lang: newLangFromUrl } }));
      return;
    }

    try {
      const res = await fetch(targetUrl, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('fetch failed: ' + res.status);
      const html = await res.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const newLang =
        doc.documentElement.getAttribute('data-lang') || doc.documentElement.lang || 'en';

      langMorphHead(doc);
      langMorph(document.body, doc.body);

      document.documentElement.setAttribute('data-lang', newLang);
      try {
        localStorage.setItem('kt-lang', newLang);
      } catch (_) {
        /* ignore quota/disabled */
      }
      // Persist locale choice across reloads + tabs + bare URLs:
      //   1. Cookie kt-lang (server reads it for / → /uk/ redirects)
      //   2. /api/auth/preferences when logged in (cross-device)
      try {
        const isHttps = location.protocol === 'https:';
        document.cookie =
          'kt-lang=' +
          encodeURIComponent(newLang) +
          '; Path=/; Max-Age=31536000; SameSite=Lax' +
          (isHttps ? '; Secure' : '');
      } catch (_) {
        /* cookie disabled — anon browser stays on URL/localStorage */
      }
      // Best-effort POST for signed-in users (cross-device sync). Anonymous
      // users skip this call so lang switches never emit 401 console errors.
      persistLocalePreference(newLang);

      if (push) history.pushState({ lang: newLang }, '', targetUrl);

      // Close lang dropdown (the <details> stays open after click otherwise)
      const menu = document.querySelector('.kt-lang-menu');
      if (menu) menu.removeAttribute('open');

      // Re-bind in case the menu got morphed (idempotent — guarded by dataset)
      bindLangLinks();

      // Re-apply theme-toggle tooltip in the new locale.
      applyThemeTooltipI18n();

      // Fires kt:lang-change for subscribers (inspector re-runs analysis,
      // re-renders history sidebar, refreshes textarea placeholders +
      // empty-state text inside preserved tab panes, etc.). The parsed
      // `doc` is passed so subscribers can read attributes/innerHTML from
      // the freshly-loaded locale without a duplicate fetch. No-ops on
      // surfaces without listeners.
      window.dispatchEvent(new CustomEvent('kt:lang-change', { detail: { lang: newLang, doc } }));
    } catch (e) {
      console.warn('Seamless lang switch failed, falling back to navigation:', e);
      window.location.href = targetUrl;
    }
  }

  // Map the CURRENT LOCATION — path, query and fragment — into the
  // equivalent URL under another locale.
  //
  //   /                       + uk → /uk
  //   /about                  + uk → /uk/about
  //   /docs/findings          + uk → /uk/docs/findings
  //   /r/aabbccdd11           + uk → /uk/r/aabbccdd11
  //   /blog/en/some-post      + uk → /uk/blog/en/some-post
  //   /inspector?sample=x#tab + uk → /uk/inspector?sample=x#tab
  //   /ru/account#security    + en → /account#security
  //   /admin/blog             + uk → /admin/blog   (no /uk variant exists)
  //
  // F-09: the version this replaced matched `location.pathname` against a
  // hardcoded list of SINGLE-SEGMENT paths and never looked at search or
  // hash. So /docs/findings, /r/<hash>, /blog/<lang>/<slug> and /admin/blog
  // all matched nothing and returned the bare locale root — which the SPA
  // router then answered with "No section registered for /." — while
  // /inspector?sample=x&dialect=y silently lost both params and
  // /ru/account#security lost its fragment.
  //
  // Route shapes now live in /core/routes.js, mirroring the server's own
  // table in lib/locale-routes.js, so this file no longer has an opinion
  // about what a URL looks like. Falling back to the locale root is still
  // allowed for genuinely untranslatable paths — it's just the rare
  // exception now instead of the default for anything with two segments.
  //
  // Returns null when /core/routes.js hasn't loaded yet; callers then leave
  // the link alone rather than guessing (see the comment at the top).
  function localizeLocation(loc, targetLang) {
    if (!Routes) return null;
    return Routes.relocalize(loc, targetLang);
  }

  // Rewrite each lang menu <a href> to point at the equivalent of the
  // CURRENT page rather than the locale root. Pre-fix this was static
  // `/uk/` `/ru/` `/` regardless of where you were — clicking UK from
  // /about lost docs context. Now the menu links track location, including
  // its query string and fragment.
  function refreshLangLinkHrefs() {
    document.querySelectorAll('.kt-lang-menu-list a').forEach((a) => {
      const lang = (a.getAttribute('lang') || '').toLowerCase();
      if (!lang) return;
      const target = localizeLocation(location, lang);
      if (target === null) return; // routes module not in yet — keep SSR href
      a.setAttribute('href', target);
    });
  }

  function bindLangLinks() {
    refreshLangLinkHrefs();
    document.querySelectorAll('.kt-lang-menu-list a').forEach((a) => {
      if (a.dataset.langSwapBound) return;
      a.dataset.langSwapBound = '1';
      a.addEventListener('click', (e) => {
        // Re-resolve at click-time too, in case the URL shifted via
        // pushState since the last refresh (SPA navigation doesn't re-render
        // this menu on every hop).
        const lang = (a.getAttribute('lang') || '').toLowerCase();
        const href = lang ? localizeLocation(location, lang) : a.getAttribute('href');
        // href === null means /core/routes.js hasn't resolved yet. Let the
        // browser follow the server-rendered href instead of preventing the
        // default and going nowhere — a hard nav to the locale root is a
        // worse page than the one you're on, but it's still a page.
        if (!href || /^https?:/i.test(href)) return;
        e.preventDefault();
        switchLang(href);
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bindLangLinks();
      bindThemeTooltipI18n();
    });
  } else {
    bindLangLinks();
    bindThemeTooltipI18n();
  }

  // /core/routes.js is fetched async, so the first bindLangLinks() above may
  // have run with Routes still null and left the server-rendered hrefs in
  // place. Re-run once it lands so the menu points at the current page's
  // equivalent URL even if the user never navigates.
  routesReady.then(() => {
    if (Routes) bindLangLinks();
  });

  // Phase C-2: inspector template loads ASYNC after DOMContentLoaded
  // (mountInspector fetches template.${lang}.html and injects). The lang
  // menu lives inside that template, so DOMContentLoaded fires BEFORE the
  // menu DOM exists. Pre-fix this left lang links unbound — the browser
  // followed the href directly, server redirected via kt-lang cookie,
  // and the page snapped back to the previous locale. Re-bind when the
  // inspector signals readiness.
  //
  // NOT `{ once: true }`, and that is the whole point. The inspector remounts
  // on EVERY lang switch and fires this event again, but the one-shot listener
  // was already spent by the first mount at page load — so the restore below
  // never ran on the path it exists for, and typing a payload then switching
  // language emptied the textarea. Worse, the value survived one switch in
  // sessionStorage and the NEXT switch snapshotted the (now empty) textarea
  // over it, so the payload was gone for good. Measured on /inspector: paste,
  // switch to uk → textarea empty, `_ot_restore_bidReq` still holding the
  // text; switch again → key deleted.
  //
  // Re-running is safe: bindLangLinks() and bindThemeTooltipI18n() are both
  // guarded by their own dataset markers, and the restore removes the keys it
  // consumes, so every mount after the first is a no-op unless a fresh
  // snapshot is waiting.
  window.addEventListener('kt:inspector-ready', () => {
    bindLangLinks();
    bindThemeTooltipI18n();
    // Restore textarea content saved before a lang switch (SPA remount or
    // full navigation — both routes park it in sessionStorage first).
    try {
      const reqVal = sessionStorage.getItem('_ot_restore_bidReq');
      const resVal = sessionStorage.getItem('_ot_restore_bidRes');
      if (reqVal !== null) {
        const el = document.getElementById('bidReq');
        if (el) el.value = reqVal;
        sessionStorage.removeItem('_ot_restore_bidReq');
      }
      if (resVal !== null) {
        const el = document.getElementById('bidRes');
        if (el) el.value = resVal;
        sessionStorage.removeItem('_ot_restore_bidRes');
      }
    } catch (_) {
      /* storage disabled */
    }
  });

  // Browser back/forward — re-morph without pushing a new history entry.
  window.addEventListener('popstate', (e) => {
    if (e.state && e.state.lang) {
      switchLang(window.location.pathname, { push: false });
    }
  });

  // SPA shell: chrome mounts async (shell-boot.js mountChrome() runs after
  // the module graph resolves). lang-switch.js is a classic script that
  // binds at DOMContentLoaded — before the topbar DOM exists. kt:chrome-ready
  // signals that the .kt-lang-menu-list elements are now in the DOM.
  window.addEventListener('kt:chrome-ready', () => {
    bindLangLinks();
    bindThemeTooltipI18n();
  });

  // SPA navigation: topbar re-renders its lang menu on kt:lang-change and
  // kt:pushstate (fresh DOM nodes, no data-langSwapBound). Re-bind so click
  // handlers are wired on the new elements and hrefs point at the current
  // section's equivalent path in each locale.
  // setTimeout(0) ensures topbar/nav re-render flush runs first.
  window.addEventListener('kt:lang-change', () => {
    setTimeout(bindLangLinks, 0);
  });
  window.addEventListener('kt:pushstate', () => {
    setTimeout(bindLangLinks, 0);
  });
})();
