/**
 * Release auto-merge 守卫：草稿 skip、GraphQL 瞬时错误有界重试（WW-1080 / #352 / WW-1580）。
 * 与 worker-release-auto-merge.yml 步骤内 bash 字面量保持一致（契约测试核对）。
 */

/** 首次 + 最多 2 次重试。 */
export const MERGE_TLS_MAX_ATTEMPTS = 3;

/** 第 n 次尝试前的 sleep 秒（attempt 1 为 0）。与 YAML BACKOFFS 对齐。 */
export const MERGE_TLS_BACKOFF_SECONDS = [0, 5, 15];

/** YAML / annotations 契约标记：草稿拒绝。 */
export const DRAFT_MERGE_REFUSAL_MARKER = 'Pull Request is still a draft';

/** YAML / annotations 契约标记：GraphQL TLS handshake（请求未发出）。 */
export const GRAPHQL_TLS_HANDSHAKE_MARKER = 'TLS handshake timeout';

/**
 * YAML / annotations 契约标记：GitHub GraphQL 平台瞬时错误（请求可能已到服务端）。
 * 例：`GraphQL: Something went wrong while executing your query on …`
 */
export const GRAPHQL_PLATFORM_TRANSIENT_MARKER = 'Something went wrong while executing your query';

/**
 * YAML / annotations 契约标记：GraphQL 读超时（mutation 可能已生效）。
 * 例：`Post "https://api.github.com/graphql": read tcp …: read: connection timed out`
 */
export const GRAPHQL_CONNECTION_TIMEOUT_MARKER = 'connection timed out';

const DRAFT_MERGE_REFUSAL_RE = /Pull Request is still a draft/i;
const GRAPHQL_TLS_HANDSHAKE_RE = /TLS handshake timeout/i;
/** 更窄：仅 api.github.com/graphql 的 Post TLS（与票面官方日志一致）。 */
const GRAPHQL_TLS_POST_RE =
  /Post\s+"https:\/\/api\.github\.com\/graphql":\s*net\/http:\s*TLS handshake timeout/i;
const GRAPHQL_PLATFORM_TRANSIENT_RE = /Something went wrong while executing your query/i;
const GRAPHQL_API_RE = /api\.github\.com\/graphql/i;
const GRAPHQL_CONNECTION_TIMEOUT_RE = /connection timed out|i\/o timeout/i;

/**
 * @param {{ state?: string, isDraft?: boolean | string | null }} input
 * @returns {{ skip: boolean, reason: string }}
 */
export function shouldSkipMergeAsSuccess({ state, isDraft } = {}) {
  const s = String(state ?? '').trim().toUpperCase();
  if (s && s !== 'OPEN') {
    return { skip: true, reason: 'pr_not_open' };
  }
  if (parseIsDraft(isDraft)) {
    return { skip: true, reason: 'pr_is_draft' };
  }
  return { skip: false, reason: '' };
}

export function parseIsDraft(value) {
  if (value === true || value === 'true' || value === 'True') return true;
  if (value === false || value === 'false' || value === 'False' || value == null || value === '') {
    return false;
  }
  return String(value).trim().toLowerCase() === 'true';
}

export function isDraftMergeRefusal(text) {
  return DRAFT_MERGE_REFUSAL_RE.test(String(text ?? ''));
}

/**
 * never-sent：TLS handshake 发生在请求发出前，mutation 可安全重试。
 * 不含 reset / read timeout。
 */
export function isNeverSentGithubGraphqlError(text) {
  const t = String(text ?? '');
  if (GRAPHQL_TLS_POST_RE.test(t)) return true;
  if (GRAPHQL_TLS_HANDSHAKE_RE.test(t) && /api\.github\.com\/graphql/i.test(t)) {
    return true;
  }
  // 短日志 / annotations 常只剩 handshake 子串
  return GRAPHQL_TLS_HANDSHAKE_RE.test(t);
}

/**
 * GitHub GraphQL 平台瞬时故障（5xx 风格）。请求可能已到达服务端；
 * merge 重试前须 reconcile「是否已 MERGED」（与 YAML 对齐）。
 */
export function isGithubGraphqlPlatformTransientError(text) {
  return GRAPHQL_PLATFORM_TRANSIENT_RE.test(String(text ?? ''));
}

/**
 * GitHub GraphQL 读超时 / TCP connection timed out。
 * 请求可能已到达服务端；不得当作 never-sent 盲重试，merge 失败后须先 reconcile。
 */
export function isGithubGraphqlConnectionTimeoutError(text) {
  const t = String(text ?? '');
  return GRAPHQL_API_RE.test(t) && GRAPHQL_CONNECTION_TIMEOUT_RE.test(t);
}

/**
 * auto-merge 有界重试：never-sent TLS + GraphQL 平台瞬时错误。
 * 不含 connection reset / read timeout / merge conflict 等；read timeout 走 reconcile，不进本重试集。
 */
export function isRetryableGithubGraphqlError(text) {
  return isNeverSentGithubGraphqlError(text) || isGithubGraphqlPlatformTransientError(text);
}

/**
 * merge 命令失败后须再读 PR state：TLS / 平台瞬时 / GraphQL 读超时后 mutation 可能已生效。
 */
export function shouldReconcileMergeAfterFailure(text) {
  return isRetryableGithubGraphqlError(text) || isGithubGraphqlConnectionTimeoutError(text);
}

export function isGraphqlTlsHandshakeError(text) {
  return isNeverSentGithubGraphqlError(text);
}

export function countGraphqlTlsHandshakeInText(text) {
  const matches = String(text ?? '').match(/TLS handshake timeout/gi);
  return matches ? matches.length : 0;
}

/**
 * @param {{ attempt: number, errorText: string, isDraftRefusal?: boolean }} ctx
 * attempt 为已完成的尝试次数（1-based）。
 * @returns {{ action: 'success_skip_draft' | 'retry' | 'fail', reason: string }}
 */
export function evaluateMergeAttemptFailure({
  attempt,
  errorText,
  isDraftRefusal = false,
}) {
  if (isDraftRefusal || isDraftMergeRefusal(errorText)) {
    return { action: 'success_skip_draft', reason: 'still_a_draft' };
  }
  if (!isRetryableGithubGraphqlError(errorText)) {
    return { action: 'fail', reason: 'non_retryable' };
  }
  if (attempt >= MERGE_TLS_MAX_ATTEMPTS) {
    return {
      action: 'fail',
      reason: isGithubGraphqlPlatformTransientError(errorText)
        ? 'platform_attempt_cap'
        : 'tls_attempt_cap',
    };
  }
  return {
    action: 'retry',
    reason: isGithubGraphqlPlatformTransientError(errorText)
      ? 'graphql_platform'
      : 'tls_handshake',
  };
}

export function mergeTlsBackoffSecondsBeforeAttempt(attempt) {
  const idx = Math.min(Math.max(attempt - 1, 0), MERGE_TLS_BACKOFF_SECONDS.length - 1);
  return MERGE_TLS_BACKOFF_SECONDS[idx] ?? 0;
}
