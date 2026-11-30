'use strict';

/**
 * Parity guards for single-source localized HTML templates (templates/* -> public/*)
 * and all lazy browser module i18n dictionaries (public/modules/**\/i18n.js).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  LOCALES,
  TARGETS,
  loadPrettierOptions,
  renderTarget,
  validateTarget,
} = require('../scripts/gen-locale-html');

const ROOT = path.join(__dirname, '..');

function walkModuleI18nFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkModuleI18nFiles(abs, out);
    } else if (entry.name === 'i18n.js') {
      out.push(path.relative(ROOT, abs));
    }
  }
  return out.sort();
}

function extractInterpolationTokens(str) {
  const tokens = new Set();
  String(str).replace(/\{(\w+)\}/g, (_whole, name) => {
    tokens.add(name);
    return _whole;
  });
  return [...tokens].sort();
}

test('single-source locale HTML templates have 100% key parity across en/uk/ru', () => {
  assert.ok(TARGETS.length >= 2, 'expected index and inspector targets');
  for (const target of TARGETS) {
    const errors = validateTarget(target);
    assert.deepEqual(
      errors,
      [],
      `template validation errors for ${target.id}:\n${errors.join('\n')}`,
    );
  }
});

test('generated public locale HTML files match templates byte-for-byte', async () => {
  const prettierOpts = loadPrettierOptions();
  for (const target of TARGETS) {
    for (const locale of LOCALES) {
      const outRel = target.outputs[locale];
      const outAbs = path.join(ROOT, outRel);
      assert.ok(fs.existsSync(outAbs), `missing generated output ${outRel}`);
      const actual = fs.readFileSync(outAbs, 'utf8');
      const expected = await renderTarget(target, locale, { prettierOpts });
      assert.equal(
        actual,
        expected,
        `${outRel} drifted from ${target.template} (${locale}) — run: npm run gen:locale-html`,
      );
      assert.equal(
        /\{\{[a-zA-Z0-9_.-]+\}\}/.test(actual),
        false,
        `${outRel} contains an unexpanded template placeholder`,
      );
    }
  }
});

test('all lazy browser module i18n.js dictionaries have en/uk/ru key and placeholder parity', () => {
  const files = walkModuleI18nFiles(path.join(ROOT, 'public/modules'));
  assert.ok(files.length >= 15, `expected >= 15 module i18n files, found ${files.length}`);

  for (const relPath of files) {
    const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    /** @type {{ keys?: Record<string, Record<string, string>> } | null} */
    let registered = null;
    const win = {
      /** @param {{ keys?: Record<string, Record<string, string>> }} spec */
      registerI18nModule(spec) {
        registered = spec;
      },
    };
    new Function('window', src)(win);
    const mod = /** @type {{ keys?: Record<string, Record<string, string>> } | null} */ (
      registered
    );
    assert.ok(mod && mod.keys, `${relPath} did not call registerI18nModule({ keys })`);

    const dicts = mod.keys;
    const allKeys = Object.keys(dicts);
    assert.ok(allKeys.length > 0, `${relPath}: empty keys map`);

    for (const k of allKeys) {
      const entry = dicts[k];
      assert.ok(entry && typeof entry === 'object', `${relPath}: key "${k}" must be an object`);
      for (const locale of LOCALES) {
        assert.equal(
          Object.prototype.hasOwnProperty.call(entry, locale),
          true,
          `${relPath}: key "${k}" missing locale "${locale}"`,
        );
        assert.equal(
          typeof entry[locale],
          'string',
          `${relPath}: key "${k}" in "${locale}" must be a string`,
        );
      }
      const enTokens = extractInterpolationTokens(entry.en);
      for (const locale of LOCALES) {
        const locTokens = extractInterpolationTokens(entry[locale]);
        assert.deepEqual(
          locTokens,
          enTokens,
          `${relPath}: placeholder mismatch for "${k}" in "${locale}" (${locTokens.join(',')} vs en ${enTokens.join(',')})`,
        );
      }
    }
  }
});
