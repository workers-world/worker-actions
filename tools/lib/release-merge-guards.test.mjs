#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DRAFT_MERGE_REFUSAL_MARKER,
  GRAPHQL_PLATFORM_TRANSIENT_MARKER,
  GRAPHQL_TLS_HANDSHAKE_MARKER,
  MERGE_TLS_BACKOFF_SECONDS,
  MERGE_TLS_MAX_ATTEMPTS,
  evaluateMergeAttemptFailure,
  isDraftMergeRefusal,
  isGithubGraphqlPlatformTransientError,
  isNeverSentGithubGraphqlError,
  isRetryableGithubGraphqlError,
  mergeTlsBackoffSecondsBeforeAttempt,
  shouldSkipMergeAsSuccess,
} from './release-merge-guards.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mergeYml = path.join(root, '.github/workflows/worker-release-auto-merge.yml');

test('shouldSkipMergeAsSuccess: non-OPEN', () => {
  assert.deepEqual(shouldSkipMergeAsSuccess({ state: 'MERGED', isDraft: false }), {
    skip: true,
    reason: 'pr_not_open',
  });
  assert.deepEqual(shouldSkipMergeAsSuccess({ state: 'CLOSED' }), {
    skip: true,
    reason: 'pr_not_open',
  });
});

test('shouldSkipMergeAsSuccess: live isDraft', () => {
  assert.deepEqual(shouldSkipMergeAsSuccess({ state: 'OPEN', isDraft: true }), {
    skip: true,
    reason: 'pr_is_draft',
  });
  assert.deepEqual(shouldSkipMergeAsSuccess({ state: 'OPEN', isDraft: 'true' }), {
    skip: true,
    reason: 'pr_is_draft',
  });
  assert.deepEqual(shouldSkipMergeAsSuccess({ state: 'OPEN', isDraft: false }), {
    skip: false,
    reason: '',
  });
});

test('isDraftMergeRefusal matches GraphQL still a draft', () => {
  assert.equal(
    isDraftMergeRefusal('GraphQL: Pull Request is still a draft (mergePullRequest)'),
    true,
  );
  assert.equal(isDraftMergeRefusal('merge conflict'), false);
});

test('isNeverSentGithubGraphqlError matches TLS handshake only', () => {
  assert.equal(
    isNeverSentGithubGraphqlError(
      'Post "https://api.github.com/graphql": net/http: TLS handshake timeout',
    ),
    true,
  );
  assert.equal(isNeverSentGithubGraphqlError('TLS handshake timeout'), true);
  assert.equal(
    isNeverSentGithubGraphqlError('Post "https://api.github.com/graphql": read tcp i/o timeout'),
    false,
  );
  assert.equal(isNeverSentGithubGraphqlError('connection reset by peer'), false);
  assert.equal(
    isNeverSentGithubGraphqlError(
      'GraphQL: Something went wrong while executing your query on 2026-12-17T09:17:27Z',
    ),
    false,
  );
});

test('isGithubGraphqlPlatformTransientError matches platform Something went wrong', () => {
  assert.equal(
    isGithubGraphqlPlatformTransientError(
      'GraphQL: Something went wrong while executing your query on 2026-12-17T09:17:27Z. Please include `6D19:1FE49B:AC97E:12CCA5:6B23A8A6` when reporting this issue.',
    ),
    true,
  );
  assert.equal(isGithubGraphqlPlatformTransientError('TLS handshake timeout'), false);
  assert.equal(isGithubGraphqlPlatformTransientError('merge conflict'), false);
});

test('isRetryableGithubGraphqlError covers TLS and platform transient', () => {
  assert.equal(isRetryableGithubGraphqlError('TLS handshake timeout'), true);
  assert.equal(
    isRetryableGithubGraphqlError(
      `GraphQL: ${GRAPHQL_PLATFORM_TRANSIENT_MARKER} on 2026-12-17T09:17:27Z`,
    ),
    true,
  );
  assert.equal(isRetryableGithubGraphqlError('Pull Request is still a draft'), false);
});

test('evaluateMergeAttemptFailure: draft never retries', () => {
  const r = evaluateMergeAttemptFailure({
    attempt: 1,
    errorText: 'GraphQL: Pull Request is still a draft (mergePullRequest)',
  });
  assert.equal(r.action, 'success_skip_draft');
});

test('evaluateMergeAttemptFailure: TLS retries then caps', () => {
  const err =
    'Post "https://api.github.com/graphql": net/http: TLS handshake timeout';
  assert.equal(evaluateMergeAttemptFailure({ attempt: 1, errorText: err }).action, 'retry');
  assert.equal(evaluateMergeAttemptFailure({ attempt: 2, errorText: err }).action, 'retry');
  assert.equal(
    evaluateMergeAttemptFailure({ attempt: MERGE_TLS_MAX_ATTEMPTS, errorText: err }).action,
    'fail',
  );
  assert.equal(
    evaluateMergeAttemptFailure({ attempt: MERGE_TLS_MAX_ATTEMPTS, errorText: err }).reason,
    'tls_attempt_cap',
  );
});

