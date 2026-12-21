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

test('GraphQL platform Something went wrong is rematchable (release-auto-merge)', () => {
  const d = evaluateTransientRematch({
    annotations:
      '[release-auto-merge] ERROR\nGraphQL: Something went wrong while executing your query on 2026-12-17T09:17:27Z\n',
    runAttempt: 1,
  });
  assert.equal(d.rematch, true);
  assert.equal(d.reason, 'ci.infra.github.graphql_platform_transient');
});

test('release-auto-merge GraphQL connection timed out in failed job logs is rematchable', () => {
  const d = evaluateTransientRematch({
    annotations:
      '[release-pr / release-auto-merge / merge] ERROR\ngh pr merge 失败\n--- failed job logs ---\nPost "https://api.github.com/graphql": read tcp 172.30.0.2:52738->198.18.128.2:443: read: connection timed out\n',
    runAttempt: 1,
  });
  assert.equal(d.rematch, true);
  assert.equal(d.reason, 'ci.infra.github.api_connection_timeout');
});

test('GH API connection timed out in failed job logs is rematchable', () => {
  const d = evaluateTransientRematch({
    annotations:
      '[release-pr / ensure-release-pr / ensure] ERROR\nProcess completed with exit code 1.\n--- failed job logs ---\nGet "https://api.github.com/repos/workers-world/market-qa-agent/compare/master...dev_00_06_00": read tcp 172.30.0.2:47380->198.18.128.3:443: read: connection timed out\n',
    runAttempt: 1,
  });
  assert.equal(d.rematch, true);
  assert.equal(d.reason, 'ci.infra.github.api_connection_timeout');
});

test('canceled jobs are not auto-rematchable（可能来自 concurrency cancel，勿冲掉新 CI）', () => {
  const d = evaluateTransientRematch({
    annotations: '[verify] ERROR\nError: The operation was canceled.\n',
    runAttempt: 1,
  });
  assert.equal(d.rematch, false);
});

test('scheduled mode refuses platform-owned infra (blob_not_found)', () => {
  const d = evaluateTransientRematch({
    annotations: '[verify] ERROR\nBlobNotFound: The specified blob does not exist\n',
    runAttempt: 1,
    mode: 'scheduled',
  });
  assert.equal(d.rematch, false);
});

test('scheduled mode allows runner-owned lost_communication with cap 1', () => {
  const ann = readFixture('runner-lost-annotations.txt');
  const ok = evaluateTransientRematch({ annotations: ann, runAttempt: 1, mode: 'scheduled' });
  assert.equal(ok.rematch, true);
  const capped = evaluateTransientRematch({ annotations: ann, runAttempt: 2, mode: 'scheduled' });
  assert.equal(capped.rematch, false);
  assert.equal(capped.reason, 'attempt_cap');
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
  // tip 必须取分支 API（真实 tip），不能拿固化的 run.head_sha 自证「未前进」
  assert.match(wf, /encodeURIComponent\(runBranch\)/);
  assert.doesNotMatch(wf, /'--jq',\s*'\.head_sha'/);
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
  const m = wf.match(/actions_bundle_ref:[\s\S]*?default:\s*(actions\/v[\d.]+|[0-9a-f]{40})/);
  assert.ok(m, 'expected actions_bundle_ref default tag or 40-char SHA');
  const tag = m[1];
  assert.notEqual(tag, 'actions/v0.2.71', 'v0.2.71 predates tools/lib/transient-ci-rematch.mjs');
  execSync(`git cat-file -e ${tag}:tools/lib/transient-ci-rematch.mjs`, {
    cwd: root,
    stdio: 'pipe',
  });
});

test('worker-ci rematch job pins actions_bundle_ref to tag/SHA with rematch module', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/worker-ci.yml'), 'utf8');
  const m = wf.match(
    /ci-transient-rematch:[\s\S]*?actions_bundle_ref:\s*(actions\/v[\d.]+|[0-9a-f]{40})/,
  );
  assert.ok(m, 'expected ci-transient-rematch actions_bundle_ref');
  assert.notEqual(m[1], 'actions/v0.2.71');
  assert.notEqual(m[1], 'actions/v0.2.75', 'v0.2.75 predates ci-selfheal-catalog.json');
  execSync(`git cat-file -e ${m[1]}:tools/lib/transient-ci-rematch.mjs`, { cwd: root, stdio: 'pipe' });
  execSync(`git cat-file -e ${m[1]}:tools/lib/ci-selfheal-catalog.json`, { cwd: root, stdio: 'pipe' });
});

