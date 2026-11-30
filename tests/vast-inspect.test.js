'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function loadVastInspect() {
  const modUrl = pathToFileURL(
    path.join(__dirname, '..', 'public', 'modules', 'inspector', 'vast-inspect.js'),
  ).href;
  return import(modUrl);
}

test('formatXmlPretty formats minified VAST XML preserving CDATA, XML declaration, comments, and self-closing tags', async () => {
  const { formatXmlPretty } = await loadVastInspect();

  const minified =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<!-- vast payload -->' +
    '<VAST version="4.2">' +
    '<Ad id="ad-1">' +
    '<InLine>' +
    '<AdSystem>OrtbtoolsAdServer</AdSystem>' +
    '<AdTitle><![CDATA[Hero <Video> & Promo]]></AdTitle>' +
    '<Impression><![CDATA[https://imp.example.com/pixel?a=1&b=2]]></Impression>' +
    '<Creatives><Creative><Linear>' +
    '<Duration>00:00:15</Duration>' +
    '<MediaFiles><MediaFile delivery="progressive" type="video/mp4" width="1280" height="720" bitrate="2500"><![CDATA[https://cdn.example.com/ad.mp4]]></MediaFile></MediaFiles>' +
    '<Icons><Icon program="AdChoices" width="20" height="20"/></Icons>' +
    '</Linear></Creative></Creatives>' +
    '</InLine>' +
    '</Ad>' +
    '</VAST>';

  const pretty = formatXmlPretty(minified);

  assert.ok(
    pretty.startsWith(
      '<?xml version="1.0" encoding="UTF-8"?>\n<!-- vast payload -->\n<VAST version="4.2">\n',
    ),
  );
  assert.ok(pretty.includes('  <Ad id="ad-1">\n    <InLine>\n'));
  assert.ok(pretty.includes('      <AdSystem>OrtbtoolsAdServer</AdSystem>\n'));
  assert.ok(pretty.includes('      <AdTitle><![CDATA[Hero <Video> & Promo]]></AdTitle>\n'));
  assert.ok(pretty.includes('            <Icon program="AdChoices" width="20" height="20"/>\n'));
  assert.ok(pretty.endsWith('\n</VAST>'));

  // Non-string / empty input never throws
  assert.equal(formatXmlPretty(''), '');
  assert.equal(formatXmlPretty('   '), '   ');
  assert.equal(formatXmlPretty(/** @type {any} */ (null)), '');
  assert.equal(formatXmlPretty('plain text'), 'plain text');
});

test('summarizeVastXml extracts metadata from VAST 4.2 InLine XML', async () => {
  const { summarizeVastXml } = await loadVastInspect();

  const vastInline =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<VAST version="4.2">' +
    '<Ad id="101">' +
    '<InLine>' +
    '<AdSystem>ExampleDSP</AdSystem>' +
    '<AdTitle><![CDATA[Summer Sale 15s]]></AdTitle>' +
    '<Impression id="i1"><![CDATA[https://imp.example.com/1]]></Impression>' +
    '<Impression id="i2">https://imp.example.com/2</Impression>' +
    '<Creatives><Creative><Linear>' +
    '<Duration>00:00:15</Duration>' +
    '<TrackingEvents>' +
    '<Tracking event="start"><![CDATA[https://trk.example.com/start]]></Tracking>' +
    '<Tracking event="firstQuartile">https://trk.example.com/q1</Tracking>' +
    '<Tracking event="complete">https://trk.example.com/complete</Tracking>' +
    '</TrackingEvents>' +
    '<VideoClicks>' +
    '<ClickThrough><![CDATA[https://landing.example.com/offer?utm=1]]></ClickThrough>' +
    '</VideoClicks>' +
    '<MediaFiles>' +
    '<MediaFile delivery="progressive" type="video/mp4" width="1280" height="720" bitrate="2500"><![CDATA[https://cdn.example.com/video-720p.mp4]]></MediaFile>' +
    '<MediaFile delivery="progressive" type="video/webm" width="640" height="360" bitrate="1000">https://cdn.example.com/video-360p.webm</MediaFile>' +
    '</MediaFiles>' +
    '</Linear></Creative></Creatives>' +
    '</InLine>' +
    '</Ad>' +
    '</VAST>';

  const summary = summarizeVastXml(vastInline);
  assert.ok(summary);
  assert.equal(summary.version, '4.2');
  assert.equal(summary.type, 'InLine');
  assert.equal(summary.adSystem, 'ExampleDSP');
  assert.equal(summary.adTitle, 'Summer Sale 15s');
  assert.equal(summary.duration, '00:00:15');
  assert.equal(summary.clickThrough, 'https://landing.example.com/offer?utm=1');
  assert.equal(summary.vastAdTagUri, '');
  assert.equal(summary.impressionCount, 2);
  assert.equal(summary.trackingCount, 3);
  assert.equal(summary.mediaFiles.length, 2);
  assert.deepEqual(summary.mediaFiles[0], {
    type: 'video/mp4',
    width: 1280,
    height: 720,
    bitrate: 2500,
    url: 'https://cdn.example.com/video-720p.mp4',
  });
  assert.deepEqual(summary.mediaFiles[1], {
    type: 'video/webm',
    width: 640,
    height: 360,
    bitrate: 1000,
    url: 'https://cdn.example.com/video-360p.webm',
  });
});

test('summarizeVastXml extracts vastAdTagUri and type for Wrapper VAST XML', async () => {
  const { summarizeVastXml } = await loadVastInspect();

  const vastWrapper =
    '<VAST version="3.0">' +
    '<Ad id="wrap-1">' +
    '<Wrapper>' +
    '<AdSystem>WrapperRouter</AdSystem>' +
    '<VASTAdTagURI><![CDATA[https://upstream.example.net/vast?slot=top]]></VASTAdTagURI>' +
    '<Impression><![CDATA[https://imp.wrapper.example/v1]]></Impression>' +
    '<Creatives><Creative><Linear>' +
    '<TrackingEvents><Tracking event="start">https://trk.wrapper.example/start</Tracking></TrackingEvents>' +
    '</Linear></Creative></Creatives>' +
    '</Wrapper>' +
    '</Ad>' +
    '</VAST>';

  const summary = summarizeVastXml(vastWrapper);
  assert.ok(summary);
  assert.equal(summary.version, '3.0');
  assert.equal(summary.type, 'Wrapper');
  assert.equal(summary.adSystem, 'WrapperRouter');
  assert.equal(summary.vastAdTagUri, 'https://upstream.example.net/vast?slot=top');
  assert.equal(summary.impressionCount, 1);
  assert.equal(summary.trackingCount, 1);
  assert.equal(summary.mediaFiles.length, 0);
});

test('summarizeVastXml returns null on non-VAST HTML and invalid inputs without throwing', async () => {
  const { summarizeVastXml } = await loadVastInspect();

  assert.equal(
    summarizeVastXml('<!doctype html><html><body><div>Hello Ad</div></body></html>'),
    null,
  );
  assert.equal(summarizeVastXml('<div><!-- <VAST> --></div>'), null);
  assert.equal(summarizeVastXml(''), null);
  assert.equal(summarizeVastXml(/** @type {any} */ (null)), null);
  assert.equal(summarizeVastXml(/** @type {any} */ (12345)), null);
});
