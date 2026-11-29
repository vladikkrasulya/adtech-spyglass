'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let extractSmartPayload;

before(async () => {
  const modUrl = pathToFileURL(
    path.join(__dirname, '..', 'public', 'modules', 'inspector', 'smart-paste.js'),
  ).href;
  ({ extractSmartPayload } = await import(modUrl));
});

test('plain valid JSON object or array returns null', () => {
  assert.equal(extractSmartPayload('{"id":"1","imp":[]}'), null);
  assert.equal(extractSmartPayload('  {\n  "id": "1",\n  "imp": [{"id": "1"}]\n}  '), null);
  assert.equal(extractSmartPayload('[1, 2, {"id": "1"}]'), null);
});

test('escaped-json: double-encoded JSON string is unwrapped', () => {
  const raw = JSON.stringify('{"id":"1","imp":[]}');
  const res = extractSmartPayload(raw);
  assert.ok(res);
  assert.equal(res.extractedFrom, 'escaped-json');
  assert.deepEqual(JSON.parse(res.text), { id: '1', imp: [] });
});

test('escaped-json: raw backslash-escaped JSON object is unescaped', () => {
  const raw = '{\\"id\\":\\"1\\",\\"imp\\":[]}';
  const res = extractSmartPayload(raw);
  assert.ok(res);
  assert.equal(res.extractedFrom, 'escaped-json');
  assert.deepEqual(JSON.parse(res.text), { id: '1', imp: [] });
});

test('escaped-json: multi-line raw backslash-escaped JSON with nested quotes', () => {
  const raw = '{\n  \\"id\\": \\"1\\",\n  \\"note\\": \\"say \\\\\\"hi\\\\\\"\\"\n}';
  const res = extractSmartPayload(raw);
  assert.ok(res);
  assert.equal(res.extractedFrom, 'escaped-json');
  assert.deepEqual(JSON.parse(res.text), { id: '1', note: 'say "hi"' });
});

test('curl: -d with single-quoted JSON body', () => {
  const raw =
    "curl -X POST https://dsp.example/bid -H 'Content-Type: application/json' -d '{\"id\":\"1\",\"imp\":[{\"id\":\"1\"}]}'";
  const res = extractSmartPayload(raw);
  assert.ok(res);
  assert.equal(res.extractedFrom, 'curl');
  assert.deepEqual(JSON.parse(res.text), { id: '1', imp: [{ id: '1' }] });
});

test('curl: --data-raw, --data, --data-binary, --data-ascii, double-quoted, and $\'...\'', () => {
  const dataRaw =
    "curl 'https://dsp.example/bid' \\\n  -H 'Content-Type: application/json' \\\n  --data-raw '{\"id\":\"raw-1\",\"imp\":[]}'";
  const resRaw = extractSmartPayload(dataRaw);
  assert.ok(resRaw);
  assert.equal(resRaw.extractedFrom, 'curl');
  assert.deepEqual(JSON.parse(resRaw.text), { id: 'raw-1', imp: [] });

  const doubleQuoted = 'curl --data "{\\"id\\":\\"dq-1\\",\\"imp\\":[]}" https://dsp.example/bid';
  const resDq = extractSmartPayload(doubleQuoted);
  assert.ok(resDq);
  assert.equal(resDq.extractedFrom, 'curl');
  assert.deepEqual(JSON.parse(resDq.text), { id: 'dq-1', imp: [] });

  const ansiC =
    "curl --data-binary $'{\\n  \"id\": \"ansi-1\",\\n  \"note\": \"it\\'s\\\\nok\"\\n}' https://dsp.example/bid";
  const resAnsi = extractSmartPayload(ansiC);
  assert.ok(resAnsi);
  assert.equal(resAnsi.extractedFrom, 'curl');
  assert.deepEqual(JSON.parse(resAnsi.text), { id: 'ansi-1', note: "it's\nok" });

  const dataAscii = 'curl --data-ascii=\'{"id":"ascii-1"}\' https://dsp.example/bid';
  const resAscii = extractSmartPayload(dataAscii);
  assert.ok(resAscii);
  assert.equal(resAscii.extractedFrom, 'curl');
  assert.deepEqual(JSON.parse(resAscii.text), { id: 'ascii-1' });
});

test('log-line: extracts JSON object surrounded by log prefix/suffix', () => {
  const raw = '2026-11-29 INFO req={"id":"1","imp":[]} latency=12ms';
  const res = extractSmartPayload(raw);
  assert.ok(res);
  assert.equal(res.extractedFrom, 'log-line');
  assert.deepEqual(JSON.parse(res.text), { id: '1', imp: [] });

  const withBracesInPrefixAndString =
    '[DEBUG] {meta} payload: {"id":"2","adm":"<div>{test}</div>"} ms=12';
  const res2 = extractSmartPayload(withBracesInPrefixAndString);
  assert.ok(res2);
  assert.equal(res2.extractedFrom, 'log-line');
  assert.deepEqual(JSON.parse(res2.text), { id: '2', adm: '<div>{test}</div>' });
});

test('non-string, empty, random plain text, and broken JSON return null without throwing', () => {
  assert.equal(extractSmartPayload(null), null);
  assert.equal(extractSmartPayload(undefined), null);
  assert.equal(extractSmartPayload(123), null);
  assert.equal(extractSmartPayload(''), null);
  assert.equal(extractSmartPayload('   \n\t  '), null);
  assert.equal(extractSmartPayload('just some plain text without json'), null);
  assert.equal(extractSmartPayload('"just a plain json string"'), null);
  assert.equal(extractSmartPayload('{"id": "1", "imp": ['), null);
  assert.equal(extractSmartPayload('{\\"id\\": \\"broken'), null);
  assert.equal(extractSmartPayload('curl -X POST https://dsp.example/bid -d "{broken"'), null);
});
