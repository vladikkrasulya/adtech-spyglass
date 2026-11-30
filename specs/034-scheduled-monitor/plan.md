# Implementation Plan: Scheduled Replay Monitor & Drift Alerts

**Branch**: `feat/034-scheduled-monitor` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/034-scheduled-monitor/spec.md`

## Summary

Deliver the **Monitor (scheduled replay + drift alerts)** user surface (`/monitor`, `/uk/monitor`, `/ru/monitor`) and backend infrastructure (`/api/monitors*`, `lib/monitor-drift.js`, SQLite schema v12 `monitor_suites` and `monitor_runs`, and an in-process scheduler for server-accessible suites). The feature builds directly on `POST /api/v1/replay`, the saved sample library (`/api/samples` + client-side `OrtbtoolsSession` AES-GCM decryption), the curated sample catalog (`/api/v1/sample/list` + `/api/v1/sample`), and the localized finding catalog (`/api/v1/finding-catalog`), while strictly preserving the zero-knowledge encryption and transient payload-processing boundaries.

## Technical Context

- **Language/Version**: Node.js `>=22.13.0` (CommonJS backend and Core, native ES modules in browser `public/modules/`).
- **Primary Dependencies**: Existing `better-sqlite3`, `@ortbtools/core`, `jsdom` (unit/DOM tests), `puppeteer-core` (optional browser verification). No new npm dependencies.
- **Storage**:
  - SQLite (`db.js`, schema v11 -> v12): adds `monitor_suites` and `monitor_runs` tables with `ON DELETE CASCADE` to `users(id)`, bounded to 50 retained runs per suite and integrated into `lib/library-quota.js` (`monitors` resource cap, default `ORTBTOOLS_LIBRARY_MAX_MONITORS = 100`, plus shared per-user byte budget).
  - Browser `localStorage` (`ortbtools_monitor_local_v1`): bounded local monitor suite and run history for anonymous visitors testing curated sample sets.
- **Testing**: `node:test` unit tests for `lib/monitor-drift.js`, SQLite model + quota + account-wipe/deletion tests, HTTP handler + CSRF + rate-limit tests, `route-access.test.js` inventory, `i18n-audit.test.js`, `privacy-claims.test.js`, `spec-kit-contract.test.js`, and jsdom lifecycle/UI tests for `public/modules/monitor/index.js`.
- **Target Platform**: Vanilla `node:http` composition root (`server.js`) and native browser SPA shell (`public/shell-boot.js`).
- **Project Type**: Full-stack web application module (`lib/`, `modules/monitors/`, `public/modules/monitor/`).
- **Performance Goals**: Pure drift comparison `< 5ms` for 100 samples; replay batches capped at 100 samples; server scheduler tick unref'd and disabled by default in test runs (`MONITOR_SCHEDULER_DISABLED=1`).
- **Constraints**: Never persist raw or decrypted `BidRequest` / `BidResponse` bodies in `monitor_suites` or `monitor_runs`; honor `ctx.signal` and `ctx.addCleanup` in `/monitor`; maintain 100% EN/UK/RU parity with informal singular UK/RU address (`ти`/`ты`).
- **Scale/Scope**: Up to 100 samples per replay run, up to 100 monitor suites per account, up to 50 historical runs retained per suite.

## Constitution Check

_GATE: Evaluated before Phase 0 research and re-checked after Phase 1 design._

1. **I. Spec Kit Is the Working Memory**: Active feature package `specs/034-scheduled-monitor/` contains `spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/monitors-api.md`, `checklists/requirements.md`, and `tasks.md`, and is linked from `specs/ROADMAP.md`.
2. **II. Truth Is Evidence-Backed**: All claims about encryption, server scheduling vs. browser-decrypted saved-sample replay, and verification outcomes are backed by code and executed `node:test` suites.
3. **III. Privacy and Security Boundaries Are Non-Negotiable**:
   - Saved sample bodies remain encrypted at rest in `samples`. Browser-initiated monitor runs decrypt saved samples in browser memory via `window.OrtbtoolsSession.decryptBlob` and send them transiently to `POST /api/v1/replay`.
   - `monitor_suites` and `monitor_runs` store only configuration, sample references/labels, derived counts, finding IDs, and drift summaries—never payload bodies.
   - `Users.deleteAccount`, `Users.updatePasswordAndWipe`, and `Users.wipeUserData` erase all monitor data.
   - `docs/PRIVACY.md` and `specs/000-platform-baseline/contracts/data-retention.md` are updated in the same change.
4. **IV. Public Contracts Stay Deterministic and Compatible**: Existing `POST /api/v1/replay` and Core validator APIs remain unchanged and deterministic. `lib/monitor-drift.js` is a pure deterministic function.
5. **V. Architecture Remains Explicit and Bounded**: Uses the existing `Router` module pattern (`modules/monitors/handler.js`), `db.js` migration v12, and lazy SPA section registry (`public/modules/monitor/index.js`). No new framework, bundler, or database.
6. **VI. Locales and User-Facing Meaning Move Together**: All `/monitor` UI copy, SEO metadata, nav/topbar labels, and privacy disclosures ship in English (`en`), Ukrainian (`uk`), and Russian (`ru`) with informal singular address (`ти`/`ты`).
7. **VII. Verification Is Proportional and Reproducible**: Narrow unit/handler/UI tests run first, followed by full `npm run ci`.
8. **VIII. Releases and Production Changes Are Traceable**: Developed in isolated worktree/branch `feat/034-scheduled-monitor` without disturbing concurrent work.

## Project Structure

### Documentation (this feature)

```text
specs/034-scheduled-monitor/
├── spec.md              # Feature specification (US1-US3, FR-001..FR-010, SC-001..SC-005)
├── plan.md              # This implementation plan
├── research.md          # Architectural decisions (zero-knowledge replay, drift algorithm, scheduler)
├── data-model.md        # SQLite v12 tables (monitor_suites, monitor_runs) & browser state
├── quickstart.md        # Reproducible verification commands
├── contracts/
│   └── monitors-api.md  # HTTP contract for /api/monitors* and drift report schema
├── checklists/
│   └── requirements.md  # Quality & boundary checklist
└── tasks.md             # Dependency-ordered executable task list
```

### Source Code (repository root)

```text
db.js                                   # Schema v11 -> v12 (monitor_suites, monitor_runs), Monitors model, wipe/delete integration
server.js                               # Wire createMonitorsModule + optional in-process monitor scheduler + LOCALE_REDIRECT_TABLE['/monitor']
lib/
├── monitor-drift.js                    # Pure deterministic snapshot builder + drift comparator + server catalog runner
├── library-quota.js                    # Add 'monitors' resource cap (ORTBTOOLS_LIBRARY_MAX_MONITORS) and byte accounting
├── locale-routes.js                    # Add 'monitor' to SPA_SECTIONS
└── seo.js                              # Add '/monitor' to SECTION_SEO and NOINDEX_SECTIONS
modules/
└── monitors/
    └── handler.js                      # /api/monitors CRUD, run recording, and server-side catalog trigger
