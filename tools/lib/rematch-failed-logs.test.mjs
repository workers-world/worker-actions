import assert from 'node:assert/strict';
import test from 'node:test';
import { failedJobLogsGhArgs, mergeAnnotationsWithFailedLogs } from './rematch-failed-logs.mjs';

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
