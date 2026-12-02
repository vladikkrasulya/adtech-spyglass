'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('shell-boot deduplicates chrome CSS, tracks route loading, and retries empty #app-root', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/shell-boot.js'), 'utf8');
  assert.match(
    src,
    /existing && existing\.sheet/,
    'loadStylesheet should reuse already-loaded chrome CSS',
  );
  assert.match(src, /kt-route-progress/, 'activateSection should toggle top route progress bar');
  assert.match(src, /aria-busy/, 'activateSection should mark #app-root aria-busy while loading');
  assert.match(
    src,
    /isMounted = Boolean\(registry\.current\(\) && root && root\.childElementCount > 0\)/,
    'navigateTo must allow retrying when #app-root is empty or no section is mounted',
  );
});

test('registry parallelizes stylesheet + prepare and avoids media="not all" on initial empty mount', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/core/registry.js'), 'utf8');
  assert.match(src, /const deferMedia = active !== null;/);
  assert.match(src, /Promise\.all\(\[\s*mod\.css\s*\?\s*ensureStylesheet/s);
  assert.match(src, /if \(deferMedia\) link\.media = 'not all';/);
});

test('inspector prepare parallelizes CSS + template and prefetches ?sample=', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/modules/inspector/index.js'), 'utf8');
  assert.match(src, /Promise\.all\(\[\s*loadStylesheet/s);
  assert.match(src, /appRoot && appRoot\.childElementCount > 0/);
  assert.match(src, /prefetchedSample/);
});

test('dialects checks session before fetching /api/dialects so anonymous visits avoid 401', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/modules/dialects/index.js'), 'utf8');
  assert.match(src, /sess\.ensureBooted\(\)/);
  assert.match(
    src,
    /if \(!bootState \|\| !bootState\.user\) return \{ status: 'signed-out', dialects: \[\] \};/,
  );
});
