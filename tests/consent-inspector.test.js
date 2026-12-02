'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const { inspectPrivacyAndConsent } = require('../packages/core/consent-inspector');
const { checkTcString } = require('../packages/core/tcstring-sanity');

const CONSENT_UI_SRC = fs.readFileSync(
  path.join(__dirname, '..', 'public/modules/consent/index.js'),
  'utf8',
);

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// Official IAB TCF v2.0 example fixture (also pinned in tests/tcstring-sanity.test.js).
const IAB_TCF_V20_BASE = 'COwxsONOwxsONKpAAAENAdCAAMAAAAAAAAAAAAAAAAAA';

function writeInt(value, length) {
  let remaining = Math.max(0, Math.trunc(Number(value) || 0));
  let bits = '';
  for (let i = 0; i < length; i += 1) {
    bits = (remaining % 2 === 0 ? '0' : '1') + bits;
    remaining = Math.floor(remaining / 2);
  }
  return bits;
}

function packLetterPair(text) {
  const upper = String(text || 'EN').toUpperCase();
  return writeInt(upper.charCodeAt(0) - 65, 6) + writeInt(upper.charCodeAt(1) - 65, 6);
}

function packFlags(ids, width) {
  const set = new Set(ids || []);
  let bits = '';
  for (let id = 1; id <= width; id += 1) {
    bits += set.has(id) ? '1' : '0';
  }
  return bits;
}

function packVendorBitfield(ids) {
  const list = Array.isArray(ids) ? ids : [];
  if (list.length === 0) return writeInt(0, 16) + '0';
  let maxId = 0;
  for (const id of list) if (id > maxId) maxId = id;
  const set = new Set(list);
  let bits = writeInt(maxId, 16) + '0';
  for (let id = 1; id <= maxId; id += 1) {
    bits += set.has(id) ? '1' : '0';
  }
  return bits;
}

function bitsToB64Url(bits) {
  const padded = bits.padEnd(Math.ceil(bits.length / 6) * 6, '0');
  let out = '';
  for (let i = 0; i < padded.length; i += 6) {
    out += B64URL[parseInt(padded.slice(i, i + 6), 2)];
  }
  return out;
}

/**
 * Build a structurally clean TCF v2.x Core String for tests.
 */
function buildTcString(opts = {}) {
  const ds = Math.floor(Date.UTC(2024, 5, 1, 12, 0, 0) / 100);
  let bits = '';
  bits += writeInt(2, 6); // version
  bits += writeInt(ds, 36); // created
  bits += writeInt(ds, 36); // lastUpdated
  bits += writeInt(opts.cmpId ?? 42, 12);
  bits += writeInt(opts.cmpVersion ?? 3, 12);
  bits += writeInt(1, 6); // consentScreen
  bits += packLetterPair(opts.consentLanguage || 'EN');
  bits += writeInt(opts.vendorListVersion ?? 55, 12);
  bits += writeInt(opts.policyVersion ?? 4, 6); // 4 = TCF v2.2
  bits += opts.isServiceSpecific ? '1' : '0';
  bits += opts.useNonStandardTexts ? '1' : '0';
  bits += packFlags(opts.specialFeatures || [], 12);
  bits += packFlags(opts.purposesConsent || [], 24);
  bits += packFlags(opts.purposesLI || [], 24);
  bits += opts.purposeOneTreatment ? '1' : '0';
  bits += packLetterPair(opts.publisherCC || 'DE');
  bits += packVendorBitfield(opts.vendorConsentIds || []);
  bits += packVendorBitfield(opts.vendorLiIds || []);

  const restrictions = Array.isArray(opts.restrictions) ? opts.restrictions : [];
  bits += writeInt(restrictions.length, 12);
  for (const r of restrictions) {
    bits += writeInt(r.purposeId, 6);
    bits += writeInt(r.restrictionType, 2);
    bits += writeInt(r.vendors.length, 12);
    for (const vid of r.vendors) {
      bits += '0' + writeInt(vid, 16);
    }
  }
  return bitsToB64Url(bits);
}

// ── Empty / invalid inputs ───────────────────────────────────────────────────

