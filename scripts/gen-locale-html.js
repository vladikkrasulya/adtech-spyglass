'use strict';

/**
 * gen-locale-html.js — deterministically generate localized static HTML files
 * in public/ from single-source templates under templates/.
 *
 * Each target pairs one canonical HTML template with a three-locale JSON
 * dictionary ({ en, uk, ru }). Placeholders use `{{key}}` syntax. Output is
 * formatted with the repository's Prettier config so generated files always
 * satisfy both `npm run format:check` and `tests/locale-templates-parity.test.js`.
 *
 *   node scripts/gen-locale-html.js --write   # regenerate public/*.html
 *   node scripts/gen-locale-html.js --check   # exit 1 on any drift or i18n error
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const prettier = require('prettier');

const ROOT = path.join(__dirname, '..');
const LOCALES = ['en', 'uk', 'ru'];
const PLACEHOLDER_RE = /\{\{([a-zA-Z0-9_.-]+)\}\}/g;

const TARGETS = [
  {
    id: 'index',
    template: 'templates/index.html',
    dict: 'templates/index.i18n.json',
    outputs: {
      en: 'public/index.en.html',
      uk: 'public/index.uk.html',
      ru: 'public/index.ru.html',
    },
  },
  {
    id: 'inspector',
    template: 'templates/inspector.html',
    dict: 'templates/inspector.i18n.json',
    outputs: {
      en: 'public/modules/inspector/template.en.html',
      uk: 'public/modules/inspector/template.uk.html',
      ru: 'public/modules/inspector/template.ru.html',
    },
  },
  {
    id: 'account',
    template: 'templates/account.html',
    dict: 'templates/account.i18n.json',
    outputs: {
      en: 'public/account.en.html',
      uk: 'public/account.uk.html',
      ru: 'public/account.ru.html',
    },
  },
  {
    id: 'about',
    template: 'templates/about.html',
    dict: 'templates/about.i18n.json',
    outputs: {
      en: 'public/about.en.html',
      uk: 'public/about.uk.html',
      ru: 'public/about.ru.html',
    },
  },
];

function loadPrettierOptions() {
  const rcPath = path.join(ROOT, '.prettierrc.json');
  const rc = JSON.parse(fs.readFileSync(rcPath, 'utf8'));
  return { ...rc, parser: 'html' };
}

function sha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function extractPlaceholders(templateStr) {
  const keys = new Set();
  for (const m of templateStr.matchAll(PLACEHOLDER_RE)) {
    keys.add(m[1]);
  }
  return keys;
}

/**
 * Validate key parity, missing keys, and unused keys for one target.
 * Returns an array of error strings (empty when valid).
 */
function validateTarget(target, rootDir = ROOT) {
  const errors = [];
  const tplPath = path.join(rootDir, target.template);
  const dictPath = path.join(rootDir, target.dict);
  const tpl = fs.readFileSync(tplPath, 'utf8');
  const dict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));
  const usedKeys = extractPlaceholders(tpl);

  for (const locale of LOCALES) {
    const locDict = dict[locale];
    if (!locDict || typeof locDict !== 'object' || Array.isArray(locDict)) {
      errors.push(`${target.dict}: missing locale object "${locale}"`);
      continue;
    }
    for (const k of usedKeys) {
      if (!Object.prototype.hasOwnProperty.call(locDict, k)) {
        errors.push(
          `${target.dict}[${locale}]: missing key "${k}" referenced by ${target.template}`,
        );
      } else if (typeof locDict[k] !== 'string') {
        errors.push(`${target.dict}[${locale}].${k}: value must be a string`);
      }
    }
    for (const k of Object.keys(locDict)) {
      if (!usedKeys.has(k)) {
        errors.push(
          `${target.dict}[${locale}]: unused key "${k}" not referenced by ${target.template}`,
        );
      }
    }
  }

  return errors;
}

async function renderTarget(target, locale, opts = {}) {
  const rootDir = opts.rootDir || ROOT;
  const prettierOpts = opts.prettierOpts || loadPrettierOptions();
  const tpl = fs.readFileSync(path.join(rootDir, target.template), 'utf8');
  const dict = JSON.parse(fs.readFileSync(path.join(rootDir, target.dict), 'utf8'));
  const locDict = dict[locale];
  if (!locDict) {
    throw new Error(`Missing locale "${locale}" in ${target.dict}`);
  }
  const expanded = tpl.replace(PLACEHOLDER_RE, (_whole, key) => {
    if (!Object.prototype.hasOwnProperty.call(locDict, key)) {
      throw new Error(`Missing key "${key}" for locale "${locale}" in ${target.dict}`);
    }
    return locDict[key];
  });
  const leftover = expanded.match(PLACEHOLDER_RE);
  if (leftover) {
    throw new Error(
      `Unexpanded placeholder(s) in ${target.id} (${locale}): ${leftover.join(', ')}`,
    );
  }
  return prettier.format(expanded, prettierOpts);
}

async function main() {
  const write = process.argv.includes('--write');
  const check = process.argv.includes('--check');
  if (write === check) {
    console.error('Usage: node scripts/gen-locale-html.js --write|--check');
    process.exit(1);
  }

  const prettierOpts = loadPrettierOptions();
  let failures = 0;

  for (const target of TARGETS) {
    const errs = validateTarget(target);
    if (errs.length > 0) {
      for (const e of errs) console.error(`ERROR: ${e}`);
      failures += errs.length;
      continue;
    }

    for (const locale of LOCALES) {
      const outRel = target.outputs[locale];
      const outAbs = path.join(ROOT, outRel);
      const rendered = await renderTarget(target, locale, { prettierOpts });
      const existing = fs.existsSync(outAbs) ? fs.readFileSync(outAbs, 'utf8') : null;
      const same = existing !== null && sha256(existing) === sha256(rendered);

      if (check) {
        if (!same) {
          failures++;
          console.error(
            `DRIFT: ${outRel} != ${target.template} (${locale}) — run: npm run gen:locale-html`,
          );
        } else {
          console.log(`ok: ${outRel} (${sha256(rendered).slice(0, 12)})`);
        }
      } else if (!same) {
        fs.writeFileSync(outAbs, rendered, 'utf8');
        console.log(`wrote ${outRel} (${sha256(rendered).slice(0, 12)})`);
      } else {
        console.log(`unchanged ${outRel}`);
      }
    }
  }

  process.exit(failures ? 1 : 0);
}

module.exports = {
  LOCALES,
  TARGETS,
  extractPlaceholders,
  loadPrettierOptions,
  renderTarget,
  validateTarget,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