test('worker-ci ensure-release-pr pin resolves ensure workflow with compare retry', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/worker-ci.yml'), 'utf8');
  const m = wf.match(
    /worker-ensure-release-pr\.yml@(actions\/v[\d.]+|[0-9a-f]{40})/,
  );
  assert.ok(m, 'expected ensure-release-pr pin');
  const pin = m[1];
  execSync(`git cat-file -e ${pin}:.github/workflows/worker-ensure-release-pr.yml`, {
    cwd: root,
    stdio: 'pipe',
  });
  const ensure = execSync(`git show ${pin}:.github/workflows/worker-ensure-release-pr.yml`, {
    cwd: root,
    encoding: 'utf8',
  });
  assert.match(ensure, /gh_api_jq|timeout 60 gh api/, 'ensure pin must include compare retry');
});

test('worker-ci rematch covers feature→destin as well as Release PR→master', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/worker-ci.yml'), 'utf8');
  const block = wf.match(/ci-transient-rematch:[\s\S]*?(?=\n  [a-z]|\n*$)/);
  assert.ok(block, 'expected ci-transient-rematch job block');
  const body = block[0];
  assert.match(body, /startsWith\(github\.base_ref,\s*'dev_'\)/);
  assert.match(body, /github\.base_ref == 'master'/);
  // release_track 仅用于 push ensure 臂；PR 路径不得整段硬性要求（feature head）
  const trackHits = body.match(/needs\.pure-destin-gate\.outputs\.release_track == 'true'/g) || [];
  assert.equal(trackHits.length, 1, 'release_track only on push ensure arm');
  assert.match(
    body,
    /github\.event_name == 'push'[\s\S]*needs\.pure-destin-gate\.outputs\.release_track == 'true'[\s\S]*needs\.ensure-release-pr\.result == 'failure'/,
  );
});

test('worker-ci rematch waits on release-auto-merge and rematches merge failure', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/worker-ci.yml'), 'utf8');
  const block = wf.match(/ci-transient-rematch:[\s\S]*?(?=\n  [a-z]|\n*$)/);
  assert.ok(block, 'expected ci-transient-rematch job block');
  const body = block[0];
  assert.match(body, /needs:\s*\[[^\]]*release-auto-merge/);
  assert.match(body, /needs\.release-auto-merge\.result == 'failure'/);
  assert.match(body, /merge_result:\s*\$\{\{\s*needs\.release-auto-merge\.result\s*\}\}/);
  const rematchWf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ci-transient-rematch.yml'),
    'utf8',
  );
  assert.match(rematchWf, /merge_result:/);
  assert.match(rematchWf, /inputs\.merge_result/);
});

test('worker-ci rematch covers push ensure-release-pr failure', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/worker-ci.yml'), 'utf8');
  const block = wf.match(/ci-transient-rematch:[\s\S]*?(?=\n  [a-z]|\n*$)/);
  assert.ok(block, 'expected ci-transient-rematch job block');
  const body = block[0];
  assert.match(body, /needs:\s*\[[^\]]*ensure-release-pr/);
  assert.match(body, /github\.event_name == 'push'/);
  assert.match(body, /needs\.ensure-release-pr\.result == 'failure'/);
  assert.match(body, /ensure_result:\s*\$\{\{\s*needs\.ensure-release-pr\.result\s*\}\}/);
  const rematchWf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ci-transient-rematch.yml'),
    'utf8',
  );
  assert.match(rematchWf, /ensure_result:/);
  assert.match(rematchWf, /inputs\.ensure_result/);
});

test('ensure-release-pr times out hung gh pr create and recovers if PR exists', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ensure-release-pr.yml'),
    'utf8',
  );
  assert.match(wf, /timeout 180 gh pr create/);
  assert.match(wf, /treating as success/);
});