test('non-object and empty requests report hasAnySignal: false and no conflicts', () => {
  for (const input of [null, undefined, 'str', 42, [], {}, { id: 'req-1', imp: [{ id: '1' }] }]) {
    const report = inspectPrivacyAndConsent(input);
    assert.equal(report.hasAnySignal, false);
    assert.deepEqual(report.regulations, {
      gdpr: null,
      gdprPath: null,
      coppa: null,
      lmt: null,
      dnt: null,
    });
    assert.equal(report.tcf, null);
    assert.equal(report.usPrivacy, null);
    assert.equal(report.gpp, null);
    assert.deepEqual(report.conflicts, []);
    assert.equal(report.exposure.ipKind, 'none');
    assert.equal(report.exposure.geoPrecision, 'none');
  }
});

// ── TCF v2.2 & v2.0 decoding ─────────────────────────────────────────────────

test('decodes valid TCF v2.2 string with Purpose 11, Special Features, 25+ vendors, and restrictions', () => {
  const vendorIds = Array.from({ length: 25 }, (_, i) => i + 10);
  const tc = buildTcString({
    policyVersion: 4,
    cmpId: 300,
    cmpVersion: 7,
    consentLanguage: 'UK',
    publisherCC: 'UA',
    isServiceSpecific: true,
    purposeOneTreatment: false,
    useNonStandardTexts: true,
    purposesConsent: [1, 2, 7, 11],
    purposesLI: [2, 8, 10],
    specialFeatures: [1, 2],
    vendorConsentIds: vendorIds,
    vendorLiIds: [10, 11],
    restrictions: [{ purposeId: 2, restrictionType: 0, vendors: [10] }],
  });

  // Sanity module agrees the test fixture itself is clean.
  assert.equal(checkTcString(tc).ok, true);

  const report = inspectPrivacyAndConsent({
    regs: { gdpr: 1 },
    user: { consent: tc },
  });

  assert.equal(report.hasAnySignal, true);
  assert.equal(report.regulations.gdpr, 1);
  assert.equal(report.regulations.gdprPath, 'regs.gdpr');
  assert.ok(report.tcf);
  assert.equal(report.tcf.valid, true);
  assert.equal(report.tcf.path, 'user.consent');
  assert.equal(report.tcf.rawLength, tc.length);
  assert.equal(report.tcf.version, 2);
  assert.equal(report.tcf.cmpId, 300);
  assert.equal(report.tcf.cmpVersion, 7);
  assert.equal(report.tcf.tcfPolicyVersion, 4);
  assert.equal(report.tcf.consentLanguage, 'UK');
  assert.equal(report.tcf.publisherCC, 'UA');
  assert.equal(report.tcf.isServiceSpecific, true);
  assert.equal(report.tcf.purposeOneTreatment, false);
  assert.equal(report.tcf.useNonStandardTexts, true);
  assert.equal(report.tcf.purposes.length, 11);
  assert.equal(report.tcf.purposes[0].consent, true);
  assert.equal(report.tcf.purposes[10].id, 11);
  assert.equal(report.tcf.purposes[10].name, 'Use limited data to select content');
  assert.equal(report.tcf.purposes[10].consent, true);
  assert.equal(report.tcf.purposes[9].legitimateInterest, true);
  assert.equal(report.tcf.specialFeatures.length, 2);
  assert.equal(report.tcf.specialFeatures[0].optedIn, true);
  assert.equal(report.tcf.specialFeatures[1].optedIn, true);
  assert.equal(report.tcf.vendorConsentCount, 25);
  assert.equal(report.tcf.vendorConsentSample.length, 20);
  assert.deepEqual(report.tcf.vendorConsentSample, vendorIds.slice(0, 20));
  assert.equal(report.tcf.vendorLiCount, 2);
  assert.equal(report.tcf.publisherRestrictionCount, 1);
  assert.deepEqual(report.conflicts, []);
});

