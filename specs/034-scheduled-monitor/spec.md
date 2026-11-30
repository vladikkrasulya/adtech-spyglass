# Feature Specification: Scheduled Replay Monitor & Drift Alerts

**Feature Branch**: `feat/034-scheduled-monitor`
**Created**: 2026-11-30
**Status**: Complete
**Input**: User request: "Monitor (scheduled replay + drift alerts) — найбільша користувацька фіча (починаємо за конституцією проєкту зі Spec Kit спеки specs/034-scheduled-monitor/spec.md, plan.md, tasks.md)."

## User Scenarios & Testing

### User Story 1 — Replay a sample set and establish a baseline (Priority: P1)

An operator can select a sample set (either the public curated catalog filtered by category/format or an authenticated user's unlocked saved samples filtered by partner/selection) and run a multi-sample replay through `/api/v1/replay`, viewing aggregate status histograms, top findings enriched from `/api/v1/finding-catalog`, and per-sample verdicts, and can pin that run as a baseline snapshot.

**Why this priority**: Without a working multi-sample replay workbench and baseline snapshot, neither scheduled monitoring nor drift detection can operate.
**Independent Test**: Load `/monitor` (or `/uk/monitor`, `/ru/monitor`), choose a curated or saved sample set, click Run Replay, verify summary counts, top findings, and per-sample rows match `/api/v1/replay`, and pin the baseline.

**Acceptance Scenarios**:

1. **Given** an anonymous or signed-in visitor on `/monitor`, **When** they choose a curated catalog filter (all, IAB fixtures, Clean baselines, Attack patterns) and run a replay, **Then** the UI fetches the matching fixtures, submits them to `POST /api/v1/replay`, and renders the aggregate summary, top findings with localized messages/severities from `GET /api/v1/finding-catalog`, and per-sample rows linking to `/inspector`.
2. **Given** a signed-in user with an unlocked encryption session (active DEK in `window.OrtbtoolsSession`), **When** they select "My saved samples" (all or filtered by partner) and run a replay, **Then** the browser decrypts the selected `bid_req` and `bid_res` ciphertexts locally in memory, sends the decrypted envelopes transiently to `POST /api/v1/replay`, and renders the results without persisting plaintext bodies on the server.
3. **Given** a signed-in user whose encryption session is locked (no active DEK), **When** they select "My saved samples" containing encrypted rows, **Then** the UI prompts them to unlock their session via the existing unlock modal before running or scheduling a saved-sample replay.
4. **Given** a completed replay run, **When** the operator clicks "Pin as baseline" (or creates a monitor suite), **Then** the per-sample statuses, severity counts, and finding ID sets are saved as the suite's baseline snapshot.

---

### User Story 2 — Detect and alert on validation drift across runs (Priority: P1)

When a monitor suite is re-run (manually or on a schedule) against its pinned baseline, the system computes deterministic drift between the baseline and current run—identifying status regressions, newly appeared finding IDs, resolved finding IDs, and error/warning count deltas—and records a drift alert when regressions occur.

**Why this priority**: Drift detection is the core analytical value that turns one-off replay into continuous monitoring.
**Independent Test**: Run a suite against a baseline, introduce a rule/dialect change or sample mutation (or compare two distinct runs in unit/integration tests), and verify the exact drift report (new findings, resolved findings, regressed samples, improved samples, and alert state).

**Acceptance Scenarios**:

1. **Given** a pinned baseline snapshot and a new replay result over the same suite, **When** the drift engine compares them, **Then** it deterministically reports overall drift status (`clean`, `drifted`, `regressed`, `improved`), sample-level status transitions (e.g., `clean -> errors`), newly introduced finding IDs, disappeared finding IDs, and net error/warning/crit deltas.
2. **Given** a replay run where at least one sample regresses in status, total error/crit count increases, or a new error/crit/warning finding ID appears, **When** the run completes, **Then** a drift alert is triggered, highlighted in the UI banner and alert log, and (for authenticated suites) persisted in account-scoped monitor history.
3. **Given** a replay run whose findings and statuses are identical to the baseline, **When** the run completes, **Then** the monitor reports zero drift (`clean`) and does not emit a drift alert.
4. **Given** a drifted run, **When** the operator clicks "Accept & re-baseline", **Then** the current run becomes the new baseline snapshot and active drift alerts for that suite are cleared.

---

### User Story 3 — Schedule recurring replay and manage account monitor suites (Priority: P2)

An operator can configure a recurring replay schedule (e.g., manual/off, every 5 minutes, 15 minutes, 1 hour, 6 hours, or 24 hours) for a monitor suite, persist monitor suites and run/alert history in their account (or browser `localStorage` when anonymous), and optionally run server-scheduled background checks for server-accessible suites (curated catalog suites or plaintext sample sets).

**Why this priority**: Persistent suites, scheduled execution, and historical run timelines complete the "Monitor (scheduled replay + drift alerts)" workflow.
**Independent Test**: Create a monitor suite via `/api/monitors` (authenticated) or local store (anonymous), arm a schedule, trigger scheduled and manual runs, reload the page, and verify suite persistence, run history retention, and lifecycle cleanup on unmount.

**Acceptance Scenarios**:

1. **Given** an authenticated user, **When** they save a monitor suite (name, source scope, partner/category filter, sample IDs, dialect, schedule interval, baseline snapshot), **Then** `POST /api/monitors` stores the metadata in SQLite under their account quota and returns the suite.
2. **Given** an active monitor suite with a schedule interval selected while `/monitor` is open, **When** the interval elapses, **Then** the monitor automatically executes the replay (decrypting saved samples in-browser if the DEK is unlocked, or running curated samples), records the run and any drift alert, and updates the next-run countdown; unmounting `/monitor` cleanly cancels all active timers and in-flight requests via `ctx.signal` and `ctx.addCleanup`.
3. **Given** an authenticated monitor suite targeting curated catalog fixtures (which do not require a browser DEK), **When** its scheduled `next_run_at` arrives on the server, **Then** the bounded server scheduler can evaluate the suite in-process and record the run and drift alert even while the user's browser tab is closed.
4. **Given** an account deletion (`POST /api/auth/delete-account`) or password-reset wipe (`POST /api/auth/reset-password` with `mode: 'wipe'`), **When** the transaction commits, **Then** all monitor suites and monitor run history belonging to that user are deleted atomically alongside their other library records.

---

### Edge Cases

- **Encrypted saved samples without an active browser DEK**: The server never holds the user's DEK (Principle III / ADR-002). Server-side background ticks MUST skip encrypted user-sample suites with an explicit `requires_browser_unlock` status rather than failing or attempting server-side decryption; browser-driven scheduled runs pause and show an unlock prompt when locked.
- **Deleted or modified saved samples in a suite**: If a sample referenced by a monitor suite is deleted, the drift comparison marks that sample slot as `missing_sample` in the drift summary rather than crashing; if a sample's content was edited, the run evaluates the current sample and surfaces any resulting finding differences as drift.
- **Sample count and rate-limit bounds**: A monitor suite caps its replayed sample batch at 100 samples per run (matching `POST /api/v1/replay`'s server-side cap) and respects the per-IP analyze/replay rate limiter (`429 rate_limited`) and per-user library write limiter (`429 rate_limited`) and storage quotas (`413 quota_exceeded`).
- **SPA lifecycle and race conditions**: Editing suite controls, switching active suite, signing out (`auth:changed`), or navigating away from `/monitor` aborts any in-flight replay or save operation and clears timers so stale results never paint into a later mount or another user's session.

## Requirements

### Functional Requirements

- **FR-001**: Provide a dedicated `/monitor` SPA section (registered in `lib/locale-routes.js`, `public/core/routes.js`, `public/shell-boot.js`, `public/modules/nav/index.js`, `public/modules/topbar/index.js`, and `lib/seo.js` as a `noindex,follow` workspace route) available across English (`/monitor`), Ukrainian (`/uk/monitor`), and Russian (`/ru/monitor`).
- **FR-002**: Implement a pure, deterministic drift comparison engine (`lib/monitor-drift.js` and browser-shared logic) that compares a baseline replay summary/results snapshot against a current replay run and outputs status regressions/improvements, added/removed finding IDs with frequency deltas, severity count deltas, and a boolean `alertTriggered` verdict.
- **FR-003**: Support creating, reading, updating, deleting, and recording runs for authenticated monitor suites via `/api/monitors` (`GET /api/monitors`, `POST /api/monitors`, `PATCH /api/monitors/:id`, `DELETE /api/monitors/:id`, `POST /api/monitors/:id/runs`, `POST /api/monitors/:id/trigger`), protected by session authentication, the cross-site mutation guard (`guardMutations`), per-user write rate limiting (`libraryWriteLimiter`), and per-account row/byte quotas (`lib/library-quota.js`).
- **FR-004**: Persist authenticated monitor suites (`monitor_suites`) and bounded per-suite run/alert history (`monitor_runs`, capped at the most recent 50 runs per suite) in SQLite via a transactional schema migration in `db.js`, storing only metadata, configuration, and derived validation/drift summaries—never raw or decrypted BidRequest/BidResponse bodies.
- **FR-005**: Ensure `Users.deleteAccount`, `Users.updatePasswordAndWipe`, and `Users.wipeUserData` in `db.js` cascade or explicitly delete all `monitor_suites` and `monitor_runs` rows for the user, and update the data-retention and privacy contracts (`specs/000-platform-baseline/contracts/data-retention.md`, `specs/000-platform-baseline/data-model.md`, `docs/PRIVACY.md`) in the same change.
- **FR-006**: Support browser-side replay of both public curated sample sets (`/api/v1/sample/list` + `/api/v1/sample`) and authenticated saved sample sets (`/api/samples` + `/api/samples/:id` decrypted locally in browser memory via `window.OrtbtoolsSession.decryptBlob`), submitting the batch transiently to `POST /api/v1/replay` and enriching finding IDs with localized descriptions and severities from `GET /api/v1/finding-catalog`.
- **FR-007**: Support configurable replay schedules (`off`, `5m`, `15m`, `1h`, `6h`, `24h`) with live countdown/status in the `/monitor` UI, automatic in-tab scheduled execution, manual "Run now" and "Re-baseline" actions, and an bounded in-process server scheduler for due curated-catalog suites (`POST /api/monitors/:id/trigger` and periodic background tick disabled during tests unless explicitly enabled).
- **FR-008**: Support anonymous local-only monitor evaluation and baseline comparison in `/monitor` using bounded `localStorage` state so anonymous visitors can replay curated sample sets, pin a baseline, simulate/observe drift alerts, and arm an in-tab schedule without signing in, while clearly indicating that account persistence requires sign-in.
- **FR-009**: Maintain full trilingual parity (`en`, `uk`, `ru`) with informal singular Ukrainian/Russian address (`ти`/`ты`), script hygiene, and zero lexical calques across all Monitor UI labels, status badges, drift summaries, and error messages, plus complete `AbortSignal` and `ctx.addCleanup` teardown.
- **FR-010**: Register all new `/api/monitors*` routes in `tests/fixtures/route-access.json` and update `specs/000-platform-baseline/` contracts (`spec.md`, `plan.md`, `data-model.md`, `contracts/http-api.md`, `contracts/data-retention.md`, `contracts/frontend-modules.md`, `contracts/content-seo.md`) and `specs/ROADMAP.md`.

### Key Entities

- **Monitor Suite (`monitor_suites`)**: An account-scoped (or browser-local for anonymous users) monitoring configuration owning a name, source scope (`catalog` or `saved`), facet filter (category slug or partner ID), explicit sample selection list, validation dialect, schedule interval in seconds (`0` for manual only, or `300`, `900`, `3600`, `21600`, `86400`), baseline snapshot JSON (derived counts, per-sample status map, finding ID counts), last run status/drift summary, and timestamps (`created_at`, `updated_at`, `last_run_at`, `next_run_at`).
- **Monitor Run (`monitor_runs`)**: A bounded historical record of one replay execution against a suite, storing run timestamp, trigger kind (`manual`, `scheduled`, `baseline`), sample counts (`total`, `accepted`, `skipped`), status histogram, severity totals (`errors`, `warnings`, `info`, `crits`), top finding IDs, computed drift report against the suite's baseline, and `alert_triggered` flag. Never stores payload bodies.
- **Drift Report**: Deterministic comparison between a baseline snapshot and a current replay run, containing `status` (`clean`, `regressed`, `improved`, `drifted`, `baseline_established`), `alertTriggered` (boolean), `deltas` (`errors`, `warnings`, `crits`, `cleanSamples`, `errorSamples`), `addedFindings` (`[{ id, count, delta }]`), `removedFindings` (`[{ id, baselineCount }]`), `changedFindings` (`[{ id, baselineCount, currentCount, delta }]`), and `sampleChanges` (`[{ key, label, fromStatus, toStatus, kind }]`).

## Success Criteria

### Measurable Outcomes

- **SC-001**: Operators can run a batch replay of curated or saved samples from `/monitor`, establish a baseline, and inspect drift alerts and per-sample findings in under 3 clicks, with 100% deterministic drift output verified by unit and integration tests.
- **SC-002**: Zero raw or decrypted BidRequest/BidResponse payload bodies are persisted in `monitor_suites`, `monitor_runs`, application logs, or analytics during any monitor creation, replay, or scheduled run.
- **SC-003**: All `/api/monitors*` endpoints enforce authentication, CSRF mutation guards, per-user rate limits, and library storage quotas, and account deletion / password-reset wipe remove 100% of a user's monitor rows.
- **SC-004**: `/monitor`, `/uk/monitor`, and `/ru/monitor` pass route resolution, SEO (`noindex,follow`), trilingual copy/script-hygiene checks, and SPA mount/unmount lifecycle cleanup checks with zero leaked timers or globals.
- **SC-005**: All repository quality gates (`npm run ci`, Spec Kit contract tests, route-access inventory, privacy-claims guard, and i18n audit tests) pass cleanly.

## Assumptions

- Saved sample bodies encrypted in the browser can only be decrypted in the browser when the user's DEK is unlocked in `window.OrtbtoolsSession`; therefore, replay of encrypted saved samples is executed from the browser client (which decrypts in memory and calls `/api/v1/replay` transiently, then records the derived run summary to `/api/monitors/:id/runs`), whereas curated catalog suites can be replayed both from the browser and by the server's in-process scheduler.
- Account-level drift alerts are surfaced in-app (on the `/monitor` dashboard, suite cards, and run timeline) without sending unsolicited background emails or external webhooks to third-party domains, preserving the existing outbound network and privacy boundary.
