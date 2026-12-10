import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertHeadShaStillCurrent,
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

const SHA_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SHA_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('fixture runner-lost annotations are transient', () => {
  const ann = readFixture('runner-lost-annotations.txt');
  assert.equal(hasTransientAnnotation(ann), true);
  const d = evaluateTransientRematch({ annotations: ann, runAttempt: 1 });
  assert.equal(d.rematch, true);
  assert.equal(d.reason, 'ci.infra.runner.lost_communication');
  assert.equal(d.signatureId, 'ci.infra.runner.lost_communication');
});

test('fixture job timeout annotation is transient', () => {
  const ann = readFixture('runner-lost-annotations.txt');
  const withTimeout = `${ann}\n[pure-destin-gate] ERROR\nThe job has exceeded the maximum execution time of 1m0s\n`;
  const d = evaluateTransientRematch({ annotations: withTimeout, runAttempt: 1 });
  assert.equal(d.rematch, true);
  assert.ok(
    d.signatureId === 'ci.infra.runner.lost_communication' ||
      d.signatureId === 'ci.infra.job.timeout',
  );
});

test('skips rematch on mixed infra + assertion (mixed_failure)', () => {
  const ann =
    '[verify] ERROR\nThe self-hosted runner lost communication with the server.\n' +
    'AssertionError: expected 1 to equal 2\n';
  const d = evaluateTransientRematch({ annotations: ann, runAttempt: 1 });
  assert.equal(d.rematch, false);
  assert.equal(d.reason, 'mixed_failure');
  assert.equal(d.vetoId, 'ci.code.test.assertion');
});

test('skips rematch when lock refresh signal present', () => {
  const ann =
    '[sync-lock] ERROR\nThe self-hosted runner lost communication with the server.\n' +
    'package-lock 未解析 package.json 中的 @workers-world 依赖\n';
  const d = evaluateTransientRematch({ annotations: ann, runAttempt: 1 });
  assert.equal(d.rematch, false);
  assert.equal(d.reason, 'mixed_failure');
  assert.ok(d.vetoId?.startsWith('ci.config.'));
});

test('blob not found is rematchable', () => {
  const d = evaluateTransientRematch({
    annotations: '[verify] ERROR\nBlobNotFound: The specified blob does not exist\n',
    runAttempt: 1,
  });
  assert.equal(d.rematch, true);
  assert.equal(d.reason, 'ci.infra.logs.blob_not_found');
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

test('sha_superseded blocks rematch', () => {
  const ann = readFixture('runner-lost-annotations.txt');
  const d = evaluateTransientRematch({
    annotations: ann,
    runAttempt: 1,
    failedHeadSha: SHA_A,
    currentHeadSha: SHA_B,
  });
  assert.equal(d.rematch, false);
  assert.equal(d.reason, 'sha_superseded');
});

test('matching sha allows rematch', () => {
  const ann = readFixture('runner-lost-annotations.txt');
  const d = evaluateTransientRematch({
    annotations: ann,
    runAttempt: 1,
    failedHeadSha: SHA_A,
    currentHeadSha: SHA_A,
  });
  assert.equal(d.rematch, true);
});

test('assertHeadShaStillCurrent', () => {
  assert.equal(assertHeadShaStillCurrent({ failedHeadSha: SHA_A, currentHeadSha: SHA_A }).ok, true);
  assert.equal(
    assertHeadShaStillCurrent({ failedHeadSha: SHA_A, currentHeadSha: SHA_B }).reason,
    'sha_superseded',
  );
  assert.equal(assertHeadShaStillCurrent({ failedHeadSha: SHA_A }).ok, true);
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

test('worker-ci-transient-rematch revalidates head sha before rerun', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ci-transient-rematch.yml'),
    'utf8',
  );
  assert.match(wf, /currentHeadSha|CURRENT_HEAD_SHA|sha_superseded/);
  assert.match(wf, /failedHeadSha|HEAD_SHA/);
});

test('worker-ci-transient-rematch gh run rerun targets caller repo from .ww-gha cwd', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ci-transient-rematch.yml'),
    'utf8',
  );
  const idx = wf.indexOf('name: Maybe rerun workflow (transient only, cap + backoff)');
  assert.notEqual(idx, -1, 'expected Maybe rerun workflow step');
  const rerunStep = wf.slice(idx);
  assert.match(rerunStep, /working-directory:\s*\.ww-gha/);
  const namesCallerRepo =
    /GH_REPO:\s*\$\{\{\s*github\.repository\s*\}\}/.test(rerunStep) ||
    /['"]run['"]\s*,\s*['"]rerun['"][\s\S]*['"]-R['"]/.test(rerunStep);
  assert.ok(
    namesCallerRepo,
    'gh run rerun from .ww-gha must set GH_REPO or pass -R for the calling repository',
  );
  assert.match(rerunStep, /gh run rerun|execFileSync\('gh', \['run', 'rerun'/);
});

test('worker-ci-transient-rematch default actions_bundle_ref contains rematch module', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ci-transient-rematch.yml'),
    'utf8',
  );
  const m = wf.match(/actions_bundle_ref:[\s\S]*?default:\s*(actions\/v[\d.]+)/);
  assert.ok(m, 'expected actions_bundle_ref default tag');
  const tag = m[1];
  assert.notEqual(tag, 'actions/v0.2.71', 'v0.2.71 predates tools/lib/transient-ci-rematch.mjs');
  execSync(`git cat-file -e ${tag}:tools/lib/transient-ci-rematch.mjs`, {
    cwd: root,
    stdio: 'pipe',
  });
});

test('worker-ci rematch job pins actions_bundle_ref to tag with rematch module', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/worker-ci.yml'), 'utf8');
  const m = wf.match(/ci-transient-rematch:[\s\S]*?actions_bundle_ref:\s*(actions\/v[\d.]+)/);
  assert.ok(m, 'expected ci-transient-rematch actions_bundle_ref');
  assert.notEqual(m[1], 'actions/v0.2.71');
  execSync(`git cat-file -e ${m[1]}:tools/lib/transient-ci-rematch.mjs`, { cwd: root, stdio: 'pipe' });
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

test('ci-transient-rematch revalidates head sha before rerun', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/ci-transient-rematch.yml'),
    'utf8',
  );
  assert.match(wf, /currentHeadSha|CURRENT_HEAD_SHA|sha_superseded/);
});