test('decodes legacy IAB TCF v2.0 fixture from user.ext.consent', () => {
  const report = inspectPrivacyAndConsent({
    regs: { ext: { gdpr: 1 } },
    user: { ext: { consent: IAB_TCF_V20_BASE } },
  });
  assert.equal(report.regulations.gdpr, 1);
  assert.equal(report.regulations.gdprPath, 'regs.ext.gdpr');
  assert.ok(report.tcf);
  assert.equal(report.tcf.path, 'user.ext.consent');
  assert.equal(report.tcf.valid, true);
  assert.equal(report.tcf.cmpId, 681);
  assert.equal(report.tcf.tcfPolicyVersion, 2);
  assert.equal(report.tcf.purposes[0].consent, true);
  assert.equal(report.tcf.purposes[1].consent, true);
  assert.equal(report.tcf.purposes[2].consent, false);
  assert.deepEqual(report.conflicts, []);
});

test('handles corrupted and truncated TCF strings gracefully with valid: false', () => {
  const truncated = inspectPrivacyAndConsent({
    regs: { gdpr: 1 },
    user: { consent: 'COw' },
  });
  assert.ok(truncated.tcf);
  assert.equal(truncated.tcf.valid, false);
  assert.ok(truncated.tcf.sanityFindings.length > 0);
  assert.deepEqual(truncated.tcf.purposes, []);

  // Corrupt language characters (positions 18-19 -> ZZ, which fails ISO 639-1)
  const badLang = IAB_TCF_V20_BASE.slice(0, 18) + 'ZZ' + IAB_TCF_V20_BASE.slice(20);
  const corrupted = inspectPrivacyAndConsent({
    regs: { gdpr: 1 },
    user: { consent: badLang },
  });
  assert.ok(corrupted.tcf);
  assert.equal(corrupted.tcf.valid, false);
  assert.ok(
    corrupted.tcf.sanityFindings.some((f) => f.code === 'core.consent_language_not_iso639'),
  );
});

// ── US Privacy & GPP ─────────────────────────────────────────────────────────

test('decodes valid 1YNN and 1YYY US Privacy strings and invalid strings', () => {
  const r1 = inspectPrivacyAndConsent({ regs: { us_privacy: '1YNN' } });
  assert.ok(r1.usPrivacy);
  assert.equal(r1.usPrivacy.valid, true);
  assert.equal(r1.usPrivacy.version, 1);
  assert.equal(r1.usPrivacy.path, 'regs.us_privacy');
  assert.equal(r1.usPrivacy.explicitNotice, 'Y');
  assert.equal(r1.usPrivacy.optOutSale, 'N');
  assert.equal(r1.usPrivacy.lspaCovered, 'N');

  const r2 = inspectPrivacyAndConsent({ regs: { ext: { us_privacy: '1YYY' } } });
  assert.ok(r2.usPrivacy);
  assert.equal(r2.usPrivacy.valid, true);
  assert.equal(r2.usPrivacy.path, 'regs.ext.us_privacy');
  assert.equal(r2.usPrivacy.optOutSale, 'Y');
  assert.equal(r2.usPrivacy.lspaCovered, 'Y');

  const rBad = inspectPrivacyAndConsent({ regs: { us_privacy: '2XYZ' } });
  assert.ok(rBad.usPrivacy);
  assert.equal(rBad.usPrivacy.valid, false);
  assert.equal(rBad.usPrivacy.optOutSale, null);
});