test('evaluateMergeAttemptFailure: GraphQL platform transient retries then caps', () => {
  const err =
    'GraphQL: Something went wrong while executing your query on 2026-12-17T09:17:27Z. Please include `6D19:1FE49B:AC97E:12CCA5:6B23A8A6` when reporting this issue.';
  const r1 = evaluateMergeAttemptFailure({ attempt: 1, errorText: err });
  assert.equal(r1.action, 'retry');
  assert.equal(r1.reason, 'graphql_platform');
  assert.equal(evaluateMergeAttemptFailure({ attempt: 2, errorText: err }).action, 'retry');
  assert.equal(
    evaluateMergeAttemptFailure({ attempt: MERGE_TLS_MAX_ATTEMPTS, errorText: err }).action,
    'fail',
  );
  assert.equal(
    evaluateMergeAttemptFailure({ attempt: MERGE_TLS_MAX_ATTEMPTS, errorText: err }).reason,
    'platform_attempt_cap',
  );
});

test('mergeTlsBackoffSecondsBeforeAttempt matches table', () => {
  assert.equal(mergeTlsBackoffSecondsBeforeAttempt(1), MERGE_TLS_BACKOFF_SECONDS[0]);
  assert.equal(mergeTlsBackoffSecondsBeforeAttempt(2), MERGE_TLS_BACKOFF_SECONDS[1]);
  assert.equal(mergeTlsBackoffSecondsBeforeAttempt(3), MERGE_TLS_BACKOFF_SECONDS[2]);
});

test('worker-release-auto-merge.yml contracts: isDraft + TLS + platform + draft markers', () => {
  const source = fs.readFileSync(mergeYml, 'utf8');
  assert.match(source, /isDraft/);
  assert.match(source, new RegExp(DRAFT_MERGE_REFUSAL_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(
    source,
    new RegExp(GRAPHQL_TLS_HANDSHAKE_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
  assert.match(
    source,
    new RegExp(GRAPHQL_PLATFORM_TRANSIENT_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
  assert.match(source, /is_retryable_graphql/);
  assert.match(source, /MAX_ATTEMPTS=3/);
  assert.match(source, /BACKOFFS=\(0 5 15\)/);
  assert.match(source, /::notice::.*is draft/);
  assert.match(source, /already MERGED after GraphQL flake/);
  assert.doesNotMatch(source, /out="\$\("\$@" 2>&1\)"/);
  assert.match(source, /2>"\$err_file"/);
});

function extractRetryHelpers(source) {
  const start = source.indexOf('          MAX_ATTEMPTS=3');
  const end = source.indexOf('          set +e\n          pr_json=');
  assert.ok(start >= 0 && end > start, 'merge YAML must contain retry helpers');
  return source
    .slice(start, end)
    .split('\n')
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');
}

function runRetry(helpers, fakeBin, extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || '/tmp', 'gh-retry-'));
  const ghPath = path.join(dir, 'gh');
  fs.writeFileSync(ghPath, fakeBin, { mode: 0o755 });
  const script = `
set -euo pipefail
${helpers}
BACKOFFS=(0 0 0)
set +e
out="$(run_gh_tls_retry gh pr view 1 --json state)"
ec=$?
set -e
printf 'EC=%s\\n' "$ec"
printf 'OUT=%s\\n' "$out"
`;
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: dir, ...extraEnv },
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

test('run_gh_tls_retry: success keeps stdout JSON when gh 2.105 writes hint on stderr', () => {
  const helpers = extractRetryHelpers(fs.readFileSync(mergeYml, 'utf8'));
  const fakeBin = `#!/usr/bin/env bash
echo '{"state":"OPEN"}'
echo 'hint: if you need to wait for this pull request to be reviewed, merged, or closed before continuing, use this instead of polling:' >&2
exit 0
`;
  const result = runRetry(helpers, fakeBin, { CURSOR_AGENT: '1' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^EC=0$/m);
  const outLine = result.stdout.split('\n').find((line) => line.startsWith('OUT='));
  assert.equal(outLine, 'OUT={"state":"OPEN"}');
  assert.doesNotMatch(outLine, /hint:/);
  const parsed = JSON.parse(outLine.slice(4));
  assert.equal(parsed.state, 'OPEN');
});

test('run_gh_tls_retry: TLS on stderr is still retryable after splitting streams', () => {
  const helpers = extractRetryHelpers(fs.readFileSync(mergeYml, 'utf8'));
  const fakeBin = `#!/usr/bin/env bash
echo 'Post "https://api.github.com/graphql": net/http: TLS handshake timeout' >&2
exit 1
`;
  const result = runRetry(helpers, fakeBin);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^EC=1$/m);
  assert.match(result.stderr, /TLS handshake timeout/);
  assert.match(result.stderr, /已重试 2 次/);
});

test('run_gh_tls_retry: draft refusal on stderr still returns 2', () => {
  const helpers = extractRetryHelpers(fs.readFileSync(mergeYml, 'utf8'));
  const fakeBin = `#!/usr/bin/env bash
echo 'GraphQL: Pull Request is still a draft (mergePullRequest)' >&2
exit 1
`;
  const result = runRetry(helpers, fakeBin);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^EC=2$/m);
  assert.match(result.stdout, /Pull Request is still a draft/);
});
