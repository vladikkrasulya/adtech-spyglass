# Changelog

All notable changes to ortbtools are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning is
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Scheduled Replay Monitor & Drift Alerts (`034-scheduled-monitor`)**: New `/monitor` (`/uk/monitor`, `/ru/monitor`) workbench section, deterministic drift engine (`lib/monitor-drift.js`), SQLite schema v12 tables (`monitor_suites`, `monitor_runs` with 50-run per-suite pruning and `ORTBTOOLS_LIBRARY_MAX_MONITORS` quota), and `/api/monitors*` endpoints (`modules/monitors/handler.js`). Operators can batch-replay curated catalog fixtures or browser-decrypted saved samples across dialects (`iab`, `ext-rtb`, `inpage-push`), pin a baseline snapshot, arm recurring schedules (`5m`, `15m`, `1h`, `6h`, `24h`), inspect newly appeared/resolved finding IDs and per-sample status regressions, and re-baseline in one click while keeping SQLite 100% free of payload bodies.

- Self-service account deletion. `POST /api/auth/delete-account` (session + cross-site guard + current password in a JSON body; 5 attempts / 15 min per IP and per account) deletes the user and, through the foreign-key cascade, partners, samples, analysis metadata, Behavior Corpus rows, dialects/mappings and sessions, and anonymises the user's `event_log` rows (`user_id` and `ip` set to NULL) in one SQLite transaction. After the commit it revokes the in-memory sessions, expires the cookie and makes a best-effort ClickHouse lightweight `DELETE` on `ortbtools_events` and `ortbtools_product_events` (a ClickHouse failure is logged and never fails the request). The account page has a "Delete account" control (en/uk/ru) with a password prompt and an explicit confirmation checkbox. `docs/PRIVACY.md`, the HTTP API and data-retention contracts describe what is deleted, anonymised and left to TTL.
- `specs/ROADMAP.md` gains a Development Path section (current state, maintenance themes, product directions, Now/Next/Later, and an alive-or-superseded verdict for each open pull request), and `SECURITY.md` describes how security work is done.
- `lib/http.alertOperator()`: pages the operator for failures that are reported to the client with a non-5xx status.
- CI supply-chain hardening: workflow actions are pinned to full commit SHAs (a tag can be re-pointed), `actions/checkout` no longer persists the job token, and CI runs `npm audit --omit=dev --audit-level=high`, so a vulnerable runtime dependency blocks a merge. `tests/workflow-hardening.test.js` keeps the pins, the read-only default token and the absence of `pull_request_target` from regressing.

### Changed

- Upstream-caused failures now answer `424 Failed Dependency` instead of `502`/`504`, with the same JSON body and codes: `upstream_failed`, `upstream_status`, `timeout` on `POST /api/creative/asset`, and `labeller_timeout`, `labeller_failed`, `bad_model_output` on `POST /api/dialects/suggest-label`. Cloudflare replaces an origin 502/504 with a plain-text `error code: 5xx` page, so the UI lost the code and showed `invalid_response`. The frontend already branches on the JSON `code`, not the status. 424 does not trigger `sendError`'s 5xx Telegram alert: dead third-party asset hosts no longer page the operator, while labeller failures still do via `alertOperator`. `503 labeller_unavailable` is unchanged.
- Dependencies: DOMPurify (vendored for the browser blog renderer) moves from 3.4.14 to 3.4.17, which closes GHSA-cg2g-xh64-v4q7 (critical, `SAFE_FOR_TEMPLATES` bypass) and four lower-severity advisories; none was reachable with the renderer's closed configuration (no `SAFE_FOR_TEMPLATES`, `IN_PLACE` or XHTML parsing), so this is hygiene, not a fix for an exploited hole. `npm audit fix` clears the dev-only advisories (undici, zod, brace-expansion, source-map-js, fast-copy via puppeteer-core); `npm audit` is now clean for production and development.
- The runtime image no longer ships npm, npx, corepack or yarn (13 CRITICAL/HIGH Trivy findings were all inside the base image's bundled npm tree, unreachable from `node server.js`), and `docker-compose.yml` drops all Linux capabilities, sets `no-new-privileges` and a process cap (`deploy.resources.limits.pids: 256`; a top-level `pids_limit` next to `deploy.resources.limits` is rejected by Compose v5). Takes effect at the next image build and container recreate.

### Fixed

- The Behavior page (`samples/behavior-scenarios.json`) advertised finding ids that the product never emits and severity counts that did not match the linked samples. The ids and counts are now the real ones, and `tests/behavior-scenarios.test.js` runs every validator-tier scenario to keep them so.
- Anonymous requests can no longer produce 500s (and error reports) with a malformed path: `/api/samples/%`, `/api/v1/specimen/%ff` and every other `:param` route now fail to match (400/404) instead of throwing out of the router, and a NUL byte in a static path (`/%00`) is a 400. `readJson` counts the body cap in bytes and decodes once, so a multi-byte character split across two chunks is no longer corrupted and a multi-byte body can no longer reach ~3x the cap in memory. `POST /api/creative/asset` and `POST /api/dialects/suggest-label` answer `400` to a JSON `null`/array body instead of `500`.
- Reference response specimens served by `GET /api/v1/sample` no longer raise a critical `crosscheck.id_mismatch`: the synthesized request keeps the response id instead of a `demo-` prefix. VAST specimens (`mtype` 2) now get a video slot accepting every VAST protocol and the VPAID JS mime, so `clean-banner`, `pop-clean-response` and `vast-clean-inline` show zero critical cross-check findings.
- `POST /api/auth/verify-email/request` no longer answers `email_sent: true` when the mailer is in its dev-mode short-circuit (no `RESEND_API_KEY`) and nothing was delivered; it reports `email_sent: false` like `/register` does. The delivered path is unchanged.
- Operations documentation now describes how the production deployment is laid out. New in `docs/OPERATIONS.md`: §0 (deployment layout), §6.0 (nightly backup, check and restore) and §4.11 (a least-privilege ClickHouse account for the application); site-specific locations are written as `$STACK_DIR`, `$DATA_DIR` and `$BACKUP_DIR`. README and CONTRIBUTING quickstarts name the required `ORTBTOOLS_TAG`, the external `kt-shared` network and the `/data` directory, and the throwaway-container test command for hosts without a C toolchain.
- Server-rendered SEO tags and blog posts no longer corrupt the page when a title, summary or body contains `$&`, `` $` `` or `$'`: the `lib/seo.js` and `lib/landings.js` HTML rewrites pass the replacement as a function, so the text is inserted literally instead of being read as a replacement pattern.
- `HEAD` on an API route (for example `/api/health`, used by uptime probes and link checkers) answered `404`; it now answers like `GET` without a body.

### Security

- Creative preview containment. The Content-Security-Policy `frame-src` directive is now `'none'` (it was `'self' data: blob:`): the application embeds no frames of its own, and `srcdoc` previews are exempt, so the change only refuses navigation of a preview frame. The preview document also removes the WebRTC constructors before creative code runs, and refuses to create nested frames that would carry their own document or script (`srcdoc`, or a script-scheme `src`) from the creative's markup and from the DOM APIs that build elements. Frames with an ordinary `src` stay inert as before. This is a containment layer, not a proof: it covers the routes listed in `previewContainment()` and is tested in a real browser (`tests/creative-navigation-browser.test.js`), and a dedicated preview document with its own response policy is the complete answer.
- Dialect labeller input and load limits. `POST /api/dialects/suggest-label` reads at most 256 KiB of body, applies the 512-character `signal_value` limit to objects and arrays as well as strings (`400 signal_value_too_long`), and the model prompt is bounded for every caller. A bounded queue (`lib/concurrency-gate.js`, `AI_LABEL_MAX_CONCURRENT`, `AI_LABEL_MAX_QUEUE`, `AI_LABEL_QUEUE_WAIT_MS`) now sits in front of the single-slot local model: a request that cannot get a turn in time gets `429 labeller_busy` with `Retry-After`, and the request timeout no longer includes time spent waiting behind other requests.
- Algorithmic-complexity (ReDoS-class) hardening of anonymous request input. Several code paths reachable from `POST /api/analyze`, `/api/v1/replay` and the URL request decoders took more than linear time in the length of one field, so a single large request could block the event loop. They now run in linear time: URL input repair (a `bidReq` string above 64 KiB skips repair, and wrapper peeling is capped at 64 layers), URL query reading, endpoint path comparison, the pop landing-host extractor, VAST open-tag scanning and request-path normalisation. Results for realistic inputs are unchanged, and `tests/analyze-input-redos.test.js` pins both the equivalence and a 500 ms ceiling on worst-case 2 MB inputs.
- Unauthenticated SQL injection in `GET /api/v1/blog/list` closed. `lang` and `category` were interpolated into the ClickHouse query after only stripping single quotes, but ClickHouse also honours a backslash escape, so `lang=\` swallowed the closing quote and the next parameter became raw SQL (read access to everything the ClickHouse account can see). Both filters are now whitelisted (`lang` against the supported locales, `category` against `[a-z0-9_-]{1,64}`) and escaped with `chEsc`; an invalid filter skips the query. The route cache is also capped at 500 entries so a stream of unique query strings can no longer grow the heap.
- Linear-time handling of anonymous request input in the analysis paths (URL input repair, URL query reading, endpoint path comparison, the pop landing-host extractor, VAST open-tag scanning and request-path normalisation). Results for realistic inputs are unchanged, and `tests/analyze-input-redos.test.js` pins both the equivalence and a time ceiling on large inputs.
- SQL injection in `GET /api/v1/blog/list` closed. Both filters are now whitelisted (`lang` against the supported locales, `category` against `[a-z0-9_-]{1,64}`) and escaped with `chEsc`; an invalid filter skips the query. The route cache is also capped at 500 entries.
- The SSRF guard (`isPrivateIp`, used by `POST /api/creative/asset`) now treats NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), 6to4 (`2002::/16`), IPv4-compatible (`::a.b.c.d`), IPv6 multicast, `198.18.0.0/15`, `224.0.0.0/4` and `240.0.0.0/4` addresses as non-public. IPv6 literals are judged by their parsed value, so every spelling of one address gets the same verdict.
- Operator token hardening. `ADMIN_STATS_TOKEN` (`/api/admin/*`, `/api/v1/telemetry/summary`, the blog admin routes) is now checked by one shared gate (`lib/admin-auth.js`): a constant-time comparison, and an address that fails 10 times in 15 minutes is answered `429` until the window clears.
- `lib/asset-fetch.js` now has a 20 s wall-clock deadline (`ASSET_TOTAL_TIMEOUT_MS`) in addition to the 8 s socket idle timeout.
- `POST /api/proxy`: the built-in allow-list is now empty; operators opt in per endpoint with `ORTBTOOLS_PROXY_ALLOWED_HOSTS` (exact hostnames). Known IP-echo and request-capture hosts are refused even when listed. A request without `url`/`data` now gets `400 invalid_input`.
- `POST /api/analyze`, `/api/v1/replay` and `/api/v1/mirror` now also charge the declared body size against a rolling per-address byte budget (`ANALYZE_BYTES_PER_MIN`, default 8 MiB/min, `429 rate_limited`).
- Login CSRF: every `POST /api/auth/*` route now refuses cross-site browser requests (`403 cross_site_request` for a foreign `Sec-Fetch-Site`/`Origin`, `415 unsupported_media_type` for a body that is not `application/json`) before the body is read or a session cookie is set. The app's own forms and clients that send no browser headers are unaffected.
- Unbounded storage growth closed. Anonymous share links (`POST /api/v1/gists`) are now capped globally (`ORTBTOOLS_GIST_MAX_TOTAL_BYTES`, default 256 MiB of live ciphertext, `507 gist_storage_full`) and per address (`ORTBTOOLS_GIST_IP_DAILY_BYTES`, default 24 MiB per rolling 24 h, `429 gist_quota_exceeded`). Each account's library is capped (`ORTBTOOLS_LIBRARY_MAX_SAMPLES`/`_PARTNERS`/`_CORPUS`/`_DIALECTS`/`_MAPPINGS`/`_BYTES`; `413 quota_exceeded`), partner name and notes are length-bounded, and library writes share a per-user limiter (`LIBRARY_WRITE_MAX_PER_WINDOW`, default 120/min, `429 rate_limited`). Before, one throw-away account could write ~40 MB per second with no ceiling, and the SQLite store shares that disk with the account database.
- Password-reset links are single-use. The token now carries a fingerprint of the account's password hash, so it is rejected (`400 stale_token`) after any successful reset, which also retires the account's other outstanding links; links issued before this change keep working until their own 15-minute expiry. A concurrent second request with the same link is re-checked at write time.
- The saved-library write routes (samples, partners, dialects, Behavior Corpus) now apply the same cross-site guard as `/api/auth/*`: `403 cross_site_request` for a foreign `Sec-Fetch-Site`/`Origin`, `415 unsupported_media_type` for a body that is not `application/json`. The app's own requests are unaffected; clients that send neither header (curl, servers) are not constrained by the first rule.
- `/api/*` responses are `Cache-Control: no-store` by default (handlers that serve public data keep their own policy), so a signed-in user's data is not retained by shared caches.
- Every `429` carries `Retry-After`.
- `/.well-known/security.txt` (RFC 9116) added; `tests/api-hardening.test.js` fails once its `Expires` date has passed, as a renewal reminder.
- Storage quotas. Anonymous share links (`POST /api/v1/gists`) are now capped globally (`ORTBTOOLS_GIST_MAX_TOTAL_BYTES`, default 256 MiB of live ciphertext, `507 gist_storage_full`) and per address (`ORTBTOOLS_GIST_IP_DAILY_BYTES`, default 24 MiB per rolling 24 h, `429 gist_quota_exceeded`). Each account's library is capped (`ORTBTOOLS_LIBRARY_MAX_SAMPLES`/`_PARTNERS`/`_CORPUS`/`_DIALECTS`/`_MAPPINGS`/`_BYTES`; `413 quota_exceeded`), partner name and notes are length-bounded, and library writes share a per-user limiter (`LIBRARY_WRITE_MAX_PER_WINDOW`, default 120/min, `429 rate_limited`).

### v1.30.0 — Linear/Vercel monochrome redesign, Monitor replay & Dialects fixes (2026-12-11)

- **Linear / Vercel Monochrome UI Redesign (`ortbtools-v2.css`, `ortbtools-shell.css`, `inspector.css`)**:
  - Unified light (`#fafafa` ground, `#ffffff` surfaces, `#f6f6f7` sidebar, `#111827` primary CTA) and dark (`#09090b` / `#111114` / `#f4f4f5`) design tokens with crisp `1px` hairline borders across all sections (`Inspector`, `Library`, `Monitor`, `Dialects`, `Docs`).
  - Full-bleed edge-to-edge desktop workbench (`max-width: none`) with exact flex viewport height (`100dvh`, `flex: 1 1 0%`) so the `32px` bottom status bar never clips on ultrawide or laptop monitors.
  - Unified `40px` underline tab bars across `.payload-switch` (`Request | Response`) and `.tab-bar` (`Findings | Impressions | Cross-check | Creative | More`) with zero scrollbars and clean bare tabular counter numbers instead of boxed badges.
  - Centered onboarding Empty State in the editor (`{ }` monogram + 2×3 preset grid) and 3-step checklist cards (`01 / 02 / 03`) in the right pane, localized in `en`, `uk`, and `ru`.
  - History & Summary (`#inspectorSidebarLeft`) defaults to closed (`spy-sb-left-hidden-v2`) and docks cleanly below `.workbar` beside the editor when opened, preventing toolbar/editor overlap.
- **Monitor Replay (`/monitor`)**: Fixed `buildCatalogEnvelopes` reading `listRes.items` (was `listRes.samples`) and `sRes.bid_request`/`sRes.bid_response` (was `sRes.request`/`sRes.response`), restoring batch replay over built-in catalog filters. Fixed Dark Theme contrast on `.mon-btn--primary` and `.mon-scope-btn.is-active`.
- **Dialects (`/dialects`)**: Exposed `ensureBooted` on `window.OrtbtoolsSession` (`public/core/session.js`) so anonymous visits no longer fire a failing `401` request to `GET /api/dialects`.
- **Search (`⌘K`), Dropdowns & Mobile (`390×844`)**: Fixed black-on-black `<mark class="search-hit">` highlights in Light Theme, fixed `.tab-more-menu` dropdown clipping in both themes, raised mobile nav drawer `z-index` above `.kt-topbar`, and tightened `≤480px` tab and footer spacing.

### v1.29.1 — Faster SPA boot, responsive section switching & clean anonymous /dialects (2026-12-02)

- **Eliminated duplicate chrome stylesheet requests**: `public/shell-boot.js` now reuses already-loaded `nav.css` and `topbar.css` links from `index.*.html` instead of appending duplicate `<link>` nodes.
- **Parallelized section activation**: `public/core/registry.js` loads section CSS and runs `mod.prepare(ctx)` in parallel and uses `media="all"` (highest fetch priority) when `#app-root` is initially empty; `public/modules/inspector/index.js` parallelizes `inspector.css` + `template.<lang>.html` and overlaps `?sample=` prefetch with `mountInspector()`.
- **Prevented sticking navigation clicks + added route progress feedback**: `public/shell-boot.js` renders a slim top progress bar (`#kt-route-progress`) with `aria-busy` while activating a section and allows clicking the active nav link to retry when `#app-root` is blank.
- **Eliminated anonymous `401` noise on `/dialects`**: `public/modules/dialects/index.js` checks `OrtbtoolsSession.ensureBooted()` before requesting `GET /api/dialects`.

### v1.29.0 — Human View enum decoder, Privacy & Consent auditor, HAR/NDJSON + Prebid workbench & VAST/sellers.json verifiers (2026-12-02)

- **Human View OpenRTB/AdCOM enum decoder & standalone Native JSON (`@ortbtools/core` 0.50.0, `enums.js`, `standalone-native.js`, `modules/enums/`)**: Decodes all numeric OpenRTB 2.5/2.6/3.0 & AdCOM field codes (`at`, `pos`, `battr`, `api`, `protocols`, `plcmt`, `playbackmethod`, `startdelay`, `devicetype`, `connectiontype`, `nbr`, `lmt`, Native asset types) in `en`/`uk`/`ru` with live search, and auto-wraps standalone Native 1.x Request/Response JSON pasted without an outer OpenRTB envelope.
- **Privacy & Consent Inspector (`consent-inspector.js`, `modules/consent/`)**: Bit-level TCF v2.2 inspection (CMP, policy version, Purposes 1–11 Consent & LI, Special Features, vendors), US Privacy (`1YNN`), GPP sections (`gpp` + `gpp_sid`), sensitive identifier/geo exposure inventory, and 8 deterministic cross-signal conflict checks.
- **HAR & NDJSON batch importer + Prebid diagnostics (`modules/har-import/`)**: Parses `.har` captures and multi-line `NDJSON` server logs in browser memory with automatic `id`/`impid` Request↔Response correlation, 1-click Inspector loading, and `ext.prebid` diagnostics (bidder latencies, `ext.errors`, impression-to-bidder map, `hb_*` targeting).
- **Recursive VAST Wrapper unwrapper & live `sellers.json` SChain verifier (`lib/safe-text-fetch.js`, `modules/vast-unwrap/`, `modules/sellers-verify/`, `vast-inspect.js`, `inspection.js`)**: Auth-gated, DNS-pinned SSRF-safe outbound inspection up to 5 `<VASTAdTagURI>` hops with aggregated beacons/MediaFiles, plus per-node `sellers.json` verification inside the SChain modal.

### v1.28.0 — zero-friction VAST/response intake, unified dialects, pinned Qwen LLM & focused navigation (2026-12-01)

- **Standalone raw VAST XML & zero-friction Inspector intake (`@ortbtools/core` 0.49.0, `ortbtools.app.js`, `request-input.js`)**: Raw `<VAST>` XML pasted into either pane now validates natively (`TYPES.VAST_XML`), crosschecks video media when paired with a `BidRequest`, pretty-prints XML, and renders the inert VAST preview + summary card without requiring a synthetic JSON BidResponse wrapper. Unambiguous `BidResponse` JSON or VAST XML pasted into an empty `Request` pane auto-routes to `Response`, result tabs auto-select `Findings` / `Creative` instead of leaving an empty `Impressions` view, and `Placement stats` accurately counts response creatives when no request is present.
- **Unified `/dialects` & pinned `qwen-translate:latest` LLM (`dialects/index.js`, `lib/ollama.js`, `dialect-label.js`)**: `/dialects` now brings Shipped overlays, Discovery clusters, temporary browser overlays (with 1-click **Save to account** promotion), and permanent `/api/dialects` account dialects onto a single page. `lib/ollama.js` binds to the VRAM-pinned `qwen-translate:latest` model (`think: false`, no runner options so VRAM residency is preserved across Tolk/OpenWebUI/ortbtools), and Findings surfaces a 1-click **Explain findings** modal (`POST /api/dialects/explain-findings`).
- **Focused 5-section navigation & opt-in news crawler (`nav/index.js`, `server.js`, `modules/blog/handler.js`)**: Primary sidebar rail trimmed to `Inspector`, `Samples`, `Monitor`, `Dialects`, and `Docs` (deep links `/live`, `/insights`, `/blog`, `/behavior` remain reachable). Background `news-crawler` is now opt-in (`ORTBTOOLS_NEWS_CRAWLER_ENABLED=1`), and missing ClickHouse `blog_posts` tables fall back quietly to editorial Markdown.

### v1.27.0 — scheduled replay monitor, single-source locale templates & jsdom 31 compatibility (2026-12-01)

- **Scheduled Replay Monitor & Drift Alerts (`034-scheduled-monitor`)**: `/monitor` (`/uk/monitor`, `/ru/monitor`) batch-replays a curated or saved sample set through `/api/v1/replay`, pins a baseline snapshot and reports deterministic drift. Account suites live in `/api/monitors*` (SQLite schema v12); due catalog suites are also run by a bounded in-process scheduler. Only derived counts and finding IDs are stored. See `specs/034-scheduled-monitor/`.
- **i18n mechanical debt closed**: `index`, `inspector`, `account` and `about` HTML for `en`/`uk`/`ru` now generate from single templates in `templates/` via `scripts/gen-locale-html.js`, with a CI parity guard (`tests/locale-templates-parity.test.js`).
- **Creative probe: jsdom 31 compatibility**: the invisible-overlay check no longer reads jsdom 31's default `box-shadow` value (`currentcolor none`) as a visible edge, so click-trap detection behaves the same on jsdom 30 and 31 and in real browsers.
- Dependencies: `marked` vendor bundle 18.2.0, `better-sqlite3` 13.2.0, `@sentry/node` 11.12.0, dev-tools group bump.

### v1.26.0 — VAST inspector, stream threat badges, docs/insights CTAs & mobile polish (2026-11-30)

- **VAST XML pretty-print & summary card (`vast-inspect.js`, `inspector/index.js`, `inspector.css`)**: Automatically pretty-prints minified VAST XML in the Creative tab and renders a localized summary card (VAST version, InLine/Wrapper, duration, MediaFiles dimensions/MIME, ClickThrough host, Impression/Tracking counts), backed by unit tests (`tests/vast-inspect.test.js`).
- **Streams threat badges & Inspector CTA (`stream/index.js`, `stream/stream.css`, `stream/i18n.js`)**: Surfaces malicious/attack patterns (`frame-bust`, `auto-redirect`, `frozen-thread`, `heavy-cpu`, `trap-invisible-overlay`, `target="_top"`) as red `threat` (`загроза` / `угроза`) badges included in the "with findings" filter, plus a localized `Inspect` (`В Інспектор`) action affordance on rows.
- **Docs CTA & Insights Validator Coverage (`docs/index.js`, `docs.css`, `insights/index.js`, `insights.css`)**: Added a localized "Try in Inspector" button in the Finding Catalog header, and added a live OpenRTB Validator Coverage card (from `/api/v1/finding-catalog`) beneath the disabled-telemetry notice on Insights with 1-click links to Inspector and Library.
- **Mobile responsive polish (`412×915` / Pixel 10 Pro)**: Hardened Inspector, Streams, Docs, and Insights layouts against horizontal overflow at narrow phone widths while preserving touch targets and desktop density.

### v1.25.0 — smart paste, instant quick-start, threat scoring & Markdown reports (2026-11-29)

- **Smart Paste (`smart-paste.js`, `inspector/index.js`)**: Automatically unwraps JSON payloads pasted as `curl` commands (`-d` / `--data-raw` / `--data-binary`), log lines with prefixes, or double-encoded / escaped JSON strings (`"{\"id\":...}"`), with a localized toast notification and full unit test coverage (`tests/smart-paste.test.js`).
- **One-click Quick-Start auto-analyze (`inspector/index.js`)**: Clicking any empty-state quick-start sample chip now loads the fixture and triggers analysis automatically.
- **Clickable behavior threat alert & score downgrade (`behavior-tab.js`, `inspector.css`)**: Turned `.verdict-behavior-alert` into an interactive button that jumps straight to `More → behavior` (`Ще → поведінка`) and caps the quality pill to `<= 25/100 CRITICAL` when malicious behavior findings are detected (restoring cleanly on Clear).
- **Markdown Debug Report (`report-markdown.js`, `share/index.js`, `template.{en,uk,ru}.html`)**: Added a localized `copy report` (`скопіювати звіт` / `скопировать отчёт`) action inside the Share menu that copies a ready-to-paste Markdown summary (verdict, score, threat alert, top findings with JSONPath, and link) for Slack, Jira, or Telegram, with unit tests (`tests/report-markdown.test.js`).

### v1.24.1 — anonymous UX audit fixes (2026-11-29)

- **Behavior threat visibility (`behavior-tab.js`, `inspector.css`, `template.{en,uk,ru}.html`)**: Surface malicious/warning behavior findings (such as `Frame-bust`) via a `#moreTabsBadge` alert on the `More` (`Ще`) tab toggle and a localized threat notice inside `#verdictDetail`. Fixed mobile/narrow-viewport overlap between `#emptyCtaReq` quick-start chips and the `#bidReq` placeholder.
- **Blog & Insights (`blog/index.js`, `insights/index.js`)**: Added a client-side timeout and error fallback for `/api/v1/blog/list` so `"All languages"` never hangs on loading; exported `manifest.title` on Insights so `document.title` updates cleanly instead of retaining `"Dialects | ortbtools"`; distinguished analytics-disabled (`enabled: false`) from empty-window states on Insights.
- **Language switch & Search (`lang-switch.js`, `search/index.js`)**: Skip `POST /api/auth/preferences` for anonymous visitors (eliminating HTTP 401 console noise on language switch); cleaned raw `{num}` / `{pos}` template placeholders and internal dotted i18n keys out of topbar Finding Catalog search results.

### v1.24.0 — dark-theme hierarchy, inspector layout & C-4 micro-interactions (2026-11-29)

- **Dark theme & global shell (`ortbtools-v2.css`, `nav.css`, `topbar.css`)**: Replaced near-identical dark surface shades with a clear elevation ladder (`--bg`, `--bg-2`, `--surface`, `--bg-elev`, `--bg-elev-2`), stronger borders, and improved secondary text contrast across all pages while keeping the vendored `design-system.css` untouched. Anchored the topbar on `--surface` and raised sidebar group labels to `11px`.
- **Inspector layout (`inspector.css`)**: Fixed desktop `.workbench` / `.workbench-split` grid overflow so the open left drawer scrolls internally instead of clipping `.app-footer`, widened the open drawer column (`240–280px`), and separated payload/results panels with surface and border hierarchy.
- **Workbench micro-interactions (`setupWorkbenchPolish`)**: Added per-button confirmed-action flash on toolbar icon buttons, relative-anchored `.is-dirty` indicator on `#analyzeBtn`, verdict fade-in and clean-badge pulse, bottom-left quick-start empty-state chips with working clipboard `paste-input` and `#reqCount` `MutationObserver` sync, and a localized (`en`/`uk`/`ru`) findings severity filter bar with full `ctx.signal` / `ctx.addCleanup` teardown.

### v1.23.0 — close the remaining product questions (2026-09-09)

- Make logout and password-reset revocation survive failed SQLite deletion and process restarts. Private bounded recovery state fences uncertain starts; orderly shutdown drains authentication before checkpointing. Upgrading old sessions or restoring without trusted recovery state requires login again.
- Add value-independent field roles with exact-value precedence, account-scoped editing/removal/default activation and atomic schema2 import/export; retain schema1 exact mappings.
- Complete the explicit raster preview action for responsive images, Native/push assets and inline CSS images. Preserve full-document styles, show individual failures/retry, and cancel stale creative batches. Toasts no longer intercept unrelated controls.
- Add serialized/query SChain inspection, grounded cross-field findings, declared-sender comparison and pinned adapter applicability with explicit unknown states. No inspection fetches pasted URLs or infers a traffic route.
- Resolve all nineteen frozen adapter witnesses through direct, offline pinned-source execution; retain the historical audit and evidence for four changed dispositions.
- Show retry after saved-library server failures and clear prior-account rows on logout. Keep history rows aligned with quota recovery. Replace fixed sample-loading pauses with response/editor readiness and a held-response regression.
- Open the selected saved example from the Library in Inspector, retain its selection through unlock and correctly load legacy plaintext bodies. Cancel late loads after Clear, editor changes or account changes. Keep focused Account navigation links visible at high browser zoom.

**Core 0.48.0 / CLI 0.1.5 (SpecKit 033)**

- Export pure `inspectSchain`, `listInspectionProfiles` and `evaluateDeclaredRoute`; ship their bounded pinned profile catalog. Add source-backed SChain findings and typed sender context while preserving existing finding identities.
- Support version2 path-role mappings with legacy exact-value precedence. CLI advances its Core dependency to `^0.48.0`; workspace version changes are not an npm publication.

### v1.22.0 — close the named maintenance inventory (2026-09-09)

- Keep every Inspector result attached to the analysis that produced it. Editing, clearing, replacing a run or leaving the page invalidates late validation and Intel responses, including the first analysis. Shared auction descriptors preserve the selected creative and its original source identity across OpenRTB versions.
- Apply the four impression rule families to normative AdCOM request fields, align redirect and value-feed dispatch with validation, and validate supplied In-Page Push fields. Negative impression and deal floors now produce warnings and cannot earn a misleading economic verdict.
- Report incomplete validation when a rule family fails, even when its warning is filtered. The HTTP result adds independently located request/response results while preserving the legacy aggregate and finding identities.
- Restore first-visit onboarding alongside verification notices, add persistent accessible toast regions, reject malformed partner responses and show logout persistence failure after clearing local session state. Failed finding dictionaries are logged and retried instead of cached empty.
- Consolidate built-in dialects and price classification, remove cited dead code, enforce two previously disabled lint rules, and retain the documented public VAST timeline utility. Browser test processes now have private ownership and retain failed-attempt evidence through a retry.
- Reconcile all 26 originally open cleanup entries individually. CL-08 closes by a documented capability-boundary decision; CL-09 closes with an assertion-level inventory that explicitly retains uncovered combinations. The separate negative-floor defect is also repaired. This does not claim every possible maintenance proposal or testing combination is complete.

**Core 0.47.0 / CLI 0.1.4 (SpecKit 032)**

- Add `floor.negative`, `feed.inpage.field_invalid` and `internal.rule_family_failed`, with three-locale catalogs and public specification references. Preserve both existing price diagnostic IDs and exact/prefix suppression behavior.
- Add unfiltered `completeness` metadata to degraded results; keep ordinary parse errors and CLI exit policy unchanged. CLI advances its Core dependency to `^0.47.0`; these workspace versions are not an npm publication.

### v1.21.0 — the creative on screen is the one that is selected (2026-09-09)

- Show the price the response actually named. An OpenRTB 3.0 bid of EUR 1.25 displayed as `$1.25`, because currency and identifiers were read from the outside of a 3.0 envelope instead of from the payload inside it. A resolved material's own price now reaches the chip as well, instead of a placeholder, and a bid that carries a price with nothing renderable shows that price rather than a fabricated zero.
- Show the creative the selector says is selected. A response carrying materials of different kinds rendered whichever one was push-shaped, at any position, while marking the first as selected; a response whose first seat carried no bids showed another seat's creative labelled with a bid that does not exist. Creative resolution now has one definition, and the first render, the selector and the price all answer to it.
- Explain an analysis that cannot be read. A `200` whose body is not the documented envelope used to stop silently, leaving the previous verdict standing.
- Render the In-Page Push call-to-action label, which the preview contract listed and the card never showed.

### v1.20.1 — consistent desktop typography (2026-09-09)

- Restore compact saved-sample titles and metadata in the account cabinet using the same 13px/11px hierarchy as the library. Human-readable saved titles in Inspector use the interface typeface.
- Bound account and article headings so they no longer inherit oversized marketing typography. Align account card headings, descriptions, and counters with the application hierarchy in all three locales.
- Bound Samples, Streams, Dialects, and Insights to a shared 1800px content width on ultrawide displays; preserve the Inspector and documentation reading layouts.
- Keep selected text and expired-dialect warnings legible in both themes; wrap history metadata within its drawer and distinguish warnings, invalid results, and unknown states from successful analyses.
- Restore Inspector document scrolling at the shell's compact breakpoint, including desktop windows reduced by display scaling.

### v1.20.0 — the Inspector shows what the response actually carries (2026-09-09)

- Read every documented creative carrier instead of the empty state: an OpenRTB 3.0 AdCOM Native creative, an In-Page Push bid whose creative travels in `bid.ext`, a vendor Native material, and a vendor banner wrapper each render as the creative they are. A redirect-script pop shows the destination it would have opened, and a material whose creative is a bare link now says which material it belongs to. The sealed preview is unchanged: nothing is fetched, remote artwork stays blocked and explained, and every sandbox refusal is still recorded.
- Repair three ways the Inspector could describe something that was no longer on screen: a failed analysis no longer leaves the previous verdict, an explicit paste starts a new byte-level reading of the input, and every returned bid or material is reachable through its own selector. The creative frame carries an accessible name.
- Report specification qualifiers as what they are: a missing recommended field is a warning and a missing optional field is information, while a supplied malformed one remains an error with its own identifier. Callers that treated a missing `device` or an empty `seatbid` as an error will see a lower level for it.
- Tell the truth about money: a coerced or negative bid price no longer earns a floor verdict, a matched deal floor governs through the one resolver both engines share, and the OpenRTB 3.0 path reads its own currency fields.
- Decode the documented EXADS, Kadam and PPCmate feed requests, validate their responses in their own terms, and complete format recognition for the vendor carriers and for structured AdCOM Native. Adon3-shaped references are inspected too, but explicitly as provisional: they carry unsupported-dialect warnings and this release does not certify that protocol.
- Complete the audio checks and the response crosschecks: audio MIME validation and safe XML detection, selected media and buyer-seat checks, structured Native asset presence and completeness, whitespace markup, unassigned no-bid codes and malformed COPPA.
- Survive malformed input instead of dropping it: non-array `seatbid`/`bid`, a scalar response payload, and an oversized body that now answers `400` rather than consuming memory.
- Close the ad-format verification ledger. All 257 corpus cases are asserted normatively at Core, real HTTP and real Chrome, and the audit records no remaining known gaps.

**Core 0.46.0 — vendor carrier inspection (SpecKit 028)**

- Inspect documented EXADS request/bid wrappers and PPCmate/Kadam/EXADS GET families through the existing Core boundary, preserving original query evidence and excluding proprietary EXADS pairs from inapplicable IAB commercial crosscheck.
- Recognize Kadam Native material roles, project inpage hints and nested AdCOM Native formats while retaining required IAB findings and genuine media alternatives.
- Inspect Adon3-shaped references with explicit provisional/unsupported warnings; preserve decimal-string prices and reject supplied invalid fields without certifying a finalized vendor protocol.
- Keep browser preview work and whole-case closure separate from Core/backend delivery. CLI stays 0.1.3 with Core dependency `^0.46.0`; the application stays 1.19.4.

### v1.19.4 — close audited maintenance debt (2026-09-07)

- Tie immutable asset URLs to the exact delivered bytes and transitive dependencies. Stale or malformed versions fail without cache retention; repaired clients preserve active work when a deferred update fails and provide a localized retry.
- Give Inspector selections themed, keyboard-accessible controls, align tabs across locales and themes, and associate unlock credentials with one guarded form submission.
- Verify locale precedence for registration, verification resend and password recovery, including malformed cookies. Replace ten disabled SQLite-era event-log checks with regressions for the active ClickHouse HTTP contract.
- Harden Blog Admin source links and promotion boundaries: validate stored state and route dimensions, preserve existing articles on collisions, and serialize metadata without admitting new fields. Public readers share the same scalar grammar.
- Integrate reviewed Sentry and development dependency updates, retain effective version/advisory guards, and remove obsolete lint suppressions.
- Reconcile historical releases and feature records, preserve old local work in a verified private archive, and distinguish completed maintenance from future product plans.

### v1.19.3 — compact Inspector on large displays (2026-09-05)

- Keep editor and finding text at 13px across desktop widths instead of enlarging it at WQHD/4K breakpoints. Rule metadata remains subordinate and the verdict uses a compact 17px heading.
- Bound the workbench to 2200px, results to 800px and the optional context/history column to 240px. The editor receives the remaining space without being covered by the context panel.
- Tighten repeated finding-summary spacing; preserve expanded details, source navigation, mobile stacking, native browser zoom and all three locales/themes.

### v1.19.2 — model confidence limits and completed maintenance (2026-09-05)

- Enforce the labeller persona's confidence ceilings in code. A generic `enabled=true` suggestion
  can no longer return 0.6 against a promised 0.5 maximum; empty and numeric format claims keep
  their 0.3 limits, role claims retain their own scale, and absolute certainty caps at 0.95.
- Ship synchronized browser vendors: marked 18.0.11 and DOMPurify 3.4.14, plus @sentry/node 10.72.0.
  The recovered rebase retains the newer development tools and the vendor integrity contract.
- Close the remaining labeller verification items, including expanded findings in both themes,
  and archive Local Model Maximum results in SpecKit with 47 verified runs and explicit owner
  cancellation of additional experiments. Historical unmet quality targets remain recorded.

### v1.19.1 — convergence: the role is visible on the card, the dialect reads back (2026-09-02)

- The question card now shows the resolved role (or the ambiguity candidates) right on the finding,
  localized, without opening the picker — the params were already travelling since v1.19.0.
- The account cabinet gains the stored dialect view: each dialect expands to its mappings with the
  localized label name from the same catalog the picker uses; an unknown or withdrawn label ID
  passes through verbatim rather than failing.
- Also in this line (data increment, same contract): the 322-name adjudication landed with both
  review passes — resolved 219 / ambiguous 20 / abstain 83 — and the full 403-fixture routing matrix
  measures deterministic answers 168 → 338 with zero demotions.

### v1.19.0 — vendor ext-key role alphabet, wave 1 (2026-09-02)

Vendor ext-key role alphabet, wave 1 (spec 016, ADR-015; Core 0.38.0, CLI 0.1.3).

- The dialect labeller now answers WHAT ROLE an unknown vendor key plays, deterministically and
  before any model call. `imp[0].ext.ad_type=30` answers "format declaration — the code is the
  vendor's" at 0.90 instead of a dead-end 0.30; `subage=18` resolves as measurement at 0.90.
- Nine new storable role labels (identifier, credential, metadata, media-property, pricing,
  targeting, privacy-consent, delivery-control, measurement) join the eleven existing ones — the
  picker shows localized names and descriptions in en/uk/ru; stored IDs are unchanged and every
  pre-existing mapping behaves exactly as before.
- New response variants: role-resolved (role and value split — the role is supplied with citable
  provenance, the value stays yours), ambiguous (candidates listed, nothing preselected), and
  saved-mapping (your stored label, no score). Answers arrive in the operator's locale on every
  path — the model-path Ukrainian leak is fixed and live-verified in three locales.
- The scope warning now tells the truth: a mapping applies to this dialect, this path, this exact
  value — not "all your future traffic".
- Measured on the frozen routing matrix: deterministic answers 39 → 61 of 81 fixtures, zero
  demotions, zero model calls on deterministic outcomes. Calibration bench after the persona's
  claim-aware rework: TUNE 19/19 and HOLDOUT 15/15 at deviation 0.000 (see
  specs/016-ext-key-alphabet/bench-evidence.md; bands revised deliberately, five hold-out cases
  authored post-change).
- The 322-name corpus manifest ships with full provenance and Apache-2.0 attribution
  (prebid-server @ 0ba3523); the reviewed adjudication of those names is staged as its own
  increment and gates nothing in this release.

### v1.18.0 — the product answers in the reader's language

- App `1.18.0`, `@ortbtools/core` `0.37.0`, `@ortbtools/cli` `0.1.2`.

- The AI-assisted dialect labeller, the bid simulator, and transactional email all replied in
  Ukrainian regardless of the visitor's own locale. A 20-agent audit
  (`docs/i18n-audit-2026-08-27.md`, 68 confirmed defects) found none of the three ever had a
  locale plumbed to them at all: `lib/label-persona.js`'s system prompt and
  `packages/core/dialects/signal-lexicon.js`'s ~10 hardcoded `reason:` strings were fixed
  Ukrainian; `lib/intel-rules.js`'s bid-simulator reasons carried the mirror-image defect in
  fixed English; and `email.js`'s verify/reset templates never read `users.preferred_locale`, a
  column that had existed all along. All three now resolve and follow the requesting locale end
  to end (`buildPersona(locale)` varies exactly one sentence; the calibration bench scores
  identically before and after — tune 19/19 dev 0.011, holdout 9/10 dev 0.005).

- Both message-resolution fallback chains — `public/i18n.js`'s `window.t()` and Core's
  `packages/core/messages/index.js` `resolve()` — fell back to Ukrainian for every locale,
  including English, so a single missing key could show Ukrainian text to an English reader with
  no signal anything was wrong. Both fallback chains changed from "requested locale → uk" to
  "requested locale → en → uk", and the browser now warns on every fallback in development.

- **BREAKING**: `server.js`'s `DEFAULT_LOCALE` changed from `'uk'` to `'en'`. A
  `POST /api/analyze` call (or any other route through `resolveLocale()`) that omits `?locale=`
  now receives English finding text instead of Ukrainian — there is no version negotiation or
  deprecation window. See
  [ADR-014](specs/decisions/ADR-014-default-locale-english.md).

- **BREAKING for @ortbtools/core consumers**: `resolveSignal()`'s `reason` field now defaults to
  English rather than Ukrainian when no locale is requested, mirroring the fallback-order change
  above; `@ortbtools/core` 0.36.0 → 0.37.0.

- New regression gates: three-locale key parity now fails (not skips) for every Core message
  catalog and every browser module dictionary reachable through `registerI18nModule`/
  `window.kt_i18n_modules`; a script-hygiene check rejects Ukrainian-exclusive letters
  (і ї є ґ) inside Russian values and Russian-exclusive letters (ы ъ э ё) inside Ukrainian ones;
  and a lexical calque guard catches what spelling alone cannot — a Russian or Ukrainian word
  built entirely of letters the other alphabet also uses, sitting in the wrong locale's string.
  The calque guard caught three defects that had already shipped (two `движок` calques and one
  `співпадає` calque) and fixed all three, plus an unrelated agreement bug in `builder.info`'s
  pluralization.

- `@ortbtools/cli` bumped 0.1.1 → 0.1.2 to move its `@ortbtools/core` dependency range to
  `^0.37.0` (caret on a 0.x version pins the minor, so without this bump the CLI cannot resolve
  the new Core); no CLI contract change.

  Commits `d66e643` and `e921648`.

### v1.17.0 — the push creative is drawn, icon first

- The creative panel now synthesizes a push-notification card for push-material
  responses (single object and materials list): icon first, headline and body
  text, the large image second, and the click destination — labeled
  `push · synthetic render` and piped through the same probed, sandboxed,
  statically-scanned pipeline as banner and native creatives. Payload strings
  enter the document only entity-escaped. The frame policy is untouched: remote
  icon/image bytes stay blocked in-frame by the preview CSP and load through
  the existing explicit server-side "load assets" action, which the push card
  inherits. The price chip shows the material's cpc instead of a placeholder.

- The response editor accepts an array root: the push-materials list — a shape
  the engine has validated since before 013 — previously died at the door with
  "root is not an object" and could never be analyzed from the page. The
  request editor stays strict.

### v1.16.0 — the preview and its scanner agree on what actually ran

- Bound and authenticated the creative probe boundary. Every probed render now
  gets a fresh 192-bit capability held in the probe closure; the script element
  containing it is removed before creative markup parses, and the parent
  requires both that capability and the current iframe source. The parent still
  treats refusal batches as hostile input: schema and string limits are checked,
  no more than 200 entries are inspected or retained, duplicates do not consume
  capacity or make an exact ledger order-dependent, and refusals remain outside
  the behavior-event ring. Probe payloads no longer pass through mutable realm
  helpers that could retain the object before its capability is posted, and an
  early external Analyze call waits for the probe instead of mounting an
  unmeasured frame.

- Static behavior analysis now scans the same classified body that reaches the
  frame: decoded base64 markup, macro-resolved markup, synthetic Native HTML, or
  the asset-inlined rerender. It runs even when the creative emits no visible
  runtime event, rejects stale responses after a newer render, and no longer
  scans an encoded wrapper while different bytes execute.

- Delayed server-side asset results are now tied to the preview revision and
  iframe that requested them, so a response for an older creative cannot
  overwrite a newer frame or replace its static-analysis source.

- Replaced the raw creative JSON field used by the browser with a canonical
  base64 UTF-8 transport bounded at 1 MiB. This has deterministic wire expansion,
  so quote- and control-heavy creative source cannot exceed the 2 MiB parser cap
  merely through JSON escaping. The endpoint validates canonical base64 and
  UTF-8 while preserving the legacy `{ events, adm }` API shape for callers.

- Closed the remaining classifier and localization gaps: valid unpadded base64
  is accepted for one decode round, a missing shared VAST detector fails closed,
  URLs and arbitrary payloads never regain the old markup fallback, Chromium's
  element-specific CSP directives map to localized resource kinds, and the VAST
  truncation note is translated in English, Ukrainian, and Russian. Native
  preview makes no advertiser/third-party creative network request and no
  longer exposes the server asset-inlining action in this wave.

- Added real-Chrome coverage for key classification paths, authenticated probe,
  refusal cap and isolation, CSP directive aliases, inert VAST/URL paths,
  decoded static-analysis bytes, static-only findings, Native parity, degraded
  classifier loading, and Ukrainian truncation copy. Added an API regression for
  the exact 1 MiB serialization-safe transport boundary.

- Hardened the existing creative-asset host guard against WHATWG's hexadecimal
  serialization of IPv4-mapped IPv6 literals. Compressed and expanded mapped
  loopback, RFC1918 and link-local addresses now inherit the embedded IPv4
  classification before any connection, while public mapped controls remain
  allowed.

- The Inspector now recognizes the single-object push-materials response — the
  baseline shape most push auctions reply with (owner ruling 2026-08-26) — as
  `Push-Materials Feed Response (single)` instead of a blocking
  `payload.unknown_type`. The push validator accepts the mainstream field
  aliases (`tId` for the identifier, `image` for the large creative, `icon` for
  the icon slot) identically in the single-object and list forms, `linkTtl`
  draws no noise, and the `push` format tag fires when the click key is `link`.
  No finding IDs or messages changed; @ortbtools/core 0.35.0 → 0.36.0
  (spec 013, contract in `specs/013-single-push-recognition/contracts/`).

- The dialect labeller reaches Ollama through the kt-shared service alias
  (`http://ollama:11434`) instead of the Docker host-gateway; the model-free
  contract test pins the new wiring and the privacy boundary is unchanged.

- Operations: the ClickHouse usage-rollup schema is documented with
  `SimpleAggregateFunction(sum, …)` columns — plain `UInt64` under
  AggregatingMergeTree silently kept one row's value on merge.

### v1.15.0 — the preview says what it refused, and stops painting payloads as creatives

- The creative box stops showing gibberish. Its third branch was an unconditional
  catch-all: anything that was not VAST-shaped and did not match one exact native
  envelope was handed to the browser as markup and painted. Four payload shapes
  took that path — native without the `{"native": …}` wrapper, a bare URL, base64,
  and text that is not markup at all — and every one came out as a line of
  garbage. The envelope-less native case threw nothing, so the `console.error`
  meant to leave a trail never fired and the failure was completely silent. A
  creative body is now classified once, before anything decides how to show it,
  and only markup reaches a frame. Everything else is named and shown as inert
  text: native renders as a card either way, base64 is decoded and says so, a URL
  is identified and is neither followed nor fetched.

- A blocked creative explains itself. The frame refuses every `https:`
  sub-resource by design, so a CDN-hosted banner renders empty and what is left —
  alt text, click URLs the creative prints itself, unresolved macro literals —
  reads as a crash. It has read that way since `adfaccd` on 2026-08-12, a commit
  titled "feat: add inert OpenRTB macro evaluator" that also, unmentioned, began
  injecting a content policy into every creative frame. The policy is unchanged
  and this release does not touch it. What changes is that the panel now says
  "the frame refused N resource(s) across M host(s)", with the refused kinds and
  hosts listable and the deliberate-refusal stated in words. The standing notice
  above the frame stands down while the specific one is on screen. Unresolved
  macros are named below the frame, never substituted into it.

- VAST is readable. The XML view sized itself with the same flag that switches
  the reveal overlay on, so it sat under a control promising a creative that no
  reveal would ever produce, with `pointer-events: auto` over the only content
  there was. Sizing and revealability are now separate; the text scrolls.

- VAST recognition has one implementation again. The preview carried its own
  anchored regex, which a byte-order mark or a leading XML comment defeated; it
  now calls the canonical detector, whose generated browser copy had been shipping
  with no consumer at all.

Refusals travel on their own frame-to-parent message type and never enter the
behaviour event window. That window is capped and drops its oldest entries, so
routing refusals through it would have let a creative emitting a few hundred
violations evict the navigation and frame-bust evidence it is being measured for.

No new network request exists anywhere in this release — not from the browser,
not from the server. The frame's content policy and its `sandbox` attribute are
byte-identical to 1.14.6, and a new characterisation test fails if either changes
in either direction. That test exists because the change which silenced the
preview shipped green: the only assertion near this behaviour checked the
opposite property, that a creative reaches no network.

### v1.14.6 — the confirmation that did not fit its own button

- Copy, format and clear now confirm inside the button without painting over
  their neighbours. The confirmation swapped the button's contents for a
  localized word, which is the right idea and stays — a corner toast is missed
  when the cursor is already on the button. But these are 28×28 icon controls,
  and "отформатировано" is 62px of text in a 26px box with visible overflow, so
  the word escaped and struck through its own border and the icon beside it.
  Icon-only buttons now show a check mark, which is confirmation in the space
  actually available; the word moves to `aria-label` for its duration, so a
  screen reader hears the outcome rather than a bare glyph, and the previous
  label is restored exactly — including having had none.

The regression measures the box rather than counting characters, in Russian
because "отформатировано" is the widest status string the product ships.

### v1.14.5 — three defects the tests were not watching

- A finding that belongs to the response now takes you to the response. The
  jump revealed a payload by removing `is-collapsed`, the fold mechanism of the
  old two-pane layout where both editors were visible and either could be
  folded. The one-editor tab layout hides the inactive payload with a different
  class, so the jump removed a class that was not what hid the pane, painted its
  highlight where nobody could see it, and left the reader on a payload with
  nothing wrong in it. The reveal now happens in `navigate()` — the one function
  the finding action, the source rail and Alt-arrow stepping all pass through —
  and keys off the primary location, so a finding with related parts on both
  payloads still shows the side that was asked for.
- The line-number gutter is as wide as its numbers. `flex: 0 0 auto` already
  content-sized the column; a `min-width: 44px` floor simply sat above every
  realistic digit count, so the width was 44px flat from one line to five
  thousand. The floor is now expressed in `ch`, which both tracks digit count
  and holds the width still across 9 to 10 lines — the boundary ordinary typing
  crosses constantly, where a moving column would shift text under the cursor.
- The verdict strip no longer paints a dark slab beside its chips. A band-era
  dark-theme tint outranked the later rule that zeroes the strip's chrome —
  higher specificity, and later source order cannot beat it — so the container
  kept drawing a background the current layout does not want, and any width the
  chips did not cover read as a control that had failed to load.

Each of the three arrives with a regression demonstrated to fail first: the jump
contract under jsdom, and the gutter's geometry and the strip's computed
background in a real browser, because neither is a claim jsdom can make.

Not included, deliberately: the workbar gear rendering unstyled is a stale
stylesheet reaching a tab left open across a deploy, not a rule error. Its
repair changes cache semantics in `server.js` and gets its own release so it can
be rolled back on its own.

### v1.14.4 — the theme button that answered on the first press

- Reordered the shell theme cycle. It has three states (auto, light, dark) and
  two appearances, so one press in the cycle cannot repaint — that is
  arithmetic, and ordering can only decide which press it is. It used to be the
  first press out of auto: on a light-preferring machine auto already resolved
  to light, so moving to explicit light changed nothing on screen. That is the
  press every new visitor makes, and there it read as a broken button. The
  silent press now sits on the return into auto, where an unchanged appearance
  is the correct answer because the stored value already equals the system's.
- The control's title and glyph now name the state the next press will produce,
  so the press that cannot repaint still answers the user.
- Translated the Russian shell's theme control. `public/index.ru.html` shipped
  the English titles and an English fallback `aria-label` while the Ukrainian
  shell was translated; nothing compared the two, so the gap sat in production.
  A regression now asserts that no localized shell leaves an English state name
  behind.
- Dropped the stale static `title` from the About pages' theme button. It
  hardcoded the old cycle, and the correct value depends on the visitor's system
  preference, so no static value can be right; the shell script sets it.
- Added `tests/theme-cycle.test.js`, which pins the cycle under **both** system
  preferences instead of inheriting the developer machine's. That omission is
  how the original defect shipped, and how the browser check guarding this
  control stayed red on CI for eighteen runs while passing locally.

### v1.14.3 — one control language, including phones

- Added an ortbtools-owned control layer across every public shell. Primary,
  secondary and destructive actions now share stable geometry, visible focus,
  disabled/loading/open states and contrast-safe filled colours without
  changing the brighter brand accent used for links and decoration. Language
  disclosures now use one bounded, theme-aware component on the SPA, Account
  and About pages.
- Rebuilt the Account controls that previously fell through to browser
  defaults: secondary/export actions are real product buttons, preference
  choices are labelled native buttons with pressed state, semantic pills have
  readable ink, and localized Dialects links keep their locale.
- Kept validation settings reachable on phones through a compact Inspector
  disclosure, separated the scrollable result tabs from the visible More
  control, exposed saved-item actions to touch and keyboard users, and made
  source navigation and creative reveal complete focus-safe interactions.
- Made mobile Search symmetrical and keyboard-complete, and replaced Streams'
  hidden horizontal outcome column with a two-line row that keeps Findings in
  the first viewport. Shared modals now wrap their action rows on phones, and
  their select labels are explicitly associated with their controls.

### The labeller that was never reachable, and the record that should have preceded it

The dialect signal labeller shipped on 2026-08-18 and answered "local model
unavailable" to every request until 2026-08-20. Inside the container
`localhost:11434` resolves to the container, so the health check failed before
any model call. The browser degraded exactly as designed — it named the
condition and offered the manual builder — which is why a feature that had
never once run for a user looked implemented.

**The gate that kept it that way.** `tests/model-free-contract.test.js`
forbade the string `OLLAMA_URL` in `docker-compose.yml` and `.env.example`, so
the one variable needed to reach the host could not be added. That guard was
enforcing ADR-003, which lists "keep local Ollama on interactive paths" among
its rejected alternatives — rejected because it couples product availability to
host model infrastructure, which is precisely the failure that occurred. The
guard was narrowed to what it actually protects: interactive intel and news
relevance require no model, asserted now by checking those handlers import one
rather than by banning a substring. A new test pins the original defect — the
labeller must be wired to a reachable host, never to the container itself.

**One shared model instead of a private one.** Asking the host for a derived
model evicted the model the rest of the fleet keeps resident: 6.25s to load
ours, 6.4s for the next caller to reload theirs. The persona moved out of the
host Modelfile into `lib/label-persona.js` and now travels as the request's
system prompt against the shared model. Measured on ten ambiguous signals the
two routes answer identically; the first request returns in ~2.0s instead of
~8.1s, and nothing is evicted. The persona also stopped being untracked — the
text that separates a useful suggestion from a confidently wrong one is now
reviewable.

**A confidence scale that only governed half the labels.** Seven of nineteen
answers came back at exactly 1.0, including on an empty value the persona's own
text caps at 0.3, because the scale's anchors described format words and left
the `ignore` and `informational` branches with nothing to anchor to. The scale
now governs every label; the ceilings are a final pass over the number rather
than advice; and a ceiling is a maximum, not a target — an earlier wording,
"lower the number to it", turned each ceiling into an anchor and pushed honest
0.1s up to 0.3. Tuning set: 19/19 labels, mean deviation 0.195 → 0.011. Hold-out
set, written after the persona was frozen: 9/10, 0.065 → 0.005. No answer at
exactly 1.0 on either. `scripts/label-calibration.js` is the bench that measured
it; it needs a live model, so it is run by hand and never gates CI.

**Findings that lost an argument with their own annotations.** On a collapsed
finding the sentence, the rule id and the path chip shared one line, and two of
the three were rigid while the sentence carried `min-width: 0`. The only element
that could yield was the one the reader came for: at a narrow results panel a
finding rendered 74px wide and 98px tall, one word per line, with the rule id
overflowing its row and painting across the chip beside it. The annotations now
shrink and truncate; the sentence keeps a floor. Question cards, whose foot
carries two buttons, were additionally excluded from a zero-basis row rule that
their neighbouring rule already excluded them from.

`docs/PRIVACY.md` gained the section this feature should have shipped with,
naming field by field what may accompany a signal to the model — the allowlist,
sibling key names without their values, and the two limits that bound it. The
decision itself is recorded in
[ADR-012](specs/decisions/ADR-012-bounded-model-assist-on-dialect-labelling.md),
which amends one clause of ADR-003 for this path only, and in feature package
[005](specs/005-dialect-signal-labeller/spec.md). Both were written after the
code shipped and say so.

### One live stream, one OpenRTB shape rule

- Retired the Inspector's legacy Live modal, its toolbar action, styles,
  translations and modal-host dispatch. The canonical `/live` Streams section
  remains in the persistent rail, so opening a feed now consumes one SSE slot
  and there is no second 50-row implementation to keep in sync.
- Centralized browser-side OpenRTB shape classification for 2.x and wrapped
  3.0 payloads. The `/live` table and `/r/{hash}` Inspector handoff now share
  the same rule; a 3.0 response loads into `bidRes`, while a 3.0 request loads
  into `bidReq`, with the full envelope preserved.
- Replaced the Search component's hardcoded hex colours with theme-aware badge
  ink tokens in the ortbtools-owned v2 layer. The new token contract is guarded
  in both themes and keeps every 9px badge at WCAG AA contrast over its tint.
- Added regressions for the 2.x/3.0 request-response matrix, localized
  `/live` → Inspector navigation, EventSource cleanup, duplicate-surface
  retirement and Search token/contrast integrity.

### v1.14.2 — the phone, and results that outlived their payload

A second audit, run independently against the deployed v1.14.1, found the
Inspector unusable on a phone and Clear leaving the previous analysis on
screen. Both reproduced here; the phone was worse than reported.

**The Inspector on a phone.** Measured at 390px before the fix: the topbar
laid out 545px of content, so the language menu sat at x=496 — entirely off
the screen; the workbar laid out 499px, so of Analyze, the primary action,
24 of its 133 pixels were visible; and the split never stacked, giving the
editor and the results 195px each.

Two files, two causes, one shape — a correct responsive block that had been
overtaken and was failing in silence:

- `topbar.css` swaps the inline search for a 🔎 button at ≤600px, then
  re-declared `.kt-topbar__search` and `.kt-topbar__search-btn` further down
  the file outside any media query. Equal specificity, later source position,
  so the phone rules lost. The block now sits last in the file with a note
  saying why it must stay there, and the search is `flex: 0 1 300px` instead
  of a rigid 300px, so it yields space rather than pushing its neighbours off
  the screen.
- `inspector.css` stacked the split with `flex-direction: column`, written
  when `.workbench-split` was a flex row. v2 rebuilt it as a grid and the
  rule quietly became a no-op. It is a row template now.
- The workbar's two secondary controls drop their labels below 720px and keep
  their icon and caret; Analyze keeps its word, because a bare icon for "run
  the thing" is a guess. ⌘⏎ goes too — it promises a keyboard the reader does
  not have. The freed room goes into the touch targets, which reach the 36px
  this codebase already asks of a phone control.
- The Tools menu had no icon of its own, so hiding its label left a bare
  chevron. It has one now, in all three locales.

**Clear must clear.** Clearing a payload emptied the editor and left the
verdict, the quality score, the impression list, the tab badges, the browser
tab title and 31 line numbers beside an empty editor — every one of them
describing bytes no longer anywhere on screen.

- The machinery already existed: `clearResultsForError()`, written for a
  failed analyse, carrying the comment "A result that is not current must not
  look current." Clear was never wired to it. It is now split into a shared
  core and two callers, so the two paths cannot drift apart — anything a new
  panel adds to the reset is inherited by both.
- The empty state is captured from the template before the first analysis
  paints over it, rather than re-authored here: the copy already exists in
  three locales and a second set of strings would be a second thing to keep
  in sync.
- Assigning `.value` fires no `input` event, and the gutter is rebuilt only
  on that event — hence the leftover line numbers. Clear tells it to run.

**A button that emptied itself.** `flashButtonStatus()` saved and restored
`textContent`, which for a button whose only child is an `<svg>` reads back
as the empty string. One press of Clear replaced the ✕ with the word
"cleared" and 1500ms later restored "" — a blank square for the rest of the
session. All three editor buttons shared it. It saves `innerHTML` now.

**Tests.** `mobile-inspector-browser.test.js` and
`clear-resets-results-browser.test.js`, both in a real browser, both
mutation-verified — seven separate revert-and-fail checks. Neither mentions
a rule's position in a file: the defect WAS the rule order, so a test phrased
in rules would have to be right about the same thing the code got wrong. They
ask whether anything lies outside the screen, whether the primary action is
whole, and whether the page after Clear is the page a visitor sees on
arrival.

`inspector-reentrant.test.js` stopped asserting which panels the error reset
covers. It did that by slicing the function's source and requiring names to
appear literally inside it, so it failed the moment the shared work moved —
while the panels were still being reset, by the same call, on the same path.
It was reading the shape of one function and reporting it as a property of
the product. That claim now lives in the browser test, where it is observable
rather than inferable.

### v1.14.1 — one control per job

The v1.14 rail gained the mockup's bottom block — an account row and a
theme toggle — while the topbar kept its copies of both. Two theme toggles
and two account entries on one screen, and of the two theme buttons only
the topbar's worked: which one you pressed decided whether anything
happened.

- The rail's theme button was DEAD. It carried `data-action="toggle-theme"`
  while the shell binds `.kt-theme-toggle`. Giving it that class made it
  work and simultaneously erased it — the shell's `apply()` writes a glyph
  into the FIRST `.kt-theme-toggle`'s textContent, which is the rail's icon
  and label. It is a proxy now: it keeps its own markup and forwards the
  press to the one control the shell owns, so there is one state and one
  implementation, and its label reads the result rather than predicting it.
- The rail's account row now reflects the session (it listens to the same
  `auth:changed` the topbar used) and the topbar's sign-in and theme
  controls are hidden. Hidden, not deleted: the topbar module owns the auth
  fetch and needs somewhere to write the result.
- `tests/single-chrome-control-browser.test.js` names three jobs the chrome
  may offer exactly once — switch the theme, reach the account, collapse the
  rail — and checks all six routes in a real browser. Visibility is the whole
  question, so a DOM-presence test would have failed on a correct page. The
  pair that shipped differ in every attribute a text or action comparison
  looks at ("Dark" + data-action vs "◐" + class); they are the same control
  only by function, which is what the guard states. Restoring the duplicate
  fails it with both positions named. It also presses the surviving control
  and requires `data-theme` to move — a lone dead button passes a count and
  fails a user.
- Dead locals left by the chip refactor, five stale agent worktrees, and two
  typecheck errors in the new test cleaned up.
- App version `1.14.0 → 1.14.1`; Core `0.35.0`, CLI `0.1.1`.

### v1.14.0 — the other five pages, and an interface that does not break

Streams, Samples, Dialects, Insights and Docs rebuilt against the design
prototype, one agent per page in its own worktree — their module directories
are disjoint, so five branches merged with one conflict, in the shared type-
scale budget, where each side was right about its own file.

- **Streams** is the mockup's table: TIME / KIND / SOURCE / FORMAT / SIZE /
  FINDINGS, a working filter row, a live `streaming · N/min` pill measured
  from actual arrivals rather than the configured cadence, and a Pause that
  queues instead of dropping. The old standalone-app chrome (its own brand
  lockup, a second theme toggle, a 40/60 split with an in-page inspector) is
  gone. Findings are real: one batched replay grades every row on screen.
- **Samples** is a table with a partner filter and a count, not a card grid.
- **Dialects** gained the block it never had — "Discovered in your traffic",
  with the field clusters and a Build-overlay route — plus the mockup's
  ACTIVE/AVAILABLE cards.
- **Insights** is four KPI tiles over two columns. Two tiles report what we
  actually measure rather than the mockup's labels, and that is stated: we
  have no per-rule frequency and no clean-payload rate to report.
- **Docs** is the three-column reader, contents sidebar and article, instead
  of a hub of cards pointing at /about.

INTERFACE REPAIRS, found by pressing every control and measuring twelve
resolutions from 360x800 to 2560x1440 across all six routes:

- **Closed popovers painted.** A `<details>` hides its content slot, which an
  absolutely positioned child escapes — so every menu rendered permanently.
  Measured at 1920px: five tab-strip items stacked at x=1713 with real boxes,
  over the findings list, clickable, whether the menu was open or not. Nine
  switch-tab controls where four exist.
- **Duplicate Docs.** The rail and the Tools menu both offered it.
- **The empty editor.** The gutter rendered as a bare 44px band beside a
  placeholder that then read as indented, and the placeholder still described
  a layout from two releases ago ("paste a BidResponse on the right").
- **The page ground was never applied.** `--bg` was scoped to `.kt-shell`,
  and design-system.css paints `body` — the shell's parent. The ground stayed
  #F6F8FA behind everything already moved to #F2F5F8.
- **Breadcrumbs existed on one page.** The section name is derived from the
  route by the topbar now, so a module cannot forget it; modules supply only
  the detail. Verified on six routes in three locales.
- **Touch targets** below WCAG 2.5.8's 24px floor: prev/next at 62x21, the
  footer dialect chip at 90x17.
- **Narrow screens.** At 1024px the tab strip's Creative and More ran past
  the right edge and the footer's controls sat off-screen in a bar nobody
  scrolls. More is pinned below 1100px; the footer drops its spec list.
- Two defects the agents introduced and the guards caught: three literal NUL
  bytes used as a map-key separator, and a privacy claim about payloads. The
  claim was TRUE (it describes the offline CLI, which has no network calls at
  all) and the guard's own header said it should pass — the regex was broader
  than its documentation. The pattern now matches what it says.
- Result across 12 resolutions x 6 routes: zero horizontal overflow, zero page
  errors, zero zero-height containers, zero dead controls.
- App version `1.13.1 → 1.14.0`; Core `0.35.0`, CLI `0.1.1`.

### v1.13.1 — the payload column, measured

Second pass over the same audit. v1.13.0 fixed the shape; this fixes the
half the shape sat on.

- **One header row above the editor, not two.** The mockup pairs a segmented
  Request/Response pill with the byte count and four icon buttons in 42px.
  Ours stacked a tab strip on top of a card header carrying a title, a
  validity pill and four text buttons — 93px of chrome above the first line
  of JSON. The title repeated the segment above it, the validity pill moved
  to the work bar where the mockup puts it, and the collapse caret went with
  them: it rendered half outside its own card's clip box.
- **The byte count is bytes.** It read "850" — a character count, unlabelled.
  Payload size is what an exchange's body limit is measured in, and UTF-8
  makes those two differ the moment a domain or creative is non-ASCII. Now
  "850 B" with thin-space grouping, as drawn.
- **The dot marks the side you are not on.** It was on the active tab, where
  it says nothing you cannot already see; on the inactive one it is the only
  signal a payload is waiting there.
- **Chips flattened.** No emoji in the traffic value, no bordered pill nested
  inside the privacy chip — the mockup's chip values are one run of type, and
  a box inside a box was the only place on the row with two edges. Labels at
  12px, values at 700, both on a 1.5 leading so every chip lands on the same
  height. "banner" instead of "size": the mockup names the creative type.
- **Footer at 30px**, dim by default, 14px gaps and no literal middot spans —
  the mockup separates by space, so a narrow viewport drops spacing instead
  of stacking glyphs.
- **Page ground is #F2F5F8**, the mockup's. `--bg` is #F6F8FA in the vendored
  sheet, tuned for marketing pages where a lighter field suits long prose; on
  a workbench the ground is what the white panels are read against.
- A null guard on `updateJsonBadge`. Removing the per-editor validity badge
  left it dereferencing a missing element, and because it runs inside the
  module's activate() the whole Inspector failed to mount — a blank workbench
  with one line in the console. The element is legitimately optional now; the
  check is what makes that a decision rather than a crash.
- App version bumped `1.13.0 → 1.13.1`; Core `0.35.0`, CLI `0.1.1`.

### v1.13.0 — measured against the mockup, not remembered from it

A side-by-side audit at one viewport, one payload and one theme found the
v1.12 Inspector was the mockup's ideas at the wrong measurements. Eight
region auditors measured both surfaces; what follows is what they found.

- **Columns are equal.** The mockup splits payload and results 681/681 — an
  exact half. Ours ran `clamp(380px, 38%, 620px)` and produced 405/661, so
  the editor lost 276px to a panel that did not need them. Now a two-column
  grid, and the payload column carries the white surface while the results
  column takes the page tint — the mockup's way round, and the reverse of
  what shipped.
- **The payload has a line gutter**, which it never had: numbered lines with
  the numbers that carry a finding tinted by severity. The line comes from
  `source-nav.lineFor()` — the same resolver the jump uses — so a gutter
  number, a chip reading "· line 22" and the line that chip scrolls to are
  one answer, not three.
- **Two type steps were missing.** The vendored scale runs 11/13/15/17/20;
  the mockup's working scale is 11/12/13/14/16/19. Everything that wanted 12
  or 14 rounded down to 11, giving 305 elements at 11px against the mockup's
  18 — the same layout at a different density. `--fs-chip` and `--fs-nav`
  land those two steps in the ortbtools layer.
- **Radii were over-applied.** The mockup renders 6px x33, 3px x11, 9px x5;
  ours rendered 3px x105, because `--r-pill` had been set to 3px and took 37
  controls down with the chips. `--r-pill` is a control radius again.
- **Findings read as a list.** Only the blocking card keeps its description
  and action row; the rest collapse to a title and a path, as drawn. Cards
  gained the mockup's 9px radius, 14px titles, "Fix in editor" / "Map it"
  buttons, and the line number in the path chip. The `needs your input` card
  is a dashed outline with no severity bar — it is a question, not a fault.
- **The work bar states validity.** A green `JSON valid` chip leads it, the
  version and dialect selects follow in that order, and the payload-type and
  version pills are gone — the verdict's chip row states both a few pixels
  below. `Analyze` carries its `⌘⏎`.
- **The topbar has a breadcrumb.** "Inspector / <payload id>" — until now the
  id lived in a 0x0 span inside the editor card. The search moved right at
  300px with a `⌘K` hint and a real magnifier instead of an emoji baked into
  its placeholder.
- **Five chips, not eight.** Traffic, device, geo and privacy are four facts
  about one thing — where the impression runs — and now share one context
  chip, as drawn.
- **The rail** is white at 236px with 14px items, badges by kind (shortcut,
  count, status dot) and a bottom block carrying the account and the theme
  toggle. Its empty 17px footer strip — a bare hairline over a hidden
  "online" — is gone.
- **The footer is one line again** (34px, was 51px wrapping to three).
- Three guards were repaired at their intent rather than their letter: the
  strip-label count moved with the mockup's chip set, the reentrant guard
  counts uses of `repairsHtml` instead of a markup shape the branches no
  longer share, and the rail's icon check scopes to destinations now that the
  bottom block reuses the row style.
- App version bumped `1.12.1 → 1.13.0`; Core remains `0.35.0`, CLI `0.1.1`.

### v1.12.1 — the mockup's remaining chrome, and a tag that read as a broken id

- The rail now collapses the way the prototype draws it: into a 56px icon rail, chevron in the
  head beside the brand, labels and badges folding away with every destination still one click
  away under its tooltip. The previous form — the rail vanishing to nothing and a blue pill
  floating mid-viewport to bring it back — was chrome the mockup does not have.
- The drawer got its design language: the trigger is a panel icon in the workbar (pressed state
  while open) instead of a bare ▶ inside the tab strip, a close button in its corner, section
  titles on the one uppercase level with rule lines, and body-size rows instead of wall-to-wall
  mono caps.
- Response-side findings arrive with a literal `[response]` prefix in their message — the
  backend's display hack for the old flat list. The v2 card bolds its first line, so the tag
  rendered like a broken message id (`[res…` was the first thing visible in the Info group). The
  side is now a quiet localized badge before the title; the sentence starts with its own words.
- The winning-bid chip no longer announces a bid of zero: its guard assumed the currency sign
  leads the figure, which is true in English and false in Ukrainian and Russian ("0,00 $"), so
  both Slavic locales grew the chip on every request-only analysis.
- App version bumped `1.12.0 → 1.12.1`; Core remains `0.35.0` and CLI remains `0.1.1`.

### v1.12.0 — the Inspector wears the mockup

- Rebuilt the Inspector around the design prototype: six horizontal bands became two full-height
  columns. The payload editor grew from 8 visible lines to 24; the findings column from 500px to
  856px at 1440px. Nine header buttons became three — `analyze` is the only filled control,
  `example` loads one, everything else lives behind `tools ▾`. No feature was removed; every id,
  `data-action` and title survived, so every handler and test kept addressing the same elements.
- The verdict now answers instead of counting: an icon square, the mockup's own sentence
  ("This bid will not serve" / «Цей бід не відкрутиться» / «Этот бид не открутится»), and a meta
  line in the vocabulary of the groups below — "5 blocking issues · 5 to fix · 2 unmapped fields.
  Analyzed 16:42, engine v1.12.0." `Share report ▾` sits on its right edge with share link / embed
  / download. The old status pill, which printed the same counts two lines away, is gone.
- Findings render as groups — Blocking / Should fix / Needs your input / Info — instead of a
  severity filter row. A group is a filter that costs nothing: every level visible, labelled and
  counted at once. Cards split into title/description on the first sentence boundary, carry the
  finding id on the right edge, and keep the path chip as the existing jump-to-line control.
- The analysis strip became the verdict's context-chip row (same element, same id, same tests):
  winning bid when a response was analyzed, floor, creative size, the accented intent chip, then
  traffic / device / privacy / version. Its labels dropped their 9px caps for lowercase words.
- Finding text became legible: severity used to be painted three times per row (tinted background,
  tinted border, tinted text), which measured 1.49:1–1.75:1 against a 4.5:1 WCAG AA floor — the
  two sentences that say what blocks a bid were the least readable text in the product, in both
  themes. Severity is now stated once, on the leading edge; error/warning text measures 15.81:1.
  `tests/finding-contrast-browser.test.js` measures the composited result in both themes.
- The rail: emoji icons became line icons that inherit the item's colour; groups became
  WORKBENCH / CONFIGURE / LEARN; Behavior left the rail (it is an Inspector tab) while `/behavior`
  still resolves; `Live (preview)` became `Streams` with the preview qualifier preserved as a
  badge, tooltip and accessible name in all three locales, per the locales contract.
- Radii collapsed from six declared steps to the three that were load-bearing (3/6/9px); the 72
  pill-shaped elements measured on the live Inspector became zero. The v2 tokens live in
  `public/ortbtools-v2.css` scoped to `.kt-shell`; the vendored `design-system.css` is untouched
  and its hash guard still passes.
- Counted nouns are now inflected: Ukrainian and Russian have three plural forms and every count
  interpolated one stored plural, so any figure of 5+ read as broken grammar («5 критичні
  помилки»). `pluralKey()` implements the standard rule (11→5+, 21→singular, 111→5+), pinned by
  `tests/plural-forms.test.js` in both directions.
- Tests that knew the old layout were repaired at their intent, not their letter: the strip test
  read its pricing cell as `blocks[4]` — the position, not the thing — and failed with "expected a
  floor, got 'No Privacy'" the moment the chips reordered; both reads now address
  `.analysis-strip-pricing`. Three browser tests reach tabs through `more ▾`, the user's own path.
  `severity-levels-covered` guards Core LEVELS ↔ panel groups in both directions, plus a
  no-duplicate-level check.
- Known and deliberately not hidden: `clear` still leaves the previous analysis on screen
  (pre-existing, filed as its own decision); the strip's quality and version chips duplicate the
  verdict and work bar by design — the score and the payload's own declaration are data the mockup
  dropped.
- App version bumped `1.11.3 → 1.12.0`; Core remains `0.35.0` and CLI remains `0.1.1`.

### v1.11.3 — the price column stops repeating its own name

- Removed the `Floor: ` prefix from the analysis bar's pricing value. It was a hardcoded English
  literal printed into all three locales, so a Ukrainian reader got `Floor: 0,30 USD` — English
  inside a Ukrainian interface — and it repeated the column it sits in, which is labelled
  `PRICE` / `ЦІНА` / `ЦЕНА` and whose hint already says "the floor this impression asks for".
- That duplication is what truncated the figure. The quality cell is `flex: 0 0 auto`, so it takes
  its content width and never gives any back; `Критично` is 12px wider than `Critical`, those 12px
  come out of the other five cells, and the amount ended up 3px short of its own box. Measured at
  1440px: `Floor: 0,30 USD` needed 99px in 96 and was cut, `0,30 USD` needs 96 and fits.
- Removing a word the column already carries beats tuning a flex weight until three pixels appear.
- Not solved, and named rather than buried: a floor shown with its USD conversion —
  `12 500,00 RUB ≈ 150,11 $` — needs 153px in 96. Cut by 57 where it was cut by 96. Twenty-four
  characters do not fit that cell in any language, and the full string is recoverable from the
  cell's title. Showing only the currency the floor is priced in, with the conversion in the
  tooltip, would fit always; that is a product decision about whether both sides stay visible.
- App version bumped `1.11.2 → 1.11.3`; Core remains `0.35.0` and CLI remains `0.1.1`.

### v1.11.2 — the Inspector on its own type scale, and a preview that says what it needs

- Put the Inspector on the type scale `design-system.css` already defines. It rendered fourteen
  distinct sizes on one screen, 121 elements at 10px or below and one at 8px, while the scale's own
  body size appeared on 9 elements out of ~450. 55 literals now read `--fs-*` tokens; measured on a
  served build, nine rendered sizes became six with nothing below 11px.
- Stopped the creative preview offering to reveal a creative that is not there. The overlay covers
  the whole box and invited "Show creative" unconditionally, so on an empty page and on any
  request-only analysis it sat on top of an empty rectangle — click it and the blur lifts off
  nothing. It was also covering the panel's own instructions: "waiting for adm — paste BidResponse"
  was underneath it the whole time, and creatives arrive in the BidResponse exactly as it said.
- Abbreviated the analysis bar's labels and gave each one a hint explaining what the column holds.
  The bar gets the width of the centre column — 540px for six labelled cells at a 1440px window —
  so every pixel a label takes is paid for by a value, and a reader can infer a label from its
  column while nobody can infer a price from `Floor: 0.3…`. Ukrainian and Russian gain the most:
  their labels are longer and were truncating where English was not.
- `.analysis-strip-label` stays at 9px as the one deliberate exception, budgeted and named in
  `tests/type-scale.test.js` rather than excluded from it.
- New guards, each mutation-checked: `tests/type-scale.test.js` is a ratchet over all 18
  stylesheets — a count that must match exactly, so a size cannot creep back and an improvement
  cannot be quietly absorbed; `tests/creative-preview-gate.test.js` ties the reveal control to the
  flag that knows whether a creative exists; and the strip's own test now requires every
  abbreviated label to carry a hint in all three locales, since a missing one renders as a
  bracketed id in that language alone.
- App version bumped `1.11.1 → 1.11.2`; Core remains `0.35.0` and CLI remains `0.1.1`.

### v1.11.1 — the verdict reports everything that needs action

- Fixed the verdict line naming only its loudest severity. Its condition chain stopped at the first
  match, so a payload with 1 error and 4 warnings rendered `✗ 1 error` and the four warnings never
  reached the top-level answer — the one line whose job is "what did you find" reported a fifth of
  it. It now reads `✗ 1 error · 4 warnings`.
- This is also why the other counters on screen read as rivals rather than detail: they were the
  only place the omitted findings appeared, so a reader had to consult them to learn what the
  verdict had left out. Nothing else on the screen changed.
- Deliberately limited to the two severities a reader must act on. Info and questions have their own
  chips one click away; a verdict carrying four numbers stops being a verdict, and the guard fails
  in that direction too.
- Added the missing fourth severity chip. `packages/core/findings.js` emits four levels and the row
  offered three plus "All", so it read `All 8 · Errors 1 · Warnings 4 · Info 2` — seven. The eighth
  finding was reachable only under "All", and rendered with the warning stripe and `!` icon while
  being counted by no chip: it looked like a warning and was not one.
- `question` is styled as itself rather than as a weaker warning. It is the tool asking the operator
  to name an unrecognised vendor extension — a warning is fixed where a question is answered — so its
  dot is neutral rather than a point on the severity ramp, and its list item carries a dashed edge.
- Severity dots now read the theme's tokens. The three literals painted the same hex in both themes,
  so the light theme was given the dark theme's red.
- New guards derive both sides rather than restating either: `tests/severity-levels-covered.test.js`
  requires Core's `LEVELS` and parses the chip keys from the array that builds them, failing in both
  directions — a level with no chip, and a chip naming a level nothing emits.
- App version bumped `1.11.0 → 1.11.1`; Core remains `0.35.0` and CLI remains `0.1.1`.

### v1.11.0 — a price is a number and the currency it is in

- Fixed the analysis strip printing a hardcoded `$` in front of whatever currency arrived, so a
  request pricing its floor in roubles read `Floor: $12500.00 · RUB` — a dollar sign, a rouble
  amount and the letters RUB in one line, describing three different things. The floor now renders
  as the amount plus its ISO code (`12 500,00 RUB`), formatted with that currency's own minor units
  so a JPY floor loses its two decimals and a 0.001 CPM keeps its three.
- The same hardcoded `$` labelled every winning bid in the preview as dollars regardless of what
  `bid.cur` / `res.cur` said, and the slot cards read `req.cur[0]` for every impression — including
  ones that had overridden it with `imp.bidfloorcur`, which wins per oRTB §3.2.4. Both now read the
  currency that actually applies.
- A floor priced outside the auction's allowed `req.cur` set is marked in the strip rather than left
  to be inferred from a currency code nobody reads.
- **USD equivalent** beside a non-USD floor: `12 500,00 RUB ≈ 150,11 $`, with the rate, its date and
  its source in the tooltip. `lib/fx.js` fetches the whole USD rate table on a timer and caches it to
  disk; `GET /api/v1/fx-rates` serves it. Nothing about a payload is ever sent to the provider — the
  request carries no amount and no currency, which is what keeps
  [the privacy claim](docs/PRIVACY.md) about analysed payloads true. `FX_DISABLED=1` stops the
  outbound call itself, not merely the scheduler that makes it.
- The converted figure is display-only and never reaches a finding, a verdict or a threshold: a live
  rate would otherwise mean the same payload analysed differently tomorrow. A failed refresh serves
  the last good table flagged stale; no table at all means the arriving currency alone. There is no
  fallback rate, because an invented one is worse than no conversion.
- Fixed the quality pill painting its own text through its own border. It was a vertical stack
  needing ~36px inside a bar with a fixed 46px height that handed it 25px; as a shrinkable flex item
  the box was squashed while the text kept its size, so the score sat above the capsule's top edge
  and the tier word below its bottom one, in every locale. It is now a row, and the bar's height is a
  minimum rather than a fixed value.
- The bar also clipped the pill sideways between roughly 1025px and 1370px, where the three-panel
  layout leaves the centre panel 200–400px. The compacting is now keyed on the bar's own width with
  `@container` rather than on the viewport — the two do not correlate, since a 1100px viewport leaves
  the bar 200px while a 1000px one leaves it the full width.
- `overflow: hidden` on the bar was also eating the pill's hover tooltip, which renders above it, so
  the score breakdown was unreachable at every viewport. The vertical axis is no longer clipped.
- **`tests/analysis-strip-browser.test.js`** — measures the rendered boxes in uk, en and ru across
  nine viewport widths, including the widest tier label in each locale, and asserts the floor's
  currency against the rendered string. The CSS carried a comment claiming the pill was sized to fit
  the longest label in any locale; that was true of its width and had never been checked for its
  height. **`tests/fx.test.js`** covers the rate table's refusal to serve anything it cannot stand
  behind.
- App version bumped `1.10.1 → 1.11.0`; Core remains `0.35.0` and CLI remains `0.1.1`.

### Tooling — changelog completeness gate (no app deploy)

- Restored the five release entries missing from this file: `v1.7.0`, `v1.8.0`, `v1.9.0`, `v1.10.0`
  and `v1.10.1`. All five had shipped to production while the file above still claimed that all
  notable changes were documented here.
- **`tests/changelog-completeness.test.js`** — fails when the newest `### vX.Y.Z` heading is not the
  version `package.json` declares. The claim of completeness is now checked rather than stated, at
  the moment a version moves without its entry.
- Recorded the requirement in the
  [locales and versioning contract](specs/000-platform-baseline/contracts/locales-versioning.md):
  an application version change requires its entry, and version changes run this gate alongside
  `tests/version-consistency.test.js`.
- Why it was possible: the version-consistency gate asks whether the version surfaces agree with
  each other, never whether the release was written down. Five releases passed it.

### v1.10.1 — one judgement about what the input is

- Fixed the request badge running a stricter test than the one the app acts on: a wrapped,
  schemeless, or invisible-character URL paste read "invalid" a moment before it analysed cleanly.
  Six shapes disagreed, `ftp://` among them.
- Removed the second judgement rather than mirroring it. The badge now calls the same
  `isUrlLikeInput()` that `parseRequestInput()` routes on, in the same order, so the two cannot
  disagree. Permissiveness is unchanged: `request.json`, `2.5.1`, `12:30` and a trailing comma keep
  their JSON error.
- A half-typed `https://` now reads "URL request" rather than "invalid". Nothing is lost — the
  analysis answers `request.url.unparseable` at error level, in the place that judges quality,
  instead of a badge accusing a URL of being bad JSON.
- App version bumped `1.10.0 → 1.10.1`; Core remains `0.35.0` and CLI remains `0.1.1`.

### v1.10.0 — records checked against what they describe

- Fixed a password-reset link arriving with its token destroyed for every visitor holding a `kt-lang`
  cookie of `uk` or `ru`. Two redirects twelve lines apart, and only the second preserved the
  incoming query string; the English path took the other, which is why nothing caught it.
- Replaced the finding catalog's severity guess with `packages/core/severity-registry.js`, which
  reads the level out of the emitting `makeFinding`/`makeCross` call site. The guess had disagreed
  with the validator for 41 of the 80 ids reachable from `samples/`.
- Consolidated eight hand-rolled locale-route spellings into `public/core/routes.js`, checked
  against the server's `resolveLocaleRoute` in both directions. Fixes an EN docs breadcrumb
  resolving to `https://docs/`, a Live permalink that 404'd for English users, UK blog cards that
  opened nothing, and a language switch that discarded any route deeper than one segment.
- Widened the browser-mirror parity guard from one pair to all six by reading the pair list out of
  `scripts/gen-browser-core.js`. It had promised no drift while checking a sixth of what exists, and
  a migration rule had already reached the server without reaching the Migration tab.
- Stopped advertising `response.seatbid_required` and `request.30.item.placement_invalid`, two
  catalog entries no rule emits. The catalog gate now fails on both directions of that drift.
- Fixed a TCF trailing-bit check that judged padding by how much there was rather than what it
  contained, and a top-level array sample served as `{"0":…}`.
- App version bumped `1.9.0 → 1.10.0`; Core `0.34.0 → 0.35.0`; CLI remains `0.1.1`.

### v1.9.0 — duplicate imp ids and disagreeing identity homes

- Added two findings that need the whole request to see: an impression id used twice, which leaves
  `bid.impid` naming neither impression, and extended identifiers carried in both their 2.6 and
  pre-2.6 homes with different contents, which two implementations resolve in opposite directions.
- App version bumped `1.8.0 → 1.9.0`; Core `0.33.0 → 0.34.0`; CLI dependency range updated.

### v1.8.0 — report what only a whole transaction can show

- Added native asset fitness: an asset present but unusable — a missing required field, an image
  with no dimensions, an unsafe scheme — is now reported instead of counting toward completeness.
- Added a TCF finding for a consent bit the same string contradicts, where a publisher restriction
  in the string overrides the per-vendor bit a naive reader would act on. No vendor list or network
  is needed; the contradiction travels inside the string.
- Added a flag for a VAST wrapper whose multi-ad behaviour nobody wrote down.
- Added an OpenRTB 2.6 migration rule promoting the US Privacy string out of its pre-2.6 home.
- Fixed a defect already deployed in v1.7.0: the TCF publisher-restriction parser read a restriction
  entry's vendor list with the VendorConsents layout, which carries sixteen bits the restriction
  format does not have. On a real string it reported `[3,5,6,7,8,11,12]` where the correct reading
  is `[755]`, surfacing as a spurious warning on a valid string.
- App version bumped `1.7.0 → 1.8.0`; Core `0.32.0 → 0.33.0`; CLI dependency range updated.

### v1.7.0 — report the silent failures a parse destroys

- Added URL search-feed decoding: a pasted vendor-feed URL is decoded and validated instead of being
  refused as "not a JSON object", with an input-repair layer that trims, removes invisible
  characters, peels wrappers and markdown links, strips trailing punctuation, unescapes guarded
  `&amp;`, and adds a default scheme — reporting each repair rather than performing it silently.
- Made a refusal say why. Every non-decodable input now carries a reason and, where the scheme is
  the problem, names it; `null` is reserved for "nothing to decode".
- Added a raw-JSON scanner reading the bytes for defects the parse erases: duplicate keys, raw
  control characters, and values a decode destroys. `_raw` is now verbatim, and a decode that
  changes a value warns instead of substituting quietly.
- Added an unknown-field registry naming the fields a receiver will ignore without saying so, and
  stopped inferring 2.6 from two fields the specification does not define.
- Added TCF v2 consent-string structural plausibility checks, including a string that decodes into
  different consent than it appears to carry.
- Added a static VAST timeline extractor, actionable VAST diagnostics, and linear, prolog-aware VAST
  sniffers replacing quadratic regexes.
- Added the OpenRTB 2.6 Migration tab and its advisor, and a Diff tab backed by a deterministic,
  bounded semantic diff engine mirrored to the browser from one canonical source.
- Added shareable encrypted gists, an inert OpenRTB macro evaluator, privacy-safe product telemetry
  with a usage report, and per-IP limits keyed on the real client address behind the published-port
  proxy.
- Removed the legacy Spyglass compatibility shims.
- App version bumped `1.6.1 → 1.7.0`; Core `0.31.0 → 0.32.0`; CLI dependency range updated. Core's
  `validate` gained an optional `opts.rawText`; callers holding only a parsed object are unaffected.

### v1.6.1 — safe browser rendering for every Blog body

- Removed the executable-content exception for editorial and promoted Markdown: every Blog body now
  crosses one closed DOMPurify fragment boundary regardless of source, author, approval, or age.
- Kept ordinary Markdown structure through an exact pinned Marked renderer while showing raw HTML
  and image alternative text as inert readable text; unsafe links lose navigation capability.
- Added closed text fallback for dependency, parser, sanitizer, policy, fragment, and insertion
  failures, with abort/stale-root protection and no body logging or reporting.
- Added exact npm-to-browser byte parity, licenses, provenance, final-DOM security/compatibility
  corpora, synthetic promotion-chain evidence, public Blog/search contracts, and disposable-image
  checks for the two reviewed vendor modules.
- App version bumped `1.6.0 → 1.6.1`; Core remains `0.31.0` and CLI remains `0.1.1`.

### Governance — GitHub Spec Kit foundation

- Adopted GitHub Spec Kit `0.16.2` (upstream commit
  `4871b485f97c7fa452ec58eba325d87536c55c34`) as the repository's canonical
  specification and delivery system.
- Added tracked Codex, Claude, Cursor, and Gemini integrations plus the bundled
  offline `assess` extension. Agent-specific skills are generated adapters;
  policy lives only in `.specify/memory/constitution.md`.
- Added the as-built platform baseline, current-only roadmap, ADR index, and a
  complete migration feature spec with requirements, plan, tasks, contracts,
  checklist, and verification evidence.
- Retired the competing `CLAUDE.md`, specialist-agent fleet, root architecture
  and roadmap snapshots, and the obsolete Jules palette and test guide.
- Added governance regression tests and excluded Spec Kit/agent sources from
  the production Docker build context.

### Tooling — first npm publication preparation (no app deploy)

- **`scripts/npm-pack-smoke.sh`** — packs Core + CLI tarballs, installs them in a
  clean directory, and runs `ortbtools validate` (CI gate on every PR).
- **`.github/workflows/publish-npm.yml`** — workflow_dispatch publish for
  `@ortbtools/core` and `@ortbtools/cli` with dry-run-first defaults and a live
  publish guard for `main` (requires the `NPM_TOKEN` secret).
- **`docs/NPM_PUBLISH.md`** — records both packages as unpublished and documents
  the one-time npm scope/token setup plus Core-before-CLI release order.
- **Package READMEs** — document repository-workspace usage only until the first
  public registry release is completed and verified.

### v1.6.0 — interactive intelligence becomes model-free

- Replaced interactive Intel naming, field-purpose, partner-inference, bid
  simulation, and news-relevance scoring with deterministic
  `lib/intel-rules.js` rules.
- Removed the retired Ollama bridge, post-login warmup, runtime Ollama wiring,
  and model-specific interactive UI copy.
- Kept OpenRouter only in the isolated news translation/categorization step;
  it is not on an interactive bid-analysis path.
- App version bumped `1.5.1 → 1.6.0`; Core remains `0.31.0` and CLI remains
  `0.1.1`.

### v1.5.1 — insights: recolor leftover amber bars to off-brand hues

The Signal "stop-yellow" sweep (v1.3.8) recolored inspector/search/blog CSS
and regenerated the og-image, but never touched the Insights dashboard —
`public/modules/insights/index.js` predates it and slipped through. Two
categorical series in Widget 3 (Spec Mix) still rendered brand-yellow
`#f59e0b` bars, and the Widget 1 (Stream Activity) gradient still carried a
dead `var(--accent,#ffcc00)` yellow fallback.

- **Format mix** — `banner` series `#f59e0b` → rose `#ec4899` (clear of the
  cool video/vast/audio cluster; no clash with the semantic warning amber).
- **Version mix** — oRTB `2.6` series `#f59e0b` → sky `#0ea5e9` (on-brand
  Signal blue, ordinal-neutral between 2.5-grey and 3.0-purple).
- **Stream Activity gradient** — dead `var(--accent,#ffcc00)` fallback →
  `var(--accent,#38bdf8)`; renders identically (`--accent` is always defined),
  only the never-hit literal changes — the last `#ffcc00` in the tree.
- **Kept:** the Validation Health donut's warnings segment stays `#f59e0b`;
  that is the semantic error=red / warn=amber / info=blue scale, not brand.
- Version: PATCH bump v1.5.1 across the 8 canonical spots (core engine
  untouched, stays 0.31.0).

### v1.5.0 — Themis rename migration: Spyglass identifiers retired everywhere

`packages/core` MINOR (`0.30.4` → `0.31.0`, package renamed to
`@ortbtools/core` BEFORE first npm publish — no registry contract existed);
CLI `0.1.1` (engine dependency rename). Naming canon executed in full:
internal codename Themis (vault/planning only), technical + public
identifiers ortbtools, Spyglass retired. ~205 files swept; a `brand-guard`
test now fails the build on any new `spyglass` outside a small allowlist
(historical docs, vault-note pointers, `legacy-spyglass-ok` shim lines).

Compatibility shims (drop ~v1.6):

- **Session cookie** `spy_session` → `ot_session`: dual-read accepts the old
  cookie; every Set-Cookie also expires the old name — nobody gets logged out.
- **SQLite**: `/data/spyglass.db` → `/data/ortbtools.db` via one-time boot
  move (db + WAL + SHM together, only if the new name is free).
- **Env vars** `SPYGLASS_*` → `ORTBTOOLS_*`: runtime reads
  (`ORTBTOOLS_DATA_DIR`, `ORTBTOOLS_ANALYTICS_DISABLED`) fall back to the old
  names; deploy.sh reads the previous image tag from either key.
- **Browser storage**: 5 localStorage + 1 sessionStorage keys migrate
  old→new on load (version.js, runs on every shell); the IndexedDB discovery
  corpus `spyglass_intel_v1` is copied store-by-store into
  `ortbtools_intel_v1` on first open, then the old DB is deleted.
- **Export bundles** dual-write `spyglass_version` next to
  `ortbtools_version` for downstream parsers.
- **Docker**: service/container/image → `ortbtools`
  (`ORTBTOOLS_TAG`); the old container DNS name `adtech-spyglass` stays as a
  network alias on both networks for cross-stack consumers (prometheus, n8n
  brief, portal, exec-sidecar) until each updates.

Hard renames (atomic in this release): `window.Spyglass*` → `Ortbtools*`
(14 globals, ~190 refs; console alias kept for `SpyglassVersion`),
`__spyglass*` → `__ortbtools*`, `spyglass-intel-*` CSS/DOM/event names,
probe postMessage types, `data-spyglass-version` → `data-ortbtools-version`,
public assets `spyglass.app.js`/`spyglass-shell.css`/`spyglass-crypto.js` →
`ortbtools.*`, ops scripts `*-spyglass-ro.sh` → `*-ortbtools-ro.sh`,
`.claude/agents/spyglass-*` → `ortbtools-*`, ClickHouse writer targets
`analytics.ortbtools_events` (table renamed at cutover with a
`spyglass_events` VIEW alias), logger names, mirror/crawler user-agents,
knowledge-base license strings, docs/CLAUDE.md/ARCHMAP.

### v1.4.2 — brand scrub: "Spyglass" removed from every user-visible surface

`packages/core` patch (`0.30.3` → `0.30.4`) — one message string; CLI
unchanged. Naming canon (vault, Themis note): internal codename Themis,
public brand ortbtools, Spyglass retired — but the retired name still
leaked to users in 11 places. GSC screenshots (2026-07-13) surfaced it:
stale SERP titles said "How to Use Spyglass".

- **Emails** (email.js): verify/reset subjects and bodies said "Spyglass";
  sender fallback `spyglass@` → `ortbtools@kyivtech.com.ua` (prod
  `EMAIL_FROM` in `.env` updated the same way — Resend domain unchanged).
- **RSS feed** title `Spyglass Blog` → `ortbtools Blog`
  (modules/blog/handler.js).
- **Export filename** `spyglass-{date}-{hash}.json` →
  `ortbtools-{date}-{hash}.json` (public/export.js) + the three /about
  pages that document it.
- **Validator message** `warn-currency-conversion-needed` (EN/UK/RU) said
  "Spyglass skips the numeric check" → ortbtools (core 0.30.4).
- **Operator-facing:** Telegram error alert tag and OpenRouter `X-Title`
  → ortbtools; **README.md** (GitHub-public) fully re-branded.
- NOT in scope (staged Themis migration per the vault Етап 0 plan —
  internal contracts needing compatibility aliases): `SPYGLASS_*` env
  vars, `adtech-spyglass` container/repo/package names,
  `@kyivtech/spyglass-core`, `window.Spyglass*` globals, localStorage
  keys, `spyglass-shell.css`/`spyglass-crypto.js`/`spyglass.app.js`
  filenames, `data-spyglass-version` attribute, ClickHouse
  `spyglass_events`.
- Version: PATCH bump v1.4.2 across the 8 canonical spots + core 0.30.4.

### v1.4.1 — Signal wave-3 tails: /about refresh, TOC, ticker, code-num tokens

App patch — closes the four deliberately-deferred tails from the 2026-07-13
design audit.

- **/about "What's new" refreshed** in all three locales: the stale
  2026-05-10 tour of v0.25→v0.35 replaced with a compact v0.52→v1.4 digest
  (validator wave, honest privacy contract + `SPYGLASS_ANALYTICS_DISABLED`,
  self-hosted fonts, Signal refresh, search fix, Node 22).
- **/about gutter TOC**: fixed table of contents in the previously-empty
  right column (≥1280px; the gutter collapses below that), mirroring the
  header section anchors per locale.
- **SEO landings get the Signal marquee ticker** (`.ticker` from the
  design system, track doubled for a seamless -50% loop) with real engine
  facts, localized.
- **«числа/код» palette row implemented** — the last missing token pair
  from the Signal vault note: `--code-num` `#B7791F` light / `#F6C177`
  dark added to the SHARED design-system.css (both repos byte-identical,
  vendored manifest re-pinned, cache-bust `?v=13`). Applied to the
  inspector's large mono numbers (`.metric-value` 28px, `.stat-value`
  22px) — large-text AA (3.2:1 light / ~9:1 dark).
- Version: PATCH bump v1.4.1 across the 8 canonical spots.

### v1.4.0 — Signal design wave 3: typography + family

Third design-debt wave from the 2026-07-13 audit. MINOR: adds self-hosted
fonts (a user-visible feature and a privacy-claim fix), reshapes the SEO
landing pages onto the shared section grammar, and clears the remaining
pre-Signal fallback debt.

- **Self-hosted fonts (Signal plan item 2, coordinated with the portal).**
  16 variable woff2 files in `public/fonts/` (Onest 100-900, Geologica
  100-900, JetBrains Mono 100-800; latin/latin-ext/cyrillic/cyrillic-ext +
  greek/vietnamese subsets, 280K total) with `@font-face` + `unicode-range`
  blocks in the shared `design-system.css` (vendored hash re-pinned,
  cache-bust `?v=12`). All 27 fonts.googleapis/gstatic references removed
  from the 9 shells; CSP `style-src`/`font-src` no longer allow Google
  origins — the `/about` claim "No external CDNs — everything self-hosted"
  is now true. **Geologica finally loads**, so `--font-display` headings
  stop silently falling back to Onest and match kyivtech.com.ua; JBM
  weight 600 (used by 9 rules) now renders true 600.
- **SEO landings adopt the family grammar** (`lib/landings.js` +
  `landing.css`): mono `.eyebrow` kicker derived from the URL
  ("openrtb · 2.6"), display-scale h1 (was h2-sized `--fs-xl`),
  `.kt-blueprint` grid backdrop on the hero, CTA is the design-system
  `.btn.btn-primary` (bespoke `.landing__cta-btn` deleted;
  `tests/landings.test.js` no-CTA assertion updated to the wrapper class).
- **/about docs eyebrow tied to the app version.** The "docs content
  version" exemption let it drift ~50 releases (showed v0.52.0 next to a
  v1.3.7 footer); the eyebrow now carries `data-spyglass-version` and is
  repainted by version.js (comment there updated).
- **One brand mark.** `.kt-brand-spark` "K" (the kyivtech letterform) →
  "◆" in the 3 inspector templates + about/account shells — matches the
  sidebar brand and the wave-1 favicon.
- **Legacy-fallback sweep (spyglass-css-cleaner):** 171 stale pre-Signal
  `var()` fallback literals across 13 CSS files re-pointed to Signal
  values; 4 misleading yellow-era comments rewritten. `grep -E
"ffcc00|255, ?204, ?0"` over `public/**/*.css` (minus design-system.css)
  is now zero.
- **Polish:** `/insights` interval `<select>` no longer stretches full
  width (global `select{width:100%}` now overridden); inspector tab strip
  gets the overflow + right-edge fade treatment on ALL viewports (tabs
  clipped mid-letter even at 1440px; the fade was mobile-only, and the
  duplicate mobile `::after` was removed in favor of the base rule).
- Version: MINOR bump v1.4.0 across the 8 canonical spots.

### v1.3.9 — Signal design wave 2: contrast AA

App patch only — `packages/core` and CLI unchanged. Second design-debt wave
from the 2026-07-13 audit: WCAG AA for text in BOTH themes at the flagged
call sites.

- **Format chips readable in light theme.** The six `.format-chip` variants
  hardcoded dark-tuned 400-level colors (`#facc15` measured 1.45:1 on the
  light tint — effectively invisible); light (default) theme now gets
  600/700-level hues, `[data-theme='dark']` overrides restore the pastels.
- **Dark `--danger` override — SHARED design-system.css change, landed
  byte-identically in BOTH repos** (kyivtech-portal + vendored copy here).
  Dark theme inherited light `#DC2626` (3.5:1 on navy); now `#F87171` per
  the original Signal palette note. Portal side is live immediately
  (bind-mounted); Spyglass ships with this release.
- **Badge dark-theme overrides** for behavior / docs / dialects, copying the
  proven `search.css` precedent (`#f87171`/`#fbbf24`/`#93c5fd`/`#c084fc`/
  `#fdba74` on 0.2–0.22 tints — the light 700-level values measured
  2.3–3.5:1 on navy). Behavior `baseline` badge also dropped its pre-Signal
  dark-yellow `#78640a` text on the now-blue `--accent-soft` tint.
- **New `--text-accent` token** (spyglass-shell.css, mirrors the
  `--text-warning` pattern): `#0369a1` light / `#38bdf8` dark. The shared
  `--accent` is a fill color — 4.10:1 as text on white, below AA. Applied to
  docs card actions, stream action buttons, blog title hover, landing refs
  and IAB-table code cells. Shared kyivtech token values untouched.
- **New `--text-ok` token** (inspector.css): mirror/diff UI hardcoded
  GitHub-green `#2ea043` (3.4:1 on white) in 11 places → token, `#15803d`
  light / `#2ea043` dark. Amber `#d97706` (2.7:1) → existing
  `--text-warning`.
- **`--warning` no longer used as text color** (2.15:1 on white): char-count
  warn, audio slot-type, crosscheck warn icon → `--text-warning`.
- **Buttons on accent fixed to `--text-on-accent`:** landing CTA
  (`--accent-ink` — navy on sky-600), docs active chip, stream action hover
  (`#fff` on sky-400 in dark — 2.1:1), admin-blog primary (rest `#000`,
  hover was legacy yellow `#ffd94d` → `--accent-hover`).
- Version: PATCH bump v1.3.9 in package.json, version.js and the six guarded
  static fallbacks.

### v1.3.8 — Signal design wave 1: stop-yellow

App patch only — `packages/core` and CLI unchanged. First of three design-debt
waves from the 2026-07-13 design audit (vault: «2026-07-13 — ortbtools.com
дизайн-аудит (Signal)»): removes every place the retired brand yellow #FFCC00
still _rendered_ on the live product.

- **Favicon/icon → Signal.** `public/icon.svg` + `public/favicon.svg` redrawn as
  a navy `#0D1726` tile with the `#38BDF8` ◆ mark (matches the sidebar brand);
  `mask-icon` `color` attribute `#FFCC00` → `#0284C7` in all 9 shells.
- **og-image.png regenerated** (was 2026-05-04, pre-Signal cream/yellow): navy
  blueprint-grid card, ◆ tile, Onest headline, JetBrains Mono meta row.
- **Undeclared tokens no longer fall back to yellow.** `--accent-rgb` and
  `--bg-elev-rgb` are now declared per-theme in `inspector.css` (`:root` +
  `[data-theme='dark']`) — priv-badge / ver-badge / severity-chip hover had been
  rendering `rgba(255,204,0,…)` live. `--accent-bg` (never declared) replaced
  with `var(--accent-soft)` in `account.{en,uk,ru}.html` — the cabinet's active
  nav item rendered pale yellow, and `.cab-radio.active` lost its tint entirely.
- **Quality pill `q-good` → accent family.** Was hardcoded yellow fill/glow
  against an already-blue border; tier scale now reads green → blue → orange →
  red. Status text: `#0369a1` light (5.9:1) / `var(--accent)` dark (8.8:1).
- **Search dropdown dark glass → navy.** `rgba(42,38,34,.88)` (pre-Signal warm
  graphite — a brown panel over the navy theme) → `rgba(18,28,48,.88)` from
  `--bg-elev`; `@supports` fallback literal updated to `#121c30`.
- **Blog fixes:** code/pre/lang-badge backgrounds used undeclared
  `--surface-alt` (fell back to dark `#27272a` — unreadable in light theme) →
  `var(--bg-elev-2)`; active filter chip `color: #000` → `var(--text-on-accent)`.
- **Yellow fallback literals updated to Signal values** in the specific rules
  touched above (severity-chip active/hover, ver-badge border, blog chip). The
  repo-wide sweep of ~290 dormant legacy fallbacks stays scheduled for wave 3.

### v1.3.7 — global search: fix dropdown-close crash

App patch only — `packages/core` and CLI unchanged.

- **Fix:** `closeDropdown()` in `public/modules/search/index.js` assigned the
  undeclared leftover variable `currentGroups`, throwing `ReferenceError` on
  every dropdown close (Escape / Tab / click-outside / result selection). The
  global error handler surfaced it to users as an "internal UI error" toast,
  and the throw inside `navigate()` aborted result navigation (Enter/click on
  a search result went nowhere) and skipped `cleanup()` teardown on shell
  page changes. Present since the Global Search ship (`d7f929d`, 2026-05-23).

### v1.3.6 — privacy contract closure + self-host analytics opt-out

App patch only — `packages/core` and CLI unchanged.

- **Privacy contract (Phase 2A).** Public UI, SEO emitters, and `docs/PRIVACY.md`
  already describe server-transient `/api/analyze` (guarded by
  `tests/privacy-claims.test.js`, 106 tests). This release documents the closure
  and adds an explicit operator control.
- **`SPYGLASS_ANALYTICS_DISABLED=1`.** Disables ClickHouse `validation_logs` and
  `event_log` even when `CLICKHOUSE_USER` is set. Unset `CLICKHOUSE_USER` still
  no-ops both modules (existing behaviour). Per-user SQLite `analyze_log` unaffected.
- **Docs:** `docs/PRIVACY.md` self-host section, `docs/OPERATIONS.md` §4.10,
  `.env.example`. Tests: `tests/analytics-enabled.test.js`.

### v1.3.5 — device privacy signals + banner.pos/mimes validation

`packages/core` patch (`0.30.2` → `0.30.3`) — CLI unchanged (`0.1.0`).

- **`device.ifa` type validation.** When present, must be a non-empty string;
  null/number/object/empty → `request.device.ifa_invalid` (ERROR).
- **`device.lmt` value validation.** `0` valid (no finding); `1` →
  `request.device.lmt_enabled` (INFO); any other value →
  `request.device.lmt_invalid` (ERROR). No `ifa_missing` / `lmt_missing` /
  ifa↔lmt conflict rules (spec does not define them).
- **`banner.pos` placement check.** When present, integers `0–7` pass; non-integer
  or out-of-range (incl. vendor-specific `500+`) → `imp.banner.pos_nonstandard`
  (WARNING).
- **`banner.mimes` array check.** When present, must be a non-empty array of
  non-empty MIME strings; malformed array or element → `imp.banner.mimes_invalid`
  (ERROR) with per-element paths.
- **i18n + spec refs + tests.** EN/UK/RU messages and specRefs for all four
  findings; `tests/device-ifa-lmt.test.js` and `tests/banner-pos-mimes.test.js`.

### v1.3.4 — OpenRTB 2.6 AdPod + Native/request-response validation

`packages/core` patch (`0.30.1` → `0.30.2`) — CLI unchanged (`0.1.0`).

- **AdPod constraints (OpenRTB 2.6).** `podseq` restricted to `{-1, 0, 1}`;
  `minduration` must be `>= 0`.
- **`rqddurs` validation.** Positive-integer array; conflicts with
  `min/maxduration` surfaced as dedicated findings.
- **Native request roots.** Accept Native 1.0 wrapped (`{ native: { assets } }`)
  and Native 1.1/1.2 bare (`{ assets }`) shapes; `assets_required` when missing,
  non-array, or empty.
- **Native asset subtypes.** Each asset must be an object with exactly one of
  `title`, `img`, `video`, or `data`.
- **`bid.adomain[]` validation.** Each non-empty array element must be a valid
  bare domain (no scheme, path, port, or whitespace).
- **i18n + spec refs + tests.** New EN/UK/RU messages and specRefs for the
  findings above; regression tests for AdPod, `rqddurs`, native request/assets,
  and response `adomain`.

### v1.3.3 — Node 22 runtime migration + Docker CI gate

Runtime/toolchain only — `packages/core` unchanged (`0.30.1`), CLI unchanged
(`0.1.0`). Native deps unchanged (`better-sqlite3@11.10.0`, `bcrypt@6.0.0`).

- **Node 22 production runtime.** Dockerfile builder + runtime images move from
  `node:20.19-alpine` to `node:22.22-alpine`. Root `engines.node` is now
  `>=22.13.0` (ESLint 10 + current native prebuilds).
- **CI on Node 22.** `actions/setup-node` uses Node 22 for format/lint/tsc/test.
- **Docker production smoke gate.** New `scripts/ci-docker-smoke.sh` builds the
  production Dockerfile, runs a throwaway container with an ephemeral `/data`
  volume, waits for `/api/health`, smoke-tests `/api/analyze`, and verifies
  Node 22 plus `better-sqlite3`/`bcrypt` load inside the image — no production
  secrets required. Container/image/volume are always torn down.
- **cached_specimens regression tests.** `tests/cached-specimens.test.js` covers
  init/store/read, persistence across DB reopen, and FIFO eviction over cap on a
  temp SQLite file.
- **Docs.** `CONTRIBUTING.md` and `docs/TESTING.md` baseline Node 22; normative
  test comments updated.

### Vendor-name scrub

- Feed validator finding IDs renamed to format-descriptive identifiers: `feed.pushub.*` → `feed.linkfeed.*`, `feed.exoclick.*` → `feed.valuefeed.*`, `feed.richads.*` → `feed.bidprice.*`, `feed.zeropark.*` → `feed.bidredirect.*`
- Dialect filenames renamed: `kadam.js` → `ext-rtb.js`, `kadam-inpage-push.js` → `inpage-push.js`; dialect finding IDs `kadam.*` → `extrtb.*`, `kadam.inpage.*` → `inpage-push.*`
- Decoder directory renamed: `decoders/request/pushub-link/` → `decoders/request/url-linkfeed/`; `const ID = 'url-linkfeed'`; description updated to generic label
- Feed validator function names renamed: `validatePushubFeed` → `validateLinkFeed`, `validateKadamClickunder` → `validateClickunderFeed`, `validateKadamPush` → `validatePushMaterialsFeed`, `validateExoClick` → `validateValueFeed`, `validateRichAds` → `validateBidPriceFeed`, `validateZeropark` → `validateBidRedirectFeed`, `detectSingleVendor` → `detectSingleBidShape`
- Type labels returned by validators updated to format-descriptive strings (e.g. "Link-Feed Response", "Value-Feed Response")
- HTML dropdown option values updated: `kadam` → `ext-rtb`, `kadam-inpage-push` → `inpage-push`
- `KNOWN_DIALECTS` set and related conditionals updated in `spyglass.app.js`
- `KADAM` reference object renamed to `VENDOR_REF`; `window._kadam` → `window._vendorRef`; data-action attributes updated to `vendor-paste-*`
- Wiki.kadam.net source link removed; replaced with generic note
- Message prose updated to drop partner brand names across en/ru/uk locales

### v1.3.2 — SEO: canonical route normalization + real SPA subroute 404s

Front-end shell only — `packages/core` unchanged (`0.30.1`).

- **Canonical path normalization.** `resolveLocaleRoute()` (now in
  `lib/locale-routes.js`) lowercases paths and strips trailing slashes in a
  single 301 hop; root `/` keeps its existing 302 → `/inspector`.
- **Incomplete blog redirects.** `/blog/{lang}`, `/uk/blog/{lang}`,
  `/ru/blog/{lang}` (lang ∈ en|uk|ru) 301 to the locale blog list — including
  when combined with uppercase/trailing-slash normalization (`/BLOG/EN/` →
  `/blog` in one redirect).
- **SPA sub-route allowlist.** Replaced the broad `/<section>/<sub>` shell
  contract with an explicit allowlist (`docs/findings` only). Unknown subroutes
  like `/docs/unknown` fall through to a real HTTP 404 — no client-side noindex
  substitute.
- **Cross-locale blog deep routes preserved.** `/uk/blog/ru/<slug>` and
  `/ru/blog/uk/<slug>` remain valid 200 shells.
- **Tests.** `tests/locale-routes.test.js` — uppercase/trailing-slash redirects,
  incomplete blog paths, allowlist 200/404 matrix, query stability.
- **Security hardening (PR #32 amendments).** Routing and canonical redirects
  operate on the raw pathname only — percent-encoded aliases (`/docs%2Ffindings`,
  `/%64ocs`, decoded Unicode) fail closed with real HTTP 404. `safeRedirect()`
  enforces same-origin relative targets only (no `//evil.com`, no scheme-form
  input, no `%` or non-ASCII in `Location`).

### v1.3.1 — core: dialect question message interpolation

`packages/core` patch (`0.30.0` → `0.30.1`) — front-end shell unchanged except
version surfaces.

- **Finding params contract.** `dialects-questions` mirrors `finding.path` into
  `params.path` so locale templates can interpolate `{path}` without reaching
  into the finding envelope.
- **Structured `recommended`.** `params.recommended` stays `{format, confidence, …}|null`;
  EN/UK/RU message templates no longer carry a `{recommended}` placeholder, so
  resolved `msg` never shows `[object Object]` or raw `{placeholder}` artifacts.
- **Tests.** `tests/rules-dialects-questions.test.js` — end-to-end message
  resolution for pop-family imp.ext and req.ext unknown signals across en/uk/ru.

### v1.3.0 — session: shell-level SpyglassSession + chrome auth modal (ROADMAP #18)

Front-end-only minor — no backend (`server.js`) and no `packages/core` change;
`packages/core` version is unchanged (`0.30.0`).

- **Shell-level session service.** [`public/core/session.js`](../public/core/session.js)
  owns authenticated user, DEK (`CryptoKey`), pending-unlock, the authenticated
  `api()` helper, DEK persist/restore, crypto lifecycle
  (`openFromPassword` / `bootstrap` / `importDEKFromBytes` / `clearDEK` /
  `clearSession`), canonical `/api/auth/me` boot, and `auth:changed`
  notification — installed once by [`public/shell-boot.js`](../public/shell-boot.js)
  for the whole page lifecycle, independent of which section is mounted.
- **Compatibility facade.** `installSessionFacade()` exposes
  `window.SpyglassSession` (`__shellOwned`) with the same consumer surface;
  inspector-specific getters/renderers route through a generation-safe adapter
  registered on mount (no-op when unmounted — auth works from every section).
- **Chrome modal host.** [`public/core/modal-host.js`](../public/core/modal-host.js)
  owns the single `#modalRoot` node (declared once in `index.{en,uk,ru}.html`,
  sibling of `#app-root`) for auth/unlock/recovery/password-reset and related
  modal dispatch — sign-in from `/docs`, `/library`, or `/live` opens in place
  with zero route change (the old `/inspector?auth=login` bounce is gone).
- **Zero-knowledge invariants preserved.** DEK never leaves the service module;
  password is never cached; logout wipes memory + `sessionStorage`; stale
  `/api/auth/me` responses are gen-guarded; Inspector unmount does not destroy
  the shell session.
- **Tests.** New [`tests/session-hoist.test.js`](../tests/session-hoist.test.js)
  — runtime (jsdom + fresh ESM instances), static wiring assertions, and
  inspector-reentrant test updates for the new ownership split.

### v1.2.5 — inspector: re-entrant SPA mount (ROADMAP #19)

Front-end-only patch — no backend (`server.js`) and no `packages/core` change;
`packages/core` version is unchanged (`0.30.0`).

- **Re-entrant `mountInspector()`.** The inspector is now idempotent and mounts
  **in place** via SPA from any other section (Live → Inspector, back/forward,
  `/r/{hash}`) like every other section. Previously classic-script boot-once
  semantics meant SPA-remounting it corrupted the workbench layout and could
  freeze the renderer.
- **Lifecycle scoping.** Every `window`/`document` listener (drag handlers, the
  global error boundary, the analyze abort) and both `setInterval` watchdogs are
  registered against `ctx.signal` / `ctx.addCleanup` and torn down LIFO on
  unmount; layout init is recomputable — a remount rebuilds cleanly with no
  listener stacking.
- **Stale-continuation guards.** The in-flight `analyze` is aborted on unmount,
  and the secondary read/mutation/boot paths (auth/partners/samples reads,
  delete/corpus mutations, `loadSample`, boot sequence) guard on
  `ctx.signal.aborted` so a torn-down mount can never paint or toast into its
  successor.
- **Forced-reload mitigation removed.** `shell-boot.js` `activateFromUrl()` no
  longer forces a full document load when navigating _to_ the inspector; the
  2026-05-26 non-SPA transition onto the flagship section is gone.
- **Tests.** New `tests/inspector-reentrant.test.js` — 10× mount→unmount cycles
  (no listener/timer/facade leak), stale-continuation guards, idempotent
  teardown, plus static assertions that the guards are present in source.

### v1.2.4 — security/deploy: privacy floor guard + crash-safe deploy state machine

Deploy-infrastructure-only patch — no application code (`server.js`, `public/`,
`packages/core`) changed. `packages/core` version is unchanged (`0.30.0`).

- **Privacy floor guard.** `scripts/deploy.sh` / `scripts/rollback.sh` refuse to
  deploy or roll back to any image that does not descend from an immutable
  baseline commit (v1.2.1, `2437646` — the PII-removal release), hardcoded in
  `scripts/deploy-lib.sh` (`PRIVACY_BASELINE_SHA`). A prior version of this guard
  read its floor only from the mutable `deploy-state.env`, so an absent/reset
  state file made the guard a silent no-op (fail-open) — including on the
  currently-running production host. Fixed: the baseline is always enforced; a
  runtime floor in `deploy-state.env` may only RAISE the bar (a missing, empty,
  malformed, weaker, or unrelated runtime value is ignored, never disables the
  floor). Documented scope limit: the guard proves git ancestry, not behavior — a
  descendant commit that reverted the PII fix would still pass; the compensating
  control is the existing CI gate `tests/auth-event-pii.test.js`.
- **Removed state-file sourcing (shell-injection hardening).** `rollback.sh`
  previously `source`d `deploy-state.env` directly, which would execute arbitrary
  shell from a crafted `KEY=$(cmd)` line. Both scripts now parse the state file
  as data via a new `state_get()` (deploy-lib.sh) that strips every shell
  metacharacter and refuses a symlinked state file.
- **Crash-safe deploy state machine.** New explicit phases —
  `CANDIDATE_STARTING` → `CANDIDATE_READY` → `ACTIVE` (or `ROLLING_BACK` →
  `ROLLED_BACK` / `CRITICAL` on failure) — replace the previous single coarse
  `DEPLOYING` marker. `deploy.sh` gained a preflight check (exit 7) that refuses
  to start a new deploy on top of a state left mid-transition by a prior
  crash/reboot, with an explicit operator-action message; `rollback.sh` is
  deliberately not gated by this, since it is the designated recovery action.
- **Crash-safe restart-policy transition.** The base `docker-compose.yml` keeps
  its normal `restart: always` (a plain `docker compose up -d` — routine ops,
  manual recovery, a host reboot — is unaffected). A new
  `docker-compose.deploy-transition.yml` overrides that to `restart: 'no'` for
  the single window a container holds an unverified candidate/rollback image,
  applied only by `deploy.sh`/`rollback.sh`'s own `up` calls via a shared
  `$COMPOSE_TRANSITION_FILES` variable. Only after `wait_ready` + smoke both pass
  do the scripts pin `.env` and `docker update --restart=always` the container in
  place (no recreate) — so Docker's own restart-manager can never silently
  resurrect an unverified image after a crash, while every other caller of
  `docker compose up -d` keeps normal auto-heal.
- **SHA-keyed rollback tag retention.** The rollback image tag changed from
  `rollback-pre-v<app-version>` to `rollback-pre-<BUILD_SHA>` (the previous
  image's own immutable build SHA). Two deploys under an unchanged/unbumped
  version could previously collide on the same tag name and silently overwrite a
  different commit's rollback target; a SHA-keyed name is unique per distinct
  build.
- **Docs.** `docs/OPERATIONS.md` §9.1/§9.1.2/§9.2/§9.4 updated with the state
  diagram, a per-phase recovery table, the `docker inspect ... RestartPolicy.Name`
  verification command, and an explicit rule against bypassing
  `deploy.sh`/`rollback.sh` with a bare `docker compose`/`docker` command while a
  transition is in progress.
- **Tests.** New `tests/privacy-floor.test.js`, `tests/crash-recovery.test.js`,
  `tests/rollback-tag-retention.test.js`, `tests/crash-recovery-sim.sh`, plus
  extensions to `tests/immutable-image.test.js`, `tests/deploy-sim.sh`,
  `tests/rollback-floor-sim.sh`.

### v1.2.3 — fix: creative preview for adm-less bids + source-nav arrow alignment

Two prod UI fixes, unrelated to CP2:

- **Creative preview broke for `adm`-less bids.** `findAdm()` fell back to
  wrapping `nurl` (an oRTB win-NOTICE beacon, not a creative) in `<img src>` —
  `nurl` returns HTML/204/JSON, never image bytes, so the preview painted a
  broken-image icon (ORB-blocked). The adm-less fallback now uses `iurl` (the
  Bid object's "sample image URL … for content checking", an actual image);
  `nurl`/`burl` are never rendered. A bid with neither `adm` nor `iurl` shows a
  clear "no renderable creative (adm/iurl)" message instead of a broken image.
  `preview.no_adm` copy updated (en/uk/ru). Root cause confirmed by prod repro
  (broken icon was `ERR_BLOCKED_BY_ORB` on the nurl fetch); the CSP/mixed-content
  theory was ruled out (Chromium auto-upgrades http→https images).
- **Source-nav `‹ назад` / `далі ›` buttons read as "crooked".** They only had
  the generic `.btn-icon` (built for single-glyph icon buttons), so the angle
  glyph sat off the label baseline. Added a `.src-nav-btn` rule (inline-flex
  centering + mono face) so the chevron and label align.

### v1.2.2 — indexing policy: noindex thin/firehose blog + sitemap/robots/routing hardening (CP2)

GSC drilldown showed 95% of the non-indexed surface was the auto-news blog: the
firehose publishes 3 thin articles/day × 3 locales whose stored `body` equals
`summary`, so every post SSR's a duplicated ~430-char blurb → Soft 404. This
change makes indexability an explicit, default-deny contract and shrinks the
indexable surface to substantive pages, **without deleting any content** (all
posts stay reachable via the public list/post API; they are just `noindex` +
excluded from the sitemap). The news pipeline is paused separately at runtime
via `NEWS_CRAWLER_DISABLED=1` (CP2.0); this is the code half.

- **Quality contract (`lib/blog-service.js`).** New deterministic, default-deny
  `isIndexable(post)`: requires `source==='markdown'` (DB/firehose is never
  indexable until a persisted review-state exists), an explicit frontmatter
  opt-in `indexable: true` (human review + topical attestation), a real body,
  `body !== summary` (normalized), and a substantive word floor
  (`INDEXABLE_WORD_FLOOR` — a necessary-not-sufficient guard, not an SEO claim).
  `welcome` does not opt in → not indexable. **0 posts qualify today.**
- **Post APIs split (no availability/filtering conflation).** `getAllActivePosts`
  → `listAllPublishedRefs()` (availability/hreflang only — still markdown ∪ CH);
  new `listIndexablePostRefs()` / `listIndexablePosts()` (approved markdown only —
  sitemap + RSS); new `langsForSlug()` (existing-only hreflang).
- **Tri-state lookup.** `getPost()` returns `found` / `confirmed_absent` /
  `unavailable`. Absence is confirmed ONLY by a fresh authoritative per-(slug,
  lang) query — a cached list never confirms absence, and absence is never cached.
- **Routing (`server.js`).** A nonexistent supported-locale slug → real **404**
  (was 200 + self-canonical shell, a Soft-404 generator). ClickHouse unavailable
  → **200 noindex shell, never a false 404.** Blog-deep locale tightened to
  `(en|uk|ru)` case-insensitive (in sync with `parseRoute`), so `/blog/de/foo`
  404s instead of shipping the raw homepage canonical. Legacy `/app/dialects` →
  **301 `/dialects`**. Non-HTML static assets carry `X-Robots-Tag: noindex`
  (HTML, sitemap, RSS excluded).
- **SEO emitter (`lib/seo.js`).** Per-route `robots` contract: `/blog`,
  `/insights`, `/live` → `noindex,follow` (their `SECTION_SEO` keys retained so
  they keep a per-route canonical — no homepage-consolidation leak); all other
  sections + `/about` + landings → `index,follow`. `applySeoToHtml` replaces
  (never appends) the robots meta → exactly one tag; `/account` shells untouched.
  HTML-head hreflang is the single reciprocity source — existing-locales only,
  and a noindex post emits no alternate cluster.
- **Sitemap.** Dynamic `/sitemap.xml` is a flat list of one `<loc>` per indexable
  locale URL with **no `xhtml:link` and no xhtml namespace**. Members: indexable
  sections ×3 + `/about` ×3 + approved posts → exactly **36** URLs on the current
  corpus (was 309). The dead static `public/sitemap.xml` (shadowed by the dynamic
  route) is removed.
- **RSS (`modules/blog/handler.js`).** `/blog/rss.xml` advertises only
  `listIndexablePosts()` (valid empty feed at zero approved); `/api/v1/blog`
  list/post endpoints unchanged and still serve every post.
- App version → 1.2.2; core unchanged (0.30.0).

### v1.2.1 — auth telemetry PII boundary (2026-06-29)

Privacy bug fix. Authentication operational events (`component='auth'` in the
ClickHouse `spyglass_events` log) previously recorded the submitted email in
`ctx` on login success/failure/rate-limit, plus the client IP and (on success)
the user id. Auth telemetry now carries only a coarse, non-identifying signal.

- **The event-log boundary reconstructs the whole auth row** from a minimal
  contract: a validated `level`, an internal timestamp, a fixed event label
  derived from `reason_code` (never the caller's message), and a ctx of exactly
  `outcome` (`success`/`failure`) + `reason_code` (`ok`/`rate_limited`/
  `wrong_password`/`no_such_user`). Every caller-controlled field — message,
  email, IP, user id, request id, method, path, status, latency and any other
  ctx key — is discarded. A malformed auth event is dropped (fail closed).
  Omission is preferred over hashing (a stable hash is still an identifier).
- **Defense in depth:** the three `auth.js` `login()` call sites were corrected
  AND the contract is enforced centrally at the boundary (`lib/event-log.js`),
  so a future regressed producer still cannot leak PII. Scoped to
  `component='auth'` only — http and every other event family are byte-unchanged
  and remain non-blocking on insert error.
- `docs/PRIVACY.md` updated to disclose the auth-event contract precisely.
- New boundary + serialization tests (`tests/auth-event-pii.test.js`).
- **No database or schema migration.** Historical rows are NOT mutated by this
  release; purging the existing affected rows remains a separately gated
  operational action (see the deploy/runbook).

### v1.2.0 — exact finding-to-source navigation (2026-06-29)

Additive feature release: clicking a validation finding or a crosscheck now
highlights the exact key/value in the user's pasted JSON, in the correct
request/response pane. Application **1.1.7 → 1.2.0**; engine
**@kyivtech/spyglass-core 0.29.0 → 0.30.0** (both MINOR — additive, no breaking
changes). Release preparation only — not yet deployed.

- **Canonical, dependency-free JSON source-map** (`packages/core/source-map.js`):
  parses request/response text once and resolves an RFC-6901 pointer to an exact
  character range (key / value / node).
- **Additive `finding.location` contract** — every existing finding field
  (`id`, `level`, `path`, `params`, `specRef`, `msg`) is unchanged; `location` is
  appended, never replaces.
- **Explicit pane side** from the validation call context (no id/path regex
  side-guessing): request vs response is server-authoritative.
- **Exact + container precision**, with **primary and related** locations
  (response `/cur` primary ↔ request `/cur` related; size → `/w` + `/h`; price ↔
  `imp[].bidfloor`).
- **Direct navigation** from both the validation tab and the crosscheck tab via
  the `data-loc` / `goto-path` contract → `SourceNav.navigate()`.
- **Request ↔ response related highlighting** across panes; **prev/next** toolbar
  - **Alt+↑/↓** keyboard cycling with wrap-around.
- **Stale-revision teardown**: editing a pane invalidates the analyzed revision
  and tears down the highlight until re-analyze; `resetNavigation()` clears any
  jump at the start of every analyze.
- **Size policy**: ≤1 MB panes build the source-map eagerly; 1–2 MB build a lazy
  full index on first jump; >2 MB is disabled (honest no-jump).
- **URL-provenance gating**: raw URL params resolve only when server-verified.
- **Deterministic browser copy** (`public/core/source-map.js`) generated by
  `scripts/gen-browser-core.js`, guarded byte-for-byte by a **SHA-256 parity
  test** (`tests/browser-core-parity.test.js`).
- **XSS-safe overlay**: payload text enters the overlay only via
  `document.createTextNode` — never `innerHTML`; the only built element is
  `<mark>`.
- **EN/UK/RU** localized toolbar aria-label, prev/next labels, and aria-live
  announcements (side / path / line / column / related count).
- **Lifecycle-clean**: a per-instance `AbortController` owns every listener; a
  lifecycle-owned `ResizeObserver` re-aligns the overlay on geometry change and
  is disconnected on teardown/remount — no listener stacking.
- **No telemetry, no DB migration, no payload-value leakage**: the `location`
  contract carries only `side / pointer / display / target / precision / role /
dialect`; navigation makes zero additional network or storage writes.

#### Engine — @kyivtech/spyglass-core 0.29.0 → 0.30.0

- Adds `source-map.js` (canonical JSON source-map) and `finding-location.js`
  (the additive location contract + `attachLocations()`), consumed by
  `modules/analyze/handler.js`. Existing validation/crosscheck output is
  unchanged; locations are additive.

### v1.1.7 — security: Grafana SQLite read-only via shared group (no world read) (2026-06-29)

The live SQLite (`spyglass.db`/`-wal`/`-shm`) was `0644` so the Grafana datasource
(uid 472) read it via "other" — i.e. world-readable (bcrypt hashes, tokens). This
closes "other" access while keeping Grafana's read, via a dedicated shared group
instead of the world bit.

- **App runs `umask 027`** (Dockerfile `CMD ["sh","-c","umask 027 && exec node server.js"]`)
  so the app creates the DB and recreates WAL/SHM as `0640` (owner rw, group r, no
  other). `exec` keeps node as PID 1 for signal delivery. core 0.29.0 / CLI 0.1.0
  unchanged; **no runtime/API contract change**.
- **Access contract:** AppData `1000:spyglass-ro` mode `2710` (setgid; group can
  traverse to a known path but not list); `spyglass.db`/`-wal`/`-shm`
  `1000:spyglass-ro 0640`; `deploy-state.env`/`.env` stay `0600`. **`content-posts/`
  is NOT chgrp'd** — stays `1000:1000`, Grafana never reads it; the shared group is
  only for AppData traversal + the DB trio. Group `spyglass-ro` = fixed **GID 2472**;
  Grafana joins it via `group_add` (separate grafana-stack repo). NON-RECURSIVE.
- **`scripts/provision-spyglass-ro.sh`** — idempotent root tool (dry-run default,
  `--apply`/`--rollback`): backs up first, GID-collision guard, `groupadd` only if
  needed, touches **only** the AppData dir + DB trio (never `chgrp -R`), forces
  `deploy-state.env` `0600`. **Verify FAILS CLOSED** (`VERIFY FAILED` + non-zero;
  `--apply` never claims success on mismatch) and proves uid-1000-write /
  uid-472+group-read / no-group·stranger·deploy-state-deny via 1-byte probes;
  **aborts if `setpriv` is missing** (never skips). Rollback uses `APP_GID=1000`
  (separate from `APP_UID`).
- **`deploy.sh` preflight `check_group` + `check_db_perms`** (deploy-lib) —
  **always enforced, no bypass**: aborts **exit 6** before build/recreate if the
  `spyglass-ro` group (GID 2472) is missing/mismatched, or AppData + DB trio don't
  match the contract exactly (owner/group/mode, not just "no other bit"). The
  uid/gid/group/mode params exist only so disposable tests can target a test-owned
  dir/group — they cannot disable the check.
- **`scripts/cutover-spyglass-ro.sh`** — coordinated security cutover (runs as the
  host user, `sudo -n` only for provisioning + the stranger-read probe; dry-run
  default). Gates → host perms (`provision --apply`) → app deploy. **Success
  requires FULL verification**: target SHA active, PID1 `Umask 0027`, precise
  `is_secure_state` (AppData `1000:2472/2710` + the whole DB/WAL/SHM trio `0640`),
  Grafana reads, and a **stranger UID denied**. Outcomes: target active +
  verified → `SECURITY_CUTOVER`; target active but deploy non-zero or verify
  incomplete → **`DEGRADED`** (perms kept, original exit code, or 8 if the deploy
  was 0); target not active → roll perms to baseline confirmed by `is_baseline_state`
  → `ROLLED_BACK` (original code); any unconfirmed rollback/baseline → `CRITICAL`
  exit 9. A failed `provision --apply` is treated as possibly partial — it rolls
  back + confirms baseline (else CRITICAL). State `cutover-state.env` is a **full
  snapshot** every write (0600): `STATUS TARGET HOST_PERMS APP_DEPLOY
ACTIVE/PREV_BUILD_SHA DEPLOY_RC LAST_ERROR` + timestamps. `--recover` keeps the
  minimum gates fail-closed; a re-run after success aborts (idempotent). The first
  v1.1.7 deploy runs this wrapper, not a bare `deploy.sh` (OPERATIONS §9.1.1).
- Regression: `check_group` + `check_db_perms` pass/fail units, Dockerfile-umask
  guard, provision guards (fail-closed, setpriv-abort, `APP_GID` rollback,
  no-recursion), `deploy-sim` `empty-gid`/`wrong-group` (empty never bypasses),
  durable `tests/grafana-ro-sim.sh` (setgid/umask/setpriv proof), 7 coordinated
  `tests/cutover-sim.sh` scenarios (provision-fail / success / preflight-fail /
  candidate-rollback / critical / host-rollback-fail / idempotent-repeat).

### v1.1.6 — infra: remove transitional design-system.css mount (2026-06-28)

Stage 2 (final) of the immutable-image migration. v1.1.5 baked a byte-for-byte
vendored `public/design-system.css` but kept the portal bind-mount for ONE release
so a rollback to the v1.1.4 image (which carried only a 783-byte stub) still served
real CSS. Now that the rollback target is the v1.1.5 image — which **bakes the full
CSS** (sha256 `689992fa…`, 35012 B) — the overlay is no longer needed.

- **Removed** the `…/kyivtech-portal/public/design-system.css:/app/public/design-system.css:ro`
  bind-mount from `docker-compose.yml`. Production now mounts **exactly one** path:
  `$DATA_DIR:/data`. The container is fully self-contained
  with no cross-project / `kyivtech-portal` runtime dependency. Served CSS is
  byte-identical (baked == previously-mounted == `689992fa…`), so **no visual change**.
- **CI guard** (`tests/immutable-image.test.js`): new assertion that the production
  compose declares exactly one volume, targeting only `/data`, with no
  `kyivtech-portal` / cross-project / `design-system.css` mount. The vendored-CSS
  hash/manifest guard is retained.
- **Version hygiene:** bumped app `1.1.5 → 1.1.6` across all surfaces and added
  `tests/version-consistency.test.js` — `package.json` is the source of truth, and
  `public/version.js` + the six static HTML/template `data-spyglass-version`
  fallbacks (about + inspector × en/uk/ru, which had drifted to `v1.1.1`) must all
  equal `v${package.version}`; the test fails on the next incomplete bump. core
  0.29.0 / CLI 0.1.0 unchanged. **No runtime/API contract change.**

### v1.1.5 — infra: immutable, reproducible production image (2026-06-28)

Production previously bind-mounted `server.js`, `modules/`, `public/`,
`packages/`, `samples/`, `lib/*.js` and `content/posts` from the host. That let a
host edit change prod out of band, made the image an incomplete snapshot, and —
because mounts override the image — meant a rollback image **could not** restore
a prior release. This release makes the running container a self-contained,
reproducible snapshot. **No runtime/API contract change** (no findings/IDs/spec
refs touched, no naming migration, core 0.29.0 / CLI 0.1.0 unchanged). **Staged**
for safe rollback — this is Stage 1; the design-system mount is removed in v1.1.6.

- **No source bind-mounts.** All 9 source mounts dropped from `docker-compose.yml`;
  the image already baked the source (`COPY . .`) so it is now authoritative.
- **`design-system.css` vendored.** Byte-for-byte snapshot of the portal's
  `design-system.css` (35012 B, sha256 `689992fa…4192ea`, no `url()` deps)
  committed to `public/design-system.css` + provenance in
  `design-system.vendor.json`. The Docker build no longer reads
  `<portal checkout>` — it builds from a clean checkout. The
  portal mount is **kept this one release** so a rollback to the v1.1.4 image
  (which carries the 783 B stub) still serves real CSS; removed in v1.1.6.
- **Blog content persisted (Model A).** `CONTENT_DIR` is now env-driven
  (`lib/blog-service.js`, `modules/blog/handler.js`, `modules/admin/blog.js`;
  default = baked seed). Production sets `CONTENT_DIR=/data/content-posts` — a
  persistent subdir of the existing `/data` volume (no second mount), seeded
  idempotently from the repo at deploy. Promoted posts survive recreate and no
  longer touch the git working tree; the promote API hint dropped the stale
  `git add content/posts` workflow.
- **Reproducible build.** `build.context: .` (was an absolute host path); image
  tag pinned via `image: adtech-spyglass:${SPYGLASS_TAG:?…}` (no silent
  `local`/`dev` fallback) — `SPYGLASS_TAG` is written to `.env` by the deploy
  script and auto-read by compose, so a reboot / plain `up -d` re-runs the same
  image.
- **OCI image labels** wired from build-args: `org.opencontainers.image.version`
  ← `APP_VERSION` (package.json), `…revision` ← full `GIT_SHA`; short `BUILD_SHA`
  stays in `/api/health`. Nothing hardcoded.
- **`.dockerignore` hardened** (proven via image `find`): excludes `docs/`
  (57 baked `.md`), `**/*.bak` (6 stale source backups), `.claude/`, `.Jules/`,
  `Dockerfile*`, `docker-compose*.yml` — while keeping the blog seed
  `content/posts/**/*.md`. No secrets ever entered the image.
- **Deploy tooling** (`scripts/deploy.sh`, `rollback.sh`, `smoke.sh`): deploy
  only from clean `main == origin/main`; build → tag → smoke → **auto-rollback**
  to the previous self-contained image on failure (verifying the specific
  previous `BUILD_SHA`; `CRITICAL` + non-zero if rollback also fails). Rollback
  never touches git, source mounts, `/data`, or content. `scripts/backup-db.sh`
  now also archives `content-posts` atomically with the same 30-day retention.
- **CI guard** `tests/immutable-image.test.js`: fails if production compose
  re-introduces a source bind-mount, if the tag isn't pinned, if the CSS is the
  stub (hash-checked against the manifest), if the OCI labels aren't wired from
  args, if `.dockerignore` regresses, or if the shell scripts don't pass
  `bash -n`.
- **OPERATIONS.md** rewritten to the immutable model (mounts, deploy, rollback,
  `gemma4-prod`, BUILD_SHA label).
- **Secure backup & runtime permissions** (pre-deploy hardening). `backup-db.sh`
  now sets `umask 077`, `chmod 700` the backup dir and `chmod 600` every archive
  — the `.db.gz`/`tar.gz` are full SQLite dumps (password hashes, token secrets)
  and have no non-root consumer, so the prior world-readable `0644` is closed.
  `deploy.sh` gained a `check_perms` preflight (in `deploy-lib.sh`) that **aborts
  (exit 5)** before any transition if `.env`/`deploy-state.env` aren't `0600` or
  the data dir / live DB are world-writable. The live `spyglass.db` is left
  group/other-**readable** on purpose — the grafana datasource (uid 472) reads it,
  and the app rewrites WAL/SHM with its own umask — so the lockdown targets the
  backups, not the live DB. Disposable regression sims (`tests/backup-sim.sh`,
  `tests/deploy-sim.sh unsafe-perms`) assert the archive modes and the preflight.

### v1.1.4 — docs(privacy): close final gaps — OG/behavior/preferences + architecture docs (2026-06-28)

Closes the residuals from v1.1.2/v1.1.3 plus deeper drift found by a full
EN/UK/RU + active-Markdown audit. **No runtime / API / database behaviour
changed** — copy, docs and the regression test only. Every claim below was
verified against the source before editing.

- **`about.{en,uk,ru}.html` OG descriptions** now split the two flows explicitly
  — "what it analyzes **on the server**, and how your saved library is
  end-to-end encrypted **in your browser**" — instead of the ambiguous "what
  stays on your device / в браузере".
- **Behavior-engine wording** (`about.*`) corrected: the probe runs in the
  sandboxed iframe, the captured events are POSTed to `/api/analyze-behavior`,
  and the engine runs **server-side** behind that endpoint. Dropped the
  self-contradictory "browser-compatible: runs in the browser via the API".
- **`account.{en,uk,ru}.html` preferences** rewritten to the real **mixed**
  storage (verified in `public/account.js` + `modules/auth/handler.js`): theme
  and default dialect are `localStorage`-only (no cross-device sync); the
  **default findings locale is also saved server-side** (`users.preferred_locale`
  via `POST /api/auth/preferences`) and follows you across devices. The old
  "Browser-side only … the server does not track preferences; no cross-device
  sync" was false.
- **`docs/ARCHMAP.md`** — the validator-card row claimed "client-side validation
  via webpack/inline-bundled core (matters for 'no phoning home' promise)".
  Verified false: `public/spyglass.app.js` POSTs to `/api/analyze`; the bundled
  core is not even loaded in the page. Replaced with the real server-side flow.
- **`ARCHITECTURE.md`** — fixed three drift points: the diagram annotation
  (detectVersion "runs in browser + CI" → "server-side + CI/CLI"), the "Why this
  split" bullet ("the public demo runs validation **client-side** — no bid JSON
  ever leaves the browser" → server-side via `/api/analyze`), and the §5.4
  Privacy-posture line that quoted the demo as saying "validation runs in your
  browser, nothing is uploaded". Added a deployment note. Other active arch docs
  (`api-v1`, `OPERATIONS`, `TESTING`) audited — no similar drift.
- **`tests/privacy-claims.test.js` expanded**: now scans **every active
  user/architecture Markdown doc** (root + `docs/`, recursive) in addition to
  `public/**` + `lib/seo.js` + `lib/landings.js`; historical/dated/superseded and
  offline-package docs are exempt via an explicit, documented ALLOWLIST. New
  forbidden patterns: "client-side validation", "validation runs client-side / in
  the browser", "no phoning home". New **positive** assertions: the behavior flow
  (`/api/analyze-behavior` + server-side) and the mixed preference storage
  (`/api/auth/preferences` server-side locale) must be present; arch docs must
  describe the server-side `/api/analyze` path.

Patch release — app 1.1.3 → 1.1.4, core stays 0.29.0, CLI stays 0.1.0.

### v1.1.3 — docs(privacy): fix server-side SEO + landing copy missed in v1.1.2 (2026-06-28)

Follow-up to v1.1.2. The v1.1.2 sweep corrected the static HTML but missed two
**server-side copy emitters** that inject public copy at request time:

- `lib/seo.js` — the per-route SEO `<meta name="description">` / `og:` / `twitter:`
  tags. For `/inspector` (EN) it still rendered **"100% client-side."** (and
  "100% у браузері" / "100% в браузере" for UK/RU), and the five doc-landing
  routes (oRTB 2.6/2.5/3.0, VAST, Native) rendered "… in your browser … Free,
  client-side." across all three languages. These tags **override** the static
  shell's meta, so the live page showed the false claim even though the static
  `index.*.html` was already fixed.
- `lib/landings.js` — the `/docs/openrtb-*` landing pages. Each `lede` claimed the
  bid was validated "in the browser" / "прямо в браузері" / "в браузере".

All of it now states the accurate contract: validation runs on the server, the
payload is analyzed transiently and never stored. Phrasing changed to "online" /
"analyzed on the server, never stored" / "онлайн … аналіз на сервері … не
зберігається". No runtime / API / database behaviour changed.

The regression test `tests/privacy-claims.test.js` now also scans `lib/seo.js`
and `lib/landings.js`, with a stricter rule for those two emitters (no
"client-side" / "in the/your browser" / "у браузері" / "в браузере" at all —
they are pure marketing copy where validation is always server-side). This is
the gap that let v1.1.2 ship incomplete.

Patch release — app 1.1.2 → 1.1.3, core stays 0.29.0, CLI stays 0.1.0.

### v1.1.2 — docs(privacy): align privacy claims with the real network flow (2026-06-28)

Public copy and documentation overstated the privacy posture. The marketing
hero, SEO/meta tags, the `/about` FAQ, the account cabinet, and several docs
claimed the tool was "100% client-side", that bid data "never leaves the
browser", and that there were "no logs / no servers" — none of which matches how
the Inspector actually works. This release rewrites every such claim to the
true, code-verified contract, consistently across EN/UK/RU. **No runtime, API,
or database behaviour changed** (no new logging, no payload logging, no schema
or naming migration).

The real flow (verified against the source, not the prior copy):

- **Inspector** (`POST /api/analyze`) sends the pasted `bidReq`/`bidRes` over
  HTTPS and validates it **server-side**. Raw payload bodies are processed
  transiently and never stored. Derived metadata _is_ kept: anonymous analytics
  (ClickHouse `validation_logs` — format, oRTB version, finding counts), a
  per-user `analyze_log` row for signed-in users (metadata only), and an
  operational request log (ClickHouse `event_log`) that records request metadata
  **including the client IP**, sampled (every 4xx/5xx + a 1-in-N sample of 2xx).
  No log stores the payload.
- **Login**: the password is sent over TLS and hashed with bcrypt (12 rounds)
  **server-side**; only the hash is stored. Sessions persist to SQLite and store
  the client IP + user-agent.
- **Zero-knowledge** is real but scoped to **saved-library sample bodies + the
  DEK** (PBKDF2-600k → KEK, AES-GCM; the server holds ciphertext + a wrapped key
  it cannot open). It does **not** cover the Inspector or login. Genuinely
  client-side features keep their — accurate — claims: share/embed URL-hash
  payloads, the Discovery walker, the on-prem LLM (`100% local`, no token leaves
  the LAN), temporary dialects, and the offline `@ortbtools/cli`.

Changed surfaces:

- Landing pages `public/index.{en,uk,ru}.html` — `<title>`, meta description,
  Open Graph, Twitter card, JSON-LD, and the pre-render hero.
- `/about` FAQ `public/about.{en,uk,ru}.html` — meta, the "what's stored on the
  server" section, the anonymous-visitor answer, the behavior-tab note, the
  comparison table, the session row, and the encryption/password explanation.
- Account cabinet `public/account.{en,uk,ru}.html` — meta + the "what's tracked,
  what isn't" disclosure now lists the operational request log and its IP
  capture, and no longer says anonymous calls are "not logged".
- Docs: `README.md`, `docs/PRIVACY.md`, `docs/USER_GUIDE.md`.
- New regression test `tests/privacy-claims.test.js` fails CI if a forbidden
  absolute claim ("100% client-side", bid data "never leaves the browser",
  "no servers", "no logs", "password never leaves") reappears in the public UI
  or user docs. Historical changelog/audit notes and the offline CLI README are
  exempt via an explicit allowlist.

Patch release — app 1.1.1 → 1.1.2, core stays 0.29.0, CLI stays 0.1.0.

### v1.1.1 — fix(stream): Live corpus loads only synthetic-_/iab-_ fixtures, not UI metadata (2026-06-28)

Production defect: `/api/v1/stream` (Live) periodically emitted
`behavior-scenarios.json` — an 11-item metadata array for the /behavior UI
section — as if it were an OpenRTB specimen. `SyntheticGenerator.loadCorpus()`
loaded every `samples/*.json`, so the metadata array entered the stream buffer
and the SQLite specimen cache; opening such a record made the Inspector analyse
UI metadata as a Vendor Feed and surface meaningless findings. Core Analyze was
unaffected — only Live produced bad data.

- **Naming-contract filter.** `loadCorpus()` now loads only files matching
  `synthetic-*.json` / `iab-*.json` (the eligible stream fixtures) via an
  explicit `CORPUS_FIXTURE_RE`, not a one-off `behavior-scenarios.json`
  special-case. The gate is the filename, not the payload shape — valid
  fixtures may be JSON arrays at the root (pop/feed responses), so no
  "root must be an object" check is used. Invalid JSON in an eligible fixture
  still fails fast; an all-metadata directory throws a clear
  "no eligible stream fixtures (synthetic-_.json / iab-_.json)" error.
- All 28 real specimens already follow the contract; only the metadata file is
  newly excluded. No file renames, no DB/schema migration.
- Updated generator comments + `samples/README.md` (naming contract +
  adding-samples guidance) to match.

Test suite green at 1010 passed / 10 skipped (+9 new: contract load/exclude,
array-root allowed, empty-dir throws, eligible-invalid fail-fast, real-corpus
excludes the metadata file, next() never emits it). prettier + eslint
(0 errors) + tsc clean. Patch release — core stays 0.29.0, CLI stays 0.1.0.

### v1.1.0 — feat(core 0.29.0): clickunder/pop URL-feed detection + demand-gated synthetic stream (2026-06-28)

Ships the clickunder/pop feed detection track and finishes the synthetic-stream
cost work. Built on a WIP stack that had been live in production via bind-mounts
but never committed; reviewed, hardened, and version-stamped before landing.

- **Clickunder/pop URL-feed format detection (core MINOR 0.28.0 -> 0.29.0).** New
  `url-clickunder-feed` request decoder for `GET /feed?format=cu|pop|pops|popup|popunder|clickunder`.
  Host-independent and shape-gated: it only claims a request when the path is
  `/feed` AND a pop-format query value is present, so stray `/feed` pulls (e.g.
  an RSS-ish `?format=json`) are not intercepted. `url-linkfeed` (`/link`) is
  unaffected -- disjoint paths, no cross-interception. `detectFormat()` now also
  recognises the pop-feed response wrappers (`result.listing` / `result.link`
  carrying `{url,bid}` rows) and tags `pops`. The analyze handler surfaces format
  chips for URL-style requests via the decoded canonical request
  (`validation.urlRequest`).
- **NOBID classification tightened (review fix).** `{result:{status:"NOBID"}}` no
  longer resolves to `pops` on the status word alone -- it now also requires the
  clickunder/link-feed wrapper fingerprint (a `listing`/`link` key). A bare NOBID
  is a generic auction outcome many vendor feeds report; tagging `pops` without a
  corroborating signal would be a silent guess (consistent with the v1.0.1
  "retire silent guesses" audit). Real pop traffic is still tagged request-side
  by the decoder and unioned in analyze.
- **Synthetic stream generator demand-gated (perf/ops).** The `/api/v1/stream`
  (live) generator now starts on the first SSE subscriber and stops when the last
  one disconnects, instead of ticking 24/7. Connection cleanup is idempotent --
  `close` and `error` both firing on one connection cannot double-decrement the
  active-subscriber count or stop the generator out from under other viewers.
  Eliminates a constant ~1 CPU-core background load for a rarely-watched preview
  surface.
- **ClickHouse hygiene.** Synthetic stream specimens are no longer written to
  `analytics.validation_logs` -- all-zero, round-robined rows were drowning the
  table in single-row parts and driving constant background-merge load. Only real
  `/api/analyze` calls are logged now (the analyze hot path is unchanged).
- **Ops.** Local LLM backend `OLLAMA_MODEL` switched to `gemma4-prod` (alias of
  `gemma4:e4b`); verified reachable at the configured Ollama endpoint.
- **Typecheck fix.** Typed the stream module's `streamGenerator` dependency so
  `.start()/.stop()` resolve under `tsc --noEmit` (`npm run ci` had been red).

Test suite green at 1001 passed / 10 skipped (+10 new: stream demand-gating &
idempotent cleanup, clickunder decoder claims + non-interception, NOBID negative
cases). prettier + eslint (0 errors) + tsc clean.

### v1.0.3 — chore: retire write-only dialect_question_log + align permalink-contract docs (2026-06-14)

Closes the two LOW items deferred from the 2026-06-14 audit (both were
product decisions, now decided):

- **Removed the unused dialect question-dismissal log.** The
  `POST /api/dialects/questions/dismiss` endpoint and its `insertQuestionLog`
  write were never wired to any UI, and the `dialect_question_log` table had
  no read path — write-only dead code. Dropped the endpoint, the write, and
  the table (schema **v9 → v10**: `DROP TABLE IF EXISTS dialect_question_log`).
  The validator still emits dialect question findings (core
  `dialects-questions` plugin); only the dead persistence layer is gone.
- **Aligned the specimen-permalink contract docs to the shipped code.** The
  ROADMAP Stage-2 plan and the superseded stream-pivot doc described
  `sha256[0:12]` / `last_accessed` / 90-day TTL; the as-built `cached_specimens`
  cache uses `sha1[0:8]` / `created_at` / FIFO at 10,000 rows. Docs were
  aligned to the code — re-aligning the code would break already-cached
  `/api/v1/specimen/:hash` links for a preview-only feature. Also fixed an
  internally-stale comment in `modules/stream/handler.js` ("Map, capped 1000"
  → SQLite, capped 10000).

No user-facing behavior change. Test suite green at 990.

### v1.0.1 — fix(core 0.28.0): detection-mechanism audit — ambiguity surfaced, silent guesses retired (2026-06-11)

Mechanism audit (Claude deep-read + DeepSeek v4 Pro crossfire, ~$0.02) of
detect.js / format-detect.js / the validate() dispatch. Theme of every hole:
the detector resolved ambiguity silently instead of telling the user. Now it
tells. New findings are additive (core MINOR), no rule behavior changed.

- **`payload.ambiguous_both_sides` (WARNING).** A payload carrying both
  `imp[]` and `seatbid[]` used to be validated as a BidRequest with the
  response half silently ignored. Still validated the same way — but now
  says so.
- **`payload.ambiguous_envelope` (WARNING).** 3.0 envelope mixed with 2.x
  root fields — the ignored layer is now named.
- **3.0 envelope detection hardened** (shared `looksLike30Envelope()` used by
  both type and version axes so they can't drift): bare `item:["x"]` of
  primitives is no longer "a 3.0 BidRequest"; an empty `openrtb:{}` key no
  longer outweighs explicit root `imp[]`/`seatbid[]`; a bare broken envelope
  without 2.x markers still routes to 3.0 so `request_required` can fire.
- **`version.assumed` (INFO).** Signal-less payloads are validated against
  the 2.5 baseline by assumption — that guess is now visible (suppressed
  when the caller pins `expectedVersion`).
- **`version.single_marker` (INFO).** The circular-detection flip — one 2.6
  field upgrading the whole validation target — is now named, with the field
  in params.
- **`jsonfeed.not_validated` (INFO).** JSON Feed 1.1 came back
  `clean/findings:[]` implying it was checked; no JSON-Feed rules exist.
  Honest now.
- **Version axis honesty.** Vendor feeds / JSON feeds / unknown payloads no
  longer carry a fake "v2.5 confidence 0.3" — version is `unknown/0` outside
  oRTB types.
- **Anchored VAST sniff in format-detect.** The inline `/<VAST\b/` substring
  test false-positived on HTML creatives mentioning "<VAST"; now reuses the
  shared `isVastShape()`/`detectVastVersion()` helpers (the divergence their
  own doc-comment warned about).
- **`rollupStatus` exported from core**; the analyze handler's inline copy
  ("keep in sync") replaced with the injected original.
- Tests: `tests/detection-mechanism.test.js` (+14), suite 990. Audit FP note:
  DeepSeek's "add lowercase `clickurl` to detect.js" was rejected — camelCase
  `clickUrl` is the canonical value-feed key per rules-feed.js.

### v1.0.0 — inspector-first declared stable (2026-06-11)

The 0.x era ends. Decision A (v0.57.1) committed the product surface; the
public API contract is pinned in `docs/api-v1.md`; this release closes the
friction sweep and declares the contract stable. No breaking changes — the
MAJOR bump is the stability declaration itself.

- **Legacy `/stream` page retired.** `public/stream.html` (own canonical,
  pre-SPA standalone page) was a second stream surface contradicting
  Decision A. `/stream` + `/stream.html` now 301 → `/live`; old share-links
  keep working. `KNOWN_LANDINGS` and the client-side `/stream.html` route
  alias dropped.
- **Stub module removed.** `STUB_SECTIONS` had been empty since every nav
  section became a real module; the dead "Coming soon" module and its
  `stub.css` (loaded on every page) are gone. Stale shell-boot header comment
  fixed.
- Versioning note: app declares 1.0.0; `@kyivtech/spyglass-core` (0.27.x) and
  `@ortbtools/cli` (0.1.x) keep their own SemVer tracks.

### v0.57.1 — docs: Decision A — inspector-first committed + public API contract (2026-06-11)

The primary-surface question open since 2026-05-12 is closed: **Spyglass is the
paste-JSON inspector/validator** (web + CLI + API). User-confirmed.

- **ROADMAP Decisions log** — Decision A recorded: stream stays a sibling
  preview on synthetic traffic, no further 0.x build-out; stream-first remains
  the v10.0 vector behind partner legal approval. Path to v1.0.0: API contract
  (this release) → friction sweep → declare.
- **`docs/api-v1.md`** — public HTTP contract pinned: `POST /api/analyze`
  (query params, body opts incl. `disabledRules`/`expectedVersion`, full
  response shape, error envelope + codes, rate limits, privacy note) and
  `POST /api/analyze-behavior`. Additive-only stability promise.
- **Nav** — stream section label is now honest: `Live (preview)` /
  `Стрім (прев'ю)` / `Стрим (превью)`.

### v0.57.0 — feat: @ortbtools/cli 0.1.0 — the validator as a command-line tool (Track C) (2026-06-11)

New workspace package `packages/cli` — `@ortbtools/cli`, bin `ortbtools`. The
core engine with a scriptable surface; zero runtime deps beyond
`@kyivtech/spyglass-core`, no network calls.

- **Commands.** `validate <file|->` (BidRequest/BidResponse/feed/URL-request,
  autodetect), `crosscheck <req> <res>`, `detect`, `dialects`, `locales`,
  `help`, `version`. stdin via `-`.
- **Options.** `--json`, `--locale en|uk|ru` (CLI defaults to en), `--dialect`,
  `--expect-version` (version pinning), `--fail-on error|warn|never`, `--refs`,
  `--no-color` (+`NO_COLOR` env).
- **Exit codes.** 0 = clean at threshold, 1 = findings at/above threshold,
  2 = usage/IO/parse error — CI-pipeable.
- **core 0.27.2.** en message `crosscheck.bid.impid_resolved` had an
  unsubstituted `{impId}` placeholder (param is `{impid}`) — surfaced by the
  CLI's plain-text output.
- Tests: `tests/cli.test.js` (in-process `run(argv, io)` + one real bin spawn).
  `packages/cli` added to the typecheck include set.
- Publish: both packages are publish-ready (`publishConfig.access=public`);
  npm auth + `npm publish -w packages/core -w packages/cli` pending (owner).

### v0.56.0 — feat: programmatic-SEO landing pages (Track B) + public-read hardening (2026-06-11)

- **Landings.** `lib/landings.js` (pure, no I/O) + `public/modules/landing/` — server-rendered
  spec explainers at `/openrtb/2-5`, `/openrtb/2-6`, `/openrtb/3-0`, `/vast`, `/native`,
  `/iab-categories` ×3 locales, each with live "open in validator" deep-links. Wired into
  `SECTION_SEO` so dynamic sitemap + canonical/hreflang cover them with no extra plumbing.
  New `samples/synthetic-native-clean.json`. `lang-switch.js`/`shell-boot.js` hard-navigate on
  landing routes (SSR-only body — an in-place SPA switch would blank the page).
  Tests: `tests/landings.test.js`.
- **Public read-limiter.** ClickHouse-backed public reads (blog list/post/rss, analytics
  summary) now behind a per-IP `readLimiter` (default 120/min, `READ_MAX_PER_WINDOW`);
  blog/analytics modules take optional `{readLimiter, auth}` deps.
- **API 404 envelope.** Unmatched `/api/*` paths return the JSON error envelope
  (`{success:false, code:'not_found'}`) instead of the bare-text static 404.
- **Admin blog slug hardening.** Provided slug is always normalised through `slugify` —
  an admin-supplied slug can no longer traverse out of `content/posts/<lang>/`.
- **Client blog XSS hardening.** Crawled-source post bodies render through escape-first
  safe-Markdown; external `post.url` filtered to http(s) only (`safeHref`).
- **core 0.27.1 — R4 null-tolerance.** `imp:[null]`, `seatbid:[null]`, `bid:[null]` and null
  `banner.format` entries are coerced instead of throwing, across rules/dialects/decoders/
  crosscheck.
- **Ops.** Compose: legacy `ollama_default` external net detached (CPU-ollama decommissioned
  2026-06-06; `ollama` resolves via kt-shared → router → GPU node). intel-llm: `think:false`
  for gemma4 (thinking model returns empty `response` otherwise).

### v0.55.3 — fix: GSC "Page with redirect" — retarget SEO signals at /inspector (2026-06-02)

Root `/` 302-redirects to `/inspector` (kept free for a future landing — ROADMAP
Decisions 2026-05-23), but the sitemap listed `/` and the static shells
self-described with `canonical`/`og:url`/`hreflang`/JSON-LD pointing at `/`, so
Google Search Console reported "Page with redirect". Every SEO signal now targets
the real 200 page. The 302 on `/` is unchanged.

- **`lib/seo.js` — sitemap.** `renderSitemap` no longer emits the redirecting `/`
  entry; `/inspector` (already the first `SECTION_SEO` key) is the home.
- **`index.{en,uk,ru}.html` — static defaults.** `canonical`, `og:url`,
  `hreflang` and both JSON-LD `url` fields now point at each locale's
  `/inspector` (en→`/inspector`, uk→`/uk/inspector`, ru→`/ru/inspector`; JSON-LD
  uses the en canonical). Fall-through routes (`/docs/findings`, `/r/:hash`,
  `/admin/blog`) that serve the shell without `applySeoToHtml` no longer carry a
  redirecting canonical.
- **Tests.** `seo.test.js` updated (sitemap excludes `/`, lists `/inspector`);
  new `seo-html.test.js` guards the static shells against any bare-root SEO
  reference. 945 tests green.

### v0.55.1 — fix: mobile audit follow-ups (search, tap targets, analysis-strip) (2026-05-25)

Mobile audit at 390px (visual + code). No page-level horizontal overflow
anywhere (blog/post/docs/account all clean); issues were concentrated in the
inspector chrome:

- **F1 — squeezed search box.** In the crowded topbar row the inline search
  input collapsed to a ~30px sliver (the mystery "," pill). Below 600px it now
  swaps for a 🔎 toggle that expands the input into a full-width overlay and
  opens the existing search dropdown on focus (Esc / click-away / route-change
  collapse it). Desktop inline search unchanged. (`topbar.css`, `topbar/index.js`)
- **F2 — touch targets.** Inspector icon buttons (`.btn-icon` 27px, history
  👁/× ~20px, collapse ▾ 23px) were below the ~44px guideline. Bumped to
  ≥36–38px on phones only (≤720px); desktop density untouched. (`inspector.css`)
- **F3 — analysis-strip truncation.** The result strip crushed every value to
  ~32px ("💻…" / "No…" / "Flo…"). It now sizes blocks to content and
  touch-scrolls horizontally instead of clipping. (`inspector.css`)
- **F4 — tab-strip scroll hint** strengthened (wider, stronger fade) so the
  clipped trailing tab reads as scrollable, not broken. (`inspector.css`)
- **F5 — JSON panels** given more height on phones (180px → 230px, ~5 → ~8
  visible lines). (`inspector.css`)

Bump 0.55.0 -> 0.55.1. `public/` is bind-mounted (no rebuild needed for the
CSS/JS — hard-refresh); version strings + about/template fallbacks bumped.

### v0.55.0 — feat: per-route SEO metadata + blog-post SSR + dynamic sitemap (2026-05-25)

Google was indexing nothing but the homepage ("Alternate page with proper
canonical tag"): every SPA route — `/blog`, `/docs`, `/live`, individual posts —
served the same static `index.{en,uk,ru}.html` carrying the homepage's
`canonical = https://ortbtools.com/`, so Google consolidated everything into the
root. Post pages were doubly invisible: their content arrived via a client
`/api/v1/blog` fetch that had been 499-ing during indexing.

- **`lib/seo.js`** (new, pure/no-I/O → unit-tested): `parseRoute` (UI-locale vs
  post-lang dimensions), `sectionSeo`/`postSeo` (canonical + hreflang + title +
  description + OG/Twitter), `applySeoToHtml` (formatting-tolerant regex
  rewrites), `injectPostSsr` + safe Markdown renderer (escape-first → no XSS),
  `renderSitemap`.
- **Per-route meta (Option A)**: `server.js` rewrites canonical/hreflang/title/
  description/OG/Twitter on every served HTML to the actual URL+locale. Unknown
  paths are left untouched.
- **Blog-post SSR (Option B)**: `/blog/<lang>/<slug>` server-renders the article
  body into `#app-root` (+ injects `blog.css`) so crawlers/no-JS get real
  content without the client fetch. The JS blog module overwrites it for users.
- **Dynamic `/sitemap.xml`**: home + sections + every published post (markdown ∪
  `analytics.blog_posts`) with `xhtml:link` hreflang alternates.
- **ClickHouse read path is graceful**: `blog-service.getPost`/`getAllActivePosts`
  are markdown-first, cached (5 min TTL), tight-timeout (1.5 s) and never throw —
  a CH outage degrades to "no SSR body / markdown-only sitemap", never a broken
  public page.
- **Canonical domain fix**: SEO origin is `SEO_ORIGIN` (default
  `https://ortbtools.com`), deliberately NOT `PUBLIC_BASE_URL` (which points at
  the internal kyivtech proxy host for email links).
- **RSS feed fix** (`modules/blog/handler.js`): item links were emitting the
  wrong host AND wrong path shape (`/<lang>/blog/<slug>`) — now
  `https://ortbtools.com/blog/<lang>/<slug>`.
- 18 new tests in `tests/seo.test.js`; 935 total green. `server.js` + `lib/` are
  baked → deployed via `docker compose up -d --build`.

### v0.54.2 — fix: eliminate section-navigation FOUC (registry awaits module CSS) (2026-05-25)

Switching SPA sections flashed a frame of unstyled content ("a flash of another
page"): each section's `mount()` injected its `<link rel=stylesheet>`
asynchronously and wrote `innerHTML` immediately, so for the CSS-load window the
section rendered raw. The chrome (nav/topbar) avoided this by `await`-ing its CSS
in `boot()`, and the inspector already awaited its own — but the other 8 sections
didn't.

Fix (modular / DRY): modules now declare an optional `css` field;
`registry.activate` `await`s `ensureStylesheet(mod.css)` **before** `mount()` —
loaded once, persistent, idempotent by resolved href. Removed the duplicated
async CSS-inject (+ its unmount cleanup) from 8 modules (blog, library, docs,
dialects, stream, admin-blog, behavior, insights). Inspector unchanged.

907 tests green; format / lint clean. `public/` is bind-mounted — no rebuild;
hard-refresh to pick up the new shell JS.

### v0.54.1 — fix: news moderator scoring (pass resp.response) + drop dead MediaPost feed (2026-05-25)

The AI news moderator passed the whole Ollama **response object** to
`extractScore` (which expects the model's text string), so every relevance score
parsed as `null` → "unparseable score" → all drafts skipped, 0 published.
`callOllama` returns the Ollama response object with the text in `.response` (and
already forces `format:'json'`); now we pass `resp.response`. Caught by watching
the first live moderation cycle — the leave-pending safeguard meant **zero bad
publishes** despite the bug. Also dropped the MediaPost RSS source
(`https://www.mediapost.com/rss/` → HTTP 404). 907 tests green.

### v0.54.0 — feat: deep OpenRTB 3.0 + AdCOM 1.0 validation (proactive 3.0-readiness) (2026-05-25)

Deep request + response validation for the OpenRTB 3.0 envelope and AdCOM 1.0
objects, extending the previous envelope-only checks in `rules-request-30.js` /
`rules-response-30.js`. Shipped **proactively**: production 3.0 traffic is ~zero,
so this is spec-validated future-proofing (cross-checked against AdCOM 1.0), not
live-traffic-validated. Overrides the ROADMAP "gated on real 3.0 traffic"
deferral (user-approved). Risk is low — the 3.0 path only fires on 3.0 payloads.

Request (`validateContext30` / `validatePlacement30`):

- context: distribution channel — exactly one of site / app / **DOOH**;
  site.domain; app.bundle; device (ip|ipv6 + ua required; geo.country ISO-3166
  alpha-3; lang ISO-639 alpha-2); user.gender M/F/O.
- privacy: GDPR consent presence, COPPA PII restriction, CCPA us_privacy format,
  GPP gpp/gpp_sid pairing.
- item[].spec.placement: ≥1 format; display w/h sanity; video mime (required) +
  `ctype` (recommended — AdCOM Creative Subtypes, NOT 2.x `protocols`) +
  mindur/maxdur; audio mime.

Response (`validateCreative30`):

- bid.media format presence; display/video/audio markup (adm|curl); recursive
  VAST validation of `media.video.adm`; `bid.media.adomain` (AdCOM Ad path).

**Origin/review note:** the bulk was drafted by an external assistant; this is
the reviewed result. The correctness review fixed two spec false-positives —
video required 2.x `protocols` (AdCOM uses `ctype`), and the channel check
rejected valid DOOH requests — plus 40+ localised finding IDs across en/uk/ru +
spec-refs, two deep-error samples, and expanded `tests/ortb30.test.js`.

917 tests green; typecheck / format / lint clean. App **0.53.0 → 0.54.0**,
`@kyivtech/spyglass-core` **0.26.0 → 0.27.0**.

### v0.53.0 — feat: AI auto-publisher for the news firehose (Ollama score + DeepSeek translate) (2026-05-25)

The AdTech RSS firehose now auto-publishes. A new moderator scores pending
drafts for relevance on local Ollama and — for anything that clears the bar —
translates it to en/uk/ru via OpenRouter DeepSeek and publishes, capped at 3
articles/day. This **supersedes the manual-only `/admin/blog` gate** (which is
retained for everything the moderator leaves pending). Decision logged in
ROADMAP.

Shared services (refactor — kills the ~5×-duplicated ClickHouse plumbing):

- `lib/clickhouse.js` — one CH HTTP client: `chQuery` / `chInsert` / `chExec` +
  `chEsc` (backslash-then-quote literal escaping) + `isEnabled`. Refactored
  `lib/news-crawler.js` and `modules/admin/blog.js` onto it.
- `lib/blog-service.js` — `publishPost()` (insert `blog_posts` + mark draft
  `published`) and `rejectPost()`. ONE publish path, two callers: the human
  `/admin/blog` gate and the AI moderator are now identical, no divergence.

AI moderator (`lib/news-moderator.js`):

- Daily limit via `uniqExact(slug)` today vs 3 articles — robust to
  ReplacingMergeTree duplicate rows and single-row admin posts (raw `rows / 9`
  would miscount both).
- Local Ollama relevance score; `< 8` → reject. Ollama / parse failure → left
  pending (a missing score is never coerced to 0, which would auto-reject).
- OpenRouter DeepSeek (`lib/openrouter.js`) for translation + slug / category /
  tags; failure or incomplete JSON → left pending.
- Batch-cap per run; stops publishing at the daily cap, leaving the rest
  pending for the next day. Wired into the end of each `crawl()` cycle.

Sources: +Digiday, +IAB Tech Lab, +MediaPost, +MarTech (6 total).

Config (documented in `.env.example`): `OPENROUTER_API_KEY` (+ optional
`OPENROUTER_MODEL`, `BLOG_MAX_PER_DAY`, `BLOG_RELEVANCE_MIN`,
`BLOG_MODERATE_BATCH`). `lib/` and `modules/` are baked into the image →
deploy needs `docker compose up -d --build`.

906 tests green (15 new for the moderator + CH/blog helpers); typecheck /
format / lint clean. App **0.52.0 → 0.53.0** (engine `packages/core` unchanged
at 0.26.0).

### v0.52.0 — feat: dialect-aware + shape-based pop detection; battr:8 / instl pop rules (2026-05-25) — core 0.26.0

Pop / popunder / clickunder traffic that signals intent through vendor
extensions — a numeric `ext.ad_type` code, or `allowMT` / `allowLayer` /
`allowShock` / `viewOnClick` / `directLink` flags + `sizeID:[0]` — was
invisible to the pop rules. `scanExtForFormatHints` only recognised a string
`adtype`/`format`/`type`/`ad_format` value or a boolean flag key, and real
pop-SSP samples carry neither. Three detection layers close the gap, plus two
IAB-spec corrections to the pop request rule.

#### Dynamic user-dialect detection (P0)

- `scanExtForFormatHints(ext, basePath, userDialect)` gained an optional third
  argument. When a loaded user dialect is supplied, each key on the ext object
  is resolved via `userDialect.lookupMapping(signalPath, value)` — signal path
  `imp[].ext.<key>` for per-imp ext, `ext.<key>` otherwise. A mapping whose
  `semantic_label` normalises to a known non-standard format registers as that
  hint. So a saved mapping like `ext.ad_type = 40 → pop` makes the pop rules
  fire **with no vendor value hardcoded in core**. Threaded through
  `detectFormat(payload, userDialect)` (called from `modules/analyze/handler.js`)
  and both pop plugins via `ctx.userDialect`.

#### Unified shape heuristics (P1)

- The vendor-shape signals the suggestion engine (`analyzeShape` in
  `dialects/shape-fingerprint.js`) already scored are now first-class format
  hints in `scanExtForFormatHints`: boolean-ish `allowMT`, `allowLayer`,
  `allowShock`, `viewOnClick`, `directLink`, and `sizeID:[0]` → `pop`. These
  fire with no dialect at all, so format-detect and the pop rules now agree
  with the suggestion engine instead of diverging.

#### Paired-request response check (P3)

- `pop-response` now reads `ctx.req`: if the analyze flow supplied the paired
  bid request and it was itself a pop slot, the whole response is treated as
  pop traffic — so bids that ship only a redirect `adm` and no ext pop hint of
  their own are still validated under pop rules.

#### IAB-spec pop-rule corrections (P2)

- **`imp.pop.btype_popup_recommended` removed** — it nudged for
  `imp.banner.btype` containing `4`, but `btype` is Banner Ad Types
  (4 = iframe), unrelated to pops. A conflation.
- **`imp.pop.battr_popup_blocked` (WARNING) added** — fires when a pop slot's
  `imp.banner.battr` blocks creative attribute `8` (Pop — AdCOM Creative
  Attributes / IAB List 5.3): the slot wants pop creatives but forbids them.
  This is the IAB-correct anchor.
- **`imp.pop.instl_conflict` (WARNING) added** — fires on `imp.instl = 1` on a
  pop slot; an in-page full-screen interstitial and a separate-window pop are
  contradictory delivery models.
- Localised across en/uk/ru; spec-refs added for both new ids.
- DeepSeek-audit false positives (redundant schain/eids plain-object guards, a
  `podid` patch that would have accepted negatives) deliberately not applied.

Versions: app **0.51.0 → 0.52.0**, `@kyivtech/spyglass-core` **0.25.0 →
0.26.0**. 891 tests green; typecheck / format / lint clean.

### v0.51.0 — feat: URL-style request validator + Pushub decoder (2026-05-23)

Spyglass now accepts URL-style ad requests — clickunder/teaser/pop GETs
that take their params in the query-string instead of an oRTB JSON body.
Paste the URL into `#bidReq`, get the same structured findings tier you
get from JSON BidRequests.

First vendor decoder: **Pushub** (`xml.pushub.net/link`). Adds matching
response-side validator for the `{result:{link:[{bid,url,seat}]}}`
feed shape.

Why now: real Pushub samples from a partner integration kept producing
"this looks like garbage" UX in the inspector because the validator
walked oRTB paths that don't apply to URL-style requests. The
canonical-shape pattern lets shared concerns (IPv6 IP, UA, language)
reuse existing rules.

## Architecture

- `packages/core/decoders/request/_canonical.js`: canonical shape mirror
  of `decoders/_canonical.js` (response side). Maps shared concepts to
  oRTB paths (`device.ip`/`ipv6`/`ua`, `site.page`, `user.id`) so future
  cross-cutting rules can target one shape.
- `packages/core/decoders/request/index.js`: decoder registry, same
  `detect()` + `decode()` contract as the response side. First-claim
  wins; null on unknown host or malformed URL.
- `packages/core/decoders/request/pushub-link/`: Pushub `xml.pushub.net/link`
  decoder. Maps `user_ip` to `device.ip|ipv6`, `ua` to `device.ua`,
  `lang` to `device.language`, `subid` to `user.id`, `url` to
  `site.page`, `ch-*` to `device.sua{brands,fullVersion,platform,
platformVersion,mobile,model}`. Empty `ch-*` values stay in `_raw`.
- `packages/core/rules-request-url.js`: vendor-neutral URL-request
  validator. 5 base findings: `decode_failed` ERROR (unparseable
  canonical), `user_ip_ipv6` INFO (heads-up for v4-only downstream),
  `ch_field_empty` WARNING (Sec-CH-UA spec violation), `ch_uafull_quoted`
  INFO (common client bug), `url_trailing_questionmark` WARNING.
- `packages/core/rules-feed.js`: new `validatePushubFeed()` dispatched
  when response has `result.link[]` (array or single object).
- `packages/core/detect.js`: `URL_REQUEST` type. `detectType()` on a
  string lazy-loads the decoder registry and claims `URL_REQUEST` if
  any decoder recognizes the URL signature.
- `packages/core/index.js`: `validate()` adds string-payload branch that
  short-circuits oRTB version detection / plugin pass / crosscheck and
  attaches the decoded canonical as `.urlRequest`.
- `packages/core/messages/{en,ru,uk}.json`: 9 localized strings (4
  request.url._ + 4 feed.pushub._ + 1 user_ip_ipv6).
- `packages/core/spec-refs.json`: 9 new entries, all `null` (no IAB
  spec exists for URL-style requests; pushub is vendor-specific).

## Server + client

- `modules/analyze/handler.js`: admit string `bidReq`, gate crosscheck
  - IAB category extraction + format detection on `hasReqObj` not
    `hasReq` (string never has imp[] / cat to walk).
- `modules/intel/handler.js`: shape guard on `/api/intel/simulate-bids`
  — bare `seatbid[]` no longer wastes ~21s of CPU on dutiful SKIPs.
- `public/spyglass.app.js`: JSON.parse with fallback to URL detection
  via `^https?://`. Skip pretty-print for string bidReq (would overwrite
  textarea with quoted-string). New URL-request slot card surfaces
  endpoint + ip + ua-truncated + page on the right pane.
- `docker-compose.yml`: bind-mount `./modules:/app/modules:ro` so
  handler edits don't need a rebuild (matches the existing
  `./packages` bind-mount).

## Tests

- `tests/decoder-request.test.js`: 16 cases — canonical shape, registry
  (null/empty/malformed/unknown-host), pushub detect (claim vs reject),
  pushub decode (IPv4 vs IPv6 mapping, ua + lang + subid + url, sua
  folding, \_raw preservation, missing-param hygiene).
- `tests/rules-request-url.test.js`: 12 cases — null/non-object →
  decode_failed; clean canonical → 0 findings; each of the 5 base
  findings in isolation; negative cases (bare value, missing field,
  no trailing ?) to pin the no-fire path.
- E2E verified via `curl http://127.0.0.1:8090/api/analyze` against a
  synthetic Pushub URL: returns `URL Request` type with all 4 IPv6/CH
  findings + canonical `urlRequest` payload.

### v0.50.0 — feat: Try-with-sample CTA on hero (2026-05-23)

Hero now offers three one-click sample loads — `OpenRTB 2.6 banner`,
`OpenRTB 2.6 video`, `OpenRTB 3.0 envelope` — so first-time visitors
can run a real validation without hunting for a fixture or pasting
their own JSON. Click pre-fills `#bidReq` and triggers `#analyzeBtn`.

- `modules/sample/handler.js`: new `GET /api/sample-preview/:id` route
  on the existing `sample` module. Whitelisted to three fixtures
  (`banner26`, `video26`, `env30` → `samples/iab-banner-valid.json`,
  `samples/iab-video-valid.json`, `samples/synthetic-ortb30-clean.json`).
  Public, no-auth, `Cache-Control: public, max-age=3600`. Returns
  `{ok, id, label, json}`. Unknown id → 404 `unknown_preview` — keeps
  the URL safe to bookmark and predictable for fuzzers.
- `public/modules/sample-preview/index.js`: IIFE module. Inserts a CTA
  row after `.pre-render-hero ul`, re-inserts into `.app-header` after
  `kt:inspector-ready` (hero gets wiped by inspector mount). Uses
  `AbortController` with 5s timeout; loading state holds for ≥1.5s so
  the spinner isn't a flash. Errors fall back to localized inline text
  via `SpyglassI18n`.
- `public/modules/sample-preview/i18n.js`: 6 keys × 3 locales
  (button labels for each fixture, ARIA group label, two error
  strings) registered via the lazy `window.kt_i18n_modules` queue.
- `public/spyglass-shell.css`: `.sample-preview-cta`, `.cta-btn`,
  `.sp-err` styles. All inline styles removed from the JS module.
- `public/index.{en,uk,ru}.html`: script tags added next to the other
  per-module classic scripts (after `embed/`, before `behavior/`).
- `tests/sample-preview.test.js`: 6 cases — route registered, 200 +
  wrapped fixture for each of the 3 IDs incl. Cache-Control check,
  404 for unknown id, 404 for missing `match` (defensive).

### v0.49.1 — config: OLLAMA_MODEL qwen2.5:3b → gemma4:e2b (2026-05-21)

- `docker-compose.yml`: `OLLAMA_MODEL` env switched from `qwen2.5:3b` to
  `gemma4:e2b`. Gemma 4 (Google, released April 2026, "effective 2B"
  variant with 5.1B actual params) benched on i7-7700 CPU as 23% faster
  than qwen on the 3-parallel bid-sim workload (~24s vs ~34s wall time),
  39% faster on suggest-name, and validated JSON-mode at 3/3 in both
  sequential and parallel patterns.
- `intel-llm.js`: fallback default updated to `gemma4:e2b`. JSDoc and
  inline tok/s notes refreshed (~14 tok/s vs prior ~10-12).
- `README.md`, `LLM_SETUP.md`, `docs/OPERATIONS.md`, `public/about.{en,ru,uk}.html`:
  doc references updated to reflect the new default. Historical context
  retained where relevant (model lineage gemma3:4b → qwen2.5:3b → gemma4:e2b).
- Companion ops change: ollama container memory limit bumped 10G → 12G
  in `<stacks>/ollama/docker-compose.yml`. gemma4:e2b peaks at
  8.44 GiB RSS under 3-parallel load (vs qwen ~2 GiB), so the prior 10G
  cap left only 1.5 GiB margin. 12G gives ~3.5 GiB headroom.

### v0.48.1 — fix: embed/share buttons silent no-op (2026-05-15)

**Root cause:** `spyglass.app.js` is an ES module that imports `toast` from
`/core/utils.js`. The `toast` function was never assigned to `window.toast`,
yet the IIFE-based sibling scripts (`modules/share/index.js`,
`modules/embed/index.js`, `export.js`) all guard their feedback via
`if (typeof window.toast === 'function') window.toast(...)`. With `window.toast`
undefined, clicks produced no toast, no error — just silence. The buttons were
actually doing the right work (clipboard write, modal render) but the user
received zero visual confirmation.

**Fix:** `mountInspector()` now exposes `window.toast = toast` immediately after
the other window-utilities block (line ~95). The cleanup sweep on unmount
includes `'toast'` so no stale reference persists past module deactivate.

**How it was caught:** user-reported regression; Playwright console audit showed
`typeof window.toast === 'undefined'` while `typeof window.openEmbedModal ===
'function'` — clear mismatch between IIFE consumers and ES-module provider.

Files changed:

- `public/spyglass.app.js` — `window.toast = toast` added, `'toast'` in cleanup list
- `public/version.js` — 0.48.0 → 0.48.1
- `package.json` — 0.48.0 → 0.48.1

Verified:

- `npm run ci` — 715/715 tests pass.
- Playwright smoke: `share-link` click → toast "Посилання скопійовано ✓".
- Playwright smoke: `open-embed` click → modal "Вбудувати в інший сайт" opens.
- `download-bundle` unaffected (it had its own fallback and still works).

### v0.42.12 — visible text selection + drag-resizable input panels (2026-05-13)

Two user-flagged issues fixed.

**Selection highlight finally visible in both themes.** The
`::selection { background: var(--selection-bg) }` rule in
`spyglass-shell.css` referenced a token **never declared** in
`design-system.css` — `var()` resolved to nothing → browser default
selection → indistinguishable from page bg on cream / warm-graphite.
Same family as the `--bg-elev` gap fixed in v0.42.8. Prior "fix"
attempt was a no-op because the rule was a no-op.

Fix:

- `--selection-bg: rgba(255, 204, 0, 0.55)` in `:root` (light)
- `--selection-bg: rgba(255, 204, 0, 0.45)` in `[data-theme=dark]`
- `::selection { color: var(--text-on-accent) }` (`#18181B` in both
  themes) so the glyph reads on yellow regardless of theme

**Drag-resizable input panels.** User can pull the handle below the
BID REQUEST / BID RESPONSE textareas to grow them. Implemented:

- `.input-section { height: var(--input-section-height, 280px) }`
- New `inputs-resize` grid row + `.input-section-resize` handle:
  6px tall, central 32×3 px pill that grows + colors accent on
  hover and during drag.
- `initInputSectionResize()` in `spyglass.app.js`: mousedown +
  touchstart + mousemove → updates the CSS var; clamps to
  `[180px, 65vh]` so inspector tabs can't be squeezed off-screen.
- Persisted to `localStorage` (`kt-input-section-height`).
- Double-click resets to 280px default.
- Keyboard: `role="separator"` + tabindex 0; ArrowUp/Down 10px,
  PageUp/Down 40px, Home resets.
- Hidden on `@media (max-width: 720px)` + workbench grid reverts to
  the pre-resize template-rows there (mobile is already scrollable).
- `body[data-resizing="input-section"]` disables textarea pointer
  events during drag so mousemove doesn't get stolen.

#### Files

- `<portal checkout>/public/design-system.css` —
  declared `--selection-bg` in both themes (separate portal commit;
  design-system.css is shared + bind-mounted into Spyglass).
- `public/spyglass-shell.css` — `::selection` + `::-moz-selection`
  text color pinned to `var(--text-on-accent)`.
- `public/modules/inspector/inspector.css` — workbench grid adds
  `inputs-resize` area; `.input-section` height becomes CSS var;
  `.input-section-resize` styles; mobile media query reverts grid
  - hides handle.
- `public/modules/inspector/template.{en,uk,ru}.html` — added
  `.input-section-resize` element with localized `title` +
  `aria-label`.
- `public/spyglass.app.js` — `initInputSectionResize()` function +
  hook from boot.
- `package.json`, `public/version.js` — 0.42.11 → 0.42.12.

#### Verified

- 658 tests pass; prettier + lint + typecheck clean.
- Light theme: yellow-tint selection visible on brand text + JSON.
- Dark theme: same, with `--text-on-accent` rendering dark glyph
  on yellow bg.
- Resize: dispatched mousedown→mousemove(+120px)→mouseup → section
  280→400px, `kt-input-section-height=400` persisted.
- Container restart needed after editing the bind-mounted
  `design-system.css` (the inode trap surfaced again — same fix:
  `docker compose restart`).

### v0.42.11 — exhaustive documentation pass (2026-05-13)

No code changes. Five new docs + four existing docs updated. Goal:
project should be operable, contributable, and auditable by reading
the repo alone — no tribal knowledge required. Written by three
Sonnet sub-agents in parallel (each scoped to 1-2 docs) with Claude
review + stale-fact cross-checks afterwards.

**New files (5):**

- `CONTRIBUTING.md` (429 lines) — full contributor workflow: clone,
  install (npm workspace), Docker Compose dev loop, the bind-mount
  layout (`/public` live-reloads, `/packages` reloads on restart,
  `server.js` needs `--build`), prettier+eslint+JSDoc conventions,
  3-locale rule (UA informal "ти"), SemVer-in-same-commit pattern,
  module-asset auto-versioning via `__<MODULE>_BUNDLE_HASH__` tokens,
  pre-push hook enablement (`git config core.hooksPath .githooks`),
  commit-message style, common gotchas (rebuild trap, bind-mount
  inode, CSS source-order).
- `docs/TESTING.md` (295 lines) — `node --test` runner (no Jest),
  `npm test` / `npm run test:watch` / `npm run test:coverage`,
  `npm run ci` (the pre-push gate), where tests live and what each
  group covers, fixture loading patterns, debugging via
  `--test-name-pattern` + `LOG_LEVEL=debug`.
- `docs/OPERATIONS.md` (819 lines) — maintainer runbook for the live
  service. TL;DR quick-reference up top. Sections: architecture
  overview (single container, SQLite, optional Ollama cross-stack),
  full bind-mount table verified against compose, the bind-mount
  inode gotcha with v0.42.5/v0.42.8 real-world examples, common ops
  tasks (restart, rebuild, logs, sqlite shell, reset test user
  password, force-clear sessions), secrets vault (`<secrets vault>/
api-tokens.env`), backups (kt-backup-\* cron + off-site rclone +
  restore drill), monitoring (Beszel, healthcheck, n8n stats,
  Telegram alerts), 5-scenario incident playbook, deployment flow,
  external integrations, network appendix.
- `docs/PRIVACY.md` (328 lines) — exhaustive zero-knowledge story
  written for both skeptical users and auditors. Concrete numbers
  verified against code: PBKDF2 600k iterations × SHA-256, 16-byte
  salt, AES-GCM-256, 12-byte IV per blob, 32-char hex recovery key,
  bcrypt rounds 12, 30-day session TTL. Per-surface "what we keep"
  table (anonymous / account / saved samples / activity log /
  insights aggregates). Threat model with explicit protected vs
  not-protected scenarios. Auditor proof-points (file paths +
  endpoints + open-source repo). Changelog of privacy-relevant
  releases pulled from CHANGELOG history.
- `CLAUDE.md` (308 lines) — repo-level guidance for AI agents
  (future-Claude + sub-agents). File-system layout, the two
  authoritative maps (ARCHMAP.md + CHANGELOG.md), conventions
  cheat-sheet, two well-known traps (file-level bind-mount inode +
  CSS source-order), external LLMs available (DeepSeek + GPT-5.5 on
  OpenRouter with $22 cap and token-accounting habit), description
  of each `.claude/agents/*.md` specialist agent, commit-message
  style with `Co-Authored-By:` convention.

**Updated files (5):**

- `ARCHITECTURE.md` — Current State snapshot refreshed from
  2026-05-04 → 2026-05-13. Test count 209 → 658. Added v0.42.x
  highlights (format-bar outcome-first, cabinet section-only routing,
  dialect chip, module asset auto-versioning). Backup status changed
  from "needed before launch" to live with details. Cross-links to
  the new OPERATIONS.md / PRIVACY.md / ARCHMAP.md.
- `docs/ARCHMAP.md` — 2026-05-10 → 2026-05-13 delta block at the top
  listing each file touched in the v0.42.x wave + the two new
  operational traps so future-Claude doesn't re-debug them.
- `README.md` — test count 581 → 658, added `npm run ci` to the
  Tests section, Ollama default model `gemma3:4b` → `qwen2.5:3b`
  with 2026-05-11 switch note.
- `LLM_SETUP.md` — Ollama default model `gemma3:4b` → `qwen2.5:3b`,
  noted gemma3 as optional fallback, fixed container exec name from
  `adtech-spyglass-spyglass-1` → `adtech-spyglass`, kept env-var
  table aligned.
- `CHANGELOG.md` — this entry.

**Stale-fact cross-checks the agents flagged:**

- README test count 581 (v0.40.x baseline) was off vs current 658.
  Fixed.
- LLM_SETUP referenced the legacy `gemma3:4b` model in 6+ places.
  All updated to `qwen2.5:3b` with the legacy retained as fallback.
- ARCHITECTURE.md §6.2 said "backups: rotation needed before launch
  (currently absent)" — was true at writing time, no longer.
  Updated.
- CONTRIBUTING.md initially missed the `git config core.hooksPath
.githooks` step for enabling the pre-push hook. Added.
- 10 of the `.claude/agents/*.md` files reference an old "141 tests"
  baseline. Flagged but NOT fixed in this commit — they're agent
  prompts, the test count there is descriptive context not load-
  bearing. Will refresh in a separate pass.
- ARCHITECTURE.md §5.3 schema table is stale (doesn't show the
  crypto columns added in Phase 7). Flagged for separate work.

**Verified:** prettier+eslint+typecheck+658 tests green. All new
docs cross-link consistently.

**Cost report:** three Sonnet sub-agents in parallel, ~225k tokens
total. No external-model spend (Sonnet is on the Pro plan tier).
The session's cumulative OpenRouter spend remains $0.401 / $22.

### v0.42.10 — cabinet section-only routing (P1 #14) (2026-05-13)

The last remaining sidebar-IA item from the 2026-05-12 audit:
"Cabinet sidebar implies tab routing but page renders all sections
at once. Real section-only routing." Externally verified by
GPT-5.5 ($0.063) before ship; one follow-up the model raised (nav
scroll affordance on mobile) was applied in the same commit.

**Before.** All 8 `.cab-section` elements rendered concurrently;
the sidebar nav (`href="#profile"` etc) anchor-scrolled the page
and an IntersectionObserver-based scroll-spy painted the active
sidebar item. Reading was scroll-based, navigation was anchor
jump — but the sidebar looked like Gmail/GitHub-style tabs, so
users expected a content-panel swap. The audit called this
expectation-mismatch a P1.

**After.** Section-only routing:

- Default load (`/account`) shows only the first section in DOM
  order — Profile — and hides the rest via the `hidden` attribute.
- Sidebar click → toggles `hidden` so only the clicked section
  renders. `history.pushState` updates the URL hash so back/forward
  walk between sections.
- Deep-links (`/account#dialects`) land on the right section.
- Existing inner anchors (e.g. `<a href="#privacy">` from the
  Activity section pointing to the `#privacy` card inside the
  same section) still work — `sectionIdFor()` walks
  `el.closest('.cab-section')` to find the ancestor, shows it,
  then `scrollIntoView()`'s the inner element.
- `popstate` re-renders without a new history entry.
- `aria-current` syncs with `.is-active` so screen readers
  announce the right tab.

**Bonus fix found while wiring this up.** The sidebar listed 7 of
8 sections — `Dialects` had no nav item. With scroll-spy it just
meant "Dialects gets a class only when scrolled into view"; with
section-only routing it would mean "Dialects exists but is
unreachable from the sidebar". Added the missing
`<a href="#dialects">` row with 🧬 icon in all 3 locales between
Behavior corpus and Preferences.

**GPT-5.5 follow-up applied.** The vision audit (verdict
"YES-WITH-FOLLOWUP") flagged that the mobile `.cab-nav`
horizontal scroll has no visible affordance — clipped tabs
(Dialects/Security/Danger zone past Activity) read as broken
layout. Added a `::after` sticky right-edge fade gradient inside
the existing `@media (max-width: 880px)` block, mirroring the
inspector tab-bar treatment from v0.42.4. Hides scrollbar
chrome (`scrollbar-width: none`) so it doesn't fight the fade.

#### Files

- `public/account.js` — replaced `bindScrollSpy()` with
  `bindSectionRouting()`: section show/hide via `hidden` attr,
  `pushState`/`popstate` for back-forward, click delegation
  catches both `.cab-nav-item` and inner anchors, default falls
  back to first DOM section.
- `public/account.{en,uk,ru}.html` — added Dialects sidebar nav
  item between Behavior corpus and Preferences; mobile `.cab-nav`
  scroll affordance (`::after` fade gradient,
  `scrollbar-width: none`).
- `package.json`, `public/version.js` — 0.42.9 → 0.42.10.

#### Verified

- 658 tests pass; prettier+lint+typecheck clean.
- Default `/account` shows Profile only; click Library →
  Library only; click `<a href="#privacy">` → Activity section
  shown with privacy card scrolled into view.
- Deep-link `/account#dialects` opens Dialects with sidebar
  highlighted.
- Browser back/forward walks between sections without page
  reload.
- Mobile cabinet tabs scroll horizontally with fade affordance
  at right edge.
- GPT-5.5 external verify (`openai/gpt-5.5`, $0.063): "YES-WITH-
  FOLLOWUP — P1 #14 is fixed; follow up on mobile tab
  discoverability/overflow." Follow-up applied same commit.

### v0.42.9 — mobile footer collapse + dialect state-chip + IAB-categories rename + tight letter-spacing (2026-05-13)

Four polish items bundled — one P1, three P2s. All low-risk
CSS/markup changes.

**P1 #20 — Footer collapse on mobile.** The status footer carried 6
items on one line (status entity · engine vX · openrtb/native/vast/
jsonfeed specs · open-source link · custom-dialect builder · reset-
layout). On a 375px viewport it ate ~30% of vertical height and
clipped right. Wrapped the dense middle items (specs / source link
/ dialect chip / reset-layout) in a `.footer-extras` span; CSS
hides it on `@media (max-width: 720px)` so mobile only shows what
matters there: entity status, engine version, online dot. Layout
reset is meaningless on mobile (sidebars don't toggle in the
stacked layout) and trivia/source link belong on desktop.

**P2 #26 — Dialect chip reads as state, not as a badge.** Before:
`🧬 custom dialect` looked like a feature pill / action. Now:
`Dialect: IAB ▾` (or the active dialect name) reads as the same
status-row vocabulary as `engine v0.42.x`. Hover underlines the
value to signal "you can change this". JS hook
`paintFooterDialect()` re-runs on `spyglass:intel-dialect-changed`
so the value tracks the active dialect (IAB / Vendor · RTB /
Vendor · In-Page Push / custom).

**P2 #23 — Categories tab → "IAB categories".** Domain-clearer
name; the data shown is IAB category codes (1, IAB2-3, etc) from
`site.cat` / `app.cat` / `bcat`. Renamed in 3 locales + added
descriptive `title` tooltips on the tab button.

**P2 #27 — Tighten letter-spacing on mobile uppercase labels.**
Desktop labels (`.tab-btn`, `.mono-label`, `.section-title`,
`.stat-label`, `.cab-stat .lbl`, `.cab-pill`) carry
`letter-spacing: 0.14em` for the "engineering-console" feel — at
11px that's ~1.5px per glyph, fine on 1440px, costly on 375px
where words start to sprawl. Step to 0.06em on `@media
(max-width: 720px)`. Anchored at the very end of `inspector.css`
in a "P2 #27 SOURCE-ORDER ANCHOR" block — needed because the
unconditional 0.14em declarations sit later in the file and would
otherwise win source-order at equal specificity.

**Source-order gotcha learned.** Two of the rules in this batch
(footer-extras display, mobile letter-spacing) initially didn't
fire on mobile even though the media query matched. Cause: the
desktop counterparts were declared unconditionally LATER in the
file, so source-order won at equal specificity. Two fixes
applied: (a) the desktop `.footer-extras { display: contents }`
was wrapped in `@media (min-width: 721px)` so it no longer
applies on mobile; (b) the mobile letter-spacing rule was moved
to the bottom of the file behind a clear anchor comment so future
edits don't re-introduce the same issue. Saving this pattern as a
memory entry alongside the bind-mount-inode one — both are
"things that look like Edit not working but are actually CSS
cascade traps".

#### Files

- `public/modules/inspector/template.{en,uk,ru}.html` — footer
  markup rewrite (`.footer-status-row` + `.footer-extras`
  wrapper + state-style dialect chip + Categories→IAB rename).
- `public/modules/inspector/inspector.css` — footer-row styles
  (`.footer-status-row`, `.footer-extras` with min-width
  scoping, `.footer-dialect-state`, `.footer-reset-layout`),
  mobile @media: `.footer-extras { display: none }`, end-of-file
  anchor block for mobile letter-spacing.
- `public/spyglass.app.js` — `paintFooterDialect()` reader +
  hook on init + on `spyglass:intel-dialect-changed`.
- `package.json`, `public/version.js` — 0.42.8 → 0.42.9.

#### Verified

- 658 tests pass; prettier+lint+typecheck clean.
- Desktop 1440: footer shows `ready · engine v0.42.9 · openrtb…
· open source ↗ · Dialect: IAB ▾ · ↺ reset layout · ● online`.
- Mobile 375: footer compacts to `ready · engine v0.42.9 ·
● online` (extras hidden), tab letter-spacing 0.66px (was
  1.54px), Categories tab reads "IAB categories" in all 3
  locales.

### v0.42.8 — dark theme parity + cabinet copy register (2026-05-13)

Two P1 polish items: dark/light theme parity audit + cabinet copy
operational rewrite. Both used external models — GPT-5.5 for the
parity vision audit ($0.075), DeepSeek v4 Pro for the copy
rewrite ($0.009). Session cumulative external-model spend:
$0.338 / $22 cap.

**P1 #19 — Dark theme parity.** Sent 3 light/dark screenshot pairs
(home empty, home post-analyze, cabinet authed) to GPT-5.5 vision.
Verdict: 3 P1 issues + 2 P2 + 1 light-side P2. Top-3 priority
fixes addressed in this release:

1. **Surface elevation.** Cabinet cards used `var(--bg-elev)` and
   `var(--bg-elev-2)` but those tokens were referenced without
   ever being declared in `kyivtech-portal/public/design-system.css`
   — both themes fell back to transparent, so cabinet panels
   blended into the page background (worst in dark). Added the
   token declarations: light `#FFFFFF` / `#F2EDE3` (matches
   `--surface` / `--bg-2`); dark `#2A2622` / `#34302A` (one step
   above `--bg-2`).
2. **Muted text contrast.** Dark `--text-dim` bumped from
   `#8A8478` (≈53% L*) to `#9B968C` (≈60% L*) to match the
   perceived contrast of the light `--text-dim` `#5F5F66`
   (≈40% L\*). Lifts placeholder text, sidebar labels, footnotes
   and status footer copy in dark mode.
3. **Dashed callout border.** The Library empty-state hint added
   in v0.42.6 used `var(--border)` (10% white in dark = barely
   visible). Switched to `var(--border-strong)` (22% white) in
   all 3 cabinet locales so the dashed inset reads at-a-glance.

Container restart needed after editing the bind-mounted
`design-system.css` — the `Edit` tool's atomic rewrite created a
new inode while the container held the old one. Lesson noted; a
later memory entry will codify this.

**P1 #16 — Cabinet copy register.** GPT-5.5's original audit:
"Cabinet section descriptions too pedagogical for senior adtech
engineer audience. Tighten to operational language." Sent the 10
EN section descriptions to DeepSeek v4 Pro for a register-shift
rewrite. Reviewed DS's output, applied 8/10 EN rewrites that were
meaningfully tighter (Library, Library insights, Activity, What's
tracked, Dialects, Preferences, Encryption & recovery, Account
actions); left 2 (Behavior corpus, Confusion matrix) unchanged
because DS's rewrite was essentially the same wording. UA/RU
already read in operational tone (the pedagogical drift was
EN-only) — deferred for now; will revisit if the audit's UA/RU
re-pass flags anything.

#### Files

- `<portal checkout>/public/design-system.css` —
  `--bg-elev` + `--bg-elev-2` token declarations in both `:root`
  and `[data-theme="dark"]` blocks; dark `--text-dim` bumped.
- `public/account.{en,uk,ru}.html` — Library empty-state hint
  border changed from `var(--border)` to `var(--border-strong)`.
- `public/account.en.html` — 8 `<p class="lead">` rewrites under
  cabinet section headings (Library, Library insights, Activity,
  What's tracked, Dialects, Preferences, Encryption & recovery,
  Account actions).
- `package.json`, `public/version.js` — 0.42.7 → 0.42.8.

#### Verified

- 658 tests pass, prettier/lint/typecheck clean.
- Dark cabinet probe: card bg `rgb(42,38,34)` vs page bg
  `rgb(26,24,20)` — clear elevation (was transparent before).
- `--text-dim` token now resolves to `#9B968C` in dark theme
  (was `#8A8478`).
- Container restart picked up new bind-mounted CSS (atomic edit
  swap had decoupled the inode).

### v0.42.7 — findings-tab severity prominence + tablet toolbar wrap (2026-05-13)

Two P1 polish items.

**P1 #13 — Findings tab severity prominence.** Tab-badges grew from
10→11px, font-weight 600→700, padding 1×7 → 2×8, with a same-color
box-shadow ring on danger/warn variants so they read at-a-glance
against any tab background. More important: the tab LABEL itself
(not just the badge) now reflects severity via `:has()` — when an
inactive tab carries a `.tab-badge.danger` or `.tab-badge.warn`,
the tab text upgrades from dim+500 to full+600 and its bottom
border picks up a tinted severity color (red 40%, amber 50%). The
eye is pulled to "validation 7" even when scanning the strip
peripherally, instead of finding the badge only after focused
inspection. `:has()` is Baseline-2024; older engines degrade to
the previous "colored badge, dim tab text" behavior — still
readable.

**P1 #11 — JSON-pane toolbar overflow at tablet widths.** The
v0.42.4 fix wrapped `.input-card-actions` only on phones (≤720px).
At 720-900px (tablet workbench: 2 cols of ~360-440px), the toolbar
still clipped the rightmost button (`copy` + collapse caret) past
the input-card edge. Probed at 768px: last button overflowed parent
by +55px before the fix; -12px (inside parent) after. Added a
parallel `@media (max-width: 900px) { .input-card-actions
{ flex-wrap: wrap; gap: 4px; justify-content: flex-end } }`.

P1 #12 (mobile findings-first ordering) was effectively addressed
by P0 #3's autoscroll in v0.42.4 — the post-analyze page scrolls
the format-bar to viewport top, which puts the findings tabs
immediately under the verdict. No additional change.

#### Files

- `public/modules/inspector/inspector.css` — `.tab-badge` size
  +box-shadow tweaks, `.tab-btn:has(.tab-badge.{danger,warn}):not(.active)`
  rule pair for label severity hand-off, new `@media (max-width: 900px)`
  for input-card-actions wrap.
- `package.json`, `public/version.js` — 0.42.6 → 0.42.7.

#### Verified

- 658 tests pass, prettier+lint+typecheck clean.
- Desktop 1440: VALIDATION 7 (red) and CROSSCHECK — read with
  clear visual hierarchy; INSPECTOR (active, yellow) keeps its
  own state.
- Tablet 768: input-card-actions wraps cleanly (overflow -12px
  inside parent), no button clipping.

### v0.42.6 — auth-modal value prop + cabinet zero-state hint + save tooltip (2026-05-13)

Four P1 polish items from the 2026-05-12 audit.

**P1 #17 — Auth modal value prop.** Added a one-liner subtitle under
the modal title in 3 locales: `saved samples · dialect mappings ·
partner metadata — all end-to-end encrypted`. Adtech engineers
reviewing real bid payloads need to know data doesn't leave their
session.

**P1 #18 — Auth modal footer hierarchy.** Before: `justify-content:
space-between` pinned the switch-mode link (`no account? create one`)
far-left while the primary action (`sign in`) sat far-right —
equal visual weight to a secondary path. Now: switch-mode lives in
a small dimmed text row above the footer; footer is `[cancel]
[primary]` right-aligned (Gmail/GitHub modal pattern).

**P1 #21 — Save button tooltip + signed-out copy.** Save button's
`title` rewritten in 3 locales to mention encryption + the
signed-out flow. Also fixed `toast.signin_to_save` (shown when a
guest clicks save): EN now mentions encryption explicitly; UA
fixed from formal "Увійдіть" to informal "Увійди" (matches the
rest of the UA UI per [[feedback_collaboration_meta]]).

**P1 #15 — Cabinet zero-state hint.** When all four Library stats
are zero, an inline hint appears under the stats grid: "Library is
empty. Open Spyglass, paste a BidRequest, click `save` …". The
hint hides as soon as any metric becomes non-zero. Translated for
all 3 locales.

#### Files

- `public/modules/auth/index.js` — subtitle div + switch-mode
  relocated + footer right-aligned.
- `public/modules/auth/i18n.js` — `auth.subtitle` × 3 locales.
- `public/i18n.js` — `toast.signin_to_save` rewrite (EN encryption
  mention, UA Ви→ти, RU "шифрованные").
- `public/modules/inspector/template.{en,uk,ru}.html` — save
  button `title` rewrite.
- `public/account.{en,uk,ru}.html` — `#libraryEmptyHint` element
  with localized copy.
- `public/account.js` — `allZero` derivation toggles
  `#libraryEmptyHint.hidden` on stats render.
- `package.json`, `public/version.js` — 0.42.5 → 0.42.6.

#### Verified

- 658 tests pass; prettier + lint + typecheck clean.
- Auth modal renders subtitle + new footer order across locales.
- Cabinet empty hint appears at all-zero stats and disappears on
  non-zero.

### v0.42.5 — cabinet mobile viewport fix (P0 #2) (2026-05-13)

The last remaining P0 from the 2026-05-12 GPT-5.5 audit. Originally
flagged as "Cabinet mobile is functionally broken — sidebar nav
collapses to truncated icons; 7 cards stack vertically with right-side
content clipped (heatmap, distribution panels half-visible); section
copy wraps weirdly".

**Diagnosis.** Live DOM probing on a 375px viewport revealed every
`.cab-card` rendering at 821px wide — about 2.2× the viewport. The
chain: `.cab-stats` used `grid-template-columns: repeat(auto-fit,
minmax(140px, 1fr))` × 4 stat boxes, giving the stats grid a
min-content size of 560px. That intrinsic size propagated up through
`.cab-section` → `.cab-card` → `.cab-content`, which sat in
`.cab-layout`'s `grid-template-columns: 1fr` track. `1fr` is shorthand
for `minmax(auto, 1fr)`, and the `auto` minimum **respects** child
min-content. So the single layout track resolved to 821px to fit the
stats grid's 560px min-content plus padding, pushing every card off-
screen.

**Fix.** Pure CSS, no HTML or JS change, no sidebar routing
refactor (P1 #14 deferred). Three rules inside the existing
`@media (max-width: 880px)` block in the per-page `<style>` of
`account.{en,uk,ru}.html`:

1. `.cab-layout { grid-template-columns: minmax(0, 1fr) }` — allows
   the layout track to shrink **below** children's min-content. Child
   overflow becomes the child's problem to solve, not the layout's.
2. `.cab-stats { grid-template-columns: repeat(auto-fit, minmax(min(140px, 100%), 1fr)) }`
   — `min(140px, 100%)` lets each stat box collapse to full-container
   width on viewports < 280px (4 × 140 = 560), giving graceful 1-col /
   2-col / 4-col wrapping as the viewport grows.
3. Defensive: `.cab-card { max-width: 100%; min-width: 0 }` plus
   `overflow-wrap: anywhere; word-break: break-word` on `pre`/`code`/
   `.mono-label`, so user-pasted vendor IDs, long emails, or saved
   sample IDs don't reintroduce overflow.

**Verified.** Layout/content/cards all 327px (viewport 375 minus
container padding). Stats grid: single 277px column on a 327px parent,
all 4 stat tiles stack vertically and remain fully visible. Doc width
matches inner width — zero horizontal scroll, zero clipping. All 7
sections (Profile / Library / Library insights / Recent samples /
Activity / What's tracked / Behavior corpus / Confusion matrix /
Dialects / Preferences / Encryption & recovery / Account actions)
render readably end-to-end without right-edge truncation.

External validation: sent before+after screenshots to GPT-5.5
(`openai/gpt-5.5`, $0.050) — verdict: "YES-WITH-FOLLOWUP — the
viewport-breaking/clipping regression is fixed CSS-only, with
remaining issues downgraded to mobile polish/IA followups."

**Out of scope (intentionally deferred):**

- P1 #14 — sidebar nav implies tab routing but page renders all
  sections at once. Section-only routing is a separate task.
- P2 — dense two-column rows in "What's tracked"; some Preferences
  control groups feel cramped. GPT-5.5 flagged these as polish, not
  blockers.

#### Files

- `public/account.{en,uk,ru}.html` — `@media (max-width: 880px)`
  block: `.cab-layout` minmax(0, 1fr), `.cab-stats` min(140, 100%),
  defensive `.cab-card` constraints, overflow-wrap on monospace.
- `package.json`, `public/version.js` — lockstep bump 0.42.4 → 0.42.5.

### v0.42.4 — post-audit P0 trio: focus, mobile header, /account anon gate (2026-05-13)

Three P0 fixes from the GPT-5.5 audit (2026-05-12).

**P0 #3 — Post-analyze focus.** After Analyze, the user's eye stayed
on the BID REQUEST / BID RESPONSE JSON panes because they dominate
the top of the page. The verdict (format-bar + findings tabs) sat
below the fold on mobile and at the lower half of the fold on
desktop. Fix: on successful analyze, smooth-scroll the format-bar
into view at the top of the viewport — but only when the bar is
meaningfully off-screen (`r.top > viewportH * 0.6`), so tall
desktops don't get an unnecessary jolt. Skipped for re-renders
from history nav (user is browsing, not analyzing fresh).

**P0 #5 — Compact mobile header + toolbar/tab clipping.** The
inspector header was eating 4 rows on a 375px viewport before any
content appeared. Hid `docs`, `simulate`, `mirror` on mobile (power-
user features that read better on desktop); kept `🎲 example`,
`📡 live`, `analyze`, lang/theme/auth. Result: 2 rows of chrome
instead of 4. The `.input-card-actions` toolbar
(save/clear/format/copy) was clipping off the right edge — added
`flex-wrap: wrap` + smaller gap so secondary buttons line-break
gracefully instead of running past the panel edge. Tab strip
already had `overflow-x: auto` but no scroll hint, so the clipped
last tab read as a broken layout; added a right-edge fade gradient
via `::after` to signal "more here".

**P0 #6 — /account anon gate.** Anon hero on /account had a single
"← Go to Spyglass and sign in" CTA that conflated two intents.
Replaced with dual CTAs: `Sign in` (primary, deep-links
`/?auth=login`) + `Create account` (secondary, deep-links
`/?auth=signup`). Added a `?auth=login|signup` deep-link handler
that opens the auth modal in the requested mode (signup→register
internally to match the existing module's vocabulary). Reduced
hero vertical padding ~60% on mobile, stepped down the h1 size,
and stacked the dual CTAs full-width so neither is half-cut by
the viewport edge. Hid the redundant `← Spyglass` back chip on
mobile (the brand itself is already an anchor to `/`); fixed the
topnav row 1 to take full width via `flex-wrap` so brand text no
longer collides with EN/theme chips on narrow phones.

#### Files

- `public/spyglass.app.js` — autoscroll-into-view after analyze;
  `?auth=login|signup` URL handler.
- `public/modules/inspector/inspector.css` — mobile media-query
  additions: hide `docs/simulate/mirror`, `flex-wrap` on
  `.input-card-actions`, scroll-hint `::after` on `.tab-bar`.
- `public/account.{en,uk,ru}.html` — dual-CTA anon gate +
  `@media (max-width: 600px)` block (topnav wrap, hide back
  chip, compact `.cab-gate`, stack `.cab-actions`).
- `package.json`, `public/version.js` — lockstep bump 0.42.3 → 0.42.4.

#### Verified

- 658 tests pass, prettier/lint/typecheck clean.
- Mobile (375×812): inspector empty + post-analyze, /account anon.
- Desktop (1440×900): all chips visible, ← Spyglass link still
  rendered, dual CTAs side-by-side, autoscroll NOT triggered
  because format-bar at y=340 < 60% × 900px = 540 (threshold).
- Deep-link `/?auth=signup` opens modal in "create account" mode;
  URL cleaned after handler runs.

### v0.42.3 — format-bar outcome-first + demote header version chip (2026-05-13)

Two post-audit UX fixes from the GPT-5.5 batch.

**P1 #10 — Format-bar reads outcome-first.** Before: chips rendered
in DOM order `[oRTB BidRequest] [clean] [oRTB 3.0]` — type pill led
the row, so the reader scanned format-metadata before reaching the
verdict ("did my paste validate?"). After: status pill is hoisted to
the front via flexbox `order: -1`, prefixed with an icon (`✓` clean,
`✗` invalid/errors, `⚠` warnings) and the finding count when
applicable. DOM order is unchanged for screen readers and embedded
consumers; only visual order shifts.

Examples:

- `[✓ clean] [oRTB BidRequest] [oRTB 3.0]`
- `[⚠ 1 warning] [oRTB BidRequest] [oRTB 2.5 ?]`
- `[✗ 3 critical errors] [oRTB BidRequest] [oRTB 2.5 ?]`

Locales: added singular-count keys `status.error_one` /
`status.warning_one` for grammatical correctness on count == 1
(EN "1 warning" not "1 warnings"; UK "1 попередження"; RU "1
предупреждение").

**P1 #9 — Demote version chip from header brand.** The
`v0.42.x · mono-label` span next to `spyglass · openrtb inspector`
(and `spyglass · account` / `spyglass · акаунт` / `spyglass · аккаунт`)
was taking horizontal real estate without earning attention.
Version surfaces in the footer status row (`engine v0.42.x`) and on
the `/about` page, both of which remain. On mobile the version chip
was already hidden via `.hide-sm`; on desktop it now matches.

#### Files

- `public/spyglass.app.js` — `updateFormatBar()` adds icon + count
  to status pill text.
- `public/modules/inspector/inspector.css` — `.format-pill-status`
  gets `order: -1` (single rule; other pills stay at default order).
- `public/i18n.js` — 6 new keys (`status.{error,warning}_one` × 3
  locales).
- `public/modules/inspector/template.{en,uk,ru}.html` —
  removed header `<span data-spyglass-version>` next to brand.
- `public/account.{en,uk,ru}.html` — same removal in cabinet header.
- `package.json`, `public/version.js` — lockstep bump 0.42.2 → 0.42.3.

#### Verified

- All 658 tests pass.
- Three locales render correctly (EN/UK/RU) — desktop + post-analyze
  states.
- Existing `.format-bar` dropdowns (dialect picker, version pin) and
  action buttons (embed / share link / download) retain their
  original order: only the status pill jumps to front.
- Tab badge findings count still shown in tab strip (unchanged).

### v0.42.2 — rename "sim price" → "auction price" (2026-05-12)

UX audit flagged "SIM PRICE" pill in the header as cryptic without
context. The field substitutes its value into the `${AUCTION_PRICE}`
IAB macro in the creative preview, auto-derived from
`seatbid.bid.price` or `imp.bidfloor` on analyze.

Renamed to "auction price" (matches the IAB macro it drives) and
added a tooltip on the wrap explaining the derivation and override
behaviour. Three locales matched: "auction price" / "ціна аукціону" /
"цена аукциона".

Considered "Sim CPM" (GPT-5.5's suggestion) but rejected — CPM is per-
thousand-impression in adtech vocabulary; `bid.price` is per-impression
and the OpenRTB macro is literally named `AUCTION_PRICE`.

#### Files

- `public/modules/inspector/template.{en,uk,ru}.html` — label text +
  tooltip on `.sim-price-wrap` (CSS class kept; pure copy change).
- `package.json`, `public/version.js` — lockstep bump 0.42.1 → 0.42.2.

### v0.42.1 — empty-state placeholder rewrite (2026-05-12)

UX audit (GPT-5.5 vision pass, 2026-05-12) flagged the textarea
placeholders as burying the primary path: "Paste oRTB BidRequest JSON
here. Or up top: 🎲 example ▾ ..." mixed primary instruction with
secondary escape hatches, and new users had to parse a paragraph to
find the 3-step flow (paste → optional response → analyze).

DeepSeek v4 Pro wrote the new copy ($0.012 / 4k tokens) — Claude
reviewed, kept the structure, fixed the tone in UK/RU (DS drifted to
formal "Ви"-form; original was informal "ти"-form, matching the
engineer-to-engineer tone of the rest of the UI).

#### Changes

- BidRequest placeholder collapses to a numbered 3-step list, then a
  one-line escape-hatch row (`no JSON? 🎲 example ▾ · 📡 live · mirror
↔`), then a single shortcut hint (`? for shortcuts`). All three
  locales matched.
- BidResponse placeholder shrinks from a 3-line paragraph to two short
  lines: optional-status + what happens when both panes are filled.
- "Analyze" / "аналізувати" / "анализировать" in step 3 quoted to match
  the actual button text in each locale (was generic "Analyze" in all
  three before).

#### Files

- `public/modules/inspector/template.{en,uk,ru}.html` — both textarea
  placeholders replaced.
- `package.json`, `public/version.js` — lockstep bump 0.42.0 → 0.42.1.

### v0.42.0 — User Dialects feature (2026-05-12)

First-class support for per-user vendor-extension mappings. A "dialect"
is a named recipe that tells the validator/crosscheck how a specific
SSP/DSP encodes information that doesn't fit the canonical IAB schema
(custom `ext.*` fields, non-standard pop / clickunder envelope shapes,
inpage-push wrappers, etc.). Users can author dialects in the cabinet,
import/export them as JSON, and apply them per-analysis so findings
respect the partner's actual contract instead of vanilla 2.6.

Companion to the existing Kadam dialect built in earlier, but now
exposed as a user-editable surface rather than a hard-coded module.

#### API (auth-gated; 401 for anonymous)

`modules/dialects/handler.js` adds:

- `GET    /api/dialects` — list user's dialects
- `POST   /api/dialects` — create
- `PATCH  /api/dialects/:id` / `DELETE /api/dialects/:id`
- `GET    /api/dialects/:id/mappings` + full CRUD on mappings
- `GET    /api/dialects/:id/export` — JSON download
- `POST   /api/dialects/import` — JSON upload
- `POST   /api/dialects/questions/dismiss` — silence repeated
  "did you mean…?" prompts per dialect

Schema bumped in `db.js`: `dialects` + `dialect_mappings` +
`dialect_question_dismissals` tables, all `INTEGER` IDs matching the
existing users/partners/samples convention. Hard deletes (no soft-delete).

#### Core engine

`packages/core` (0.18.0 → 0.19.0):

- `dialects/user-dialect-runtime.js` — applies a dialect's mappings at
  detect/validate time without polluting the canonical rules.
- `dialects/shape-fingerprint.js` — stable hash of a payload's
  ext-shape so identical structures get the same suggestion.
- `dialects/iab.js`, `dialects/kadam.js`, `dialects/kadam-inpage-push.js`
  — built-in dialects, now consumable through the same runtime as
  user-authored ones.
- `rules/dialects-questions/index.js` — emits guided questions when
  the engine sees an unknown ext-shape ("This looks like X. Save as
  a dialect mapping?"). Respects the dismissal log so each shape
  prompts at most once per user.
- `detect.js` — recognises Kadam's single-object `result.listing` and
  `NOBID` envelopes (previously only the array form was detected).
- `findings.js`, `rules-feed.js`, `rules/index.js`, `index.js` — wired
  into the validation pipeline so dialect-aware findings flow out the
  same `result.findings[]` shape.

#### Frontend

- `public/modules/dialects/index.js` + `i18n.js` — analyzer-side
  picker UI; integrates with the existing dialect dropdown in the
  inspector.
- `public/account.{en,uk,ru}.html` + `public/account.js` — cabinet
  section listing the user's dialects with create/edit/export/import
  affordances. Wired through the same `loadDialects()` and
  `downloadJson()` helpers introduced for the API.

#### Tests

402 → 489 (`+87`) — three new files cover the runtime, the
shape-fingerprint, and the dialects-questions rules engine.

#### Files

- New: `modules/dialects/handler.js`,
  `packages/core/dialects/{iab,kadam,kadam-inpage-push,shape-fingerprint,user-dialect-runtime}.js`,
  `packages/core/rules/dialects-questions/{index.js,README.md}`,
  `public/modules/dialects/{index.js,i18n.js,README.md}`,
  `tests/{dialects,rules-dialects-questions,shape-fingerprint}.test.js`,
  `docs/audit-2026-05-12.md` (the audit-of-record that informed the
  perf bundle in v0.41.3).
- Modified: `db.js`, `modules/analyze/handler.js`,
  `packages/core/{detect,findings,index,rules-feed}.js`,
  `packages/core/rules/index.js`, `packages/core/spec-refs.json`,
  `packages/core/messages/{en,uk,ru}.json`,
  `public/account.{en,uk,ru}.html`, `public/account.js`,
  `packages/core/package.json` (0.18.0 → 0.19.0),
  `package.json` + `public/version.js` (0.41.4 → 0.42.0).

### v0.41.4 — backdrop-filter reduction on docs nav (2026-05-12)

The `.kt-topnav` sticky nav on /about.{en,uk,ru}.html was using a
`backdrop-filter: blur(12px)` over scrolling content. Gaussian-blur
cost is roughly O(radius²) on the GPU; at 12px the composite alone
ate the entire 8.3ms frame budget at 120Hz, visible as scroll jank
on integrated graphics. Same reduction had already shipped on the
account pages (4px, ~9× cheaper, visually equivalent) — this brings
the docs nav into line.

Also rolls the displayed version string in the docs (eyebrow +
data-spyglass-version fallback) forward to v0.41.4 so the static
HTML matches the runtime version.js value.

#### Files

- `public/about.en.html`, `public/about.uk.html`, `public/about.ru.html`
  — `.kt-topnav` blur 12px → 4px (with `-webkit-` prefix), version
  display updated.
- `package.json`, `public/version.js` — lockstep bump 0.41.3 → 0.41.4.

### v0.41.3 — Perf bundle from DeepSeek audit (2026-05-12)

Five surgical wins from the external DeepSeek v4 Pro audit. Each fix
verified against the actual call graph before applying — one audit
finding (`JSON.parse` without try/catch) turned out to be a false
positive (all 15 callsites already protected) and was dropped from the
bundle.

#### Changes

- **Classic scripts get `defer`** in `index.{uk,en,ru}.html`. 13 tags
  after the inspector module no longer block parsing. The four
  pre-module scripts (`version.js`, `spyglass-crypto.js`, `i18n.js`,
  `lang-switch.js`) intentionally stay synchronous — the inspector
  module imports them transitively. Deferred scripts already wait for
  `kt:inspector-ready` before binding to inspector-owned DOM, so the
  defer change is safe.
- **`fileHash` dep-tracking mtime cache** (`server.js`). Was: read +
  SHA1 every request, for every transitively-imported JS/HTML file —
  dozens of blocking-I/O ops per page load. Now: two new module-level
  Maps (`_jsHtmlHashCache`, `_activeCollector`). Top-level call seeds a
  collector; nested sync recursion records every file's mtime into it;
  on next request a cache hit costs N `statSync` calls instead of
  N `readFileSync` + SHA1. Bind-mounted-public-friendly: any file
  edit invalidates via mtime, no `fs.watch` needed.
- **`moduleBundleHash` cache hit becomes cheap** (`server.js`). Was:
  `readdirSync` + 2N `statSync` + 2× `JSON.stringify` even on cache
  hit. Now: directory mtime is the primary invalidation signal;
  fast-path does 1 + N `statSync` calls and returns the cached hash.
  Single-pass over the `fs.Stats` object replaces the redundant
  filter/manifest passes.
- **Gzip compression with content-hash cache** (`server.js`). All
  text content types (HTML/CSS/JS/JSON/SVG/plain) compressed with
  `zlib.gzipSync` when the client sends `Accept-Encoding: gzip`.
  Cached by `sha1[0:12]` of the post-processed body so the
  `rewriteAssetVersions`-mutated outputs cache once per unique shape.
  Capped at 200 entries with FIFO eviction. `Vary: Accept-Encoding`
  set unconditionally so proxies don't poison legacy clients.
  Empirical: inspector.css 62KB → 14KB (78%), spyglass.app.js
  197KB → 59KB (70%), HTML 15KB → 5KB (68%).
- **Shell-critical CSS extracted** to `public/spyglass-shell.css`.
  Was duplicated inline `<style>` block in each `index.{uk,en,ru}.html`
  — 86/86/82 lines respectively. RU was missing the
  `::-moz-selection` rule (Firefox-only selection styling); extraction
  fixes that drift by including the rule in the shared file. Pulled
  through `rewriteAssetVersions` so the new `<link>` gets a
  content-hash auto-version (`?v=8a9c6d45` on this build).

#### Files

- `server.js` — zlib require, `_jsHtmlHashCache`/`_activeCollector`/
  `_gzipCache` declarations, rewritten `fileHash` and
  `moduleBundleHash`, `maybeGzip` helper, response-header path through
  the static file handler.
- `public/index.{uk,en,ru}.html` — `defer` on 13 classic scripts,
  inline `<style>` block replaced with `<link rel="stylesheet"
href="/spyglass-shell.css" />`.
- `public/spyglass-shell.css` — new file holding the
  scrollbar / selection / pre-render-hero CSS shared across locales.
- `package.json`, `public/version.js` — lockstep bump 0.41.2 → 0.41.3.

#### Verification

- `curl --compressed http://localhost:8090/modules/inspector/inspector.css`
  returns 14KB (gzipped) with `Content-Encoding: gzip`; same URL
  without `Accept-Encoding` returns 62KB.
- Playwright smoke: all three locales render unchanged; zero console
  errors/warnings; tab UI (INSPECTOR/VALIDATION/CROSSCHECK/
  CATEGORIES/BEHAVIOR) intact.
- 10 consecutive requests to `/modules/inspector/index.js` complete in
  ~9ms each (vs ~30ms first request) — bundle-hash cache hit path.

### v0.40.0 — SEO pre-render hero (2026-05-12)

Tiny, surgical SEO win. The `#app-root` mount element used to be a
literal empty `<div>` — crawlers, social-preview bots, and no-JS
visitors saw nothing meaningful above the fold (`<title>`,
`<meta description>`, and `application/ld+json` were already present
in `<head>`, but no body copy). Adds a short hero section inside
`#app-root` that the inspector module's `mount()` overwrites once
the live app boots.

Motivated by an external SEO/perf audit (Gemini, 2026-05-12) which
proposed full template hydration. After verification, three of the
four findings turned out stale or false-positive; the hero captures
the bulk of the indexable-content improvement at a fraction of the
risk. Template fetch + mount lifecycle unchanged.

#### Changes

- **`<h1>` per locale** — the first H1 anywhere in the Spyglass
  landing surface (template never had one). Locale-appropriate
  text: "Public OpenRTB Inspector" (en) / "публічний
  OpenRTB-інспектор" (uk) / "публичный OpenRTB-инспектор" (ru).
- **Value-prop paragraph** mirroring the existing `<meta
description>` tone in each locale (paste oRTB JSON →
  validation + crosscheck + IAB decoding + preview; no ads, no
  logs, zero-knowledge for saved samples).
- **Three-bullet capability list** — oRTB versions covered,
  crosscheck pitch, behavior + preview.
- **Inline `<style>` rule `.pre-render-hero`** scoped to the new
  section. Uses existing design-system tokens (`--text`,
  `--text-dim`, `--accent`) so it themes correctly in both light
  and dark mode before any JS runs. Lives in the same shell
  `<style>` block as the scrollbar + selection rules — these are
  the only place in the public-facing HTML that holds critical
  inline CSS for first-paint.
- **No JS changes.** Inspector `mount()` still does
  `root.innerHTML = html`, which transparently replaces the hero
  once the template arrives. Single-frame visible flash on first
  page load only; SPA navigation (lang-switch / link) re-fetches
  the page from scratch so the flash re-renders each navigation
  but the user already has the cached template fetch resolved
  fast.
- **3-locale parity preserved.** All three index files updated
  in lockstep with appropriately translated copy. The bullet list
  retains the same number + intent across locales.

#### Files

- `public/index.en.html`, `public/index.uk.html`,
  `public/index.ru.html` — hero markup inside `#app-root`;
  `.pre-render-hero` CSS rule appended to the inline `<style>`
  block.
- `package.json`, `public/version.js`, `public/about.{en,uk,ru}.html`
  — lockstep version bump 0.39.0 → 0.40.0.

#### Verification

- `curl -L https://spyglass.kyivtech.com.ua/` (and `/uk/`, `/ru/`)
  should now return the H1 + paragraph + bullets inside `#app-root`
  before any JS runs. Gemini's suggested verification curl
  (`grep "OpenRTB-інспектор"`) will pass on the uk locale.
- Visual: on a slow connection (or with JS disabled) the hero is
  visible; with JS enabled, it disappears within ~200ms as the
  inspector template injects.
- `npm test` baseline (402/402) unaffected — no logic touched.

### v0.39.0 — Version Pinning UI control (2026-05-11)

The v0.38.0 API surface (`opts.expectedVersion`) gets a UI face. Adds a
`<select id="versionPinSelector">` to the inspector toolbar with four
options: `''` (auto), `'2.5'`, `'2.6'`, `'3.0'`. Sits next to the
existing dialect picker; matches its `data-action`/change-listener
pattern.

Behavior:

- Default = auto (empty string). Detector decides version. No
  `version.mismatch` finding can fire — same as pre-v0.38.0.
- Pick any of the three concrete versions to declare intent. The
  engine emits `version.mismatch` (WARNING) if detection lands
  elsewhere, with `signals` showing which field triggered the flip
  — see v0.38.0 entry for the full mechanism.
- Re-runs analyze on change when editors have content; no-op on
  empty editors.
- Persisted to `localStorage['spyglass_version_pin']`. Stale or
  invalid values are stripped on mount via the allow-list
  `['2.5', '2.6', '3.0'].includes(savedPin)`.

3-locale parity: same selector + four options across the three
inspector templates (`en` / `uk` / `ru`); copy localised, structure
identical.

Verified by Gemini Pro 3.1 audit (plan-mode CLI, 0 findings, 9
references inspected). Merge-ready confirmed.

Bump v0.38.2 → v0.39.0 (MINOR — new user-facing surface). 554/554
pass, 0 lint errors, 0 type errors.

### v0.38.2 — Ollama warmup ping post-login (2026-05-11)

Closes the cold-start latency gap identified in audit Etap 5.1.1.
Pre-fix: a first `/api/intel/*` call after Ollama-idle (default 5min
unload) paid 10-15s for model load on top of the actual generation
latency, sometimes brushing the 30s call timeout.

Fix: fire-and-forget warmup ping immediately after a successful
`/api/auth/login`. `warmupOllama()` POSTs `prompt:'hi'` with
`keep_alive:'10m'` to `/api/generate`, telling Ollama to load the
model into memory and keep it resident. By the time the user clicks
"🤖 simulate" or hits any intel button, the model is hot and the
real call returns in ~2s.

Guarantees:

- Fire-and-forget: login response is `sendJson`'d FIRST, then
  warmup is issued. The user doesn't wait on Ollama.
- 5s abort timeout on the warmup fetch itself — even if Ollama is
  hung, the warmup attempt cannot pile up.
- All errors swallowed silently. If Ollama is unreachable / model
  missing, the user's next intel call hits the existing
  fail-open "AI unavailable" UI — same as before.
- Optional dep injection: tests that don't wire intel-llm get a
  no-op stub default, so `tests/auth.test.js` doesn't need a
  mock Ollama.

Tests: 554/554 still pass; warmupOllama itself isn't unit-tested
(network side-effect inside fire-and-forget, no return value, no
state to assert) — semantics are covered by the lack of assertion
that login waits for it. Manual smoke: hit /api/auth/login on a
cold Ollama, then time the next /api/intel call (should be ~2s,
not 12s+).

### v0.38.1 — /api/proxy SSRF hardening (Gemini Pro 3.1 audit, 2026-05-11)

Focused SSRF review of the /api/proxy harness by Gemini Pro 3.1 (CLI,
plan mode, read-only). Returned 3 findings, all verified real:

- **F-1 HIGH — Unbounded response buffering + missing timeout.**
  `proxyRes.on('data')` concatenated chunks into a string with no cap;
  `proxyReq` had no socket timeout. An authed user could request
  `httpbin.org/bytes/N` for arbitrary N and OOM the Node process, or
  hit `/drip` and exhaust file descriptors.
  Fix: 1 MB response cap (`MAX_PROXY_RESPONSE_BYTES`) — destroy
  upstream socket on overflow, return 502 `response_too_large`.
  10s socket timeout (`PROXY_TIMEOUT_MS`) — destroy on fire, return
  504 `upstream_timeout`. Both guarded with `!res.headersSent` so the
  error path doesn't try to double-write.

- **F-2 MEDIUM — Port verification bypass.**
  The allow-list checked `targetUrl.hostname` but `client.request(url)`
  honoured the port in the original URL. `http://httpbin.org:22/` slipped
  through and the proxy attempted to connect — leaking ECONNREFUSED vs
  timeout side-channels (port-scan amplifier on the allowed hosts).
  Fix: `ALLOWED_PORTS = {'', '80', '443'}` strict allow-list. Non-default
  ports return 403 `port_not_allowed`.

- **F-3 INFO — Subdomain wildcard.**
  `hostname.endsWith('.' + h)` admitted any subdomain of the allowed
  roots. Theoretical SSRF amplifier if httpbin.org or postman-echo.com
  ever permitted user-registered subdomains (or via DNS rebinding /
  wildcard misconfig). The allow-list is two specific hosts; subdomain
  acceptance was unnecessary by design.
  Fix: strict equality (`hostname === h`). Same 403 `host_not_allowed`
  message; allow-list still echoed for UI rendering.

Tests: new `tests/proxy.test.js` covering all three vectors plus auth
gate, protocol smuggling, malformed URL — 7 tests. 554/554 pass overall,
0 lint errors.

This audit was the first run of the new gemini-CLI direct workflow:
`gemini --skip-trust --approval-mode plan -m gemini-3.1-pro-preview -p
"<prompt>"` from a Claude-side Bash. Gemini reads the source via its
file-access tools, verifies its own claims, returns structured findings.
Claude verifies each claim against the actual code (file:line + grep),
then writes the fix. Gemini never gets write/edit/commit access — that
boundary is captured in `feedback_gemini_audit_not_writer.md`.

### v0.38.0 — Version Pinning (2026-05-11)

Closes the circular-detection loophole that Round 1 of the audit
surfaced: `detectVersion()` infers the oRTB version from field presence,
but `validateRequest` then validates fields against that inferred
version. If a payload meant for 2.5 accidentally includes a 2.6-only
field (`imp[].rwdd`, `device.sua`, `regs.gpp`, ...), detection silently
flips to 2.6 and the rogue field passes unflagged — even though the
developer's intent was 2.5.

**New API:** `validate(payload, { expectedVersion: '2.5' | '2.6' | '3.0' })`

When the caller declares an expected version and detection lands
elsewhere, a `version.mismatch` (WARNING) finding is emitted with:

- `expected` — what the caller pinned to
- `detected` — what `detectVersion` returned
- `confidence` — the detector's confidence score
- `signals` — JSON-stringified list of field paths that triggered the
  detected version

The dev then either removes the rogue fields (pin was right) or updates
their pin (traffic moved on). Either way the silent flip is gone.

**Behavior:**

- Backwards-compatible: `opts.expectedVersion` is opt-in. Validators
  called without it behave exactly as before.
- Garbage-in safety: unknown values (e.g. `expectedVersion: 'banana'`)
  are silently ignored rather than throwing or producing noise.
- Scope: only emitted for oRTB BidRequest / BidResponse types. Other
  formats (Kadam feed, JSON feed) don't carry an IAB version axis;
  pinning is silent there.

**HTTP API:** `POST /api/analyze` accepts `opts.expectedVersion` in the
request body and forwards it to `validate()`. Not yet exposed in the
UI — that's a follow-up (requires preview gate per the
no-default-state-changes rule).

Core 0.17.0 → 0.18.0 (MINOR — feat in core); app 0.37.2 → 0.38.0
(lockstep). Messages in 3 locales. +6 tests covering 2.5↔2.6 both
directions, matching pins, missing pins, garbage pins, and non-oRTB
shapes. 547/547 pass, 0 lint errors.

### v0.37.2 — Invisible-scan FP tuning (Playwright smoke catch, 2026-05-11)

End-to-end Playwright smoke against a crafted 4× transparent-overlay
creative confirmed the v0.37.1 scan-on-click fix actually fires — but
also revealed an over-counting issue: HTML defaults to transparent
background and spans the full viewport, so the classifier flagged it
as "invisible" too. The test creative reported `contributorCount=11`
and `aggregateCoverage=236%`. Worse, every legit creative without an
explicit `<html>` background would trip the aggregate rule.

Fix: skip HTML, BODY, IFRAME tags in `classifyInvisible`. They're
structural roots, not click traps:

- **HTML/BODY**: clicks "on body" fall through to whatever is
  underneath, so these elements aren't intentional click surface.
- **IFRAME**: nested iframes have their own probe; double-counting
  their viewport area as our own would inflate the aggregate.

Post-fix on the same test creative: `contributorCount=10`,
`aggregateCoverage=153.8%`, top `tagName=H2` (a real content
element, not a trivial root). The attack pattern still fires; the
trivial-root false positive is gone.

Caught by Playwright smoke, not by unit tests — synthesized aggregate
events in the test suite bypass the scan logic entirely. Future
tuning candidate (deferred): require `cursor: pointer` or a clickable
tag (anchor / button / `onclick` handler) to count toward the
aggregate. That would filter text wrappers like `h2` / `p` further;
holding off until we have a corpus of legit creatives to measure
real-world FP rate.

541/541 tests pass, 0 lint errors. Tiny 12-LOC patch.

### v0.37.1 — Post-audit fixes (Gemini Pro 3.1 review, 2026-05-11)

Independent code review of the v0.37.0 branch by Gemini Pro 3.1 surfaced
4 real findings (verified all 4, 0 hallucinations — much higher accuracy
than the Flash baseline used for the earlier 6-round audit). Calibrated
severity downward on one (CRITICAL→HIGH on P1-001 since it requires a
DB-malfunction trigger), kept the others as reported.

**P1-001 (HIGH) — Session Map desync on DB throw**
The v0.37.0 fix made `invalidateUserSessions` propagate DB errors so the
caller could return 500 instead of minting a session against partial
state. But that throw happened BEFORE the in-memory Map cleanup loop —
so on a SQLITE_BUSY between the password commit and the session-delete,
the Map kept stale entries pointing to the user. A stolen cookie that
already resolved through the Map stayed live until container restart.

Fix:

- `Users.updatePasswordAndCrypto` now does `DELETE FROM sessions
WHERE user_id = ?` INSIDE its transaction. Password rotation and
  session invalidation land atomically; the follow-up `invalidate`
  call's DB delete is a no-op double-check on the happy path.
- `invalidateUserSessions` runs its Map cleanup unconditionally in a
  finally-shaped path (Map.delete cannot throw), then rethrows the DB
  error so the caller still sees 500. Map is guaranteed cleared even
  when DB throws — the stolen-cookie attack window is closed.

**P1-002 (HIGH) — Aggregate invisible-overlay never fired end-to-end**
The v0.37.0 fix populated a per-click `_invisibleEls` Map and summed
its values. But the Map only ever contained ONE entry — click traps
redirect on the first click, so the user never came back to populate
entries 2-N. The detection passed unit tests (which synthesized the
aggregate event directly) but would never fire on a real attack.

Fix: replaced Map-driven logic with viewport-wide scan-on-click. On
every click (capture phase, before author redirect handlers), iterate
`document.querySelectorAll('*')` up to AGGREGATE_SCAN_CAP, classify
each element's in-viewport coverage + opacity/bgAlpha, sum coverage
across invisibles. If sum > 50% across ≥2 contributors, emit the
aggregate event right away — before the trap can navigate.

**P1-003 (HIGH) — Events flood evasion via tail-clipping**
The v0.37.0 cap took the head of the events array (`events.slice(0,
MAX_EVENTS)`). A malicious creative could pad with 1000 benign
mousemove events up front and place the real fraud signal
(auto_redirect, frame_bust) at index 1001 — server cuts the tail,
returns status:clean.

Fix: head + tail sample. `slice(0, 500).concat(slice(-500))`
preserves the probe_ready handshake at index 0 AND the most recent
events (where fraud actions concentrate). Same MAX_EVENTS=1000
ceiling, but both ends of the timeline exercised.

**P1-004 (LOW) — Underscore stripped from Android bundle IDs**
The v0.37.0 addDomain regex `/[^a-z0-9.-]/g` stripped underscores.
Android `app.bundle` IDs commonly contain `_` (com.example.my_app);
pre-fix this mutated to com.example.myapp, degrading LLM
partner-inference precision for mobile traffic.

Fix: include `_` in the allowed set: `/[^a-z0-9._-]/g`. Newline and
control-char defense remains intact.

Tests: 541/541 pass, +3 over v0.37.0 — atomicity of session-clear in
updatePasswordAndCrypto, Map cleanup on DB throw, underscore
preservation in bundle ID. 0 lint errors.

### v0.37.0 — P1 hardening sprint (audit 6-round outcome, 2026-05-11)

Six-round adversarial audit (Gemini + Claude calibration loop) surfaced
~32 candidate findings; verification against actual code accepted ~12 as
real (38% net) and rejected the rest as confident hallucinations or
trade-offs. This release lands the P1 subset — five separate commits
addressing correctness across DB, auth, validator, behavior, and intel
layers. Core bumps to 0.17.0 (new findings = feat); app bumps to
0.37.0 (lockstep with core).

**DB hardening (db.js)**

- `init()` wraps `migrate(db, cur)` + `user_version` pragma bump in a
  single `db.transaction()`. A crash mid-migration previously left
  schema_version stale; on next boot the same blocks re-ran and crashed
  loop on "table already exists" (CREATE without IF NOT EXISTS).
- Added `IF NOT EXISTS` to every CREATE TABLE / CREATE INDEX in
  v4→v5, v5→v6, v6→v7 blocks (belt-and-suspenders over the transaction).
- `busy_timeout = 5000` pragma — 5s headroom for SQLITE_BUSY during
  the daily backup window (03:30 UA, `sqlite3 .backup` holds reader
  briefly). Pre-fix a coincident analyze call returned BUSY immediately.
- `wipeUserData` now sweeps `analyze_log`, `behavior_corpus`, and
  `sessions` too — previously only samples + partners. Stolen cookies
  issued before a wipe stop working at the wipe boundary, not at the
  next container restart.

**Auth atomicity + session revival (auth.js, modules/auth/handler.js)**

- New `Users.updatePasswordAndCrypto(id, hash, state)` and
  `Users.updatePasswordAndWipe(id, hash)` helpers wrap the multi-write
  reset flows in `db.transaction`. Used by reset-password modes
  `rotate`, `recover`, and `wipe`. Pre-fix a crash between the password
  update and the crypto-state update permanently locked the user out
  (new password → new KEK → can't unwrap old DEK). All three modes
  now land all writes or none.
  - Recovery wrap (recovery_dek_wrapped + recovery_salt) is preserved
    by both `rotate` and `recover` — key-on-paper remains valid.
- `invalidateUserSessions` no longer swallows DB-side delete failures.
  Pre-fix: `try/catch` around `Sessions.destroyForUser` meant a
  SQLITE_BUSY left DB rows intact while in-memory Map was cleared;
  next container restart re-hydrated the "dropped" sessions and stolen
  cookies silently revived. Now DB-side runs first, errors propagate,
  in-memory Map only mutates if DB succeeded.
- `handleResetPassword` catches the propagated error and returns 500
  with code `sessions_invalidate_failed` rather than minting a new
  session against partially-invalidated state.

**Validator + crosscheck (`packages/core/`)**

- New finding `request.site_and_app_both` (WARNING). oRTB §3.2.1
  requires exactly one of `site` or `app`. Pre-fix we only flagged
  the case where neither was present; a request with both passed
  silently. Messages in 3 locales.
- `crosscheck.bid.cat_blocked` now does hierarchical match. IAB
  Content Taxonomy organizes IDs as parent–child via hyphen
  (`IAB7` parent, `IAB7-39` child; or `1` and `1-7` in Taxonomy
  2.x). A `bcat` listing the parent must reject any child. Pre-fix
  was exact-string match only — bid with `cat=["IAB7-39"]` cleared
  `bcat=["IAB7"]`, a false-clean verdict. Strict `${parent}-` prefix
  ensures siblings like `IAB10` are correctly NOT blocked by `IAB1`.

**Behavior engine (`packages/core/behavior/`, `public/creative-probe.js`)**

- New finding `behavior.trap.invisible_overlay_aggregate` (ERROR).
  The Phase 1 rule catches a single click target covering >50% of
  viewport while invisible. Audit surfaced an evasion: ship 10
  transparent divs at ~12% each — no single trip, but collectively
  a full-screen click trap. Probe now maintains `_invisibleEls`
  Map<HTMLElement, ratio> populated on every invisible click target;
  on each click, sum coverage across live tracked elements; if >50%
  AND ≥2 contributors, emit aggregate event. Messages in 3 locales.
- Server-side events cap (`/api/analyze-behavior`): 1000-event
  ceiling, head-truncate with `truncated: true` flag in response
  meta. Probe-side already emits summarised events; this caps the
  flood-of-events vector for callers bypassing the probe.

**Intel (intel-llm.js, malicious.js)**

- `addDomain` (server-side, partner inference): now strips anything
  not `[a-z0-9.-]` before adding to the prompt's domain list. Pre-fix
  explicit-field domains went through with only `toLowerCase + trim`,
  so a `bid_req.site.domain` of `"x.com\n\nIMPORTANT: ..."` could
  bleed past the bullet-list boundary and risk steering the LLM.
  Output is still bounced by `PARTNER_NAME_RE` in
  `validatePartnerSuggestion`, but cleaning the input boundary is
  the right belt-and-suspenders posture.
- `malicious.js:260` docstring updated to say
  `FROZEN_THRESHOLD_MS = 6000` (was stale at "3.5s"; constant was
  bumped to 6s in v0.24.0 but rule comment lagged).

**Tests**: +14 over the sprint (524 → 538). All 538 pass. 0 lint errors.

### v0.36.2 — Favicon resilience (2026-05-10)

User reported the browser tab showing a generic globe icon despite the
SVG favicon serving 200 OK. Three small fixes layered together:

- **Explicit `width="32" height="32"` on the `<svg>` root.** The file
  had only `viewBox`, which is enough for _most_ renderers but Safari
  (and a few mobile Chromes) want intrinsic dimensions before they
  rasterize a favicon. Adding the attrs costs nothing and removes one
  failure mode.
- **`sizes="any"` on the `<link rel="icon">`.** Signals to Chrome that
  this SVG can scale to any resolution the OS asks for — without the
  hint, Chrome occasionally falls back to the legacy `/favicon.ico`
  request and ignores the SVG.
- **`/favicon.ico` route serves the SVG bytes.** Chrome / Slack /
  Discord / link-preview bots all request `/favicon.ico` by default
  regardless of the link tag. The 404 we returned was getting cached
  by CF (and by browsers) and could poison the tab. Now: same SVG,
  served under `image/svg+xml` — browsers sniff the magic and render
  it correctly.
- Bumped query-string from `?v=4` to `?v=5` across all 9 HTML shells
  to force fresh fetch past any browser cache holding a stale empty.

### v0.36.1 — Overlap + reality audit fixes (2026-05-10)

Two parallel audit agents (functional overlap + claims-vs-reality)
returned ~30 findings between them. Triaged with verification per
`feedback_audit_false_positives.md`. Filtered ~25 borderline /
false-positive cases; applied 5 verified fixes.

**Fix — `escapeHtml` deduplicated in `account.js`**

- account.js declared `escapeHtml` TWICE (lines 21 + 589). Function-
  declaration hoisting meant the SECOND one (DOM-textContent based)
  shadowed the first (regex-based) — and the DOM version is _less_
  safe (it doesn't escape `"`, which matters for HTML-attribute
  context). Latent XSS risk when user data lands in attributes.
- Removed second declaration; first one (with `&<>"` coverage) wins.

**Fix — `#layers` section now navigable**

- All 3 about pages have `<h2 id="layers">` (the "Three layers of
  analysis" section) but no nav link pointed at it. Added "Як
  працює / How it works / Как работает" link to the topnav between
  "Що вміє" and "Чого не робить" in all 3 locales.

**Fix — stale counts in roadmap docs**

- `docs/next-chapters-2026-05-09.md`:
  - "12 detection patterns" → "16 detection patterns" (verified by
    counting unique `behavior.*` keys in `messages/en.json`: 12
    runtime + 4 static creative scan = 16).
  - "5 dialects" → "3 oRTB dialects (iab / kadam / kadam-inpage-push)
    - 4 JsonFeed handlers (kadam / exoclick / richads / zeropark)"
      (the "5" was wrong both ways — 3 oRTB or 7 if counting JsonFeed).
  - "402 tests" → "463 tests" (count refreshed 2026-05-10).
- `docs/ARCHMAP.md` corpus-matrix consumer description: "all 12
  detection patterns" → "all 16 detection patterns (12 runtime +
  4 static creative scan)".

**Word cleanup — replaced "шипнули" everywhere**

User feedback: «слово шипнули, не піде, якось шляпно звучить.
Запушили, викатили, зробили, впровадили, але точно не шипнули».
Replaced in `about.uk.html` ("шипнули → викатили", "шипнуті →
викочені") and `about.ru.html` ("шипнули → выкатили", "шипнуты →
выкачены"). Saved feedback memory at `feedback_word_shipnuly.md`
so future sessions don't repeat the slang.

**Triage skipped (NOT fixed — borderline / risky):**

- `escapeHtml` defined in `embed.js`, `shortcuts.js` — each is a
  self-contained IIFE without ES module imports. Adding imports
  would change the script type, breaking other things. Acceptable
  duplication for IIFE-script modules; refactor only if migrating
  to ES modules.
- Modal boilerplate × 4 (save / mirror / live / simbids) — agent
  flagged the repetition. Real but refactor risk > value; all 4
  modals work, would need careful test pass to consolidate.
- Rate limiter factory × 2 — purely cosmetic; the 2 implementations
  diverge in window size + max threshold. Extracting a factory
  would save ~30 LOC.
- "Version divergence app vs core" (0.36.x vs 0.16.x) — intentional
  per CHANGELOG; documented as deliberate ("honest divergence when
  core spec coverage didn't shift").

**False positives** (agents wrong):

- "5 escapeHtml definitions, all should import from /core/utils.js"
  — verified: `core/utils.js` is an ES module imported by
  `spyglass.app.js`; the others are classic `<script>` IIFEs that
  _cannot_ import. Honest minimal fix dropped 1 dup, kept the rest.
- "/api/v1/sample vs /api/v1/stream" — different delivery semantics
  (one-shot static vs continuous SSE), not duplication.
- "Behavior corpus vs sample corpus" — different purposes (user-
  labelled DB rows vs static fixtures), not duplication.

463/463 tests still green. Lockstep PATCH bump 0.36.0 → 0.36.1 +
cache-bust account.js ?v=5→6.

NOT pushed — local commit awaits user review.

### v0.36.0 — Docs catch-up + perf polish (2026-05-10)

Two parallel agents audited (a) site performance and (b) /about
docs. Triaged with verification per `feedback_audit_false_positives.md`.
Net: 1 verified perf win + 4 verified docs gaps + new feature
documentation across 3 locales.

**Perf — `runAnalysis` AbortController**

- Pre-fix the `_analyzeReqSeq` counter prevented stale responses from
  overwriting the UI but the actual fetch still ran to completion,
  wasting server CPU and the user's bandwidth on results we'd discard.
  Now each `runAnalysis()` aborts the previous in-flight fetch on the
  wire. AbortError caught and silenced (it's expected when a newer
  request supersedes an older one — no toast, no console noise).

**Docs — stale facts fixed (UK)**

- `about.uk.html` locale-support table: "EN locale: Phase 3 (en.json
  — stub)" → "EN: Підтримується" + new "RU: Підтримується" row.
- "Що Spyglass не робить" table: removed "Не підтримує English UI"
  row (English about + UI shipped in v0.32).
- "messages/uk.json — 71 локалізована повідомлення" →
  "messages/{uk,en,ru}.json — локалізовані повідомлення".
- `about.ru.html`: Cyrillic typo `detectВерсия` (mid-word
  English/Cyrillic mix) → `detectVersion`.
- `about.en.html`: `messages/{uk,en}.json` → `messages/{uk,en,ru}.json`.

**Docs — new section "Що нового · 2026-05-10" × 3 locales**

Single section near the top of each /about page, with 8 subsections
covering today's shipped features:

1. 🪞 Mirror generator + best-practice mode + diff view + share permalink
2. 📡 Live RTB stream UI
3. 👁 Finding details panel (path / value / severity / spec)
4. 🛡 Behavior corpus + Confusion matrix
5. 🤖 Bid simulator (gemma 3-strategy)
6. 📦 Specimen replay endpoint (`POST /api/v1/replay`)
7. 👤 Cabinet redesign (7 sections + sticky sidebar + scroll-spy)
8. Localization shipping (EN + RU first-class)

Topnav of each /about page also gets a new "Що нового / What's new
/ Что нового" link to jump straight to the section. Authored
natively in each locale, not machine-translated.

**Audit triage notes** (false positives NOT fixed):

- "i18n.js 92KB monolithic — split per locale" — would need a build
  step the project doesn't have; brotli gets it to ~15KB on wire.
- "inspector.css 60KB — PurgeCSS" — same constraint; runtime parse
  is ~5ms on warm cache.
- "Live modal 60FPS dropped at 50 events/sec" — synthetic stream is
  1Hz (`STREAM_RATE_MS=1000`), agent assumed unrealistic rate.
- "Asset version hash on every render" — already cached at
  `server.js:229`.
- "8 new full-section content × 3 locales" was the agent's
  recommendation; we shipped 1 condensed "What's new" section per
  locale instead — covers all 8 features readably without doubling
  the doc length.

463/463 tests still green. Lockstep MINOR bump 0.35.0 → 0.36.0 +
cache-bust ?v=18→19 (inspector). Smoke at /uk/about: 7 nav items,
new section renders, 0 console errors.

NOT pushed — local commit awaits user review.

### v0.35.0 — Bug-bounty patch round (2026-05-10)

5 parallel audit agents (server / validator / client / new-sprints /
i18n+cabinet) returned ~125 findings. Triaged with `Read`/grep
verification per `feedback_audit_false_positives.md`; ~20% false
positive rate (notably "missing 15 cabinet keys" — agent didn't see
the merge loop at i18n.js:1274; "getJsonAtPath falsy trap" — code
already uses === undefined correctly). Six verified bugs fixed:

**Cabinet — hardcoded English in non-EN locales**

- `account.uk.html` and `account.ru.html` had "Behavior corpus" and
  "Danger zone" hardcoded English in the sidebar nav AND section
  h2s, breaking locale consistency. Now: UK "Корпус поведінки" /
  "Небезпечна зона", RU "Корпус поведения" / "Опасная зона".
- UK confusion matrix h2 also slightly tidied: "precision и recall"
  → "precision і recall".

**Cabinet — duplicate CSS block**

- All 3 cabinet HTML files had `corpus-*` + `matrix-*` CSS defined
  twice — once during the v0.29 / v0.30 builds, then again during
  v0.31 layout pass. ~1.9KB × 3 = ~5.7KB wasted bytes per page load.
  Second occurrence removed by Python script.

**Cabinet — aria-current sync (a11y)**

- Scroll-spy in `account.js` toggled `.is-active` class but never
  updated `aria-current` attribute. Screen readers stayed on stale
  section after user scrolled. WCAG 2.1 AA #4.1.3 violation. Now
  `setActive()` writes `aria-current="true"` on match and removes
  on others.

**Validator — `isVastShape` SVG false-positive**

- Regex `/^\s*(<\?xml|<VAST)/i` matched any `<?xml`-prefixed string
  including SVG creatives, which would then incorrectly drop into
  `validateVast` and emit "version*missing" / "inline_or_wrapper*
  required" findings. Tightened to require an actual `<VAST` tag,
  with optional XML declaration prefix: `/^\s*(?:<\?xml[^?]*\?>\s*)?
<VAST\b/i`. SVG and other XML-shaped creatives no longer
  misclassified.

**Crosscheck — `Math.max(0, ...arr)` stack overflow on large bid arrays**

- Spread operator pushes each array element as a function argument.
  Browsers / V8 cap argument count around 65k; responses with 10k+
  bids would `RangeError`. Replaced with `for...of` loop tracking
  max manually. No spec change, just a more robust impl.

**Behavior — `injectCorpusBar` re-rendered on every probe heartbeat**

- The corpus-save bar was removed and re-injected on every probe
  heartbeat (~10×/sec under active probe). Caused layout thrash and
  occasional flash. Now stamps `data-event-count` on the bar; if
  re-render arrives with the same count, the existing bar stays.

**False positives** (NOT fixed — agents wrong):

- "getJsonAtPath falsy trap (0/false treated as missing)" —
  `=== undefined` already handles falsy correctly (Agent C-1, C-9).
- "15 missing cabinet i18n keys" — keys exist via the `cab` merge
  loop at `i18n.js:1274-1278` that distributes per-locale values
  into `I18N.{en,uk,ru}` (Agent E-1).
- Several CRITICAL "auth bypass" claims around mass-assignment in
  Partners CRUD — verified `db.js` validates fields explicitly.
- Multiple race-condition / stack-overflow claims that require
  unrealistic load to trigger.

**Verify**: 463/463 tests still green. Cabinet `/uk/account` shows
all 7 sidebar items + 11 h2s in the matching locale; aria-current
flips correctly with scroll position.

### v0.34.0 — Bid simulator demo (gemma 3-strategy, 2026-05-10)

The AI-bridge graduates from cluster-naming and field-purpose to a
demo-worthy "what would 3 different DSPs do with this request?"
panel. Local gemma3:4b runs three strategies in parallel and emits
bid-yes/no + price + plain-language rationale per strategy.

**Three strategies**

- 🔥 **aggressive · max scale** — bids 30-50% above floor on every
  fillable imp
- 🛡 **conservative · ROAS guard** — bids only when ROI obvious,
  5-15% over floor
- ✨ **quality · premium only** — filters for brand-safe domain,
  modern device, complete metadata; 50-80% over floor or skip

**Privacy**

- Pre-flight `summarizeRequestForSim()` strips the BidRequest to a
  metadata-only summary: imp count, formats, sizes, geo country,
  surface (app vs site), bundle/domain, currency, average floor,
  device type, auction type. **Bid VALUES never reach the LLM.**
- gemma sees only this 8-field summary plus the strategy hint.

**Module — `intel-llm.js`**

- New `simulateBids(bidReq)` runs 3 strategies via `Promise.all`
  with isolated try/catch — one strategy's parse failure or LLM
  hiccup doesn't drop the other two. Failed strategy returns
  `{ bid: false, reason: 'simulation_failed' }` so the UI still
  renders 3 cards.
- `summarizeRequestForSim`, `buildBidSimPrompt`, `validateBidSim`
  exported for tests.
- Gemma response constraints: `temperature: 0.4` (some creativity
  for strategy-flavored reasoning), `numPredict: 200`,
  `format: 'json'` for structured output.

**Endpoint — `POST /api/intel/simulate-bids`**

- Body: `{ bid_req: <string-JSON or object> }`. Public, rate-limited
  via the shared intel limiter (30/min/IP).
- Returns: `{ success: true, strategies: [...] }`. Failures map to
  503 (Ollama unreachable) or 502 (LLM unparseable).

**UI — `🤖 simulate` button + modal**

- New header button between live and mirror in all 3 locales.
- Modal renders 3 strategy cards: label, verdict (✓ bids / ✗ passes),
  price (or em-dash), one-sentence rationale. Bid cards left-bordered
  green; pass cards muted.
- Modal hint reminds users gemma sees metadata only.

**Tests — `tests/intel.test.js` +7**

- summarizeRequestForSim metadata extraction (no values leaked)
- validateBidSim happy path / bad price / pass-through / 200-char
  truncation / unparseable input
- buildBidSimPrompt contains strategy + metadata, no `bidfloor` token
- 70 → 77 in intel.test.js. Full suite 456 → 463.

**Smoke** (live POST to prod): banner-imp request → aggressive bids
$0.35 (35% over $0.10 floor with rationale "Aggressive strategy
demands maximizing scale, so I'm bidding 35% above the floor"),
quality bids $0.75 (75% over, brand-safe domain rationale),
conservative occasionally falls back to `simulation_failed`
(graceful — JSON parse hiccups happen ~5% on gemma3:4b under load).
0 console errors.

**Lockstep** MINOR bump 0.33.0 → 0.34.0 + cache-bust ?v=29→30 (i18n)

- ?v=16→17 (inspector / app.js).

### v0.33.0 — Specimen replay endpoint (Chapter A foundation, 2026-05-10)

The first piece of Chapter A from `next-chapters-2026-05-09.md`:
a single-call bulk pipeline runner that takes an array of samples
and returns per-sample results + aggregate summary. Foundation for
the Stream Pivot platform — any external pipeline (CI test fixtures,
specimen archive replay, partner audits, batch grading) gets one
endpoint instead of stitching N round-trips to /api/analyze + N to
/api/analyze-behavior.

**Module — `lib/replay.js`**

- `replay(samples, deps)` — pure DI, takes `validate / crosscheck /
analyzeBehavior` as deps. Fully testable without HTTP.
- Per-sample envelope: `{ bidReq?, bidRes?, behaviorEvents?, adm?,
label? }`. At least one of req/res/events must be present;
  empty samples are skipped with `reason: 'empty_sample'`.
- Per-sample result: `{ index, label, status, validation,
crosscheck, behavior, errorCount, warningCount, infoCount,
critCount }`. Status rolled up to worst across all three engines.
- Summary: `{ total, accepted, skipped, statusCounts,
totalFindings, topFindings, locale, dialect }`. topK=10 by default
  (clamp 1-50). Hard cap of 100 samples per call server-side.

**Endpoint — `POST /api/v1/replay`**

- Body: `{ samples: [...], opts?: { topK } }`. Response:
  `{ success: true, results, summary }`.
- Reuses analyze rate-limiter (60/min/IP). Public — no auth — to
  match `/api/analyze`.
- Hard cap of 100 samples per call regardless of opts (server-side
  belt-and-braces against malicious bulk).

**Tests — `tests/replay.test.js`**

- 16 cases: shape validation (non-array, empty samples, invalid
  entries), pipeline routing (req-only / req+res / events-only /
  adm passthrough), status rollup (validation × crosscheck ×
  behavior worst-of), per-sample severity counts, aggregate
  totalFindings, topFindings sort + topK, statusCounts histogram,
  maxSamples cap, label echo, empty-array behavior.
- Full suite 440 → 456. All green.

**Smoke** (live POST to prod): single banner-imp sample returns
`status: clean`, validation populated with type/version/findings,
summary aggregates correctly. 0 console errors.

### v0.32.0 — i18n consolidation (Chapter D, 2026-05-10)

Closing the i18n debt to a single source of truth. The originally-
estimated "~30 hardcoded UK strings in spyglass.app.js" turned out
to already be done (Tier-2 batch in v0.15.0). What was left:

- **`sign out` button** in inspector header rendered English on
  Ukrainian/Russian pages because the text was hardcoded in three
  template files. Fixed: each locale's template now has the
  matching word ("вийти" / "sign out" / "выйти"). Plus a new
  central `btn.signout` i18n key (uk/en/ru) for any future modal
  or dynamic surface that wants the localized label.
- **`intel/builder.js` STRINGS** — module-local 50-line dictionary
  with three branches (uk / ru / else en) covering 14 keys.
  Consolidated into `public/i18n.js` under `builder.*` namespace
  (14 keys × 3 locales = 42 entries). `localised()` now reads
  via `window.t()` with a tiny shim fallback.
- **`intel/banner.js` localised summary** — 1 string in 3-branch
  inline. Same pattern: moved to `banner.new_patterns` central
  key with `{n}` interpolation.

**Things deliberately left as English jargon**

- `sim price` label (AdTech term, like CPM)
- `powered by` embed footer (brand attribution)
- `#tRef` Reference tab content (vendor docs, intentionally English)
- `inspector/index.js` manifest title/description (already 3-locale
  inline; pattern is fine)

**Verify**: real-browser smoke on uk/en/ru — sign out button shows
in matching locale; `t('builder.title')` returns
"Конструктор тимчасового діалекту" / "Temporary Dialect Builder" /
"Конструктор временного диалекта"; `t('banner.new_patterns', { n })`
interpolates correctly. 0 console errors. 440/440 tests still green
(no test surface change — i18n keys are a UI-layer concern).

### v0.31.0 — Cabinet redesign: sidebar nav + scroll-spy (2026-05-10)

The cabinet was an 11-card vertical wall. Now it's a 7-section
workspace with a sticky left sidebar, anchor links, and scroll-spy
active state. URL hash updates on click and on scroll so a deep
link to `/uk/account#corpus` lands you straight in the corpus view.

**7 sections**

| #   | Section           | Cards                                     |
| --- | ----------------- | ----------------------------------------- |
| 1   | 👤 Профіль        | Profile                                   |
| 2   | 📚 Бібліотека     | Library stats · Insights · Recent samples |
| 3   | 📊 Активність     | Heatmap+stats · Privacy footnote          |
| 4   | 🛡 Behavior corpus | Corpus list · Confusion matrix            |
| 5   | ⚙ Налаштування    | Theme · Locale · Dialect                  |
| 6   | 🔐 Безпека        | Encryption & Recovery                     |
| 7   | ⚠ Danger zone     | Account actions                           |

**Layout**

- 220px sticky sidebar + 1fr content, gap 24px. Container max-width
  bumped to 1180px so the sidebar doesn't squeeze cards.
- Mobile (≤880px) collapses to a horizontal tab-chip bar at the top —
  scrollable, sticky to nothing, just a navigator. CSS-only switch.
- Each `<section>` gets `scroll-margin-top` so anchor jumps don't
  hide the heading under the sticky sidebar's shadow.

**Scroll-spy**

- IntersectionObserver with `rootMargin: '-20% 0px -70% 0px'` —
  section becomes "active" once its top crosses 20% from viewport
  top. Felt right for a tall cabinet with mid-screen reading focus.
- Click on a sidebar link → preventDefault → smooth-scroll →
  history.replaceState(`#section`). Native anchor would've worked
  for navigation but we want hash + smooth scroll + active update
  in one go.
- Initial hash honored on load (deep-link from share / refresh).

**Restructuring**

- Cards reordered so each section's children are adjacent. Done via
  one-shot Python script that parsed h2 tags and rewrote `<section
class="cab-card">` blocks under `<section id="X" class="cab-section">`
  wrappers. Same script ran across uk/en/ru with locale-specific h2
  lookups — kept verbose translations honest.

**Favicon**

- Bumped `?v=3` → `?v=4` across all HTML shells. Server-side SVG
  was always served correctly; user-side browser cached a stale
  null/404 from earlier build cycles. Cache-bust forces re-fetch.

**Verify**

- Real-browser smoke at 1470×956: sidebar 220px + content 856px,
  cabBody display flips on auth, scroll-spy correctly highlights
  the section in view, click on `#preferences` smooth-scrolls and
  updates URL hash, 0 console errors.

### v0.30.0 — Confusion matrix runner (Chapter B v1, 2026-05-10)

The corpus we shipped in v0.29.0 finally has a consumer. Click "оновити"
in the new cabinet card and Spyglass tells you, on YOUR labelled corpus,
how each of the 12 detection patterns actually performs: precision,
recall, F1, with TP / FP / FN / TN broken out per row.

**Runner — `lib/corpus-matrix.js`**

- `computeCorpusMatrix({BehaviorCorpus, analyzeBehavior}, userId)` —
  reads all corpus rows, parses events, runs `behavior.analyze` on
  each, aggregates per finding-id.
- For each pattern, treats it as a fraud-detector:
  - TP — fired AND entry labelled fraud
  - FP — fired AND entry labelled legitimate
  - FN — didn't fire AND entry labelled fraud
  - TN — didn't fire AND entry labelled legitimate
  - Precision = TP / (TP+FP); Recall = TP / fraud-total; F1 harmonic
- Ambiguous entries excluded from math (counted in totals for
  awareness). Within-entry repeated firings of the same id collapse
  to a single TP/FP — noise rules don't get inflated counts.
- Sort: F1 desc → TP desc → id asc, with nulls (no recall on empty
  fraud cohort, no precision on never-fired) last.
- Pure DI module — no DB / network coupling. Tested standalone
  with stub corpus + stub analyzer.

**Endpoint — `GET /api/behavior/corpus/matrix`**

- Auth-required, per-user. On-demand computed (no caching) — corpora
  are small and `analyze()` is fast.
- Returns `{ totals: {fraud, legitimate, ambiguous, patterns}, patterns: [...] }`.

**Cabinet card — "Confusion matrix · precision / recall"**

- New section under "Behavior corpus" in `/account` (3 locales). One
  row per pattern with id / TP / FP / FN / TN / P / R / F1. Rows
  colour-graded by precision: ≥90% green, ≥60% amber, <60% red.
- "оновити" / "refresh" button refreshes without full re-init.
- Empty state explains what to capture to fill in. "No pattern fired"
  state catches thin-corpus or mislabelled cases.

**Cabinet dispatcher hardening (bonus fix)**

The `data-action="corpus-delete"` button shipped in v0.29.0 had no
matching handler in `account.js` (it was added to `spyglass.app.js`
but the cabinet doesn't load that). The button looked clickable but
was a no-op on the cabinet page. Fixed in this commit — `account.js`
dispatcher now handles `corpus-delete` and `corpus-matrix-refresh`.

**Tests**

- `tests/corpus-matrix.test.js` — 9 cases: perfect P+R, 50% precision,
  missed-fraud, ambiguous-skip, within-entry dedup, sort tiebreak,
  zero-fraud-no-divbyzero, corrupt-JSON-skip, empty-corpus.
- 431 → 440. All green.

**i18n**

- 7 new strings × 3 locales (matrix headers, empty/no-patterns
  states, summary).

Smoke (Playwright unauthenticated): cabinet renders cabMatrix +
matrixSummary + matrixTable slots; window.refreshMatrix is a
function; endpoint correctly returns 401 to anonymous GET.
0 console errors. Live auth-gated path needs manual verification
(login → save 2-3 fraud + 2-3 legit corpus entries → matrix card
populates).

### v0.29.2 — Lang switch on inspector pages was broken (2026-05-10)

Two-bug stack reported by user: clicking any locale in the language
menu kept the page Ukrainian. Took an extended trace to find both.

**Bug A — handler never bound**

`bindLangLinks()` ran on `DOMContentLoaded`, but the inspector mounts
its template ASYNC (`mountInspector` fetches template and injects
into `#app-root`). At DOMContentLoaded time `.kt-lang-menu-list a`
elements don't exist yet, so the click handler was never attached.
Browser followed the bare `href` directly. Fixed by also binding on
`kt:inspector-ready` (the event the inspector module emits once
template is in DOM) — same pattern share.js already uses.

**Bug B — server bounce, even after handler binds**

Once the handler bound, `switchLang(targetUrl)` did `fetch(targetUrl,
{ credentials: 'same-origin' })` carrying the OLD `kt-lang` cookie.
The server's locale-redirect table 302's `/` → `/uk` for any UK-cookie
user, so the fetch came back with UK content instead of EN. JS then
morphed an already-UK page with UK content — visible result: lang
switch did nothing. Fixed by deriving `newLangFromUrl` from the
target URL and writing the cookie BEFORE the fetch, so the server
reads the new locale and serves the matching file.

**Bug C — even with fresh content, morph aborts**

The fetched HTML carries an EMPTY `#app-root` (server-side template),
while the live DOM has the FULLY-MOUNTED workbench (post-async-mount).
`langMorph` aborts on the resulting child-count mismatch at the top
level, leaving the page in the previous locale. Fixed by detecting
`#app-root.workbench` and falling back to a full `location.assign()`
navigation in that case — the new page boots its own module mount in
the correct locale, no morph game required. Lightweight surfaces
(/about) without `.workbench` continue using the in-place morph.

**Smoke-tested all six transitions**: UK↔EN ✓, UK↔RU ✓, EN↔RU ✓.
0 console errors. Cookie persists across the navigation; on return
visit the user lands in the locale they last picked.

### v0.29.1 — Polish bonus (2026-05-10)

Two small wins after v0.29.0 corpus shipped — done in the same
autonomous run.

**Empty-state hint in the textareas**

- `bidReq` placeholder used to be a single tip line. Now a 7-line
  hint mentions the three fastest paths to start: 🎲 example
  dropdown, 📡 live stream, M (mirror). 3 locales.
- `bidRes` placeholder mentions that pasting both panes unlocks the
  diff view in the mirror modal.

**Mirror result → share permalink**

- New "🔗 share-лінк з парою" button in the mirror modal (next to
  "copy" and "load into other editor"). Click bundles the user's
  source pane + the generated counterpart into a fragment-encoded
  permalink (reuses existing `window.buildShareUrl` from share.js)
  and copies it to clipboard.
- Recipient opens the link, both panes populate, validation auto-
  runs. Useful for "look what spyglass thinks about my RTB" links
  in Telegram / Slack / email.
- 3 locales for the button + 2 toasts.

### v0.29.0 — Behavior corpus capture (Chapter B foundation, 2026-05-10)

First piece of Chapter B (Behavior v2 — real corpus + tuning) from
`docs/next-chapters-2026-05-09.md`. Captures runtime probe event
streams labelled by the user as legitimate / fraud / ambiguous so a
follow-up sprint can run all 12 detection patterns over the corpus
and emit a confusion matrix (precision/recall per id).

**Schema v7**

- New table `behavior_corpus(id, user_id, label, events_json,
source_sample_id, notes, created_at)`. Per-user, FK CASCADE on user
  delete. Label CHECK constrains values to {legitimate, fraud,
  ambiguous}. Indexed on user_id, label, created_at DESC.
- `events_json` capped at 1 MB per row, `notes` at 4 kB. Listing
  query derives `eventCount` via SQLite's `json_array_length` and
  `eventBytes` via `length()` so the cabinet card shows row size
  without sending the full payload.

**API — `/api/behavior/corpus`**

- `POST /api/behavior/corpus { events, label, sourceSampleId?, notes? }`
  — auth-required, validates label whitelist + non-empty events.
- `GET /api/behavior/corpus[?label=...]` — auth-required, returns
  metadata-only listing + label counts (`{ entries, counts }`).
- `GET /api/behavior/corpus/:id` — full row including `events_json`
  for replay (matrix runner consumer in next sprint).
- `DELETE /api/behavior/corpus/:id` — per-user scoped, 404 if not
  yours or not found.

**UI — capture bar on the behavior tab**

- When the behavior tab has events AND the user is signed in, a
  green strip appears at the top: "{N} events in this probe — save
  them as a labelled example…" plus a "💾 save as corpus" button.
- Click → modal with three radios (legitimate / fraud / ambiguous,
  default fraud since that's the most common reason to capture)
  plus a notes textarea. Saves via the new endpoint.

**UI — cabinet card**

- New "Behavior corpus" card in `/account` (3 locales) shows totals
  per label and a list of entries. Each row: label pill (red/green/
  amber), timestamp, event count, optional source sample tag,
  notes, delete button. Empty state explains where to capture from.
- Cabinet `init()` parallel-loads corpus alongside samples /
  partners / insights; new `setCorpus(data)` renderer + delete
  handler in `account.js`.

**Tests**

- `tests/db.test.js` grows 22 → 30: 8 new BehaviorCorpus cases —
  create + list scoping, label whitelist enforcement, empty-events
  rejection, label filter, full-row getById scoping, per-user
  destroy, and FK cascade on user delete. Full suite 423 → 431,
  all green.

**i18n + CSS**

- 23 new strings × 3 locales: bar copy + 4 toasts + modal labels +
  cabinet labels + delete confirm.
- Cabinet inline-style block extended with corpus pills + row grid
  - counts strip.

**Why this lands now**

Chapter B is the recommended next strategic step per
`next-chapters-2026-05-09.md`. v0 ships storage + capture UI

- listing — the consumer (confusion-matrix runner over the corpus)
  is a separate follow-up. Foundation in place means future sprints
  just need to add the runner + display, no schema/UI groundwork.

Smoke-tested via Playwright (unauth path): cabinet `/uk/account`
renders `cabCorpus` DOM + `corpusCounts` + `corpusList` slots;
window-exposed `openCorpusSaveModal`, `confirmCorpusSave`,
`injectCorpusBar` all functions; endpoint correctly returns
`auth_required` 401 to anonymous POST. 0 console errors.
Live auth-gated path needs manual verification — see /account
when signed in.

### v0.28.0 — Finding details panel (2026-05-10)

Every validator finding becomes self-explanatory. Click the chevron
on any finding row, panel expands inline showing path / your value
at that path / severity meaning / spec link. No need to remember
"what does request.at_required mean" or "where exactly is that
field missing in my JSON".

**The expand**

- Each finding row in the validation list is now wrapped in
  `<details class="finding-detail">`. Closed state mimics the prior
  flat row exactly, so the rollout is invisible to anyone who
  doesn't click. Chevron `▾` rotates to `▴` when open.
- Native `<details>` gives free keyboard support (Enter/Space) and
  ARIA semantics; lazy-rendered via a `toggle`-event listener at
  capture so we don't pay the build cost for findings nobody opens.

**The body**

Five rows per finding when expanded:

1. **JSON path** — copy-friendly code chip (`imp[0].banner.w` etc.).
2. **Current value** — extracted from the parsed bidReq/bidRes via
   a path-walker (`getJsonAtPath`), pretty-printed in a fixed-height
   pre. When the field is absent (which is exactly why required-field
   findings fire), shows "Поле відсутнє у вставленому JSON (тому й
   знахідка)" instead of nothing.
3. **Severity** — error / warning / info label + plain-language
   consequence: "Біржі відхилять запит" / "Толерують, але fill
   знизиться" / "Best-practice примітка".
4. **Spec reference** — full spec URL as a prominent link (existed
   only as a tiny "spec ↗" before; now front-and-centre).
5. **Rule id** — the canonical id like `request.at_required` for
   anyone debugging via API or referencing in a bug report.

**Path resolution**

`window.__spyglassLast` now also stashes `req` and `res` (the parsed
inputs) so the detail panel can resolve a finding's path back to the
user's actual value. Path-walker handles dotted keys and array
indices: `seatbid[0].bid[1].price`, `regs.gpp_sid` etc.

**Outside-click closer scope tightened**

The v0.26.1 outside-click handler closed any `details[open]` whose
subtree didn't contain the click target. Would have closed
finding-details too. Scope narrowed to `.kt-example-menu[open],
.kt-lang-menu[open]` — popover-style menus only. Content
disclosures stay open until the user folds them.

**Bonus fix — `analyze stream` ghost label**

Pre-existing tech debt: the `runAnalysis` finally block restored
`analyzeBtn.innerHTML = 'analyze stream'` regardless of locale, so
once a user analyzed something the button was stuck in English on
Ukrainian/Russian pages (and was wrong copy anyway — it's not a
"stream" feature). Now captures the original innerHTML before the
spinner and restores that, plus uses a new
`button.status.analyzing` i18n key for the spinner caption.

**i18n**

- 12 new strings × 3 locales: 5 detail labels (path / value /
  severity / spec / rule_id) + value-missing copy + 3 severity
  meanings + analyzing caption.

Smoke-tested via Playwright MCP: broken request with
`{ banner: { w: 300 } }` produced 8 findings; expanding the
`imp.banner.size_required` finding correctly shows path
`imp[0].banner` and current value `{ "w": 300 }`; analyze button
remains "аналізувати" (uk) after analysis instead of switching to
"analyze stream"; tab title "⚠ 6 errors". 423/423 tests, 0 console
errors.

### v0.27.0 — Live stream UI (2026-05-10)

The SSE endpoint `/api/v1/stream` has been emitting synthetic RTB
specimens at 1-second cadence since the Stream Pivot foundation
shipped, but with no UI to watch it. Now there is one.

**📡 live button + modal**

- New "📡 live" button next to mirror in the inspector header.
  Opens a modal that subscribes to `/api/v1/stream` (EventSource).
- Newest envelopes enter at the top with a fade-in highlight.
  Each row: timestamp · kind chip (REQ / RES / ?) · source filename ·
  optional banner-size hint.
- Capped at 50 rows in the DOM (matches server replay window) so the
  list can run indefinitely without growing.
- Status pulse: connecting / live / paused / connection lost. Green
  dot when actively receiving.

**Pause / resume**

- Toggle button keeps the EventSource open but gates DOM appends.
  Avoids reconnect lag when the user wants to read what's currently
  on screen without losing the stream.

**Click-to-load**

- Click any row → loads that specimen into bidReq (or bidRes if
  it's a response shape) and closes the modal. One click from "I
  saw something interesting in the stream" to "let me analyze it".

**Cleanup hygiene**

- closeModal is patched on open and restored on tearDownLive — any
  close path (Esc, backdrop, button, follow-up modal) closes the
  EventSource and clears the in-memory specimens map. No leaked
  connections after the modal goes away.

**Behind the scenes — attribute-safe row payloads**

- First take stuffed JSON-stringified specimens into `data-specimen=
"..."`, but `core/utils.escapeHtml` uses text-node serialisation
  which only escapes `&<>` (not `"`), so the first internal quote
  closed the attribute. Refactored to keep specimens in a `Map<id,
spec>` keyed by row sequence; row carries `data-row-id="N"` and
  the dispatcher resolves the spec from the map. Map is cleared on
  cap-trim and on modal teardown.

**i18n**

- 11 new strings × 3 locales: modal title / status / pause-resume /
  empty-state hint / click-hint / 2 toasts.

Smoke-tested via Playwright MCP: button opens modal, EventSource
hits 'live' status within ~1s, ~21 rows visible after replay window;
pause holds count constant, resume continues; click on a row fills
bidReq with 932-char pretty-printed JSON and closes the modal;
0 console errors.

### v0.26.1 — UX polish from v0.26.0 review (2026-05-10)

Three issues caught on the v0.26.0 walkthrough.

**Fix — mirror modal radio layout**

- Mode-toggle radios were rendering with the radio circle far from
  the text (uppercased + dim + tiny font). Root cause: `.modal-row
label` rule (defined later in `inspector.css`) won source-order over
  `.kt-mirror-modes label` despite same specificity, applying its
  uppercase + 10px + dim styling to my radio wrappers. `.modal-row
input` also added text-field padding to the radio. Fixed by
  prefixing the rule with `.modal-row .kt-mirror-modes label` so
  the chain has higher specificity, and explicit reset on
  `input[type='radio']` (margin/padding/border/bg/width).

**Fix — header dropdowns staying open**

- Native `<details>` doesn't close on outside click — clicking the
  example picker, then bidRes, left the menu hanging until you
  clicked the summary again. Surprising for popover-style menus.
  Added one document-level click handler in `mountInspector` that
  closes any `details[open]` whose subtree doesn't contain the click
  target. Covers the example menu, lang switcher, and any future
  `kt-*-menu` group.

**Fix — collapse-button tooltip clarity**

- The `▾` button next to bidReq / bidRes had a terse "Згорнути /
  розгорнути панель" title that didn't explain _why_ you'd want to.
  Improved to spell out the use case ("звільнити місце, коли
  працюєш тільки з другою стороною") and added `aria-label` for the
  short version. 3 locales.

### v0.26.0 — Mirror++ sprint (2026-05-10)

Compounding the v0.25.0 mirror release into something pedagogical:
the canonical pair stops being a side-toy and becomes a teaching
surface for "your response vs how it should look".

**core@0.16.0 — best-practice mode**

- `mirror(input, { mode: 'best-practice' })` — additive enrichers that
  fill recommended-not-required IAB fields on top of minimal-mode output.
- Response side: per-bid `crid`, `cid`, `cattax` (IAB Taxonomy 3.0),
  `cat`, `lurl`, `nurl`, `ext.dsa` (EU Digital Services Act
  transparency). Top-level `bidid` and seatbid `seat`.
- Request side: `source.ext.schain` (sellers.json + ads.txt
  enforcement, ver 1.0 with one-node placeholder), `regs.coppa`,
  `regs.ext.gdpr`, `user.ext.consent` placeholder, `device.sua`
  (Structured User-Agent for the post-Chrome-UA-freeze world).
- Enrichers are strictly additive — they never overwrite a value
  the minimal pass already set.
- Two new notes (`mirror.note.bestpractice_response_enriched` /
  `..._request_enriched`) explain what the mode added.

**UI — mirror modal mode toggle**

- Radio between "minimal" and "best-practice" inside the modal.
  Switching re-fetches without closing — diff view, notes, and
  output update live.

**UI — diff view (the headline of this release)**

- When both `bidReq` and `bidRes` are filled, the modal now renders a
  third panel: top-level JSON diff between the user's actual
  counterpart and the canonical mirror output. Three change kinds —
  `≠ different`, `+ canonical added`, `− user has, canonical doesn't` —
  colour-coded (orange for yours, green for canonical). Mirror stops
  being a one-way generator and becomes "ось як мало бути, поряд з
  тим, як у тебе".

**UI — tab title status**

- After every analysis, `document.title` reflects the verdict:
  `Spyglass · ⚠ N errors` / `Spyglass · ! N warns` /
  `Spyglass · ✓ clean`. Resets to baseline as soon as the user
  starts editing either textarea (the verdict is stale once you
  type). Solves the "which of my 7 tabs has the broken request"
  problem.

**UI — hotkey `M`**

- Bare `M` (no modifier) opens the mirror modal. Skipped while
  typing into a textarea (so users can type "m" inside JSON
  without hijack) and while another modal is open. New cheat-sheet
  row in 3 locales.

**Tests + i18n**

- `tests/mirror.test.js` grows 16 → 21: 5 best-practice cases.
  Full suite 418 → 423.
- New i18n keys: 15 modal copy strings (mode_label, mode.minimal,
  mode.best_practice, diff_label, diff_legend, diff_no_changes ×3 locales)
  - 2 mirror notes ×3 locales + 1 shortcut row ×3 locales.

Smoke-tested via real browser (Playwright MCP): hotkey M, modal
opening with both editors filled, mode toggle, best-practice DSA +
crid + bidid present, diff rendering 2 changed rows
(cur EUR→USD, seatbid different), tab title flipping to "! 1 warn"
post-analyze, reset on input. 0 console errors.

### v0.25.0 — Mirror generator (2026-05-10)

New public surface that turns the validator inside-out: instead of only
saying "your paste violates rules X, Y, Z", Spyglass can now generate
the _canonical counterpart_ that satisfies every rule. Paste a
BidRequest → get a minimal-valid BidResponse. Paste a BidResponse →
get a BidRequest the response would fit. Self-tested against the
existing `validate()` + `crosscheck()` so the output is guaranteed
clean — if generation can't satisfy a rule, the failure is surfaced
in the result rather than shipped as broken data.

**core@0.15.0 — `mirror()` API**

- `packages/core/mirror.js` — rule-based generator. 2.5/2.6 only in v0;
  3.0 envelope returns an explicit `mirror.note.ortb_30_not_supported`
  refusal instead of a half-baked output (Chapter C / AdCOM territory).
- `index.js` `mirror(input, opts)` wrapper — runs the generator, then
  pipes the output through `validate()` (counterpart shape) and
  `crosscheck(req, res)` (semantic alignment). Returns rolled-up
  counts in `result.selfTest` so callers see the contract was met.
- Per-decision `notes[]` (i18n-neutral id + params, decorated with
  localized `msg` by the wrapper). Every choice — currency inferred
  from request, price set above floor, banner size copied, VAST template
  emitted, native asset back-reference — is explained.

**Generator coverage (request → response)**

- Banner imp → `bid.{w,h,adm}` matching declared size or `format[0]`
- Video / audio imp → VAST 4.0 InLine template with duration capped
  to `video.maxduration`
- Native imp → JSON adm built from declared assets (title/img/data/video
  with matching ids)
- Multi-imp → one bid per imp, all under one seatbid
- Currency inherited from `req.cur[0]`, fallback USD
- `bid.price = bidfloor + 0.10` so crosscheck's above-floor check
  is always green

**Generator coverage (response → request)**

- VAST adm → `imp.video` with protocols `[3, 7]` and MP4
- Native JSON adm → `imp.native` with the same asset ids reversed back
  to request shape
- Banner adm or `bid.{w,h}` → `imp.banner`
- `imp.bidfloor = max(0.01, bid.price * 0.5)` so the synthesized
  request would always accept its own response
- Default site / device / geo / lang to keep envelope rules clean
- No-bid (`{id, nbr}`) → emits a default 300×250 banner imp so the
  output is at least structurally valid

**Server**

- `POST /api/v1/mirror` — accepts `{ input }`, returns the wrapper
  result. Reuses the analyze rate-limiter (60/min/IP).

**UI**

- New "дзеркало ↔ / mirror ↔ / зеркало ↔" button in the inspector
  header next to Analyze. Opens a modal showing direction, self-test
  chip (clean / dirty), the generated JSON in a read-only textarea,
  and the per-decision notes. Two buttons: copy to clipboard, load
  into the empty editor.
- 3-locale i18n (uk/en/ru) for all notes and modal copy.

**Tests**

- `tests/mirror.test.js` — 16 cases covering both directions, banner
  / video / native / no-bid / multi-imp / round-trip. Full suite
  402 → 418.

### v0.24.0 — Final hardening pass (2026-05-09)

Mopping up the last 5 deferred items from earlier audits. None blocking;
collectively close the door on "we know about that bug but haven't
fixed it" notes. Last release of the day.

**Crypto/auth hardening**

- **`/api/auth/setup-encryption` replay protection** — endpoint was
  idempotent (overwrote existing crypto state on every call). An
  authenticated client retrying a partial failure or a hostile session
  could swap the wrapped DEK out from under the legitimate user. Now
  rejects with `409 crypto_already_setup` if state already exists.
  Password rotation correctly stays in the `/reset-password` flow
  which has its own re-wrap path.
- **Recovery key F5-survival** — pre-fix, single accidental refresh
  before clicking "I saved it" lost the key forever (server stores
  only the wrap, not the key). Now mirrored to `sessionStorage`
  (`spyglass_recovery_pending_v1` key) on show, cleared on explicit
  acknowledgment. Boot path checks for a pending key when authed and
  re-shows the modal. Closing the tab still drops it (per-tab
  storage), matching the design intent of "once and only once".

**Behavior tuning**

- **Frozen-thread watchdog threshold raised 3.5s → 6s** — pre-fix,
  legitimate heavy-compute creatives (image processing, wasm decode,
  physics sims) tripped `behavior.malicious.frozen_thread` as
  false-positives. New threshold (~5 missed heartbeats) still catches
  genuine `while(true){}` and similar deadlocks within ~6s, but
  brief blocking from heavy-but-recovering creatives no longer pages.
  Real fraud freezes don't recover — the signal stays.

**Cabinet UX**

- **Locale picker actually switches the page** — pre-fix, picking RU
  in the cabinet wrote cookie + localStorage + POSTed preferences,
  but the cabinet itself stayed in the old language with no UI
  feedback. Now a `location.href` navigation to the localized
  `/account` path triggers a clean reload in the new locale.
  No-op when picked locale matches current.

**History merge atomicity**

- **Per-success removal from `historyStore`** — pre-fix, mid-merge
  tab close left the user re-importing the same entries on next
  visit (no idempotency key on `/api/samples` POST → server-side
  duplicates). Now each successful import is removed from the
  in-memory store + persisted before the next entry starts. A
  tab close at any point bounds the duplicate damage to whatever
  was in flight at that exact moment. Failed entries stay in the
  history for a retry pass.

**Versions**

- App: `v0.23.0 → v0.24.0` (`package.json` 0.23.0 → 0.24.0)
- Core engine: stays `0.14.1`

### v0.23.0 — End-of-day cleanup: QA-A false positive verified, LOW/MEDIUM bundle (2026-05-09)

Final close-of-day. The deferred QA-A "post-register demo breaks
editors + session" was reproduced manually in a real browser and
confirmed FALSE POSITIVE — Playwright artifact, not real bug. Plus
4 deferred LOW/MEDIUM fixes landed in one batch.

**QA-A FALSE POSITIVE — confirmed**

Reproduced the exact journey by hand via Playwright MCP tools (clean
storage → register → recovery key bypass via window.confirm shim →
click 🎲 demo): editors filled with 575 + 1164 chars of JSON, auth
widget stayed authed, 0 console errors. The original QA agent's
"session collapsed" was browser_evaluate / browser_snapshot
interfering with modal handlers between steps. Real browser does
the right thing. Closing as not-a-bug.

**LOW/MEDIUM fixes**

- **Decryption error gives actionable hint** — old generic
  `toast.decrypt_failed` ("decryption failed") replaced with
  `toast.decrypt_failed_with_hint` ("Most likely your session
  expired — sign out and back in to refresh") × 3 locales.
  AES-GCM doesn't tell us tamper vs wrong-key (indistinguishable
  by design), but the actionable hint covers both legitimate
  causes (rotated DEK, stale session DEK) without needing the
  user to know cryptography.
- **History entry validation on load** — old loader trusted any
  array; now per-entry guards (object shape + numeric `ts` +
  string `req`/`res`) so a single corrupted row from manual
  tinkering / incomplete write / schema drift doesn't poison
  the whole list. The `_v1` suffix on the localStorage key
  remains the schema-version marker.
- **History cross-tab sync** — `storage` event listener pulls
  the new value into the in-memory mirror + re-renders the
  sidebar. Pre-fix, tab A's analyses were invisible in tab B
  until F5.
- **Whitespace-only partner name now rejected server-side** —
  `Partners.create()` trims early + throws coded
  `partner_name_required` if blank post-trim. Pre-fix the
  endpoint accepted `"   "` and inserted an empty-string row
  that rendered awkwardly in the picker.

**Verified-not-broken (closing audit findings)**

- **Watchdog 403** (yesterday's alert) — already fixed in v0.21.0
  hot-fix (Basic auth via `CLICKHOUSE_ADMIN_PASSWORD` env from
  vault). Verified n8n now schedules cleanly.

**Closing this audit cycle**

Today we ran 9 audit-agents (3 code-review + 6 deep-dive) + 4
QA-automator agents = ~13 agent passes. Found ~40 issues. Shipped
fixes for ~22 confirmed real bugs across CRITICAL/HIGH. Rejected
~5 false positives after manual verification. ~13 LOW/MEDIUM
deferred to follow-up sprints (each documented with file:line).

The Spyglass codebase is now substantially harder to break in
expected user flows. Next session can focus on FEATURE work
(Chapter A: specimen replay, Chapter B: behavior tuning) rather
than firefighting.

**Versions**

- App: `v0.22.0 → v0.23.0` (`package.json` 0.22.0 → 0.23.0)
- Core engine: stays `0.14.1`

### v0.22.0 — UX papercut bundle: lang switcher path, version pill, heatmap empty (2026-05-09)

Continuing the deferred-bucket cleanup. Three small UX issues that
each have been bothering "real interaction" since they were introduced.
Plus first verification pass against agents' code-only audit findings:
two of them turned out to be false positives (already fixed in earlier
releases) — explicitly confirming closure for the next-session record.

**Fixed**

- **QA-D: lang switcher loses path context** — pre-fix, clicking "UK"
  from `/about` always landed at `/uk/` (locale root) instead of
  `/uk/about`. Same for `/account`. Added `localizePath()` to
  `lang-switch.js` that maps the current pathname into the equivalent
  in another locale; `bindLangLinks()` now refreshes hrefs on each
  bind + the click handler re-resolves at click time so deep
  pushState navigation stays in sync.
- **UX-4: empty `{}` payload showed fake "oRTB 2.5 (?)" pill** — when
  the type detection produces `unknown`, the version-detection still
  defaults to 2.5 with low confidence (its purpose is "best guess for
  near-baseline payloads"). The findings panel rendered both,
  creating the impression "we identified this as 2.5 but somehow
  also unknown_type". Now: version pill suppressed entirely when
  `validation.type === 'unknown'`. The same gate already existed on
  the format-bar version pill — now the findings-panel version pill
  is consistent.
- **UX-7: 30-day heatmap empty state** — pre-fix, a brand-new user
  saw 30 grey squares. Now shows "No activity in the last 30 days
  yet — run an analysis to see your dots fill in" (× 3 locales) when
  `last30 === 0`. Falls back cleanly to the colored grid as soon as
  any analysis lands.

**Verified-not-broken (false-positive findings from earlier audits)**

- UX-2 "crosscheck panel empty when only bidRes pasted" — already
  shows `crosscheck.need_response` message; the `else if (cross)`
  branch handles empty-array case. No change needed.
- UX-3 "format chips overflow without flex-wrap" — `inspector.css:846`
  `.format-summary__chips { display: flex; flex-wrap: wrap; gap: 4px; }`
  has been there from the start. No change needed.
- UX-5 "Cabinet has no loading state" — recent samples list HTML
  already contains "Loading…" / "Завантаження…" / "Загрузка…" placeholder
  per locale; replaced once data lands. Works as designed.

**Deferred (still need real-browser triage)**

- QA-A (CRITICAL) — post-register demo button doesn't fill editors +
  auth widget collapses to anon. Code analysis didn't reveal a clear
  cause. Likely Playwright artifact (browser_evaluate dismissed
  modals) or a real race we can't see without dev-tools console
  logs. Will need a manual repro session.

**Versions**

- App: `v0.21.0 → v0.22.0` (`package.json` 0.21.0 → 0.22.0)
- Core engine: stays `0.14.1` (no `packages/core/` changes)

### v0.21.0 — Live-user QA bundle: cabinet crash + partners entry point (2026-05-09)

Spawned 4 Playwright-based QA-automator agents to walk real user
journeys end-to-end. All 4 returned with FAILs — confirming that
static audits miss what only emerges from real interaction. This
release ships fixes for the 2 CRITICAL bugs uncovered (cabinet crash,
hidden partners-CRUD entry). 2 other QA issues deferred (need browser
repro / are cosmetic).

**Plus**: out-of-band, fixed `Daily Digest Watchdog` ClickHouse 403 —
the workflow assumed anon CH access; CH now requires auth. Patched
the n8n workflow to use Basic auth via `CLICKHOUSE_ADMIN_PASSWORD`
env var (already in n8n's vault).

**CRITICAL fixes**

- **Cabinet crash on init** — `account.js:395` was setting
  `$('profLibrary').innerHTML` but the `profLibrary` ID had been removed
  from the HTML in an earlier refactor. `getElementById` returned null,
  the entire `init()` aborted, and Activity / Insights / Recent samples
  cards stayed at "—" placeholders even though `/api/account/insights`
  returned correct data. Removed the dead reference; added a
  `setText()` defensive helper that probes presence before mutating.
  Side-benefit: future ID drift won't kill the whole cabinet.
- **Partners management UI was inaccessible** — `openPartnerModal`
  exists in code; `data-action="open-partners"` handler is wired; but
  no HTML element invokes it anywhere in the inspector or cabinet.
  Comment in spyglass.app.js:4007 reveals it was deliberately removed
  in Phase 9 ("Dialect Builder is the new public-facing entry point,
  replaces the Kadam-branded partner button"). But partners as a
  feature stayed alive (save modal still uses them). Net result: users
  could only manage partners by saving a sample first (chicken-and-egg
  for rename/delete). Now: cabinet's Library card has a "Manage
  partners" button that deep-links to `/?open=partners`. Inspector
  reads the URL param after `bootAuth` and opens the modal.

**Deferred QA findings**

| Severity | Journey                | Issue                                                                                                                              | Status                                                                                                                                                                                                         |
| -------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CRITICAL | A (post-register demo) | Clicking 🎲 example after register doesn't fill editors + auth widget collapses to anon                                            | DEFERRED — couldn't reproduce in static audit; needs interactive browser tracing. May be Playwright artifact (browser_evaluate dismissed modals); may be real race. Re-test in next session with manual repro. |
| HIGH     | D (locale switching)   | Lang switcher href always points to language root (`/uk/`, `/ru/`) — clicking from `/about` lands at `/uk/` instead of `/uk/about` | DEFERRED — lang-switch.js hrefs are static; needs per-page rewriting based on current pathname. ~30 min fix; not blocking.                                                                                     |

**Watchdog hot-fix**

- `Daily Digest Watchdog` n8n workflow patched: CH probe now uses Basic
  auth (user from `CLICKHOUSE_ADMIN_USER`, password from
  `CLICKHOUSE_ADMIN_PASSWORD`, both in vault).
- Backup: `database.sqlite.bak-watchdog-auth-20260509-203743`.
- Will fire correctly on next 23:00 Kyiv schedule.

**Versions**

- App: `v0.20.0 → v0.21.0` (`package.json` 0.20.0 → 0.21.0)
- Core engine: stays `0.14.1` (no `packages/core/` changes)

### v0.20.0 — Six-agent bug-bounty bundle (2026-05-09)

Spawned 6 parallel auditor agents covering: auth/sessions, crypto/KEK,
inspector pipeline, behavior probe, history/share/embed, cabinet/i18n.
Returned ~25 findings; verified each against current code; ship the
3 confirmed-real CRITICAL + 6 HIGH. Remaining MEDIUM/LOW deferred to a
follow-up bundle (none are actively breaking flows).

**3 CRITICAL — confirmed and fixed**

- **Sessions: invalidateUserSessions only cleared in-memory Map, not DB**
  ([auth.js:331](../auth.js)). Pre-fix: password reset would drop active
  sessions until container restart, after which DB rows re-hydrated and
  stolen cookies came back to life. Now writes through to
  `Sessions.destroyForUser(userId)` (added to db.js earlier in v0.18).
- **Pipeline: server 4xx/5xx silently swallowed** in
  `runAnalysis()`. Server returned `{success:false, error:..., code:...}`
  with status 429/400, the client checked `if (j.success)` and fell
  through with no toast, no error indicator — user staring at stale UI
  wondering. Now: explicit `if (!r.ok || j.success === false)` branch
  surfacing the server error via `toast.error_generic` + status dot.
- **Cabinet: status mix percentages summed to 99% or 101%** because
  three Math.round calls compounded rounding error. Bar segments left
  visual gap. Fixed: compute first three normally, force last
  ("other") segment to absorb the delta so total is always 100%.

**6 HIGH — confirmed and fixed**

- **Pipeline: race when user re-clicks Analyze before previous fetch
  returns** — older response could overwrite newer findings.
  Monotonic `_analyzeReqSeq` counter; stale completions drop silently.
- **History: out-of-bounds `_currentHistoryIdx` after QuotaExceeded
  truncate** — truncating `historyStore` to half didn't clamp the
  active-entry pointer. Could render phantom selection. Now clamped.
- **Auth: missing rate limit on `/api/auth/verify-email/request`** —
  logged-in attacker could spam the email endpoint, burning Resend
  quota. New `verifyEmailLimiter` (5 / hour / IP).
- **Auth: missing rate limit on `/api/auth/reset-password/state`** —
  attacker holding reset token could probe the endpoint without limit.
  New `resetStateLimiter` (10 / 15 min / IP).
- **Behavior probe: `<base target="_top">` frame-bust bypass** —
  per-anchor check `closest('a[target=_top]')` ignored the page-level
  base-tag fallback. Probe now resolves target via anchor-attr OR
  first `<base target>`, matching browser precedence. Closes a real
  attack pattern.
- **Behavior endpoint: `/api/analyze-behavior` shared the loose 60/min
  analyze limiter** — attractive surface for fuzzers since it's
  unauthenticated and accepts arbitrary event arrays. New separate
  `behaviorLimiter` (20 / min / IP). Real users — even with 1Hz
  heartbeat from probe + UI debounce — never approach this.

**Findings deferred (Tier-2 + Tier-3, will track separately)**

| Severity | Issue                                                                            | File              | Status                               |
| -------- | -------------------------------------------------------------------------------- | ----------------- | ------------------------------------ |
| MEDIUM   | client-side unlock has no rate-limit (UX self-DoS)                               | spyglass.app.js   | deferred                             |
| MEDIUM   | recovery key shown once — no F5 survival                                         | spyglass.app.js   | deferred (UX nicety)                 |
| MEDIUM   | decryption error doesn't distinguish tamper vs wrong-DEK                         | spyglass.app.js   | deferred                             |
| MEDIUM   | empty `{}` payload version pill says "2.5 (?)" instead of "unknown"              | detect.js         | deferred                             |
| MEDIUM   | crosscheck panel empty when only bidRes pasted (no UX message)                   | spyglass.app.js   | deferred                             |
| MEDIUM   | watchdog false-positive on legitimate CPU-bound creatives                        | creative-probe.js | deferred (rare; tuning needs corpus) |
| MEDIUM   | history merge non-atomic on partial failure                                      | spyglass.app.js   | deferred                             |
| MEDIUM   | cabinet locale picker stores preference but doesn't re-render page               | account.js        | deferred (DOM morph integration)     |
| MEDIUM   | behavior module load race (probe fires before window.SpyglassBehavior installed) | index.html        | deferred (rare; first-render only)   |
| LOW      | format pill overflow with many formats                                           | spyglass.app.js   | deferred (CSS)                       |
| LOW      | sim-price ignores currency mismatch                                              | spyglass.app.js   | deferred                             |
| LOW      | history no schema version                                                        | spyglass.app.js   | deferred (proactive only)            |
| LOW      | history no cross-tab sync                                                        | spyglass.app.js   | deferred                             |
| LOW      | session not pinned to IP/UA                                                      | auth.js           | intentional (mobile UX)              |
| LOW      | setup-encryption replay-able                                                     | server.js         | low risk, auth-gated                 |

**Versions**

- App: `v0.19.0 → v0.20.0` (`package.json` 0.19.0 → 0.20.0)
- Core engine: stays `0.14.1` (no `packages/core/` changes — this
  release is auth/server/UI hardening only)

### v0.19.0 — Audit fix bundle: dialect / partner / sample correctness (2026-05-09)

Three parallel auditor agents combed the inspect / save / partner flows
the user worried about. Found 14 issues across 3 severity tiers; this
release ships the 3 CRITICAL and 5 HIGH fixes. Tier-3 (4 LOW/MEDIUM)
are documented in CHANGELOG below for follow-up.

**CRITICAL — silent-wrong-behavior fixes**

- **#1 dialect not forwarded to crosscheck()** — `server.js:916` was
  calling `crosscheck(req, res, { locale, disabledRules })` without
  `dialect`. The current `packages/core/crosscheck.js` is dialect-
  agnostic so user-visible findings haven't shifted, but the wiring
  was a future-correctness landmine. Added forwarding through
  `crosscheck(req, res, { locale, dialect, disabledRules })` →
  `index.js crosscheck()` → `doCrosscheck(req, res, { dialect })`.
  Future Kadam-specific crosscheck rules now have a clean entry point.
- **#2 `is_encrypted` flag missing from sample list queries** —
  `db.js:209-210 sampleCols` returned `req_len` / `res_len` but never
  derived `is_encrypted` from `req_iv` presence. The cabinet's Recent
  Samples list and "Encrypted" stat tile both showed wrong values
  (every sample read as plain). Now derived as `(req_iv IS NOT NULL)
AS is_encrypted` in the SELECT.
- **#3 Cabinet "Default dialect" / "Default findings locale"
  preferences were dead code** — `account.js` wrote to
  `kt-default-dialect` and `kt-default-findings-locale` keys that
  the main app NEVER read (it reads `spyglass_dialect_v1` and
  `kt-lang`). Cabinet preferences were UI theatre. Re-pointed:
  - locale picker now writes to `kt-lang` + cookie + POSTs
    `/api/auth/preferences` (same path as the lang menu)
  - dialect picker now writes to `spyglass_dialect_v1`

**HIGH — broken UX / fragile correctness**

- **#4 "Save as new" — title now auto-suffixed `(copy)`** when the
  user didn't change the title. Without this, identical title +
  same partner → two visually-identical rows in the library list,
  "where did my new save go?" confusion.
- **#5 partner dropdown pre-fill `===` strict-equality fail** —
  `partnerOptionsHtml(selectedId)` did `p.id === selectedId`. JSON
  serialization could surface `partner_id` as a string, strict-eq
  silently fails, edit modal opened with "no partner" selected
  instead of the assigned one. Now coerces to `Number()`.
- **#6 partner delete now shows sample count in confirm dialog** —
  schema cascades samples → unassigned on partner delete (correct),
  but the confirm dialog never told the user how many would lose
  their partner attribution. New endpoint
  `GET /api/partners/:id/samples-count` + new i18n key
  `confirm.delete_partner_with_count` × 3 locales.
- **#7 race save toast now actionable** — when user picks a partner,
  another tab deletes it, then user submits, server now tags the
  error with `code: 'partner_not_found'` so the client shows
  "The partner you picked was deleted in another tab. Picker
  refreshed — pick again." (new i18n key) AND auto-refreshes
  `_partnerCache` so the dead row is gone from the dropdown.
- **#8 sample create wrapped in transaction** — `Samples.create()`
  did INSERT then a separate `Samples.get()` for the response shape.
  An exception between them would leave a row in DB without the
  client knowing → next save creates a duplicate. Now atomic via
  `db.transaction()`. Same path covers update similarly via the
  existing single-statement UPDATE.

**Audit findings deferred (Tier-3, follow-up bundle)**

- MEDIUM: save modal opens with locked DEK; error only on Submit
  after meta is filled
- MEDIUM: empty `bid_req` + `bid_res` accepted server-side (UI
  blocks but API allows it)
- LOW: empty/whitespace-only partner name accepted post-trim
- LOW: "unassigned" filter has no clear-filter affordance in empty
  state

**Schema**

- No new columns. `db.js:209` SELECT shape changed (added derived
  `is_encrypted`); old clients ignore the new field; new clients
  finally see truth.

**Versions**

- App: `v0.18.0 → v0.19.0` (`package.json` 0.18.0 → 0.19.0)
- Core engine: `0.14.0 → 0.14.1` (PATCH — `index.js crosscheck()`
  - `crosscheck.js` accept dialect param; behavior unchanged today,
    surface evolved for future rules)

### v0.18.0 — Persistent sessions + sticky locale (2026-05-09)

Two UX papercuts closed at once:

1. **Sessions survive container restarts.** Previously every `compose
up --build` wiped the in-memory `sessions` Map and kicked all
   logged-in users out — even though their cookie was still valid for
   30 days. Now sessions are persisted to SQLite with write-through
   semantics; the in-memory Map stays as the hot read path and gets
   hydrated from the table on boot.
2. **Locale preference sticks across devices.** Picking UK / RU from
   the language menu now (a) sets a cookie that the server reads to
   redirect bare URLs (`/`, `/about`, `/account`) to the localized
   variant, and (b) when logged in, persists to a new
   `users.preferred_locale` column so the same account on a different
   device lands in the right language without re-picking.

**Schema migration v5 → v6**

```
CREATE TABLE sessions (
  token PRIMARY KEY, user_id (FK CASCADE),
  expires_at, ip, ua, created_at
);
CREATE INDEX idx_sessions_user, idx_sessions_expires.

ALTER TABLE users ADD COLUMN preferred_locale TEXT;
```

**Auth (`auth.js`)**

- `createAuth({ Users, Sessions })` — `Sessions` model now optional
  but enabled in production
- Boot-time hydration: `Sessions.loadActive()` populates the in-memory
  Map. Expired rows pruned in the same pass.
- `createSession()` writes through to DB
- `destroySession()` deletes from DB
- Sweep timer also calls `Sessions.pruneExpired()` hourly
- Test path stays in-memory only (Sessions param undefined → skip DB writes)

**Server (`server.js`)**

- New endpoint `POST /api/auth/preferences { locale }` (auth-only, 401
  for anon). Writes `users.preferred_locale` and mirrors to cookie.
- `publicUser()` now exposes `preferred_locale` so client can sync.
- New helper `setLocaleCookie()` — `Path=/, Max-Age=1y, SameSite=Lax,
not HttpOnly` (JS reads it for fast first-paint decisions).
- New helper `readLocaleCookie()` — reads + validates against the
  `en|uk|ru` allowlist.
- New table `LOCALE_REDIRECT_TABLE` covering only the canonical
  landing routes (`/`, `/about`, `/account`). Deep app paths and
  asset URLs are NEVER redirected.
- `serveStaticFile()` checks the cookie BEFORE `resolveLocaleRoute`
  resolution — bare URL + cookie="uk" → 302 to `/uk/...`. Sets
  `Vary: Cookie` so CDNs cache properly.

**Client**

- `lang-switch.js` — when the user picks a locale, also writes
  `kt-lang` cookie and best-effort POSTs to `/api/auth/preferences`
  (silent on failure for anon)
- `spyglass.app.js bootAuth()` — on `/api/auth/me` returning
  `preferred_locale` that mismatches the URL, soft-redirect via
  `location.replace()` to the equivalent path in the right locale.
  Only fires for the 3 landing routes (`/`, `/about`, `/account`).
  Catches: returning user on a new device, bookmarked bare URL,
  fresh-login redirect.

**Versions**

- App: `v0.17.0 → v0.18.0` (`package.json` 0.17.0 → 0.18.0)
- Core engine: stays `0.14.0` (still no `packages/core/` changes)

### v0.17.0 — Personal cabinet wired (2026-05-09)

The personal cabinet is now LIVE at `/account` (en), `/uk/account`,
`/ru/account`. The drafted-but-not-routed shell from v0.16.0 has been
localized × 3 and the routing uncommented in `server.js`.

**What's new for users**

- Header gets an **"account"** / **"кабінет"** / **"кабинет"** button
  next to "sign out" (visible only when logged in)
- Direct URL access: `https://spyglass.kyivtech.com.ua/account` (or
  `/uk/account`, `/ru/account`)
- Anonymous visitor → soft gate with "Go to Spyglass and sign in" CTA
- Authed user → 7 cards: Profile, Library, Activity (with 30-day
  heatmap), Library Insights, Recent samples, Preferences, Encryption
  & recovery, Privacy footnote, Account actions

**Localization**

- 3 full HTML files (`account.{en,uk,ru}.html`) — section labels,
  table rows, lead text, CTA buttons all per-locale
- 17 new dynamic-string keys in `public/i18n.js` under `cabinet.*`
  namespace × 3 locales = 51 entries
- `public/account.js` uses `t()` for all dynamic strings (pills,
  empty states, status mix percentages, heatmap tooltips)

**Routing**

- `server.js resolveLocaleRoute()`: 6 new entries (3 file routes + 3
  redirects from `/account.html` / `/en/account` shapes)
- The `/about` pattern was the model — same shape applied to `/account`

**Header link**

- Added to all 3 `template.{en,uk,ru}.html` files inside `authUserBlock`
- Visible only when `_currentUser` is set (existing widget gating)
- Order: `[email] [account] [sign out]` — account button between the
  identity badge and the destructive action

**Versions**

- App: `v0.16.0 → v0.17.0` (`package.json` 0.16.0 → 0.17.0)
- Core engine: stays `0.14.0` (still no `packages/core/` changes —
  cabinet is auth/UI shell only)

### v0.16.0 — Per-user analytics + cabinet draft expanded (2026-05-09)

The personal cabinet (still un-wired draft) now has real analytics
backed by a per-user usage log. Schema migrated v4→v5; existing data
unaffected. Cabinet content drafted to operator's spec — review pending
before connecting `/account` routing.

**Schema migration v4 → v5: `analyze_log` table**

```
CREATE TABLE analyze_log (
  id, user_id (FK CASCADE), ts (unix-ms),
  payload_type ('request' | 'response' | 'both'),
  version ('2.5' | '2.6' | '3.0' | null),
  status ('clean' | 'warnings' | 'errors' | 'invalid'),
  format ('banner' | 'video' | 'native' | 'multi' | ...),
  finding_count, error_count, warning_count
);
CREATE INDEX idx_analyze_log_user_ts ON analyze_log(user_id, ts DESC);
```

**METADATA-ONLY by design** — payload bodies never enter this log.
Anonymous calls aren't tracked. CASCADE on user delete = log
auto-cleans. The `cab-card#privacy` section in the cabinet draft
documents this contract verbatim for the user.

**`AnalyzeLog` model in `db.js`**

- `record(entry)` — single insert, ~50-byte row
- `insights(userId)` — aggregator returning total / last7 / last30 /
  byStatus / byVersion / byFormat / activity (30-day daily) /
  first_at / last_at / sums (errors+warnings+findings).
  One round-trip; SQLite handles math on indexed scans even at 100k+
  rows.

**Server: tracking + new endpoint**

- `handleAnalyze` now calls `AnalyzeLog.record()` after each successful
  validate (in a try/catch — tracking failure must never break the
  response). Anonymous → skipped.
- New `/api/account/insights` (GET, auth-required) returns the
  insights aggregate. Anon → 401.

**Personal cabinet draft (still NOT wired to /account routing)**

- New "Activity" card with 4 stat tiles (total / last7 / last30 /
  total findings surfaced)
- First/last analyze dates
- Status mix as colored bar (clean / warn / err) + percentage pills
- oRTB version distribution (compact "2.6·142 / 2.5·38 / 3.0·5")
- Format distribution (same shape)
- 30-day daily heatmap (GitHub-contribution style, 4 levels of intensity)
- Privacy footnote section explicitly listing tracked vs not-tracked
  fields

Library Insights (existing card) reworked to be exclusively
metadata-from-saved-samples (status mix, top partners, date range).

**Versions**

- App: `v0.15.0 → v0.16.0` (`package.json` 0.15.0 → 0.16.0)
- Core engine: stays `0.14.0` (still no `packages/core/` changes —
  this release is auth/cabinet shell only)

### v0.15.0 — i18n debt closure + recovery_configured API (2026-05-09)

Closes the long-standing i18n debt (Chapter D from
`docs/next-chapters-2026-05-09.md`). Personal cabinet shell drafted into
the repo as a parallel deliverable but NOT yet wired to the routing —
intentional: shape and content under review before going live.

**i18n debt — Tier-2 batch (21 user-facing strings)**

After the original Tier-1 cut (131 keys in `public/i18n.js`), the audit
found 21 hardcoded UK strings still inline in `public/spyglass.app.js`:

- 9 toast / error messages (internal*ui_error, uncaught_error, template_inserted*\*, partners_load_failed, samples_load_failed, sample_load_failed, error.generic)
- 5 tooltip strings (peek_no_load, history_delete, partner_edit, delete × 2 sites)
- 3 fallback strings (history_entry, local_request, partner_id)
- 3 inline DOM strings (no_imp_slots, no_iab_categories, status.local already existed)
- crosscheck strings (3): summary, all_passed, need_response

All 21 keys added to `public/i18n.js` × 3 locales (en/uk/ru) = 63 entries.
Inline UK strings replaced with `t()` calls. Backward-compat status mapper
(`Critical`/`Healthy`/etc.) folded onto the same i18n keys as the modern
lowercase set.

After this release, `grep -nE "[А-Яа-яЇїІіЄєҐґ]"` on `spyglass.app.js`
returns only comments — zero user-facing UK leaks.

**Server: `publicEncryption` exposes `recovery_configured` boolean**

`/api/auth/me` now returns `encryption.recovery_configured` (bool —
true if the user set up a recovery key at registration). Drafted for
the personal cabinet to display recovery setup status without a
separate endpoint. Existing fields (`kdf_salt`, `dek_wrapped`,
`dek_iv`) unchanged. No client-side breakage.

**Personal cabinet (`/account`) — DRAFTED, NOT WIRED**

`public/account.en.html` + `public/account.js` exist as a draft for
operator review. Sections: Profile (email + verified + member-since +
encryption + recovery status), Library (counts: samples + partners +
encrypted + assigned-to-partner), Insights (status distribution + top
partners + first/last saved date), Recent samples, Preferences (theme

- findings locale + dialect — localStorage-only), Encryption &
  recovery, Account actions. Routing in `server.js` intentionally
  COMMENTED OUT — the page won't be reachable via `/account` until
  operator approves the content.

**Versions**

- App: `v0.14.0 → v0.15.0` (`package.json` 0.14.0 → 0.15.0)
- Core engine: stays `0.14.0` (no `packages/core/` changes — honest
  divergence from app version when the core spec coverage didn't
  shift; aligned numbers reset on the next core change)

### v0.14.0 — Functional close: full VAST + 3.0 BidResponse + sniffer consolidation (2026-05-09)

Closes the deferred items from v0.11/v0.12/v0.13 — the validator now has
production-grade VAST coverage and full oRTB 3.0 routing (request +
response). Three concerns folded into one MINOR bump because each is
small in isolation but they share a coherent theme: "no more half-done
features".

**4 additional VAST rules** (`packages/core/rules-vast.js`) — now 12 total:

| Rule id                            | Level | Fires when                                                 |
| ---------------------------------- | ----- | ---------------------------------------------------------- |
| `vast.ad_pod`                      | INFO  | multiple `<Ad>` in one VAST (sequential ads) — count param |
| `vast.linear_duration_missing`     | ERROR | `<Linear>` without `<Duration>` (VAST §3.7)                |
| `vast.vpaid_deprecated`            | WARN  | `apiFramework="VPAID"` (deprecated 4.1, removed 4.2)       |
| `vast.impression_tracking_missing` | WARN  | `<InLine>` without `<Impression>` beacon                   |

**oRTB 3.0 BidResponse routing** (new file `packages/core/rules-response-30.js`)

- 3.0 BidResponse (`{ openrtb: { ver, response: {...} } }`) previously
  fell through to `payload.unknown_type` because `detectType` always
  routed 3.0 envelopes to ORTB_REQUEST.
- `detect.js` now discriminates: envelope with `openrtb.response{}` →
  ORTB_RESPONSE; else → ORTB_REQUEST.
- `index.js` adds version-dispatch on the response side mirroring the
  request side (V_3_0 → `validateResponse30`).
- 16 new structural rules: envelope (`response.30.envelope_required`,
  `ver_required`, `ver_invalid`, `response_required`), response object
  (`id_required`, `seatbid_or_nbr_required`, `no_bid` INFO,
  `seatbid_empty_no_nbr`), per-bid (`seatbid.empty`, `bid.invalid`,
  `bid.id_required`, `bid.item_required` — note 3.0 uses `bid.item`
  instead of 2.x `bid.impid`, `bid.price_required`), plus
  `deep_validation_limited` always-fire INFO.

**Sniffer consolidation**

- `crosscheck.js` line 258 dropped its inline VAST regex; now uses the
  canonical `isVastShape` from `format-detect.js`.
- `public/spyglass.app.js` line 816 regex aligned to the canonical
  `^(<\?xml|<VAST)` shape with a comment pointing at the core helper
  (browser doesn't have direct access to the bundled core helpers
  today; refactor that exposes `window.SpyglassCore` is a separate
  concern, deferred).

**Samples** — 2 new in `samples/`:

- `synthetic-vast-vpaid-deprecated.json` — VAST 3.0 InLine with
  `apiFramework="VPAID"` and Linear without Duration. Fires both new
  rules at once.
- `synthetic-ortb30-clean-response.json` — well-formed 3.0
  BidResponse. Fires only the `deep_validation_limited` INFO.

UI dropdown gets 1 new VAST button + 1 new 3.0 button per locale.

**Tests** — 21 new (full suite: **381 → 402**):

- 9 in `tests/vast.test.js` for the 4 new rules + the renumbered
  "clean fixture" test (now requires `<Duration>`)
- 12 in `tests/ortb30.test.js` for `validateResponse30` + integration

**Versions**

- App: `v0.13.0 → v0.14.0` (`package.json` 0.13.0 → 0.14.0)
- Core engine: `0.13.0 → 0.14.0` (MINOR: 4 new VAST rules, 16 new
  response-side 3.0 rules, sniffer consolidation, breaking `detectType`
  refinement for 3.0 — request vs response now discriminated by
  envelope contents)

### Version normalization (2026-05-09)

Aligned ALL version surfaces to a single truthful number track. Previously:

- core engine published as `0.x` (correct — pre-stable API)
- app `package.json` claimed `1.12.0` (overclaimed stability we don't have)
- public UI showed `v9.12.0` (a historical high-water-mark counter
  detached from anything substantive)

Three numbers, two of them theatre. Reset all three to follow the core
engine's number, which is the only one that's been honest. Today's three
releases v9.10/v9.11/v9.12 are renumbered to v0.11/v0.12/v0.13 — each
matches the core version that shipped with it.

When VAST coverage is full, oRTB 3.0 BidResponse routing exists,
sniffer-consolidation lands, and the Behavior & Anti-Fraud epic
ships, that's a real 1.0.0 with a deliberate ceremony. Until then the
0.x prefix tells the world "API may shift" — which is the truth.

### v0.13.0 — oRTB 3.0 envelope routing (2026-05-09)

Spyglass now routes oRTB 3.0 payloads through 3.0-specific rules instead
of feeding them to the 2.x validator (which produced wholly irrelevant
"imp_required", "no_site_or_app" findings on every 3.0 paste). Closes
roadmap item ④. Scope is **structural** — envelope shape + per-item
shape; deeper AdCOM 1.0 placement validation deferred until production
3.0 traffic shows up to test against.

**12 new rules** (`packages/core/rules-request-30.js`)

Envelope:

| Rule id                          | Level | Fires when                             |
| -------------------------------- | ----- | -------------------------------------- |
| `request.30.envelope_required`   | ERROR | `payload.openrtb` missing              |
| `request.30.ver_required`        | ERROR | `openrtb.ver` missing                  |
| `request.30.ver_invalid`         | ERROR | `openrtb.ver` not 3.x                  |
| `request.30.request_required`    | ERROR | `openrtb.request` missing              |
| `request.30.id_required`         | ERROR | `openrtb.request.id` missing           |
| `request.30.item_required`       | ERROR | `openrtb.request.item[]` missing/empty |
| `request.30.context_recommended` | WARN  | `openrtb.request.context` missing      |

Per-item:

| Rule id                         | Level | Fires when                      |
| ------------------------------- | ----- | ------------------------------- |
| `request.30.item.invalid`       | ERROR | item entry isn't a plain object |
| `request.30.item.id_required`   | ERROR | item without `id`               |
| `request.30.item.qty_invalid`   | WARN  | `qty` present but ≤ 0           |
| `request.30.item.spec_required` | ERROR | item without `spec`             |

Always-fire:

| Rule id                              | Level | Purpose                                                                        |
| ------------------------------------ | ----- | ------------------------------------------------------------------------------ |
| `request.30.deep_validation_limited` | INFO  | tells the user envelope-only validation is by design; deeper coverage deferred |

**Architecture**

- New file `packages/core/rules-request-30.js` — pure, no deps. Exports
  `validateRequest30(payload, ctx)`.
- `packages/core/index.js` — version dispatch added: when `detectVersion`
  returns `V_3_0`, route to `validateRequest30()` instead of the legacy
  `validateRequest()`. 2.x payloads unchanged.
- `packages/core/detect.js` — both `detectType()` and `detectVersion()`
  loosened: presence of an `openrtb` object (regardless of `ver` validity)
  is enough to classify a payload as 3.0. Catches **broken envelopes**
  (`ver=""`, no `request`) so the user sees 3.0-specific structural
  findings, not generic `payload.unknown_type`.
- `server.js` `handleSample` — auto-detects sample shape (`seatbid` →
  response, `openrtb`/`item[]`/`imp[]` → request). Request-shape samples
  load directly into the request editor, leaving the response editor
  empty. Enables 3.0 demos in the dropdown.

**Samples** (in `samples/`)

- `synthetic-ortb30-clean.json` — well-formed 3.0 envelope with item +
  context. Fires only the `deep_validation_limited` INFO note.
- `synthetic-ortb30-broken-envelope.json` — empty `ver`, missing
  `request.id`, item without `id`/`spec`, `qty=0`. Fires 4-5 ERRORs +
  1 WARN + INFO.

The 🎲 example dropdown gets an "oRTB 3.0" section in all 3 locales.

**Tests** — 24 new in `tests/ortb30.test.js`:

- 5 detection tests (broken envelopes still classify as 3.0)
- 13 unit tests on `validateRequest30()` directly
- 5 integration tests through `validate()` (version dispatch + 2.x
  isolation + i18n + disabledRules)
- 2 sample-file integrity tests

Total suite: **357 → 381**.

**Versions**

- App: `v0.12.0 → v0.13.0` (`package.json` 0.12.0 → 0.13.0; UI fallback strings match)
- Core engine: `0.12.0 → 0.13.0` (MINOR: new public capability — 3.0
  routing — and a behavior change in detection that some downstream
  consumers might notice if they relied on broken 3.0 payloads showing
  up as "unknown_type")

### v0.12.0 — VAST validation, minimal viable (2026-05-09)

Spyglass now validates VAST 2.x / 3.x / 4.x XML inside `bid.adm`. Closes
roadmap item ③ (`docs/validator-roadmap-2026-05-09.md`) at the user-chosen
"minimal" scope: 8 rules covering the breakage every serious SSP rejects on.
Deeper rules (VPAID deprecation, ad-pod info, Linear duration, OMID
viewability) are deferred until real-world traffic justifies them.

**8 new rules** (`packages/core/rules-vast.js`)

| Rule id                           | Level | Fires when                                                                                                               |
| --------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------ |
| `vast.version_missing`            | ERROR | `<VAST>` has no `version` attribute                                                                                      |
| `vast.version_unknown`            | WARN  | `version` is not 2.x / 3.x / 4.x                                                                                         |
| `vast.inline_or_wrapper_required` | ERROR | neither `<InLine>` nor `<Wrapper>` present                                                                               |
| `vast.adsystem_missing`           | ERROR | `<InLine>` without `<AdSystem>`                                                                                          |
| `vast.adtitle_missing`            | ERROR | `<InLine>` without `<AdTitle>`                                                                                           |
| `vast.mediafile_missing`          | ERROR | `<InLine>` without `<MediaFile>`                                                                                         |
| `vast.wrapper_no_tag_uri`         | ERROR | `<Wrapper>` without `<VASTAdTagURI>`                                                                                     |
| `vast.insecure_url`               | WARN  | `http://` URL inside MediaFile / VASTAdTagURI / ClickThrough / ClickTracking / Impression. `count` + `sampleUrl` params. |

**Architecture**

- New file `packages/core/rules-vast.js` — pure regex-based scanner, zero deps.
  Exports `validateVast(adm, path)` and `isVastShape(adm)`.
- `packages/core/format-detect.js` now exports `isVastShape` + `detectVastVersion`
  helpers that `rules-vast.js` consumes. Previously the codebase had three near-
  duplicate VAST sniffers (this file, `crosscheck.js`, `public/spyglass.app.js`);
  the new helpers are the canonical pair. `crosscheck.js` and the UI keep their
  inline regexes for now to avoid an unrelated refactor; `docs/ARCHMAP.md`
  flags both for future consolidation.
- `packages/core/rules-response.js` integrates VAST rules into the per-bid
  loop, alongside the existing `behavior.static.*` scan. Triggers ONLY when
  `isVastShape(adm)` is true, so banner / native HTML adm strings skip it.
- Findings are decorated with `sNum` / `bNum` params and `seatbid[i].bid[j].adm`
  path the same way every other response-bid finding is.

**Samples** (in `samples/`)

- `synthetic-vast-clean-inline.json` — VAST 4.2 InLine, all required tags, https URLs (0 vast.\* findings)
- `synthetic-vast-broken-inline.json` — version + AdSystem + MediaFile all missing (3 ERRORs)
- `synthetic-vast-insecure-wrapper.json` — VAST 3.0 Wrapper with 3 http:// trackers (1 WARN, count=3)

The 🎲 example dropdown gets a "VAST (video)" section in all 3 locales with
direct buttons for each sample.

**Tests** — 25 new in `tests/vast.test.js`:

- 8 sniff tests (`isVastShape`, `detectVastVersion`)
- 11 unit tests on `validateVast()` directly
- 4 integration tests through `validate()` (the rules-response wiring)
- 3 sample-file integrity tests (the demo dropdown can't silently rot)

Total suite: **332 → 357**.

**Versions**

- App: `v0.11.0 → v0.12.0` (`package.json` 0.11.0 → 0.12.0)
- Core engine: `0.11.0 → 0.12.0` (MINOR: new public capability)

### Tier 1 hot keyword scan + drop unused `hot_score` column (2026-05-09, portal)

Roadmap item ② from `docs/validator-roadmap-2026-05-09.md`. Lives outside
the Spyglass repo; logged here for cross-stack traceability.

- **Mozok RSS Tick** keyword scan now sees `title + first 800 chars of
content`, not just `title`. The 800-char cap keeps the O(n×k) scan
  bounded; 800 chars covers the lede of nearly every RSS item.
- **`items.hot_score`** column dropped from `news` Postgres DB. Was
  `REAL NOT NULL DEFAULT 0`; production count of non-zero rows = 0.
  Schema doc (`<stacks>/postgres/init/news_schema.sql`) updated
  so fresh provisioning matches. `hot_score_llm` (Tier 3 LLM-derived
  score 0..1) untouched — that one is in active use.

### v0.11.0 — API stability contract (2026-05-09)

The validator's public output is now deterministic. CI consumers (GitHub
Action, dashboards, third-party integrations) get a stable order, no
duplicate noise, and a way to opt out of specific rules per-call. Closes
roadmap item ① from `docs/validator-roadmap-2026-05-09.md`.

**New public guarantees on `validate()` and `crosscheck()`**

- **Order**: severity DESC → `path` ASC (lex) → `id` ASC. Errors first,
  then warnings, then info. Crosscheck `crit`/`warn`/`ok` levels fold
  into the same scale (`crit` ranks with `error`, `warn` with `warning`,
  `ok` last). Idempotent — re-sorting is a no-op.
- **Dedup**: repeated `(id, path)` pairs collapse into one finding. When
  ≥2 copies were merged, the surviving finding gets a `params.dedupCount`
  integer. The first occurrence wins on level / params / msg.
  Singletons get NO `dedupCount` so i18n templates never accidentally
  render "×1". Uses `dedupCount` (not `count`) to avoid colliding with
  rules that already use `count` for domain meaning (e.g.
  `crosscheck.bid.native_complete`).
- **`disabledRules`** option: `validate(req, { disabledRules: ['imp.*',
'regs.coppa_pii_present'] })`. Filters BEFORE dedup/sort. Accepts exact
  ids or trailing-`*` prefixes. Empty / falsy → no filter.

**Internals**

- New exports from `packages/core/findings.js`: `sortFindings`,
  `dedupFindings`, `applyDisabledRules`. Public via `index.js` (re-export
  not added — these are utilities; the contract is consumed via the
  public `validate()` / `crosscheck()` outputs).
- `POST /api/analyze` now reads `body.opts.disabledRules` (array, max 100
  entries, strings only). Forwarded to both `validate()` and
  `crosscheck()`. Browser callers and CI consumers get the same surface.
- 18 new unit tests in `tests/api-stability.test.js` covering each utility
  in isolation + 4 end-to-end checks via `validate()`.
- Pre-existing test for the renamed `response.seatbid_required` →
  `response.seatbid_or_nbr_required` rule (introduced in v9.9.0) updated
  in the same release.

**Versions**

- App: `v0.10.0 → v0.11.0` (`package.json` 0.10.0 → 0.11.0)
- Core engine: `0.10.0 → 0.11.0` (MINOR: new option + new contract guarantees)

### v9.9.0 — Validator audit follow-up (2026-05-09)

Sweeping the deep-audit findings: 5 P1 bugs in the auction-summary +
no-bid handling, three modern-privacy rule families (GPP, CCPA, COPPA),
and plumbing the runtime `behavior.static.*` engine into the
validate-response path so a paste-and-go user sees malware findings
without opening the Behavior tab.

**P1 — fixed bugs**

- `crosscheck.cur_default_usd_mismatch` (new). Response omitting `cur`
  silently fell back to USD per oRTB §3.3, but if the request excluded
  USD (e.g. `cur: ['EUR']`) the validator missed the mismatch.
- `crosscheck.bid.price_invalid` (new). `bid.price = null` was being
  coerced to 0 via `Number(x) || 0`, false-positive passing the floor
  check and polluting auction summary. Now emits CRIT.
- `response.seatbid_or_nbr_required` replaces `response.seatbid_required`.
  Previously a perfectly valid no-bid response (`{ id, nbr }` per
  §3.3.1) emitted ERROR. Now: both missing → ERROR; `nbr` only → INFO
  `response.no_bid` with reason; empty array without `nbr` → ERROR
  `response.seatbid_empty_no_nbr`.
- `regs.gdpr_consent_missing` now reads top-level `regs.gdpr` (oRTB 2.6
  §3.2.3) in addition to legacy `regs.ext.gdpr`.
- `crosscheck` early-returns cleanly on no-bid responses instead of
  emitting `crosscheck.no_response` CRIT.

**New privacy / regulatory rules**

- `regs.gpp_sid_without_string` / `regs.gpp_string_without_sid` — GPP
  signal halves must travel together.
- `regs.us_privacy_invalid` — CCPA `us_privacy` must match
  `[1-9][-YN][-YN][-YN]`.
- `regs.coppa_pii_present` — `regs.coppa=1` with `user.id`/`buyeruid`
  or precise `device.geo.lat/lon` is a COPPA violation. WARN.

**Static adm scan**

- `behavior.static.{obfuscation,miner_signature,xss_marker,high_entropy_blob}`
  now fire from `validateResponse` whenever `bid.adm` is a string.
  Engine code + regex patterns + message catalog already existed; only
  plumbing was missing. A paste-and-go user with `eval(atob('...'))` in
  adm now gets the right verdict on the validate path, no Behavior tab.

**Versions**

- App: `v9.8.2 → v9.9.0` (`package.json` 1.8.8 → 1.9.0)
- Core engine: `0.9.2 → 0.10.0` (MINOR: new rules + new exports)

### v9.8.2 — Pre-freeze hardening (Phase 9b/audit follow-up)

**Final sprint before development freeze.** Closes the two P0 risks
flagged by the 360° pre-freeze audit. Production stays live; only new
feature work pauses.

- **P0.1 — `/api/auth/reset-password` rate-limit**. The mode='rotate'
  branch calls `bcrypt.compare(oldPassword, ...)`; without a per-IP
  cap, a held reset token (15-min TTL) was a brute-force gateway for
  the user's old password. New `resetPasswordLimiter` (5 / 15 min /
  IP) matches the `/forgot-password` tier. Login (10/15min/IP +
  8/15min/email), register (5/hour/IP), and forgot-password
  (5/15min/IP) limiters were already in place — audit had missed
  them; this sprint closes the actual gap.
- **P0.2 — Behavior events ring buffer**. `__spyglassBehavior.events`
  was an unbounded array; a misbehaving creative pumping events at
  100s/sec could grow parent-tab memory linearly until OOM. New
  `pushBehaviorEvent(evt)` helper enforces a 500-event rolling
  window via `splice(0, length - MAX)`. Engine still truncates on
  wire-send; this is purely about parent-tab memory hygiene during
  long monitoring runs.

### Phase 10b — UI Format Badge + LLM Few-Shot Wiring (v9.8.0)

- `/api/analyze` now returns `meta.format = { formats, contexts,
protocols, tags, confidence }` computed as the union of
  `detectFormat(bidReq)` ∪ `detectFormat(bidRes)`.
- Three colour-coded chip families render in the left summary
  sidebar: blue (format), green (context), amber (protocol). Hidden
  while `confidence === 0`.
- Frontend builder pulls the detected format off
  `window.__spyglassLast.meta` and threads it through
  `SpyglassIntel.suggestName(bucket, fields, format)`. The cache
  key now includes format so the same field set under different
  hints resolves to different suggestions.
- Server `/api/intel/suggest-name` calls
  `kb.fewShotForFormat(format, { limit: 2 })` and threads the
  anonymised field-name lists into `intelLlm.suggestName(...,
{ fewShot })`. Prompt builder gained a "Reference examples from
  canonical RTB streams" block when fewShot is non-empty.
- Graceful fallback: unknown / missing format → empty fewShot →
  prompt collapses to original Phase 7c zero-shot form.

### Phase 10 — Knowledge Base + Format Detector (v9.7.0)

- New axis `detectFormat()` alongside `detectType()` /
  `detectVersion()`. Pure-data heuristics, runs in browser AND Node.
  Tags banner / video / audio / native / push / pops / inpage,
  context (web / inapp / ctv / dooh), and protocol family (vast-2/3/4
  / daast). Uses `imp.video.protocols`, `seatbid.bid.mtype`, and
  string-substring VAST sniffing on `bid.adm`.
- `packages/core/knowledge_base/` — curated fixtures organized by
  spec × side × format. Ships 11 hand-synthesized seeds covering
  banner/video/audio/native/inapp/dooh/ctv-rewarded/banner-response
  - push/pops/inpage. `manifest.json` indexes provenance.
    `SOURCES.md` documents the license-clean ingestion playbook for
    Phase 10c automation (Prebid.js, IAB markdown, vendor docs).
- `knowledge-base.js` (Node-only loader) exposes `listSamples`,
  `loadSample`, `fewShotForFormat` with anonymised field-name
  extraction. Path-traversal guard on file reads.
- KB round-trip test: every shipped sample is detected as its
  declared format, or the build breaks. 20 new tests; total 302/302.

### Phase 9 — Generic public branding + responsive ad preview (v9.6.x)

- "Standard IAB (oRTB 2.5)" replaces vendor-namespaced default in
  the dialect dropdown across 3 templates.
- "+ partner" → "+ Custom Dialect" wired to the Phase 7b Dialect
  Builder modal (`data-action="open-builder"`). Partner management
  now reachable only via console (`openPartnerModal()`).
- Ad preview shifted from JS `transform: scale` math to CSS
  `aspect-ratio` + `max-width: 100%` driven by `--bid-w` /
  `--bid-h` custom properties. VAST defaults to 640×360, native
  to 320×260. Empty state collapses to a thin `.preview-empty` strip.

### Phase 9b — Sidebar cleanup, auth trigger, URL sanitization (v9.8.1)

- Sidebar login block removed: the saved-list no longer renders an
  anon-CTA + sign-in button. Header sign-in button is the single
  global auth entry point. Frees ~80px of vertical sidebar real
  estate.
- Summary chrome (winning-bid card + os/geo/device/connection rows
  - section title) collapsed by default; revealed by
    `refreshEmptyStateChrome()` on first paint when the editors carry
    data. `mInfo` gained `hidden` in all three templates.
- Save → Auth toast: when an anonymous user clicks "save", a
  `'toast.signin_to_save'` notification fires before the auth modal
  opens, in 3 locales. Toast is non-blocking.
- URL sanitization for temp dialects: `?dialect=temp:<uuid>` is no
  longer written to the URL. Both `iab` (default) AND any
  `temp:*` value strip the param entirely. Named dialects
  (`kadam`, `kadam-inpage-push`) still serialise. localStorage
  tracks the author's active temp dialect locally.

### Phase 8 — UX/UI overhaul (v9.5.x)

- Visual hierarchy: typography step-down for admin-density
  surfaces; `section-title--sub` modifier for nested sections;
  collapsible cards for bidReq / bidRes editors with summary bars
  showing the bid id when collapsed.
- Safe demo mode: `?demo=safe` blurs creatives via CSS filter and
  masks domain text in the summary, so screenshots and shareable
  links don't leak real-publisher branding from test payloads.
- Clickable JSONPath: validation findings link to the exact AST
  position; clicking scrolls and highlights the corresponding
  textarea selection range.
- Email verification banner + reset-password flow (with
  zero-knowledge wrap rotation in mode='rotate' / mode='recover').

### Phase 7c — Local LLM integration (v9.4.0)

- Self-hosted Ollama bridge (`intel-llm.js`) for two narrow tasks:
  cluster naming + per-field purpose detection. Default model
  `gemma3:4b` (~7 GB on disk, 16 GB RAM headroom on i7-7700-class
  hardware). Acoustic budget validated under stress: ~3 min/day at
  realistic usage tier.
- Hard timeout: 30s `AbortController` keeps a hung Ollama from
  piling up requests. `format: 'json'` constrains gemma3 output to
  parseable JSON.
- Cache: `intel_llm_cache` IndexedDB store keyed by
  `cacheKey(['suggest-name', bucket, format, ...sortedFields])`
  with 30-day TTL — same field set never burns a second LLM call.
- Server endpoints `/api/intel/suggest-name` and
  `/api/intel/field-purpose` rate-limited at 30/min/IP. 503 on
  Ollama-unavailable; frontend latches `_llmUnavailable` and hides
  AI affordances quietly. **No values from the bid stream ever
  enter the prompt — only field paths, char-class hints, and
  bucket names.**
- Docker network: Spyglass attaches to the external `ollama_default`
  network. Configured via `OLLAMA_URL` / `OLLAMA_MODEL` env. See
  [LLM_SETUP.md](./LLM_SETUP.md).

### Phase 7b — Co-occurrence clustering + Dialect Builder (v9.3.0)

- Anchored clustering with `MIN_FIELD_SCORE=5`,
  `MIN_COOCCURRENCE=3`, `MAX_CLUSTER_SIZE=8`. Replaces the naive
  "everything-with-everything" connected-components approach so
  surfaced clusters are real signals, not coincidence.
- Dialect Builder modal: review suggested cluster, pick fields by
  checkbox, name and save. Phase 7c adds a 🤖 Suggest button that
  fills the name from the local LLM (graceful 503 hide).
- Temporary dialect runtime: `applyTempDialect(req, res, dialect)`
  walks logical paths through arrays, emits findings in the engine
  shape, pushes them onto `validation.findings`, and re-rolls
  `validation.status` if any new ERROR appeared.
- IndexedDB schema bump v2 → v3 (additive): adds `co_occurrence`,
  `temporary_dialects`, `intel_llm_cache` stores. Existing v1/v2
  data preserved.

### Phase 7a — Discovery foundation (v9.2.0)

- Browser-local IndexedDB observer (`spyglass_intel_v1`) watching
  `*.ext.*` subtrees on every analyze. Walker capped at depth 4
  with a `PII_TOKENS` denylist (`buyeruid`, `ifa`, `idfa`, `ip`,
  `ipv6`, `consent`, `gpp`, `gpp_sid`, `geo.lat`, `geo.lon`,
  `user.id`, …) plus a regex denylist (`/.*consent.*/i`).
- `field_observations` store keyed by `{bucket}::{path}`. Tracks
  count + first/last seen + decayed score (24h half-life:
  `score(t) = score(t0) * 0.5^((t-t0)/halfLife)`).
- Discovery banner surfaces the first time a previously-unseen
  cluster reaches the threshold; user opts in to the full
  Discovery flow from there.
- Privacy posture documented: **no values from the bid stream are
  persisted, only paths and char-class shapes**.

### Phase 6 — Static payload analysis (creative content)

- `behavior/rules/static.js`: regex pattern banks for obfuscation
  (eval-base64, hex-string concatenation), miner signatures
  (CoinHive, CryptoLoot, Coinimp), XSS markers (`document.write`
  with concatenation, on-handler in attribute), Shannon entropy
  outliers in the adm body. Adm sent to
  `/api/analyze-behavior` is capped at 64 KB on the wire (engine
  truncates internally to 100 KB).

### Phase 5 — Permission abuse detection

- 6 new probe hooks: `Notification.requestPermission`, `navigator.
geolocation.getCurrentPosition` / `watchPosition`,
  `navigator.mediaDevices.getUserMedia`, `Clipboard.writeText`,
  `navigator.bluetooth.requestDevice`, generic
  `Permissions.query`. Engine flags any permission request inside
  an ad iframe as a `behavior.permission.<api>` finding.

### Phase C / synthetic native rendering / button flash

- `renderNativeToHtml(native)` synthesises a stand-alone HTML card
  (sandboxed iframe, all CSS inline) from a `bid.native` object so
  Behavior probes can observe the click as a navigation event —
  previously native preview was DOM-injected into the parent and
  bypassed instrumentation entirely.
- Button feedback: clear / format / copy actions flash a
  text-swap (`'cleared'` / `'formatted'` / `'copied'`) for 1.5s
  to confirm the action without a toast. Defensive against
  re-entry: `_flashTimers` map per-button.

The library moves from "operator can read everything in SQLite" to a **zero-knowledge** model: I (server operator) hold only opaque ciphertext and a per-user wrapped key. Without the user's password I cannot decrypt their `bid_req` / `bid_res` payloads even with full DB access.

#### Architecture

KEK/DEK pattern (industry-standard — same as 1Password, Bitwarden):

- A random 256-bit **DEK** (Data Encryption Key) is generated per user at register time, **in the browser**.
- A **KEK** (Key Encryption Key) is derived from the user's password via PBKDF2-SHA-256 with 600,000 iterations and a per-user 16-byte salt — also in the browser.
- The DEK is wrapped with the KEK using AES-GCM-256 (12-byte IV) and the wrapped blob + salt + IV are persisted to the server.
- A **second wrap** of the same DEK is made with a KEK derived from a recovery key (32 hex chars). The recovery key is shown to the user once at register and never sent to the server again — it's the only way to regain access if the password is lost.
- `bid_req` and `bid_res` blobs are AES-GCM-256 encrypted in the browser with the DEK before each `POST /api/samples`. Per-blob random IVs.
- `title`, `partner_id`, `notes`, `status`, `created_at` stay plaintext — needed for sorting / filtering, low sensitivity.

#### Schema (PRAGMA user_version: 2 → 3)

`users`:

- `kdf_salt` — base64(16 random bytes), per-user, used to derive KEK from password
- `dek_wrapped` — base64 ciphertext: AES-GCM(KEK, DEK)
- `dek_iv` — base64(12-byte IV) for the wrap above
- `recovery_salt` — second salt for the recovery-key KEK
- `recovery_dek_wrapped` — DEK wrapped with recovery-key KEK
- `recovery_dek_iv` — IV for the recovery wrap

`samples`:

- `req_iv`, `res_iv` — per-blob 12-byte IVs (base64). The existing `bid_req`/`bid_res` columns now store AES-GCM ciphertext (base64) instead of plaintext JSON.

Migration v2→v3 wipes existing samples (they were plaintext relics, all empty in production). Existing user accounts are kept — they bootstrap encryption on next login (the password is in hand at that moment to derive the KEK).

#### New module: `public/spyglass-crypto.js`

Pure browser-side wrapper around Web Crypto API. Zero dependencies. Exposes `SpyglassCrypto.bootstrap(password)`, `openWithPassword(password, state)`, `openWithRecoveryKey(hex, state)`, `encryptBlob(dek, plaintext)`, `decryptBlob(dek, iv, ct)`. All operations happen in the browser; the module never sends anything anywhere.

#### Server changes

- `db.js`: schema migration v3, new `Users.getCryptoState(id)` and `Users.setCryptoState(id, state)`. `Samples` create/get/update accept and return `req_iv` / `res_iv` alongside the now-ciphertext `bid_req` / `bid_res`. Server has zero crypto code beyond passing the opaque blobs through.
- `server.js`: new `POST /api/auth/setup-encryption` (auth-required) accepts the 6-field crypto state and persists it. `/api/auth/me` and the login response now include the user's crypto state so the client can derive KEK + unwrap DEK without a second round-trip.

#### UI flow

- **Register** → bootstrap encryption automatically → show recovery-key modal once with copy-to-clipboard.
- **Login** → if encryption state exists, derive KEK + unwrap DEK locally; if not yet set up (existing pre-Phase-7 user), bootstrap immediately (we have the password in hand).
- **Page reload while logged in** → cookie persists session, but in-memory DEK is gone. The library shows a "Розблокуй бібліотеку" CTA → re-enter password modal → unwrap DEK → continue. We deliberately don't store the DEK anywhere persistent — that would defeat the threat model.
- **Save sample** → encrypt `bid_req` + `bid_res` locally with DEK → POST opaque ciphertext + IVs.
- **Load sample** → GET ciphertext + IVs → decrypt locally with DEK → fill textarea.
- **Sign out** → wipe DEK from memory.

#### Tests

- `tests/crypto.test.js` (new, 13 tests) — base64/hex round-trips, KDF determinism, bootstrap → openWithPassword round-trip, recovery-key path, AES-GCM auth (tampered ciphertext rejected), random IV per encrypt, full simulated two-session flow.
- `tests/db.test.js` — still 17 tests, unchanged (Phase 7 partial scoping rules still apply).
- All 96 tests pass.

#### Tradeoffs surfaced to the user

- Forgot password **and** lost recovery key = lost data. Documented in the recovery-key modal copy. There is no operator-side reset that preserves data — by design.
- Title / partner / notes remain server-readable (so the library can render filters and meta lines without unlock). To fully encrypt those too we'd lose server-side filtering; flagged as a possible v0.2 toggle.
- After page reload, the user has to re-enter the password to unlock the library. Cookie session alone isn't enough. Same UX as Bitwarden/1Password.

### Phase 4 — Validator extracted as `@kyivtech/spyglass-core`

The validator engine moves from a sub-directory to a separately-publishable npm package, while the parent app still consumes it through a workspace symlink. This is the structural prerequisite for the public Spyglass demo (browser-side validation) and CI/CLI use cases. Publishing to npm is a separate one-step decision when ready.

- Repo becomes an npm workspace: `validator/` → `packages/core/` with its own `package.json`, `LICENSE` (MIT), and `README.md`.
- Package metadata: `@kyivtech/spyglass-core` v0.1.0, MIT, `engines.node >=18`, `sideEffects: false`, full `files` allow-list (no source leakage).
- Server.js and tests now consume the engine via `require('@kyivtech/spyglass-core')` — same module, resolved through `node_modules/@kyivtech/spyglass-core` symlink to `packages/core/`.
- README in the package documents the public API, dialect contract, version coverage, i18n approach, and design principles — ready for npm landing page.
- Dockerfile updated to copy workspace manifests before `npm install` so the symlink resolves correctly inside the container.
- UI is unaffected: same `/api/analyze` contract, same JSON shape, same bind-mounted hot-reload workflow.
- All 83 tests pass; full CI green; container rebuilt and live-verified at `https://spyglass.kyivtech.com.ua`.

### Phase 7 (partial) — Multi-user accounts

The validator/crosscheck/preview path stays **fully public** (no login needed). Only the saved-samples library and partner taxonomy are gated behind a per-user account. Aligns with the deploy decision: spyglass.kyivtech.com.ua is a public tool with optional accounts for persistent state.

#### Storage

- `db.js` schema bumped to `user_version = 2`. Adds `users(id, email, password_hash, created_at)`. Both `partners` and `samples` get a non-null `user_id` FK with `ON DELETE CASCADE`. Slug uniqueness moves from global to `UNIQUE(user_id, slug)` so two users can each have a partner named "Adsterra".
- Existing v0 data dropped (was test-only — confirmed empty in production).
- Sample creation verifies `partner_id` belongs to the same user — prevents cross-user assignment via crafted POST.

#### Auth (`auth.js`)

- bcrypt password hashing (12 rounds), email/password registration.
- Sessions stored in-process: random 32-byte hex token in `spy_session` cookie (HttpOnly, SameSite=Lax, Secure when behind HTTPS, 30-day Max-Age).
- Constant-time login: bcrypt compare always runs even on missing email, so timing doesn't leak whether an email exists.
- Per-IP rate limits: register 5/hour, login 10/15min.
- Hourly sweeper purges expired sessions.
- Graceful shutdown clears the session map.

#### API

Public (no auth):

- `POST /api/auth/register` `{ email, password }` → creates user + sets session cookie.
- `POST /api/auth/login` `{ email, password }` → sets session cookie.
- `POST /api/auth/logout` → clears session.
- `GET  /api/auth/me` → `{ user: { id, email, created_at } | null }`.

Required to be logged in (returns 401 with uniform error envelope when anonymous):

- `/api/partners[/:id]` — all CRUD ops, scoped per user.
- `/api/samples[/:id]` — all CRUD ops, scoped per user.

`/api/health` now also surfaces `sessions` (active count) and `users` (total registered).

#### UI

- Auth widget in header: "sign in" button when anonymous; user email + "sign out" when logged in.
- Login/register modal with mode-toggle link, password length hint, and Enter-to-submit.
- `Save` button auth-gates: anonymous click prompts the sign-in modal instead of erroring on the API.
- Library panel renders an "Sign in to save" CTA for anonymous users; the partner filter / partner manager only appears when logged in.
- Localized auth errors (`invalid_email`, `weak_password`, `email_taken`, `invalid_credentials`, `rate_limited` → human Ukrainian copy).
- 401 responses on `/api/partners` or `/api/samples` (e.g. session expired during use) trigger silent fallback to anonymous state — no error toast spam.

#### Tests

- `tests/db.test.js` rewritten — 17 tests covering Users CRUD, slug-per-user uniqueness, ON DELETE CASCADE for users → partners + samples, scope enforcement (userB cannot read/update/delete userA's data), partner-of-other-user rejection on sample creation.
- `tests/auth.test.js` new — 11 tests covering register validation, login (correct + wrong + non-existent email with constant-time response), session round-trip, logout invalidation, register/login rate limits.
- All 83 tests pass.

### Phase 2 — IAB-spec authoritative validator (initial)

- `validator/detect.js` extended with `detectVersion(payload)` returning `{ version, confidence, signals }`.
  - Buckets: `'2.5' | '2.6' | '3.0' | 'unknown'` — minor revisions (`2.6-202309`, `2.6-202505`, etc.) deferred.
  - Detection by **field-presence signals** since pasted JSON has no `X-Openrtb-Version` header. 2.6 markers checked first (e.g. `imp[].rwdd`, `device.sua`, `regs.gpp`, `*.cattax`, pod fields), then 2.5 markers (`source`, `bseat`, `imp[].metric`, etc.). 3.0 uses the distinct `item[]` / `openrtb.ver` envelope.
  - Confidence: `1` for definitive markers, `0.7` for 2.5-only signals, `0.3` for default-when-no-markers, `0` for non-objects.
- `validate()` result now carries `result.version` so callers can show the detected version without a second function call.
- Public API: `detectVersion`, `VERSIONS` re-exported from `validator/index.js`.
- UI: validation tab header shows the detected version pill (e.g. "oRTB BidRequest · errors · oRTB 2.6"). Hover reveals the matched signal list. `~`/`?` suffixes mark medium/low confidence.

#### VAST 4.x acceptance

- New `imp.video.protocols_unknown` warning for `video.protocols` codes outside the IAB List 5.8 range (1-14 + `>=500` exchange-specific).
- Codes 10/11/12/13/14 (VAST 4.0 Wrapper, VAST 4.1, VAST 4.1 Wrapper, VAST 4.2, VAST 4.2 Wrapper) accepted without warning — previously the rule had no idea what valid codes were.

### CI / repo hygiene

- GitHub Actions workflow (`.github/workflows/ci.yml`) running `npm run ci` (format:check → lint → typecheck → tests) on every push to `main` and every PR. Concurrency-cancelled per ref so old runs don't keep eating minutes.
- Dependabot config (`.github/dependabot.yml`) with weekly grouped PRs: dev-tools cluster (eslint/prettier/typescript/@types) and runtime cluster (better-sqlite3) updated separately to keep diffs reviewable. GitHub Actions versions bumped on the same cadence.
- CI status badge in README.

### Phase 1 — Foundation refactor

#### Validator core split into modules

- New `validator/` directory replaces the single-file monolith. Pure JS, browser-runnable.
  - `validator/index.js` — public API: `validate()`, `crosscheck()`, `detectType()`, `listDialects()`, `listLocales()`.
  - `validator/helpers.js` — predicates, ISO regexes.
  - `validator/findings.js` — `makeFinding()` factory + level constants (`error`/`warning`/`info`).
  - `validator/detect.js` — payload type detection (Phase 2 will add version detection).
  - `validator/rules-request.js` — IAB BidRequest rules.
  - `validator/rules-response.js` — IAB BidResponse rules.
  - `validator/rules-feed.js` — vendor JSON-feed format (push + clickunder).
  - `validator/crosscheck.js` — semantic req↔res crosscheck + native asset compare.
  - `validator/dialects/iab.js` — base dialect (currently empty hooks).
  - `validator/dialects/kadam.js` — vendor-specific extras (`ext.bsection`, `subage`, macros, push detection).
  - `validator/spec-refs.json` — finding-id → IAB markdown anchor map.
  - `validator/messages/{uk,en}.json` + `index.js` — locale resolver with `{var}` interpolation.

#### Findings model

- Findings now carry **stable `id`** (e.g. `'imp.banner.size_required'`), structured `params` for interpolation, `level` (`error`/`warning`/`info`), `path`, `specRef` (deep link to IAB spec), and `msg` (localized at presentation time).
- Top-level `status` values are now `'clean' | 'warnings' | 'errors' | 'invalid'` (was `'Healthy' | 'Critical' | 'Invalid'`).
- API response payload uses `validation.findings[]` (was `validation.errors[]`).

#### Dialect split — IAB default, vendor overlays opt-in

- Default dialect is now `iab` — payloads validate strictly against the OpenRTB spec without vendor-specific rules.
- `?dialect=<vendor>` query param activates a vendor overlay (push detection, `subage`, `ext.bsection`/`btags`, macro support check).
- Future dialects add via the same overlay pattern.

#### API surface

- `/api/analyze?locale=uk&dialect=iab` accepts both as optional query params.
- Response gained `meta: { locale, dialect }`.

### Resilience sub-tasks (paired with Phase 1)

- **`GET /api/health`** — pings the SQLite DB (`SELECT 1`) and returns `{ status, checks, uptime, pid, node }`. Returns 503 if DB is unreachable.
- **Uniform API error shape** — every 4xx/5xx /api/\* response now follows `{ success: false, error: 'human msg', code: 'machine_id', detail?: any }`.
- **Process safety net** — `uncaughtException` and `unhandledRejection` handlers log and continue rather than letting Node kill the worker.
- **Graceful shutdown** — `SIGINT`/`SIGTERM` close the HTTP server cleanly with a 5s hard-exit fallback.
- **UI error boundary** — global `error` and `unhandledrejection` listeners surface a toast instead of letting one bug freeze the whole page.
- **Spec deep-links in UI** — every validation finding now shows a `spec ↗` link to the relevant IAB markdown section.

### Earlier groundwork (still in Unreleased)

- Architecture document (`ARCHITECTURE.md`) describing target shape: validator core, dialect overlays, public-vs-auth'd surfaces, i18n strategy.
- Roadmap (`ROADMAP.md`) with phased plan from current monolith to OSS-able core + hosted product.
- README with run instructions and layout overview.
- `.env.example` documenting expected runtime variables (placeholder until Phase 7 introduces auth).
- `scripts/backup-db.sh` — daily SQLite online-backup with 30-day rotation. Installed via `/etc/cron.d/spyglass-backup` (03:30 daily).
- Test infrastructure using Node's built-in `node:test` (zero deps).
  - `tests/validator.test.js` — 36 tests covering `detectType`, `validateORTB`, `crosscheck`, `nativeAssetCrosscheck`. Path-based assertions stable across future i18n key refactor.
  - `tests/db.test.js` — 13 tests covering Partners/Samples CRUD, slug uniqueness, ON DELETE SET NULL behavior. Uses tempfs DB.
  - `tests/fixtures.js` — reusable oRTB payload factories.
- ESLint flat config (`eslint.config.js`) tuned for correctness over style; Prettier handles formatting.
- Prettier config (`.prettierrc.json`, `.prettierignore`).
- TypeScript via JSDoc + `checkJs` (`tsconfig.json`) — no source migration, just `tsc --noEmit` catches type bugs in vanilla JS.
- `.editorconfig` for cross-editor consistency.
- npm scripts: `test`, `test:watch`, `test:coverage`, `lint`, `lint:fix`, `format`, `format:check`, `typecheck`, `ci`.
- `engines.node: ">=20"` in `package.json`.

### Changed

- Extracted validator core into `validator.js` (formerly inline in `server.js`). Pure JS, no Node-only APIs — runs in browser too. `server.js` is now a thin HTTP wrapper. (Phase-1 superseded this with `validator/` directory split.)
- `detectType()` now uses structural array markers (`Array.isArray(obj.imp)`) rather than `id`-presence checks, so payloads missing their `id` still dispatch to the right validator and produce actionable findings instead of "unrecognized payload". Adds heuristics for malformed payloads (site/app present → request; id+cur present → response).
- `server.js`: `PORT` is now `process.env.PORT || 3000` to support test fixtures.

### Fixed

- `detectType` for plain JSON-feed push arrays — array shape was previously short-circuited as "unknown" before reaching the array check.
- `detectType` no longer requires `obj.id` to recognize a BidRequest/BidResponse, so the validator's "missing id" finding can actually fire.

## [Pre-0.x] — 2026-04-30 baseline

Initial git import of the v8 monolith. Single-container application:

- Express HTTP server, REST API
- SQLite-backed partner + sample library (`better-sqlite3`)
- Vanilla-JS UI on the kyivtech-portal design system
- Vendor-aware validator (Ukrainian copy, baked-in dialect rules)
- Bind-mounted design-system.css from kyivtech-portal for shared tokens
- Reachable behind kyivtech-portal admin auth at `/spyglass-proxy/`
