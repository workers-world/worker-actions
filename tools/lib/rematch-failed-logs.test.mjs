import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeAnnotationsWithFailedLogs } from './rematch-failed-logs.mjs';

test('mergeAnnotationsWithFailedLogs appends logs with separator', () => {
  const out = mergeAnnotationsWithFailedLogs('[job] ERROR\nexit 1\n', 'connection timed out\n');
  assert.match(out, /exit 1/);
  assert.match(out, /--- failed job logs ---/);
  assert.match(out, /connection timed out/);
});

test('mergeAnnotationsWithFailedLogs no-ops on empty logs', () => {
  assert.equal(mergeAnnotationsWithFailedLogs('ann\n', ''), 'ann\n');
  assert.equal(mergeAnnotationsWithFailedLogs('ann\n', '   '), 'ann\n');
});
