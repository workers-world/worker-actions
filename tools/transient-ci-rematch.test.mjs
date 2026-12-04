import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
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