test('ci-transient-rematch dogfood is a thin workflow_run caller', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/ci-transient-rematch.yml'),
    'utf8',
  );
  assert.match(wf, /uses:\s*\$\/\.github\/workflows\/worker-ci-workflow-run-rematch\.yml/);
  assert.match(wf, /actions_bundle_ref:\s*\$\{\{\s*github\.sha\s*\}\}/);
  assert.match(wf, /Dev-track actions pin align/);
  assert.match(wf, /WORKFLOW_EVENT|workflow_event:/);
  assert.doesNotMatch(wf, /Checkout worker-actions tools/);
  assert.doesNotMatch(wf, /evaluateTransientRematch/);
  assert.doesNotMatch(wf, /github\.event\.workflow_run\.head_sha.*actions\/checkout/);
  const lines = wf.split('\n').filter((l) => l.trim() !== '');
  assert.ok(lines.length <= 50, `dogfood caller should stay thin, got ${lines.length} non-empty lines`);
});

test('worker-ci-workflow-run-rematch checks out tools to .ww-gha and targets caller repo', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ci-workflow-run-rematch.yml'),
    'utf8',
  );
  assert.match(wf, /workflow_call:/);
  assert.match(wf, /path:\s*\.ww-gha/);
  assert.match(wf, /GH_REPO:\s*\$\{\{\s*github\.repository\s*\}\}/);
  assert.match(wf, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
  assert.match(wf, /job\.workflow_sha/);
  assert.match(wf, /node tools\/run-workflow-run-rematch\.mjs/);
  assert.doesNotMatch(wf, /ref:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha/);
  assert.doesNotMatch(wf, /workflow_run:/);
});

test('workflow-lint ignores actionlint 1.7.12 false positive on documented job.workflow_*', () => {
  const lint = fs.readFileSync(
    path.join(root, '.github/workflows/worker-workflow-lint.yml'),
    'utf8',
  );
  assert.match(
    lint,
    /-ignore 'property "workflow_\(sha\|ref\|repository\|file_path\)" is not defined in object type'/,
  );
  assert.match(lint, /IGNORE_JOB_WORKFLOW/);
  assert.match(lint, /actionlint -color "\$\{IGNORE_DOLLAR\[@\]\}" "\$\{IGNORE_JOB_WORKFLOW\[@\]\}" "\$\{IGNORE_STYLE\[@\]\}"/);
});

test('consumer ci-transient-rematch template is a thin reusable caller', () => {
  const wf = fs.readFileSync(
    path.join(root, 'templates/ci-transient-rematch.yml'),
    'utf8',
  );
  assert.match(
    wf,
    /uses:\s*workers-world\/worker-actions\/\.github\/workflows\/worker-ci-workflow-run-rematch\.yml@actions\/v/,
  );
  assert.match(wf, /workflow_run:/);
  assert.doesNotMatch(wf, /Checkout worker-actions tools/);
  assert.doesNotMatch(wf, /evaluateTransientRematch/);
});

test('workflow_run rematch script revalidates head sha, scheduled mode, --repo rerun', () => {
  const src = fs.readFileSync(path.join(root, 'tools/run-workflow-run-rematch.mjs'), 'utf8');
  assert.match(src, /currentHeadSha|fetchBranchTip/);
  assert.match(src, /encodeURIComponent\(runBranch\)/);
  assert.match(src, /revalidate after backoff/);
  assert.match(src, /mode:\s*rematchMode/);
  assert.match(src, /'--repo',\s*repo/);
  assert.match(src, /collectAnnotationsWithCheckRunFallback/);
  assert.doesNotMatch(src, /'--jq',\s*'\.head_sha'/);
});

test('worker-ci-transient-rematch soft-defers already-running rerun', () => {
  const rematchWf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ci-transient-rematch.yml'),
    'utf8',
  );
  assert.match(rematchWf, /already running\|cannot be rerun/i);
  assert.match(rematchWf, /Defer rerun: workflow still running/);
  assert.match(rematchWf, /already_running/);
  assert.match(rematchWf, /process\.exit\(0\)/);
});
