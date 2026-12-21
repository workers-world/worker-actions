import assert from 'node:assert/strict';
import test from 'node:test';
import {
  failedJobLogsGhArgs,
  mergeAnnotationsWithFailedLogs,
  stripGhaScriptEcho,
} from './rematch-failed-logs.mjs';
import { classifyFailureText } from './ci-selfheal-catalog.mjs';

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

test('stripGhaScriptEcho drops Run group so catalog markers in YAML do not classify', () => {
  const logs = [
    'merge\tUNKNOWN STEP\t2026-12-21T10:51:58.6863984Z ##[group]Run set -euo pipefail',
    'merge\tUNKNOWN STEP\t2026-12-21T10:51:58.7588363Z \u001b[36;1m#   Something went wrong while executing your query\u001b[0m',
    'merge\tUNKNOWN STEP\t2026-12-21T10:51:58.7744704Z ##[endgroup]',
    'merge\tUNKNOWN STEP\t2026-12-21T11:00:55.2922883Z ##[error]gh pr merge 失败',
    'merge\tUNKNOWN STEP\t2026-12-21T11:00:55.2959441Z Post "https://api.github.com/graphql": read tcp 172.30.0.2:52738->198.18.128.2:443: read: connection timed out',
    '',
  ].join('\n');
  const stripped = stripGhaScriptEcho(logs);
  assert.equal(stripped.includes('Something went wrong while executing your query'), false);
  assert.match(stripped, /connection timed out/);
  const merged = mergeAnnotationsWithFailedLogs(
    '[release-pr / release-auto-merge / merge] ERROR\ngh pr merge 失败\n',
    logs,
  );
  const classified = classifyFailureText(merged);
  assert.equal(classified.rematchCandidate?.id, 'ci.infra.github.api_connection_timeout');
});

test('stripGhaScriptEcho leaves merge conflict unclassified after dropping script echo', () => {
  const logs = [
    '##[group]Run set -euo pipefail',
    "printf '%s' \"$1\" | grep -qi 'Something went wrong while executing your query'",
    '##[endgroup]',
    '##[error]gh pr merge 失败',
    'GraphQL: Pull Request is not mergeable',
    '',
  ].join('\n');
  const merged = mergeAnnotationsWithFailedLogs('[merge] ERROR\ngh pr merge 失败\n', logs);
  const classified = classifyFailureText(merged);
  assert.equal(classified.rematchCandidate, null);
});

test('failedJobLogsGhArgs always passes --repo so .ww-gha cwd cannot retarget worker-actions', () => {
  const prevRepo = process.env.GH_REPO;
  const prevGh = process.env.GITHUB_REPOSITORY;
  try {
    process.env.GH_REPO = 'workers-world/market-qa-agent';
    delete process.env.GITHUB_REPOSITORY;
    assert.deepEqual(failedJobLogsGhArgs('50739433885'), [
      'run',
      'view',
      '50739433885',
      '--log-failed',
      '--repo',
      'workers-world/market-qa-agent',
    ]);
    delete process.env.GH_REPO;
    process.env.GITHUB_REPOSITORY = 'workers-world/sch2';
    assert.deepEqual(failedJobLogsGhArgs(1, { repo: 'workers-world/audit-log-worker' }).slice(-2), [
      '--repo',
      'workers-world/audit-log-worker',
    ]);
  } finally {
    if (prevRepo === undefined) delete process.env.GH_REPO;
    else process.env.GH_REPO = prevRepo;
    if (prevGh === undefined) delete process.env.GITHUB_REPOSITORY;
    else process.env.GITHUB_REPOSITORY = prevGh;
  }
});
