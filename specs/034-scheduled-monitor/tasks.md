# Tasks: Scheduled Replay Monitor & Drift Alerts

**Input**: Design documents from `/specs/034-scheduled-monitor/` (`spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/monitors-api.md`, `checklists/requirements.md`)
**Prerequisites**: `spec.md`, `plan.md`

## Phase 1: Spec Kit & Contract Foundation

- [x] T001 Author feature specification, plan, research, data model, API contract, quickstart, and requirements checklist in `specs/034-scheduled-monitor/` (FR-001, FR-002, FR-003, FR-004, FR-005, FR-006, FR-007, FR-008, FR-009, FR-010).
- [x] T002 Link active feature `034-scheduled-monitor` in `specs/ROADMAP.md` and verify `tests/spec-kit-contract.test.js` passes before code changes begin (FR-010).

---

## Phase 2: Foundational — Drift Engine & SQLite Schema v12

- [x] T003 [P] [US2] Write unit tests for snapshot extraction, sanitization, and deterministic drift comparison (`clean`, `regressed`, `improved`, `drifted`, `baseline_established`, `alertTriggered`) in `tests/monitor-drift.test.js` (FR-002, SC-001, SC-002).
- [x] T004 [US2] Implement `buildSnapshot`, `sanitizeSnapshot`, `compareSnapshots`, and server catalog sample loader in `lib/monitor-drift.js` and pass `tests/monitor-drift.test.js` (FR-002, FR-007).
- [x] T005 [US3] Extend `lib/library-quota.js` with the `monitors` resource cap (`ORTBTOOLS_LIBRARY_MAX_MONITORS`, default `100`) and include `monitor_suites` / `monitor_runs` metadata lengths in `BYTES_SQL` (FR-003, FR-004).
- [x] T006 [US3] Add SQLite schema migration v11 -> v12 (`monitor_suites` and `monitor_runs` tables with `ON DELETE CASCADE`), `Monitors` model CRUD + 50-run pruning, and `Users.updatePasswordAndWipe` / `Users.wipeUserData` cleanup in `db.js` (FR-004, FR-005, SC-002, SC-003).

---

## Phase 3: User Story 3 & Backend API (`/api/monitors*`)

- [x] T007 [P] [US3] Write integration and HTTP boundary tests for `/api/monitors` CRUD, run recording, server-side catalog trigger, encrypted saved-sample `409 requires_browser_unlock` refusal, rate limits, quotas, and account wipe/deletion in `tests/monitors-api.test.js` (FR-003, FR-004, FR-005, FR-007, SC-002, SC-003).
- [x] T008 [US3] Implement `modules/monitors/handler.js` (`GET /api/monitors`, `POST /api/monitors`, `GET /api/monitors/:id`, `PATCH /api/monitors/:id`, `DELETE /api/monitors/:id`, `POST /api/monitors/:id/runs`, `POST /api/monitors/:id/trigger`) and optional in-process scheduler for due catalog suites (FR-003, FR-007).
- [x] T009 [US3] Register `createMonitorsModule` (with `guardLibrary`) and `/monitor` cookie-locale redirect in `server.js`, and declare all `/api/monitors*` routes in `tests/fixtures/route-access.json` (FR-001, FR-003, FR-010).

---

## Phase 4: User Story 1 & User Story 2 — `/monitor` SPA Section & Trilingual UI

- [x] T010 [US1] Register `/monitor` in `lib/locale-routes.js` (`SPA_SECTIONS`), `public/core/routes.js` (`SPA_SECTIONS`), `lib/seo.js` (`SECTION_SEO` and `NOINDEX_SECTIONS`), `public/shell-boot.js` (`registerLazy`), `public/modules/nav/index.js` (`SECTIONS` under `workbench`), and `public/modules/topbar/index.js` (`SECTION_NAMES`) (FR-001, FR-009).
- [x] T011 [P] [US1] Write JSDOM and route/SEO tests for `/monitor`, `/uk/monitor`, and `/ru/monitor` covering curated and saved sample replay, baseline pinning, drift alert banners, schedule timers, anonymous local mode, trilingual copy, and `ctx.signal` / `ctx.addCleanup` teardown in `tests/site-monitor.test.js` (FR-001, FR-006, FR-007, FR-008, FR-009, SC-001, SC-004).
- [x] T012 [US1] Implement `public/modules/monitor/index.js` and `public/modules/monitor/monitor.css` with curated & browser-decrypted saved sample replay, finding-catalog enrichment, baseline pinning, deterministic drift diff cards, drift alert banner, schedule interval picker with live countdown, and run history timeline (FR-001, FR-002, FR-006, FR-007, FR-008, FR-009).

---

## Phase 5: Documentation, Baseline Contracts & Full CI Convergence

- [x] T013 [P] Update platform baseline contracts (`specs/000-platform-baseline/spec.md`, `plan.md`, `data-model.md`, `contracts/http-api.md`, `contracts/data-retention.md`, `contracts/frontend-modules.md`), `docs/PRIVACY.md`, `public/account.{en,uk,ru}.html` / `public/modules/password-reset/i18n.js` if needed, and `CHANGELOG.md` (FR-005, FR-010).
- [x] T014 Run focused tests, governance gates (`route-access`, `locale-routes`, `seo`, `shell-nav-chrome`, `site-chrome`, `storage-quotas`, `i18n-audit`, `privacy-claims`, `spec-kit-contract`), and full `npm run ci`, updating task checkboxes and verification evidence (SC-005).
