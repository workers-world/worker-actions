#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DRAFT_MERGE_REFUSAL_MARKER,
  GRAPHQL_CONNECTION_TIMEOUT_MARKER,
  GRAPHQL_PLATFORM_TRANSIENT_MARKER,
  GRAPHQL_TLS_HANDSHAKE_MARKER,
  MERGE_TLS_BACKOFF_SECONDS,
  MERGE_TLS_MAX_ATTEMPTS,
  evaluateMergeAttemptFailure,
  isDraftMergeRefusal,
  isGithubGraphqlConnectionTimeoutError,
  isGithubGraphqlPlatformTransientError,
  isNeverSentGithubGraphqlError,
  isRetryableGithubGraphqlError,
  mergeTlsBackoffSecondsBeforeAttempt,
  shouldReconcileMergeAfterFailure,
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
  assert.equal(
    isRetryableGithubGraphqlError(
      'Post "https://api.github.com/graphql": read tcp 172.30.0.2:52738->198.18.128.2:443: read: connection timed out',
    ),
    false,
  );
});

test('isGithubGraphqlConnectionTimeoutError matches graphql read timeout', () => {
  const timeout =
    'Post "https://api.github.com/graphql": read tcp 172.30.0.2:52738->198.18.128.2:443: read: connection timed out';
  assert.equal(isGithubGraphqlConnectionTimeoutError(timeout), true);
  assert.equal(
    isGithubGraphqlConnectionTimeoutError(
      'Post "https://api.github.com/graphql": read tcp i/o timeout',
    ),
    true,
  );
  assert.equal(isGithubGraphqlConnectionTimeoutError('TLS handshake timeout'), false);
  assert.equal(
    isGithubGraphqlConnectionTimeoutError(
      'Get "https://api.github.com/repos/workers-world/market-qa-agent/compare/master...dev": read tcp: connection timed out',
    ),
    false,
  );
  assert.equal(isNeverSentGithubGraphqlError(timeout), false);
});

test('shouldReconcileMergeAfterFailure covers retryable GraphQL and read timeout', () => {
  assert.equal(shouldReconcileMergeAfterFailure('TLS handshake timeout'), true);
  assert.equal(
    shouldReconcileMergeAfterFailure(
      `GraphQL: ${GRAPHQL_PLATFORM_TRANSIENT_MARKER} on 2026-12-17T09:17:27Z`,
    ),
    true,
  );
  assert.equal(
    shouldReconcileMergeAfterFailure(
      'Post "https://api.github.com/graphql": read tcp 172.30.0.2:52738->198.18.128.2:443: read: connection timed out',
    ),
    true,
  );
  assert.equal(shouldReconcileMergeAfterFailure('merge conflict'), false);
  assert.equal(shouldReconcileMergeAfterFailure('Pull Request is still a draft'), false);
});

test('evaluateMergeAttemptFailure: GraphQL read timeout is not a blind retry', () => {
  const err =
    'Post "https://api.github.com/graphql": read tcp 172.30.0.2:52738->198.18.128.2:443: read: connection timed out';
  const r = evaluateMergeAttemptFailure({ attempt: 1, errorText: err });
  assert.equal(r.action, 'fail');
  assert.equal(r.reason, 'non_retryable');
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
  assert.match(source, /should_reconcile_merge/);
  assert.match(source, /is_graphql_connection_timeout/);
  assert.match(
    source,
    new RegExp(GRAPHQL_CONNECTION_TIMEOUT_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
  assert.match(source, /MAX_ATTEMPTS=3/);
  assert.match(source, /BACKOFFS=\(0 5 15\)/);
  assert.match(source, /::notice::.*is draft/);
  assert.match(source, /already MERGED after GraphQL flake/);
  assert.match(source, /::error::gh pr merge 失败:/);
});
