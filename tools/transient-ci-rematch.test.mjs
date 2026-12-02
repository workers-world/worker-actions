import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  evaluateTransientRematch,
  hasTransientAnnotation,
  MAX_REMATCH_ATTEMPTS,
  rematchSleepMsBeforeRerun,
  REMATCH_BACKOFF_MS,
} from './lib/transient-ci-rematch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = path.join(root, 'tools/fixtures/release-pr-blocked');

function readFixture(name) {
  return fs.readFileSync(path.join(fixturesDir, name), 'utf8');
}

test('fixture runner-lost annotations are transient', () => {
  const ann = readFixture('runner-lost-annotations.txt');
  assert.equal(hasTransientAnnotation(ann), true);
  const d = evaluateTransientRematch({ annotations: ann, runAttempt: 1 });
  assert.equal(d.rematch, true);
});

test('fixture job timeout annotation is transient', () => {
  const ann = readFixture('runner-lost-annotations.txt');
  const withTimeout = `${ann}\n[pure-destin-gate] ERROR\nThe job has exceeded the maximum execution time of 1m0s\n`;
  const d = evaluateTransientRematch({ annotations: withTimeout, runAttempt: 1 });
  assert.equal(d.rematch, true);
});

test('skips rematch on deterministic test assertion', () => {
  const ann =
    '[verify] ERROR\nThe self-hosted runner lost communication with the server.\n' +
    'AssertionError: expected 1 to equal 2\n';
  const d = evaluateTransientRematch({ annotations: ann, runAttempt: 1 });
  assert.equal(d.rematch, false);
  assert.equal(d.reason, 'deterministic_failure');
});

test('skips rematch when lock refresh signal present', () => {
  const ann =
    '[sync-lock] ERROR\nThe self-hosted runner lost communication with the server.\n' +
    'package-lock 未解析 package.json 中的 @workers-world 依赖\n';
  const d = evaluateTransientRematch({ annotations: ann, runAttempt: 1 });
  assert.equal(d.rematch, false);
  assert.equal(d.reason, 'deterministic_failure');
});

test('attempt cap blocks fourth rerun', () => {
  const ann = readFixture('runner-lost-annotations.txt');
  const d = evaluateTransientRematch({ annotations: ann, runAttempt: MAX_REMATCH_ATTEMPTS });
  assert.equal(d.rematch, false);
  assert.equal(d.reason, 'attempt_cap');
});

test('backoff blocks early rematch', () => {
  const ann = readFixture('runner-lost-annotations.txt');
  const d = evaluateTransientRematch({
    annotations: ann,
    runAttempt: 2,
    msSincePreviousAttempt: 1_000,
  });
  assert.equal(d.rematch, false);
  assert.equal(d.reason, 'backoff');
});

test('rematchSleepMsBeforeRerun aligns with REMATCH_BACKOFF_MS', () => {
  assert.equal(rematchSleepMsBeforeRerun(1), 0);
  assert.equal(rematchSleepMsBeforeRerun(2), REMATCH_BACKOFF_MS[1]);
});

test('transient rematch workflow advertises cap and backoff', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ci-transient-rematch.yml'),
    'utf8',
  );
  assert.match(wf, /MAX_REMATCH_ATTEMPTS|attempt.*3|run_attempt/);
  assert.match(wf, /sleep|backoff|BACKOFF/i);
});

test('ci-transient-rematch checks out trusted github.sha tools tree, not actions tag', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/ci-transient-rematch.yml'),
    'utf8',
  );
  assert.match(wf, /ref:\s*\$\{\{\s*github\.sha\s*\}\}/);
  assert.doesNotMatch(wf, /ref:\s*actions\/v0\.2\.71/);
  assert.doesNotMatch(wf, /ref:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha/);
});