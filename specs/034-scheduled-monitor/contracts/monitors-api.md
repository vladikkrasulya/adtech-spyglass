# Contract: Monitor Suites & Drift Alert API

**Owner**: `modules/monitors/handler.js`, `lib/monitor-drift.js`, `db.js` (`Monitors`)

## Access & Security Boundary

- All `/api/monitors*` endpoints require an authenticated user session (`401 unauthorized` when anonymous).
- State-changing routes (`POST`, `PATCH`, `DELETE`) are wrapped by `httpLib.guardMutations` (`403 cross_site_request`, `415 unsupported_media_type`) and gated by `libraryWriteLimiter` (`429 rate_limited`) and `lib/library-quota.js` (`413 quota_exceeded`).
- `POST /api/monitors/:id/trigger` executes server-side replay and additionally checks `analyzeLimiter` (`429 rate_limited`).
- No endpoint accepts or persists raw or decrypted `BidRequest` / `BidResponse` bodies in SQLite.

## Endpoints

### 1. `GET /api/monitors`

Lists all monitor suites for the current user, ordered by `updated_at DESC`, plus recent alert counts.

**Response `200`**:

```json
{
  "success": true,
  "suites": [
    {
      "id": 1,
      "name": "IAB Baseline Watch",
      "scope": "catalog",
      "facet": "valid",
      "sample_keys": ["synthetic-clean-banner", "synthetic-vast-clean-inline"],
      "dialect": "iab",
      "schedule_sec": 3600,
      "baseline": { "...": "ReplaySnapshot or null" },
      "last_status": "clean",
      "last_alert": false,
      "last_run_at": 1764500000000,
      "next_run_at": 1764503600000,
      "created_at": 1764490000000,
      "updated_at": 1764500000000
    }
  ]
}
```

### 2. `POST /api/monitors`

Creates a new monitor suite for the current user.

**Request body**:

```json
{
  "name": "DSP Partner Regression Suite",
  "scope": "catalog",
  "facet": "all",
  "sample_keys": ["iab-banner-valid"],
  "dialect": "iab",
  "schedule_sec": 900,
  "baseline": null
}
```

**Validation**:

- `name`: non-empty string, trimmed, max 120 chars (`400 name_required`).
- `scope`: `'catalog'` or `'saved'` (`400 invalid_scope`).
- `schedule_sec`: one of `0, 300, 900, 3600, 21600, 86400` (`400 invalid_schedule`).
- `dialect`: known dialect (`iab`, `ext-rtb`, `inpage-push`).
- `sample_keys`: array of up to 100 strings or positive integers (`400 invalid_sample_keys`).
- `baseline`: optional valid Replay Snapshot object (validated and sanitized via `sanitizeSnapshot` so arbitrary payload fields are stripped).

### 3. `GET /api/monitors/:id`

Returns a single monitor suite and its bounded run history (up to 50 newest runs).

**Response `200`**:

```json
{
  "success": true,
  "suite": { "...": "suite object" },
  "runs": [
    {
      "id": 10,
      "suite_id": 1,
      "trigger_kind": "scheduled",
      "drift_status": "regressed",
      "alert_triggered": true,
      "total_samples": 4,
      "error_count": 2,
      "warning_count": 1,
      "crit_count": 0,
      "snapshot": { "...": "ReplaySnapshot" },
      "drift": { "...": "DriftReport" },
      "created_at": 1764500000000
    }
  ]
}
```

### 4. `PATCH /api/monitors/:id`

Updates suite name, scope, facet, sample_keys, dialect, schedule_sec, or baseline (including re-baselining from the latest run).

### 5. `DELETE /api/monitors/:id`

Deletes the monitor suite and cascades to its `monitor_runs`.

### 6. `POST /api/monitors/:id/runs`

Records a completed replay run (used after the browser runs `/api/v1/replay` on decrypted saved samples or curated samples). Computes drift against the suite's current `baseline` (or establishes the baseline if `pin_baseline: true` or suite has no baseline yet), stores the sanitized `monitor_runs` row, updates `last_status`, `last_alert`, `last_run_at`, and `next_run_at`, and prunes old runs above 50.

**Request body**:

```json
{
  "trigger_kind": "manual",
  "pin_baseline": false,
  "snapshot": { "...": "ReplaySnapshot from buildSnapshot()" }
}
```

### 7. `POST /api/monitors/:id/trigger`

Executes a server-side replay immediately for a suite that does not require browser decryption (`scope: 'catalog'`, or `scope: 'saved'` where all referenced user samples have `req_iv == null && res_iv == null`). If any referenced saved sample is encrypted (`req_iv` or `res_iv` present), returns `409 requires_browser_unlock` explaining that encrypted saved bodies can only be decrypted in an unlocked browser session.
