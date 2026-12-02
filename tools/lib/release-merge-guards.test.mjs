#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DRAFT_MERGE_REFUSAL_MARKER,
  GRAPHQL_TLS_HANDSHAKE_MARKER,
  MERGE_TLS_BACKOFF_SECONDS,
  MERGE_TLS_MAX_ATTEMPTS,
  evaluateMergeAttemptFailure,
  isDraftMergeRefusal,
  isNeverSentGithubGraphqlError,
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

test('mergeTlsBackoffSecondsBeforeAttempt matches table', () => {
  assert.equal(mergeTlsBackoffSecondsBeforeAttempt(1), MERGE_TLS_BACKOFF_SECONDS[0]);
  assert.equal(mergeTlsBackoffSecondsBeforeAttempt(2), MERGE_TLS_BACKOFF_SECONDS[1]);
  assert.equal(mergeTlsBackoffSecondsBeforeAttempt(3), MERGE_TLS_BACKOFF_SECONDS[2]);
});

test('worker-release-auto-merge.yml contracts: isDraft + TLS + draft markers', () => {
  const source = fs.readFileSync(mergeYml, 'utf8');
  assert.match(source, /isDraft/);
  assert.match(source, new RegExp(DRAFT_MERGE_REFUSAL_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(
    source,
    new RegExp(GRAPHQL_TLS_HANDSHAKE_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
  assert.match(source, /MAX_ATTEMPTS=3/);
  assert.match(source, /BACKOFFS=\(0 5 15\)/);
  assert.match(source, /::notice::.*is draft/);
  assert.match(source, /already MERGED after TLS flake/);
});
