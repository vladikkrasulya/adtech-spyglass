# Data Model: Scheduled Replay Monitor & Drift Alerts

**Applies to**: SQLite schema version 12 (`db.js`) and browser `localStorage` (`ortbtools_monitor_local_v1`)

## 1. SQLite Entities (`db.js` Schema v11 -> v12)

### `monitor_suites`

Stores account-scoped monitor suite configurations and their pinned baseline snapshot.

| Column             | Type      | Constraints                                       | Description                                                                                                    |
| :----------------- | :-------- | :------------------------------------------------ | :------------------------------------------------------------------------------------------------------------- |
| `id`               | `INTEGER` | `PRIMARY KEY AUTOINCREMENT`                       | Unique suite identifier                                                                                        |
| `user_id`          | `INTEGER` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Owning user account                                                                                            |
| `name`             | `TEXT`    | `NOT NULL`                                        | Human-readable suite name (1–120 chars)                                                                        |
| `scope`            | `TEXT`    | `NOT NULL CHECK(scope IN ('catalog','saved'))`    | Sample source family                                                                                           |
| `facet`            | `TEXT`    | `NOT NULL DEFAULT 'all'`                          | Category slug (`all`, `iab`, `valid`, `attack`) or partner ID (`all`, `none`, or numeric ID string)            |
| `sample_keys_json` | `TEXT`    | `NOT NULL DEFAULT '[]'`                           | JSON array of selected sample keys (e.g., `["iab-banner-valid"]` or `[12, 15]`), max 100 items                 |
| `dialect`          | `TEXT`    | `NOT NULL DEFAULT 'iab'`                          | Validation dialect (`iab`, `ext-rtb`, `inpage-push`)                                                           |
| `schedule_sec`     | `INTEGER` | `NOT NULL DEFAULT 0`                              | Cadence in seconds (`0`, `300`, `900`, `3600`, `21600`, `86400`)                                               |
| `baseline_json`    | `TEXT`    | `NULL`                                            | Serialized Replay Snapshot JSON (derived counts, per-sample statuses, finding ID counts; never payload bodies) |
| `last_status`      | `TEXT`    | `NOT NULL DEFAULT 'never_run'`                    | Last drift status (`never_run`, `baseline_established`, `clean`, `drifted`, `regressed`, `improved`)           |
| `last_alert`       | `INTEGER` | `NOT NULL DEFAULT 0`                              | `1` if the latest run triggered a drift alert, `0` otherwise                                                   |
| `last_run_at`      | `INTEGER` | `NULL`                                            | Unix timestamp (ms) of latest run                                                                              |
| `next_run_at`      | `INTEGER` | `NULL`                                            | Unix timestamp (ms) of next scheduled run when `schedule_sec > 0`                                              |
| `created_at`       | `INTEGER` | `NOT NULL`                                        | Unix timestamp (ms)                                                                                            |
| `updated_at`       | `INTEGER` | `NOT NULL`                                        | Unix timestamp (ms)                                                                                            |

**Indexes**:

- `idx_monitor_suites_user ON monitor_suites(user_id, updated_at DESC)`
- `idx_monitor_suites_due ON monitor_suites(next_run_at) WHERE schedule_sec > 0`

### `monitor_runs`

Stores bounded execution history and drift reports for a monitor suite. Automatically pruned to keep at most the newest 50 runs per suite.

| Column            | Type      | Constraints                                                         | Description                                                                                 |
| :---------------- | :-------- | :------------------------------------------------------------------ | :------------------------------------------------------------------------------------------ |
| `id`              | `INTEGER` | `PRIMARY KEY AUTOINCREMENT`                                         | Unique run identifier                                                                       |
| `suite_id`        | `INTEGER` | `NOT NULL REFERENCES monitor_suites(id) ON DELETE CASCADE`          | Parent monitor suite                                                                        |
| `user_id`         | `INTEGER` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE`                   | Owning user account                                                                         |
| `trigger_kind`    | `TEXT`    | `NOT NULL CHECK(trigger_kind IN ('manual','scheduled','baseline'))` | How the run was initiated                                                                   |
| `drift_status`    | `TEXT`    | `NOT NULL`                                                          | Computed drift status (`baseline_established`, `clean`, `drifted`, `regressed`, `improved`) |
| `alert_triggered` | `INTEGER` | `NOT NULL DEFAULT 0`                                                | `1` when regression alert fired, `0` otherwise                                              |
| `total_samples`   | `INTEGER` | `NOT NULL DEFAULT 0`                                                | Total samples evaluated                                                                     |
| `error_count`     | `INTEGER` | `NOT NULL DEFAULT 0`                                                | Total error findings across samples                                                         |
| `warning_count`   | `INTEGER` | `NOT NULL DEFAULT 0`                                                | Total warning findings across samples                                                       |
| `crit_count`      | `INTEGER` | `NOT NULL DEFAULT 0`                                                | Total critical crosscheck findings                                                          |
| `snapshot_json`   | `TEXT`    | `NOT NULL`                                                          | Serialized Replay Snapshot JSON (derived counts and finding IDs only)                       |
| `drift_json`      | `TEXT`    | `NOT NULL`                                                          | Serialized Drift Report JSON                                                                |
| `created_at`      | `INTEGER` | `NOT NULL`                                                          | Unix timestamp (ms)                                                                         |

**Indexes**:

- `idx_monitor_runs_suite ON monitor_runs(suite_id, created_at DESC)`
- `idx_monitor_runs_user ON monitor_runs(user_id, created_at DESC)`

## 2. Quota and Deletion Rules

- **Library Quotas (`lib/library-quota.js`)**:
  - `ORTBTOOLS_LIBRARY_MAX_MONITORS` defaults to `100` suites per user.
  - `BYTES_SQL` includes `baseline_json` and `name` lengths from `monitor_suites` plus `snapshot_json` and `drift_json` lengths from `monitor_runs` under the shared `ORTBTOOLS_LIBRARY_MAX_BYTES` (100 MiB) ceiling.
- **Run Retention**:
  - Inserting a `monitor_runs` row prunes any rows beyond the 50 newest runs for that `suite_id` inside the same SQLite transaction.
- **Account Deletion & Password-Reset Wipe**:
  - `Users.deleteAccount` cascades via `ON DELETE CASCADE` on `monitor_suites` and `monitor_runs`.
  - `Users.updatePasswordAndWipe` and `Users.wipeUserData` explicitly delete all `monitor_runs` and `monitor_suites` rows for `user_id` and return `monitorsDeleted`.

## 3. Browser Local State (Anonymous Users)

- **Key**: `localStorage['ortbtools_monitor_local_v1']`
- **Contents**: Bounded JSON object holding up to 10 local catalog-scoped monitor suites and up to 20 recent run summaries per suite so anonymous users can use `/monitor`, pin a baseline, and test scheduled replay and drift alerts in their browser tab without an account.