public/
├── shell-boot.js                       # Register lazy 'monitor' section at '/monitor'
├── core/
│   └── routes.js                       # Add 'monitor' to client SPA_SECTIONS
└── modules/
    ├── nav/
    │   └── index.js                    # Add Monitor item (with radar/pulse SVG icon) under WORKBENCH
    ├── topbar/
    │   └── index.js                    # Add '/monitor' to SECTION_NAMES
    └── monitor/
        ├── index.js                    # /monitor SPA section module (replay workbench, baseline & drift alerts, scheduler, history)
        └── monitor.css                 # Responsive light/dark styles matching v2 design language
tests/
├── monitor-drift.test.js               # Unit tests for snapshot extraction & drift detection engine
├── monitors-api.test.js                # SQLite + HTTP tests for /api/monitors*, quotas, wipe/delete, and catalog trigger
├── site-monitor.test.js                # JSDOM integration tests for /monitor UI, locales, drift alerts, and unmount cleanup
└── fixtures/
    └── route-access.json               # Declare access + limits for all /api/monitors* routes
```

**Structure Decision**: Extends the existing vanilla Node.js backend (`db.js`, `lib/`, `modules/monitors/handler.js`, `server.js`) and native browser SPA (`public/modules/monitor/`, `public/shell-boot.js`, `public/core/routes.js`, `public/modules/nav/index.js`, `public/modules/topbar/index.js`) without introducing any new build step or external service.
