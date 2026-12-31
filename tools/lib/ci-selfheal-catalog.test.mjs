import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLASS_TO_TIER,
  SIGNATURE_ID_RE,
  classifyFailureText,
  loadCatalog,
  validateCatalog,
} from './ci-selfheal-catalog.mjs';

test('catalog loads and passes schema gate', () => {
  const catalog = loadCatalog(true);
  assert.equal(catalog.version, 1);
  assert.ok(catalog.signatures.length >= 10);
  assert.deepEqual(validateCatalog(catalog), []);
});

test('every signature id matches four-segment formula', () => {
  const { signatures } = loadCatalog();
  for (const s of signatures) {
    assert.match(s.id, SIGNATURE_ID_RE, s.id);
    assert.equal(s.tier, CLASS_TO_TIER[s.class], s.id);
  }
});

test('ids are unique', () => {
  const ids = loadCatalog().signatures.map((s) => s.id);
  assert.equal(ids.length, new Set(ids).size);
});

test('classify runner lost → infra rematch candidate', () => {
  const text = 'The self-hosted runner lost communication with the server.';
  const r = classifyFailureText(text);
  assert.equal(r.rematchCandidate?.id, 'ci.infra.runner.lost_communication');
  assert.equal(r.veto, null);
});

test('classify assertion vetoes rematch even with runner lost', () => {
  const text =
    'The self-hosted runner lost communication with the server.\nAssertionError: expected 1 to equal 2\n';
  const r = classifyFailureText(text);
  assert.equal(r.veto?.id, 'ci.code.test.assertion');
  assert.ok(r.rematchCandidate);
});

test('classify blob not found', () => {
  const r = classifyFailureText('Error: BlobNotFound: The specified blob does not exist');
  assert.equal(r.rematchCandidate?.id, 'ci.infra.logs.blob_not_found');
});

test('classify GraphQL platform Something went wrong → rematch candidate', () => {
  const text =
    '##[error]gh pr merge 失败\nGraphQL: Something went wrong while executing your query on 2026-12-17T09:17:27Z. Please include `6D19:1FE49B:AC97E:12CCA5:6B23A8A6` when reporting this issue.\n';
  const r = classifyFailureText(text);
  assert.equal(r.rematchCandidate?.id, 'ci.infra.github.graphql_platform_transient');
  assert.equal(r.veto, null);
});

test('classify GH API compare connection timed out (log) → rematch candidate', () => {
  const text =
    'Get "https://api.github.com/repos/workers-world/market-qa-agent/compare/master...dev_00_06_00": read tcp 172.30.0.2:47380->198.18.128.3:443: read: connection timed out\n';
  const r = classifyFailureText(text);
  assert.equal(r.rematchCandidate?.id, 'ci.infra.github.api_connection_timeout');
  assert.equal(r.veto, null);
});

test('classify GraphQL POST connection timed out (log) → rematch candidate', () => {
  const text =
    'Post "https://api.github.com/graphql": read tcp 172.30.0.2:50726->198.18.128.2:443: read: connection timed out\n';
  const r = classifyFailureText(text);
  assert.equal(r.rematchCandidate?.id, 'ci.infra.github.api_connection_timeout');
  assert.equal(r.veto, null);
});

test('classify git GnuTLS transport failure (log) → rematch candidate', () => {
  const text =
    "fatal: unable to access 'https://github.com/workers-world/advisor-worker/': GnuTLS recv error (-110): The TLS connection was non-properly terminated.\n";
  const r = classifyFailureText(text);
  assert.equal(r.rematchCandidate?.id, 'ci.infra.git.transport_transient');
  assert.equal(r.veto, null);
});

test('git 403 is not a transport rematch candidate', () => {
  const text =
    "fatal: unable to access 'https://github.com/workers-world/advisor-worker/': The requested URL returned error: 403\n";
  assert.equal(classifyFailureText(text).rematchCandidate, null);
});

test('validateCatalog rejects bad id', () => {
  const bad = {
    version: 1,
    signatures: [
      {
        id: 'BAD',
        class: 'infra',
        tier: 'A',
        action: 'rerun_failed',
        owner: 'runner',
        enabled: true,
        cap: 2,
        label: 'x',
        match: { source: 'annotation', op: 'includes', value: 'x' },
      },
    ],
  };
  const errors = validateCatalog(bad);
  assert.ok(errors.some((e) => e.includes('id')));
});
