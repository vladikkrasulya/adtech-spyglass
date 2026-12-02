/* ============================================================
   public/modules/consent/index.js — Privacy & Consent Inspector UI.
   Browser IIFE exposing window.OrtbtoolsConsent = { render }.
   ============================================================ */
(function () {
  'use strict';

  const COPY = {
    en: {
      emptyNotice:
        'No privacy regulations, consent strings, or user/device identifiers were detected in this request.',
      conflictsTitle: 'Privacy Conflicts',
      conflictsClean: 'No cross-signal privacy conflicts detected.',
      sevError: 'ERROR',
      sevWarning: 'WARNING',
      sevInfo: 'INFO',
      pillGdpr: 'GDPR',
      pillTcf: 'TCF',
      pillGpp: 'GPP',
      pillUsp: 'US Privacy',
      pillCoppa: 'COPPA',
      pillLmt: 'LMT',
      pillExposure: 'ID Exposure',
      sectionsUnit: 'sec',
      valid: 'Valid',
      invalid: 'Invalid',
      exposed: 'Exposed',
      minimal: 'Minimal',
      none: 'None',
      yes: 'Yes',
      no: 'No',
      present: 'Present',
      absent: 'Absent',
      allZeros: 'All-zeros',
      tcfTitle: 'IAB TCF',
      tcfLength: 'Length',
      tcfSanityTitle: 'Bitstream Sanity Findings',
      tcfSanityClean: 'Bitstream intact (round-trip clean)',
      cmpId: 'CMP ID',
      cmpVersion: 'CMP Version',
      policyVersion: 'Policy Version',
      consentLanguage: 'Language',
      publisherCC: 'Publisher CC',
      serviceSpecific: 'Service Specific',
      purposeOneTreatment: 'Purpose 1 Treatment',
      nonStandardTexts: 'Non-Standard Texts',
      purposesTitle: 'Purposes (1–11)',
      purposeIdCol: 'ID',
      purposeNameCol: 'Purpose',
      consentCol: 'Consent',
      liCol: 'Legit. Int.',
      specialFeaturesTitle: 'Special Features',
      optInCol: 'Opt-in',
      vendorsSummaryTitle: 'Vendors & Restrictions',
      vendorConsentCount: 'Consented Vendors',
      vendorLiCount: 'LI Vendors',
      publisherRestrictions: 'Publisher Restrictions',
      vendorSampleLabel: 'Consented Vendor Sample (first 20)',
      uspTitle: 'US Privacy (CCPA)',
      uspNotice: 'Explicit Notice',
      uspOptOut: 'Opt-Out of Sale',
      uspLspa: 'LSPA Covered',
      gppTitle: 'Global Privacy Platform (GPP)',
      gppSegments: 'Segments',
      gppActiveSections: 'Active Jurisdictions (gpp_sid)',
      gppNoSids: 'No section IDs declared in gpp_sid.',
      gppNoString: 'No GPP consent string present.',
      exposureTitle: 'Identifier & Geo Exposure',
      expIfa: 'Device IFA',
      expUserId: 'User ID',
      expBuyerUid: 'Buyer UID',
      expEids: 'Extended IDs (eids)',
      expIp: 'IP Address',
      expGeo: 'Geo Precision',
      ipFullV4: 'Full IPv4',
      ipMaskedV4: 'Masked IPv4',
      ipV6: 'IPv6',
      ipNone: 'None',
      geoPrecise: 'Precise GPS',
      geoCoarse: 'Coarse',
      geoNone: 'None',
    },
    uk: {
      emptyNotice:
        'У цьому запиті не виявлено регуляторних прапорців, рядків згоди чи ідентифікаторів пристрою/користувача.',
      conflictsTitle: 'Конфлікти приватності',
      conflictsClean: 'Міжсигнальних конфліктів приватності не виявлено.',
      sevError: 'ПОМИЛКА',
      sevWarning: 'УВАГА',
      sevInfo: 'ІНФО',
      pillGdpr: 'GDPR',
      pillTcf: 'TCF',
      pillGpp: 'GPP',
      pillUsp: 'US Privacy',
      pillCoppa: 'COPPA',
      pillLmt: 'LMT',
      pillExposure: 'Ідентифікатори',
      sectionsUnit: 'секц.',
      valid: 'Валідний',
      invalid: 'Невалідний',
      exposed: 'Висока',
      minimal: 'Мінімальна',
      none: 'Немає',
      yes: 'Так',
      no: 'Ні',
      present: 'Є',
      absent: 'Немає',
      allZeros: 'Усі нулі',
      tcfTitle: 'IAB TCF',
      tcfLength: 'Довжина',
      tcfSanityTitle: 'Перевірка бітового потоку',
      tcfSanityClean: 'Бітовий потік цілісний (round-trip чистий)',
      cmpId: 'CMP ID',
      cmpVersion: 'Версія CMP',
      policyVersion: 'Версія політики',
      consentLanguage: 'Мова',
      publisherCC: 'Країна паблішера',
      serviceSpecific: 'Service Specific',
      purposeOneTreatment: 'Purpose 1 Treatment',
      nonStandardTexts: 'Нестандартні тексти',
      purposesTitle: 'Цілі обробки (1–11)',
      purposeIdCol: 'ID',
      purposeNameCol: 'Ціль',
      consentCol: 'Згода',
      liCol: 'Закон. інтерес',
      specialFeaturesTitle: 'Спеціальні функції',
      optInCol: 'Згода',
      vendorsSummaryTitle: 'Вендори та обмеження',
      vendorConsentCount: 'Вендорів зі згодою',
      vendorLiCount: 'Вендорів із LI',
      publisherRestrictions: 'Обмежень паблішера',
      vendorSampleLabel: 'Приклад вендорів зі згодою (перші 20)',
      uspTitle: 'US Privacy (CCPA)',
      uspNotice: 'Повідомлення',
      uspOptOut: 'Відмова від продажу',
      uspLspa: 'Покриття LSPA',
      gppTitle: 'Global Privacy Platform (GPP)',
      gppSegments: 'Сегментів',
      gppActiveSections: 'Активні юрисдикції (gpp_sid)',
      gppNoSids: 'У gpp_sid не вказано жодної секції.',
      gppNoString: 'Рядок GPP відсутній.',
      exposureTitle: 'Експозиція ідентифікаторів і гео',
      expIfa: 'Device IFA',
      expUserId: 'User ID',
      expBuyerUid: 'Buyer UID',
      expEids: 'Розширені ID (eids)',
      expIp: 'IP-адреса',
      expGeo: 'Точність гео',
      ipFullV4: 'Повний IPv4',
      ipMaskedV4: 'Маскований IPv4',
      ipV6: 'IPv6',
      ipNone: 'Немає',
      geoPrecise: 'Точний GPS',
      geoCoarse: 'Грубе гео',
      geoNone: 'Немає',
    },
    ru: {
      emptyNotice:
        'В этом запросе не обнаружены регуляторные флаги, строки согласия или идентификаторы устройства/пользователя.',
      conflictsTitle: 'Конфликты приватности',
      conflictsClean: 'Межсигнальных конфликтов приватности не обнаружено.',
      sevError: 'ОШИБКА',
      sevWarning: 'ПРЕДУПР.',
      sevInfo: 'ИНФО',
      pillGdpr: 'GDPR',
      pillTcf: 'TCF',
      pillGpp: 'GPP',
      pillUsp: 'US Privacy',
      pillCoppa: 'COPPA',
      pillLmt: 'LMT',
      pillExposure: 'Идентификаторы',
      sectionsUnit: 'секц.',
      valid: 'Валиден',
      invalid: 'Невалиден',
      exposed: 'Высокая',
      minimal: 'Минимальная',
      none: 'Нет',
      yes: 'Да',
      no: 'Нет',
      present: 'Есть',
      absent: 'Нет',
      allZeros: 'Все нули',
      tcfTitle: 'IAB TCF',
      tcfLength: 'Длина',
      tcfSanityTitle: 'Проверка битового потока',
      tcfSanityClean: 'Битовый поток целостный (round-trip чистый)',
      cmpId: 'CMP ID',
      cmpVersion: 'Версия CMP',
      policyVersion: 'Версия политики',
      consentLanguage: 'Язык',
      publisherCC: 'Страна паблишера',
      serviceSpecific: 'Service Specific',
      purposeOneTreatment: 'Purpose 1 Treatment',
      nonStandardTexts: 'Нестандартные тексты',
      purposesTitle: 'Цели обработки (1–11)',
      purposeIdCol: 'ID',
      purposeNameCol: 'Цель',
      consentCol: 'Согласие',
      liCol: 'Закон. интерес',
      specialFeaturesTitle: 'Специальные функции',
      optInCol: 'Согласие',
      vendorsSummaryTitle: 'Вендоры и ограничения',
      vendorConsentCount: 'Вендоров с согласием',
      vendorLiCount: 'Вендоров с LI',
      publisherRestrictions: 'Ограничений паблишера',
      vendorSampleLabel: 'Пример вендоров с согласием (первые 20)',
      uspTitle: 'US Privacy (CCPA)',
      uspNotice: 'Уведомление',
      uspOptOut: 'Отказ от продажи',
      uspLspa: 'Покрытие LSPA',
      gppTitle: 'Global Privacy Platform (GPP)',
      gppSegments: 'Сегментов',
      gppActiveSections: 'Активные юрисдикции (gpp_sid)',
      gppNoSids: 'В gpp_sid не указана ни одна секция.',
      gppNoString: 'Строка GPP отсутствует.',
      exposureTitle: 'Экспозиция идентификаторов и гео',
      expIfa: 'Device IFA',
      expUserId: 'User ID',
      expBuyerUid: 'Buyer UID',
      expEids: 'Расширенные ID (eids)',
      expIp: 'IP-адрес',
      expGeo: 'Точность гео',
      ipFullV4: 'Полный IPv4',
      ipMaskedV4: 'Маскированный IPv4',
      ipV6: 'IPv6',
      ipNone: 'Нет',
      geoPrecise: 'Точный GPS',
      geoCoarse: 'Крупное гео',
      geoNone: 'Нет',
    },
  };

  function getDict(locale, report) {
    const loc = locale || (report && report.locale) || 'en';
    if (loc === 'uk' || loc === 'ru') return COPY[loc];
    return COPY.en;
  }

  function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function makePill(doc, label, value, tone) {
    const cls = 'consent-pill' + (tone ? ' consent-pill--' + tone : '');
    const pill = el(doc, 'div', cls);
    pill.appendChild(el(doc, 'span', 'consent-pill__label', label));
    pill.appendChild(el(doc, 'span', 'consent-pill__val', value));
    return pill;
  }

  function makeBadge(doc, text, tone) {
    const cls = 'consent-badge' + (tone ? ' consent-badge--' + tone : '');
    return el(doc, 'span', cls, text);
  }

  function makeMetaCell(doc, label, value) {
    const cell = el(doc, 'div', 'consent-meta-cell');
    cell.appendChild(el(doc, 'span', 'consent-meta-cell__label', label));
    cell.appendChild(el(doc, 'span', 'consent-meta-cell__value', value));
    return cell;
  }

  function renderStrip(doc, report, t) {
    const strip = el(doc, 'div', 'consent-pill-strip');
    const regs = report.regulations || {};
    const exp = report.exposure || {};

    const gdprVal = regs.gdpr === null || regs.gdpr === undefined ? '—' : String(regs.gdpr);
    const gdprTone =
      regs.gdpr === 1
        ? report.tcf || (report.gpp && report.gpp.gppSid && report.gpp.gppSid.indexOf(2) !== -1)
          ? 'info'
          : 'error'
        : '';
    strip.appendChild(makePill(doc, t.pillGdpr, gdprVal, gdprTone));

    let tcfVal = '—';
    let tcfTone = '';
    if (report.tcf) {
      tcfVal =
        report.tcf.tcfPolicyVersion >= 4
          ? 'v2.2'
          : report.tcf.version
            ? 'v' + report.tcf.version
            : t.invalid;
      tcfTone = report.tcf.valid ? 'ok' : 'error';
    }
    strip.appendChild(makePill(doc, t.pillTcf, tcfVal, tcfTone));

    let gppVal = '—';
    let gppTone = '';
    if (report.gpp) {
      const sidCount = Array.isArray(report.gpp.gppSid) ? report.gpp.gppSid.length : 0;
      gppVal = sidCount + ' ' + t.sectionsUnit;
      gppTone = report.gpp.rawLength > 0 && sidCount > 0 ? 'ok' : 'warn';
    }
    strip.appendChild(makePill(doc, t.pillGpp, gppVal, gppTone));

    let uspVal = '—';
    let uspTone = '';
    if (report.usPrivacy) {
      uspVal = report.usPrivacy.raw;
      uspTone = !report.usPrivacy.valid
        ? 'error'
        : report.usPrivacy.optOutSale === 'Y'
          ? 'warn'
          : 'ok';
    }
    strip.appendChild(makePill(doc, t.pillUsp, uspVal, uspTone));

    const coppaVal = regs.coppa === null || regs.coppa === undefined ? '—' : String(regs.coppa);
    strip.appendChild(makePill(doc, t.pillCoppa, coppaVal, regs.coppa === 1 ? 'warn' : ''));

    const lmtVal = regs.lmt === null || regs.lmt === undefined ? '—' : String(regs.lmt);
    strip.appendChild(makePill(doc, t.pillLmt, lmtVal, regs.lmt === 1 ? 'info' : ''));

    const hasStrongId = Boolean(
      (exp.hasIfa && !exp.ifaAllZeros) ||
      exp.hasUserId ||
      exp.hasBuyerUid ||
      exp.eidsCount > 0 ||
      exp.geoPrecision === 'precise-gps' ||
      exp.ipKind === 'full-ipv4',
    );
    const hasAnyExp = Boolean(
      exp.hasIfa ||
      exp.hasUserId ||
      exp.hasBuyerUid ||
      exp.eidsCount > 0 ||
      exp.ipKind !== 'none' ||
      exp.geoPrecision !== 'none',
    );
    const expVal = hasStrongId ? t.exposed : hasAnyExp ? t.minimal : t.none;
    const expTone = hasStrongId ? 'warn' : hasAnyExp ? 'info' : '';
    strip.appendChild(makePill(doc, t.pillExposure, expVal, expTone));

    return strip;
  }

  function renderConflicts(doc, report, t) {
    const conflicts = Array.isArray(report.conflicts) ? report.conflicts : [];
    if (conflicts.length === 0) {
      return el(doc, 'div', 'consent-banner consent-banner--clean', t.conflictsClean);
    }

    const card = el(doc, 'section', 'consent-card consent-conflicts-card');
    const head = el(doc, 'div', 'consent-card__head');
    head.appendChild(el(doc, 'h3', 'consent-card__title', t.conflictsTitle));
    const hasErr = conflicts.some(function (c) {
      return c.severity === 'error';
    });
    head.appendChild(makeBadge(doc, String(conflicts.length), hasErr ? 'error' : 'warn'));
    card.appendChild(head);

    const list = el(doc, 'ul', 'consent-conflict-list');
    for (let i = 0; i < conflicts.length; i += 1) {
      const c = conflicts[i];
      const sev = c.severity === 'error' ? 'error' : c.severity === 'warning' ? 'warning' : 'info';
      const item = el(doc, 'li', 'consent-conflict-item consent-conflict-item--' + sev);
      const itemHead = el(doc, 'div', 'consent-conflict-item__head');
      const sevLabel = sev === 'error' ? t.sevError : sev === 'warning' ? t.sevWarning : t.sevInfo;
      const badgeTone = sev === 'error' ? 'error' : sev === 'warning' ? 'warn' : 'info';
      itemHead.appendChild(makeBadge(doc, sevLabel, badgeTone));
      itemHead.appendChild(el(doc, 'span', 'consent-conflict-item__title', c.title));
      item.appendChild(itemHead);
      item.appendChild(el(doc, 'p', 'consent-conflict-item__detail', c.detail));

      if (Array.isArray(c.paths) && c.paths.length > 0) {
        const pathRow = el(doc, 'div', 'consent-conflict-item__paths');
        for (let j = 0; j < c.paths.length; j += 1) {
          pathRow.appendChild(el(doc, 'span', 'consent-path-chip', c.paths[j]));
        }
        item.appendChild(pathRow);
      }
      list.appendChild(item);
    }
    card.appendChild(list);
    return card;
  }

  function renderTcfCard(doc, tcf, t) {
    const card = el(doc, 'section', 'consent-card consent-tcf-card');
    const head = el(doc, 'div', 'consent-card__head');
    const versionTag =
      tcf.tcfPolicyVersion && tcf.tcfPolicyVersion >= 4
        ? t.tcfTitle + ' v2.2'
        : t.tcfTitle + ' v2.x';
    head.appendChild(el(doc, 'h3', 'consent-card__title', versionTag));

    const badges = el(doc, 'div', 'consent-card__badges');
    badges.appendChild(makeBadge(doc, tcf.valid ? t.valid : t.invalid, tcf.valid ? 'ok' : 'error'));
    badges.appendChild(makeBadge(doc, t.tcfLength + ': ' + tcf.rawLength, ''));
    badges.appendChild(el(doc, 'span', 'consent-path', tcf.path));
    head.appendChild(badges);
    card.appendChild(head);

    const grid = el(doc, 'div', 'consent-meta-grid');
    grid.appendChild(makeMetaCell(doc, t.cmpId, tcf.cmpId != null ? String(tcf.cmpId) : '—'));
    grid.appendChild(
      makeMetaCell(doc, t.cmpVersion, tcf.cmpVersion != null ? String(tcf.cmpVersion) : '—'),
    );
    grid.appendChild(
      makeMetaCell(
        doc,
        t.policyVersion,
        tcf.tcfPolicyVersion != null ? String(tcf.tcfPolicyVersion) : '—',
      ),
    );
    grid.appendChild(makeMetaCell(doc, t.consentLanguage, tcf.consentLanguage || '—'));
    grid.appendChild(makeMetaCell(doc, t.publisherCC, tcf.publisherCC || '—'));
    grid.appendChild(makeMetaCell(doc, t.serviceSpecific, tcf.isServiceSpecific ? t.yes : t.no));
    grid.appendChild(
      makeMetaCell(doc, t.purposeOneTreatment, tcf.purposeOneTreatment ? t.yes : t.no),
    );
    grid.appendChild(makeMetaCell(doc, t.nonStandardTexts, tcf.useNonStandardTexts ? t.yes : t.no));
    card.appendChild(grid);

    if (Array.isArray(tcf.sanityFindings) && tcf.sanityFindings.length > 0) {
      card.appendChild(el(doc, 'div', 'consent-subhead', t.tcfSanityTitle));
      const sanityList = el(doc, 'ul', 'consent-conflict-list');
      for (let s = 0; s < tcf.sanityFindings.length; s += 1) {
        const sf = tcf.sanityFindings[s];
        const level = sf.level === 'error' ? 'error' : sf.level === 'warning' ? 'warning' : 'info';
        const sItem = el(doc, 'li', 'consent-conflict-item consent-conflict-item--' + level);
        const sHead = el(doc, 'div', 'consent-conflict-item__head');
        sHead.appendChild(
          makeBadge(
            doc,
            sf.code || level,
            level === 'error' ? 'error' : level === 'warning' ? 'warn' : 'info',
          ),
        );
        if (sf.field) sHead.appendChild(el(doc, 'span', 'consent-path', sf.field));
        sItem.appendChild(sHead);
        if (sf.detail) sItem.appendChild(el(doc, 'p', 'consent-conflict-item__detail', sf.detail));
        sanityList.appendChild(sItem);
      }
      card.appendChild(sanityList);
    } else if (tcf.valid) {
      card.appendChild(el(doc, 'div', 'consent-banner consent-banner--clean', t.tcfSanityClean));
    }

    if (Array.isArray(tcf.purposes) && tcf.purposes.length > 0) {
      card.appendChild(el(doc, 'div', 'consent-subhead', t.purposesTitle));
      const wrap = el(doc, 'div', 'consent-table-wrap');
      const table = el(doc, 'table', 'consent-table');
      const thead = el(doc, 'thead');
      const hRow = el(doc, 'tr');
      hRow.appendChild(el(doc, 'th', 'consent-table__id', t.purposeIdCol));
      hRow.appendChild(el(doc, 'th', '', t.purposeNameCol));
      hRow.appendChild(el(doc, 'th', 'consent-table__flag', t.consentCol));
      hRow.appendChild(el(doc, 'th', 'consent-table__flag', t.liCol));
      thead.appendChild(hRow);
      table.appendChild(thead);

      const tbody = el(doc, 'tbody');
      for (let p = 0; p < tcf.purposes.length; p += 1) {
        const purp = tcf.purposes[p];
        const tr = el(doc, 'tr');
        tr.appendChild(el(doc, 'td', 'consent-table__id', String(purp.id)));
        tr.appendChild(el(doc, 'td', '', purp.name));
        tr.appendChild(
          el(
            doc,
            'td',
            'consent-table__flag ' + (purp.consent ? 'consent-flag--yes' : 'consent-flag--no'),
            purp.consent ? '✓' : '—',
          ),
        );
        tr.appendChild(
          el(
            doc,
            'td',
            'consent-table__flag ' +
              (purp.legitimateInterest ? 'consent-flag--yes' : 'consent-flag--no'),
            purp.legitimateInterest ? '✓' : '—',
          ),
        );
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      card.appendChild(wrap);
    }

    if (Array.isArray(tcf.specialFeatures) && tcf.specialFeatures.length > 0) {
      card.appendChild(el(doc, 'div', 'consent-subhead', t.specialFeaturesTitle));
      const sfWrap = el(doc, 'div', 'consent-table-wrap');
      const sfTable = el(doc, 'table', 'consent-table');
      const sfHead = el(doc, 'thead');
      const sfHRow = el(doc, 'tr');
      sfHRow.appendChild(el(doc, 'th', 'consent-table__id', t.purposeIdCol));
      sfHRow.appendChild(el(doc, 'th', '', t.specialFeaturesTitle));
      sfHRow.appendChild(el(doc, 'th', 'consent-table__flag', t.optInCol));
      sfHead.appendChild(sfHRow);
      sfTable.appendChild(sfHead);

      const sfBody = el(doc, 'tbody');
      for (let f = 0; f < tcf.specialFeatures.length; f += 1) {
        const feat = tcf.specialFeatures[f];
        const fRow = el(doc, 'tr');
        fRow.appendChild(el(doc, 'td', 'consent-table__id', String(feat.id)));
        fRow.appendChild(el(doc, 'td', '', feat.name));
        fRow.appendChild(
          el(
            doc,
            'td',
            'consent-table__flag ' + (feat.optedIn ? 'consent-flag--yes' : 'consent-flag--no'),
            feat.optedIn ? '✓' : '—',
          ),
        );
        sfBody.appendChild(fRow);
      }
      sfTable.appendChild(sfBody);
      sfWrap.appendChild(sfTable);
      card.appendChild(sfWrap);
    }

    card.appendChild(el(doc, 'div', 'consent-subhead', t.vendorsSummaryTitle));
    const vGrid = el(doc, 'div', 'consent-meta-grid');
    vGrid.appendChild(makeMetaCell(doc, t.vendorConsentCount, String(tcf.vendorConsentCount || 0)));
    vGrid.appendChild(makeMetaCell(doc, t.vendorLiCount, String(tcf.vendorLiCount || 0)));
    vGrid.appendChild(
      makeMetaCell(doc, t.publisherRestrictions, String(tcf.publisherRestrictionCount || 0)),
    );
    card.appendChild(vGrid);

    if (Array.isArray(tcf.vendorConsentSample) && tcf.vendorConsentSample.length > 0) {
      card.appendChild(el(doc, 'div', 'consent-subhead', t.vendorSampleLabel));
      const vChips = el(doc, 'div', 'consent-chip-row');
      for (let v = 0; v < tcf.vendorConsentSample.length; v += 1) {
        vChips.appendChild(el(doc, 'span', 'consent-chip', String(tcf.vendorConsentSample[v])));
      }
      card.appendChild(vChips);
    }

    return card;
  }

  function renderUspCard(doc, usp, t) {
    const card = el(doc, 'section', 'consent-card consent-usp-card');
    const head = el(doc, 'div', 'consent-card__head');
    head.appendChild(el(doc, 'h3', 'consent-card__title', t.uspTitle));
    const badges = el(doc, 'div', 'consent-card__badges');
    badges.appendChild(makeBadge(doc, usp.raw, usp.valid ? 'info' : 'error'));
    badges.appendChild(makeBadge(doc, usp.valid ? t.valid : t.invalid, usp.valid ? 'ok' : 'error'));
    badges.appendChild(el(doc, 'span', 'consent-path', usp.path));
    head.appendChild(badges);
    card.appendChild(head);

    const grid = el(doc, 'div', 'consent-meta-grid');
    grid.appendChild(makeMetaCell(doc, t.uspNotice, usp.explicitNoticeLabel));
    grid.appendChild(makeMetaCell(doc, t.uspOptOut, usp.optOutSaleLabel));
    grid.appendChild(makeMetaCell(doc, t.uspLspa, usp.lspaCoveredLabel));
    card.appendChild(grid);

    return card;
  }

  function renderGppCard(doc, gpp, t) {
    const card = el(doc, 'section', 'consent-card consent-gpp-card');
    const head = el(doc, 'div', 'consent-card__head');
    head.appendChild(el(doc, 'h3', 'consent-card__title', t.gppTitle));
    const badges = el(doc, 'div', 'consent-card__badges');
    badges.appendChild(makeBadge(doc, t.gppSegments + ': ' + gpp.segmentCount, 'info'));
    badges.appendChild(el(doc, 'span', 'consent-path', gpp.path));
    head.appendChild(badges);
    card.appendChild(head);

    if (gpp.rawPreview) {
      card.appendChild(el(doc, 'div', 'consent-raw-preview', gpp.rawPreview));
    } else {
      card.appendChild(el(doc, 'div', 'consent-banner', t.gppNoString));
    }

    card.appendChild(el(doc, 'div', 'consent-subhead', t.gppActiveSections));
    if (Array.isArray(gpp.sections) && gpp.sections.length > 0) {
      const chips = el(doc, 'div', 'consent-chip-row');
      for (let i = 0; i < gpp.sections.length; i += 1) {
        const sec = gpp.sections[i];
        chips.appendChild(el(doc, 'span', 'consent-chip', sec.id + ' · ' + sec.name));
      }
      card.appendChild(chips);
    } else {
      card.appendChild(el(doc, 'div', 'consent-banner', t.gppNoSids));
    }

    return card;
  }

  function renderExposureCard(doc, exp, t) {
    const card = el(doc, 'section', 'consent-card consent-exposure-card');
    const head = el(doc, 'div', 'consent-card__head');
    head.appendChild(el(doc, 'h3', 'consent-card__title', t.exposureTitle));
    card.appendChild(head);

    const ipLabel =
      exp.ipKind === 'full-ipv4'
        ? t.ipFullV4
        : exp.ipKind === 'masked-ipv4'
          ? t.ipMaskedV4
          : exp.ipKind === 'ipv6'
            ? t.ipV6
            : t.ipNone;
    const geoLabel =
      exp.geoPrecision === 'precise-gps'
        ? t.geoPrecise
        : exp.geoPrecision === 'coarse'
          ? t.geoCoarse
          : t.geoNone;
    const ifaLabel = exp.hasIfa ? (exp.ifaAllZeros ? t.allZeros : t.present) : t.absent;

    const grid = el(doc, 'div', 'consent-meta-grid');
    grid.appendChild(makeMetaCell(doc, t.expIfa, ifaLabel));
    grid.appendChild(makeMetaCell(doc, t.expUserId, exp.hasUserId ? t.present : t.absent));
    grid.appendChild(makeMetaCell(doc, t.expBuyerUid, exp.hasBuyerUid ? t.present : t.absent));
    grid.appendChild(makeMetaCell(doc, t.expEids, String(exp.eidsCount || 0)));
    grid.appendChild(makeMetaCell(doc, t.expIp, ipLabel));
    grid.appendChild(makeMetaCell(doc, t.expGeo, geoLabel));
    card.appendChild(grid);

    return card;
  }

  /**
   * Render a privacy/consent inspection report into a DOM container.
   *
   * @param {HTMLElement | null} container
   * @param {object | null} report
   * @param {string} [locale]
   */
  function render(container, report, locale) {
    if (!container) return;
    const doc = container.ownerDocument || document;
    const t = getDict(locale, report);

    container.textContent = '';
    const root = el(doc, 'div', 'consent-inspector');

    if (!report || !report.hasAnySignal) {
      root.appendChild(el(doc, 'div', 'consent-banner', t.emptyNotice));
      container.appendChild(root);
      return;
    }

    root.appendChild(renderStrip(doc, report, t));
    root.appendChild(renderConflicts(doc, report, t));

    if (report.tcf) {
      root.appendChild(renderTcfCard(doc, report.tcf, t));
    }

    if (report.gpp || report.usPrivacy) {
      const dual = el(doc, 'div', 'consent-dual-grid');
      if (report.gpp) dual.appendChild(renderGppCard(doc, report.gpp, t));
      if (report.usPrivacy) dual.appendChild(renderUspCard(doc, report.usPrivacy, t));
      root.appendChild(dual);
    }

    root.appendChild(renderExposureCard(doc, report.exposure || {}, t));
    container.appendChild(root);
  }

  window.OrtbtoolsConsent = { render: render };
})();
