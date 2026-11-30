# Quickstart & Verification Guide: 034 Scheduled Monitor

## Focused Verification

Run the narrowest relevant tests first:

```bash
# 1. Pure drift engine & snapshot tests
node --test tests/monitor-drift.test.js

# 2. SQLite schema v12, quotas, account deletion/wipe, and /api/monitors HTTP tests
node --test tests/monitors-api.test.js

# 3. Frontend /monitor SPA section, trilingual copy, drift alert rendering, and lifecycle cleanup
node --test tests/site-monitor.test.js
```

## Cross-Cutting & Governance Gates

```bash
# 4. Route access inventory, locale routes, SEO, nav chrome, i18n audit, privacy claims, and Spec Kit contract
node --test \
  tests/route-access.test.js \
  tests/locale-routes.test.js \
  tests/seo.test.js \
  tests/shell-nav-chrome.test.js \
  tests/site-chrome.test.js \
  tests/storage-quotas.test.js \
  tests/i18n-audit.test.js \
  tests/privacy-claims.test.js \
  tests/spec-kit-contract.test.js

# 5. Full repository CI gate (Prettier, ESLint, TypeScript/JSDoc check, and full test suite)
npm run ci
```