test('decodes GPP string segments and maps all known IAB GPP section IDs', () => {
  const allKnownSids = [2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
  const report = inspectPrivacyAndConsent({
    regs: {
      gpp: 'DBABMA~CPXxRfAPXxRfAAfKABENB-CgAAAAAAAAAAYgAAAAAAAA~1YNN',
      gpp_sid: allKnownSids,
    },
  });
  assert.ok(report.gpp);
  assert.equal(report.gpp.segmentCount, 3);
  assert.deepEqual(report.gpp.gppSid, allKnownSids);
  assert.equal(report.gpp.sections.length, allKnownSids.length);
  assert.deepEqual(report.gpp.sections[0], { id: 2, name: 'EU TCF v2' });
  assert.deepEqual(report.gpp.sections[4], { id: 8, name: 'California (USCA)' });
  assert.deepEqual(report.gpp.sections[18], { id: 22, name: 'Tennessee (USTN)' });
  assert.deepEqual(report.conflicts, []);
});

// ── Exposure classification ──────────────────────────────────────────────────

test('classifies IPv4 (full vs masked), IPv6, geo precision, and eids', () => {
  const fullIpPrecise = inspectPrivacyAndConsent({
    device: { ip: '203.0.113.42', geo: { lat: 50.4501, lon: 30.5234 } },
    user: { eids: [{ source: 'liveramp.com' }, { source: 'uidapi.com' }] },
  });
  assert.equal(fullIpPrecise.exposure.ipKind, 'full-ipv4');
  assert.equal(fullIpPrecise.exposure.geoPrecision, 'precise-gps');
  assert.equal(fullIpPrecise.exposure.eidsCount, 2);

  const maskedCoarse = inspectPrivacyAndConsent({
    device: { ip: '203.0.113.0', geo: { lat: 50.45, lon: 30.52 } },
  });
  assert.equal(maskedCoarse.exposure.ipKind, 'masked-ipv4');
  assert.equal(maskedCoarse.exposure.geoPrecision, 'coarse');

  const ipv6CoarseCountry = inspectPrivacyAndConsent({
    device: { ipv6: '2001:db8::1', geo: { country: 'DEU' } },
  });
  assert.equal(ipv6CoarseCountry.exposure.ipKind, 'ipv6');
  assert.equal(ipv6CoarseCountry.exposure.geoPrecision, 'coarse');
});

// ── All 8 Conflict Rules ─────────────────────────────────────────────────────

test('conflict 1: gdpr_missing_consent fires when gdpr=1 without TCF or GPP section 2, and clears with GPP sid=2', () => {
  const missing = inspectPrivacyAndConsent({ regs: { gdpr: 1 } });
  const c = missing.conflicts.find((x) => x.id === 'gdpr_missing_consent');
  assert.ok(c);
  assert.equal(c.severity, 'error');

  const withGppEu = inspectPrivacyAndConsent({
    regs: { gdpr: 1, gpp: 'DBABLA~CPXxRfA', gpp_sid: [2] },
  });
  assert.equal(
    withGppEu.conflicts.some((x) => x.id === 'gdpr_missing_consent'),
    false,
  );
});

test('conflict 2: consent_without_gdpr fires when TCF is present and gdpr=0', () => {
  const r = inspectPrivacyAndConsent({
    regs: { gdpr: 0 },
    user: { consent: IAB_TCF_V20_BASE },
  });
  const c = r.conflicts.find((x) => x.id === 'consent_without_gdpr');
  assert.ok(c);
  assert.equal(c.severity, 'warning');
});

test('conflict 3: coppa_id_leak fires on ifa, user.id, buyeruid, eids, or precise GPS', () => {
  const r = inspectPrivacyAndConsent({
    regs: { coppa: 1 },
    device: { ifa: 'EA7583CD-A667-48BC-B806-42ECB2B48606', geo: { lat: 37.7749, lon: -122.4194 } },
    user: { id: 'u-1', buyeruid: 'b-1', eids: [{ source: 'test' }] },
  });
  const c = r.conflicts.find((x) => x.id === 'coppa_id_leak');
  assert.ok(c);
  assert.equal(c.severity, 'error');
  assert.ok(c.paths.includes('device.ifa'));
  assert.ok(c.paths.includes('user.id'));
  assert.ok(c.paths.includes('user.buyeruid'));
  assert.ok(c.paths.includes('user.eids'));
  assert.ok(c.paths.includes('device.geo.lat'));
});

test('conflict 4: lmt_ifa_leak fires on real IFA with lmt=1, exempts all-zero IFA', () => {
  const leak = inspectPrivacyAndConsent({
    device: { lmt: 1, ifa: 'EA7583CD-A667-48BC-B806-42ECB2B48606' },
  });
  const c = leak.conflicts.find((x) => x.id === 'lmt_ifa_leak');
  assert.ok(c);
  assert.equal(c.severity, 'warning');

  const zeroIfa = inspectPrivacyAndConsent({
    device: { lmt: 1, ifa: '00000000-0000-0000-0000-000000000000' },
  });
  assert.equal(zeroIfa.exposure.ifaAllZeros, true);
  assert.equal(
    zeroIfa.conflicts.some((x) => x.id === 'lmt_ifa_leak'),
    false,
  );
});

test('conflict 5: usp_optout_id_sale fires when us_privacy optOutSale is Y and identifiers exist', () => {
  const r = inspectPrivacyAndConsent({
    regs: { us_privacy: '1YYY' },
    user: { buyeruid: 'buyer-123' },
  });
  const c = r.conflicts.find((x) => x.id === 'usp_optout_id_sale');
  assert.ok(c);
  assert.equal(c.severity, 'warning');
});

test('conflict 6: tcf_p1_no_consent_id_leak fires when gdpr=1, valid TCF lacks P1 consent, and IFA/buyeruid present', () => {
  const noP1Tc = buildTcString({
    policyVersion: 4,
    purposesConsent: [2, 7], // no Purpose 1
    specialFeatures: [1],
  });
  const r = inspectPrivacyAndConsent({
    regs: { gdpr: 1 },
    user: { consent: noP1Tc, buyeruid: 'b-99' },
  });
  const c = r.conflicts.find((x) => x.id === 'tcf_p1_no_consent_id_leak');
  assert.ok(c);
  assert.equal(c.severity, 'error');
});

test('conflict 7: tcf_sf1_no_optin_precise_geo fires when gdpr=1, valid TCF lacks SF1, and precise GPS sent', () => {
  const noSf1Tc = buildTcString({
    policyVersion: 4,
    purposesConsent: [1, 2],
    specialFeatures: [], // no Special Feature 1
  });
  const r = inspectPrivacyAndConsent({
    regs: { gdpr: 1 },
    user: { consent: noSf1Tc },
    device: { geo: { lat: 50.4501, lon: 30.5234 } },
  });
  const c = r.conflicts.find((x) => x.id === 'tcf_sf1_no_optin_precise_geo');
  assert.ok(c);
  assert.equal(c.severity, 'error');
});

test('conflict 8: gpp_missing_sid fires in both mismatch directions', () => {
  const strOnly = inspectPrivacyAndConsent({
    regs: { gpp: 'DBABMA~CPXxRfA' },
  });
  assert.equal(strOnly.conflicts.find((x) => x.id === 'gpp_missing_sid')?.severity, 'warning');

  const sidOnly = inspectPrivacyAndConsent({
    regs: { gpp_sid: [7, 8] },
  });
  assert.equal(sidOnly.conflicts.find((x) => x.id === 'gpp_missing_sid')?.severity, 'warning');
});

// ── OpenRTB 3.0 & Localization ───────────────────────────────────────────────

test('supports OpenRTB 3.0 openrtb.request.context envelope and en/uk/ru localization', () => {
  const tcNoP1NoSf1 = buildTcString({
    policyVersion: 4,
    purposesConsent: [2, 11],
    specialFeatures: [],
  });
  const req30 = {
    openrtb: {
      ver: '3.0',
      request: {
        id: 'req-30',
        item: [{ id: '1', spec: {} }],
        context: {
          regs: { gdpr: 1, gpp: 'DBABMA~CPXxRfA', gpp_sid: [8] },
          user: { consent: tcNoP1NoSf1, buyeruid: 'uid-30' },
          device: {
            dnt: 1,
            lmt: 0,
            ifa: 'EA7583CD-A667-48BC-B806-42ECB2B48606',
            geo: { lat: 48.8566, lon: 2.3522 },
          },
        },
      },
    },
  };

  const en = inspectPrivacyAndConsent(req30, 'en');
  const uk = inspectPrivacyAndConsent(req30, 'uk');
  const ru = inspectPrivacyAndConsent(req30, 'ru');

  assert.equal(en.regulations.gdprPath, 'openrtb.request.context.regs.gdpr');
  assert.equal(en.regulations.dnt, 1);
  assert.equal(en.tcf.path, 'openrtb.request.context.user.consent');
  assert.equal(en.gpp.sections[0].name, 'California (USCA)');
  assert.equal(uk.gpp.sections[0].name, 'Каліфорнія (USCA)');
  assert.equal(ru.gpp.sections[0].name, 'Калифорния (USCA)');

  assert.equal(en.tcf.purposes[10].name, 'Use limited data to select content');
  assert.equal(uk.tcf.purposes[10].name, 'Використання обмежених даних для вибору контенту');
  assert.equal(ru.tcf.purposes[10].name, 'Использование ограниченных данных для подбора контента');

  assert.ok(en.conflicts.some((c) => c.id === 'tcf_p1_no_consent_id_leak'));
  assert.ok(en.conflicts.some((c) => c.id === 'tcf_sf1_no_optin_precise_geo'));
  assert.notEqual(uk.conflicts[0].title, en.conflicts[0].title);
  assert.notEqual(ru.conflicts[0].title, en.conflicts[0].title);
});

// ── Browser IIFE rendering (jsdom) ───────────────────────────────────────────

test('window.OrtbtoolsConsent.render renders summary pills, conflicts, TCF v2.2 purposes, GPP, US Privacy, and exposure in jsdom', () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="mount"></div></body></html>', {
    runScripts: 'outside-only',
    url: 'https://ortbtools.test/inspector',
  });
  const { window } = dom;
  window.eval(CONSENT_UI_SRC);
  assert.equal(typeof window.OrtbtoolsConsent.render, 'function');

  const mount = window.document.getElementById('mount');

  // 1. Empty state
  const emptyReport = inspectPrivacyAndConsent({});
  window.OrtbtoolsConsent.render(mount, emptyReport, 'en');
  assert.match(mount.textContent, /No privacy regulations/);

  // 2. Full report with conflicts, TCF v2.2, GPP, US Privacy
  const tc = buildTcString({
    policyVersion: 4,
    cmpId: 123,
    purposesConsent: [1, 11],
    purposesLI: [2],
    specialFeatures: [],
    vendorConsentIds: [1, 2, 3],
  });
  const fullReport = inspectPrivacyAndConsent(
    {
      regs: {
        gdpr: 1,
        coppa: 0,
        us_privacy: '1YNN',
        gpp: 'DBABMA~CPXxRfA',
        gpp_sid: [2, 8],
      },
      user: { consent: tc, id: 'user-1' },
      device: {
        lmt: 0,
        ip: '203.0.113.0',
        geo: { lat: 50.4501, lon: 30.5234 },
      },
    },
    'uk',
  );

  window.OrtbtoolsConsent.render(mount, fullReport, 'uk');
  assert.ok(mount.querySelector('.consent-pill-strip'));
  assert.ok(mount.querySelector('.consent-conflicts-card'));
  assert.ok(mount.querySelector('.consent-tcf-card'));
  assert.ok(mount.querySelector('.consent-gpp-card'));
  assert.ok(mount.querySelector('.consent-usp-card'));
  assert.ok(mount.querySelector('.consent-exposure-card'));
  assert.equal(mount.querySelectorAll('.consent-tcf-card tbody tr').length, 13); // 11 purposes + 2 special features
  assert.match(mount.textContent, /v2\.2/);
  assert.match(mount.textContent, /Каліфорнія \(USCA\)/);
  assert.match(mount.textContent, /1YNN/);

  // 3. Clean report without conflicts renders green clean banner
  const cleanTc = buildTcString({
    policyVersion: 4,
    purposesConsent: [1, 2],
    specialFeatures: [1, 2],
  });
  const cleanReport = inspectPrivacyAndConsent({
    regs: { gdpr: 1 },
    user: { consent: cleanTc },
  });
  window.OrtbtoolsConsent.render(mount, cleanReport, 'ru');
  assert.equal(mount.querySelector('.consent-conflicts-card'), null);
  assert.ok(mount.querySelector('.consent-banner--clean'));
  assert.match(mount.textContent, /Межсигнальных конфликтов приватности не обнаружено/);
});
