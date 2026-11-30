# Research & Decisions: Scheduled Replay Monitor & Drift Alerts

## 1. Zero-Knowledge Saved Samples vs. Scheduled Replay

- **Decision**: Split replay execution cleanly by sample source while unifying the drift engine and run-history storage:
  1. **Curated Catalog Suites (`scope: 'catalog'`)**: Payloads are public repository fixtures in `samples/`. They can be replayed both in the browser and directly on the server via `POST /api/monitors/:id/trigger` or the in-process background scheduler.
  2. **Saved Library Suites (`scope: 'saved'`)**: Under ADR-002 and Principle III, bodies saved via the official web UI are AES-GCM-256 ciphertexts whose DEK lives only in browser memory (`window.OrtbtoolsSession`). Therefore, saved-sample replay runs in the browser when the session is unlocked: the browser fetches the user's saved rows (`/api/samples/:id`), decrypts `bid_req` and `bid_res` in memory, posts the transient batch to `POST /api/v1/replay`, computes the drift report against the suite's baseline, and persists only the derived run summary + drift report via `POST /api/monitors/:id/runs`. If a server-side trigger is requested for a saved suite that contains encrypted samples (`req_iv` or `res_iv` present), the server refuses with `409 requires_browser_unlock` (or executes directly only if all selected saved samples are unencrypted legacy/API rows).
- **Rationale**: Preserves the zero-knowledge guarantee without weakening ADR-002 or storing plaintext DEKs on the server, while still supporting full account-synced monitor suites, baseline snapshots, drift alerts, in-tab scheduled timers, and server-side scheduled runs for non-encrypted/catalog suites.
- **Alternatives Considered**:
  - _Store the user's DEK on the server for background cron jobs_: Rejected because it violates Principle III and ADR-002.
  - _Browser-only `localStorage` monitor with no server database_: Rejected because authenticated users need their monitor suites, baselines, and drift alert history persisted in their account across devices and reloads.

## 2. Deterministic Drift Algorithm (`lib/monitor-drift.js`)

- **Decision**: Define a canonical **Replay Snapshot** and a pure `compareSnapshots(baseline, current)` function:
  - A **Replay Snapshot** extracts only derived metadata from a `replay()` output:
    - `capturedAt`: Unix timestamp (ms)
    - `dialect`: string (`iab`, `ext-rtb`, `inpage-push`)
    - `total`, `accepted`, `skipped`
    - `statusCounts`: `{ clean, warnings, errors, invalid, skipped }`
    - `totalFindings`: `{ errors, warnings, info, crits }`
    - `findingCounts`: map of `{ [findingId]: count }` across all replayed samples (not truncated to top-10, capped at 500 distinct finding IDs)
    - `samples`: array of `{ key, label, status, errorCount, warningCount, infoCount, critCount, findingIds: string[] }` where `key` is the stable sample identifier (e.g., `catalog:iab-banner-valid` or `saved:42` or `label`).
  - `compareSnapshots(baseline, current)` computes:
    - `status`:
      - `'baseline_established'` when `baseline` is null
      - `'clean'` when zero sample status changes, zero added/removed findings, and zero severity count deltas
      - `'regressed'` when any sample moved to a worse status rank (`clean < warnings < errors < invalid`), any new error/crit/warning finding ID appeared, or total `errors + crits` increased
      - `'improved'` when no regressions occurred and at least one sample moved to a better status rank or total `errors + crits` decreased
      - `'drifted'` when finding counts or info findings shifted without a status regression or net improvement
    - `alertTriggered`: `status === 'regressed'` (or configurable to include any finding drift)
    - `addedFindings`: sorted array of `{ id, count }` present in `current` but absent in `baseline`
    - `removedFindings`: sorted array of `{ id, baselineCount }` present in `baseline` but absent in `current`
    - `changedFindings`: sorted array of `{ id, baselineCount, currentCount, delta }` where both exist and `delta !== 0`
    - `sampleChanges`: array of `{ key, label, fromStatus, toStatus, kind: 'regressed' | 'improved' | 'added' | 'missing' }`
    - `deltas`: `{ errors, warnings, info, crits, cleanSamples, errorSamples }`
- **Rationale**: Pure data-to-data function with deterministic tie-breaking by `id`/`key`, shared between Node (`lib/monitor-drift.js`) and browser (`public/modules/monitor/index.js`).

## 3. Navigation & SEO Integration

- **Decision**:
  - Add `/monitor` to `SPA_SECTIONS` in `lib/locale-routes.js` and `public/core/routes.js`, `LOCALE_REDIRECT_TABLE` in `server.js`, `registerSections()` in `public/shell-boot.js`, `SECTIONS` in `public/modules/nav/index.js` (under `workbench`), and `SECTION_NAMES` in `public/modules/topbar/index.js`.
  - Add `/monitor` to `SECTION_SEO` and `NOINDEX_SECTIONS` in `lib/seo.js`.
- **Rationale**: Like `/insights` and `/live`, `/monitor` is an interactive operational workspace rather than an indexable static article. Adding it to `NOINDEX_SECTIONS` gives `/monitor`, `/uk/monitor`, and `/ru/monitor` proper localized titles, descriptions, and self-canonicals while keeping the public sitemap count (`39` indexable locs) unchanged and avoiding thin-workspace indexing.
