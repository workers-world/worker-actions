/**
 * 对已知瞬时 CI 注解判断是否可自动 gh run rerun（上限 + 退避）。
 * 与 worker-ci-transient-rematch.yml / worker-ci-failure-comment rematch job 对齐。
 */

export const MAX_REMATCH_ATTEMPTS = 3;

/** 第 n 次触发 rerun 前的最小间隔（attempt 1 无需等待）。 */
export const REMATCH_BACKOFF_MS = [0, 90_000, 300_000];

export const TRANSIENT_ANNOTATION_MARKERS = [
  'The job has exceeded the maximum execution time of 1m0s',
  'The self-hosted runner lost communication with the server',
];

/** 命中则禁止自动 rematch（确定性失败）。 */
export const DETERMINISTIC_FAILURE_RES = [
  /AssertionError/i,
  /\bnpm test\b.*\bfail/i,
  /Tests?:\s+\d+\s+failed/i,
  /lock-?refresh/i,
  /package-lock.*package\.json/i,
  /package\.json.*package-lock/i,
  /未解析.*@workers-world/i,
  /does not match.*package\.json/i,
  /LOCK_.*MISMATCH/i,
];

/**
 * GitHub Actions 与 setup-node 的 cache 输入（修正 #213 真值陷阱）。
 * @param {string} verifyOnSelfHosted 'true' | 'false'
 */
/** @returns {'npm' | ''} setup-node@v7 不接受布尔 false 作 cache（会得到 Caching for 'false' is not supported） */
export function setupNodeCacheInput(verifyOnSelfHosted) {
  return verifyOnSelfHosted !== 'true' ? 'npm' : '';
}

/** @deprecated 错误写法，用于回归测试 */
export function setupNodeCacheInputBroken(verifyOnSelfHosted) {
  const left = verifyOnSelfHosted === 'true' && false;
  return left || 'npm';
}

export function hasTransientAnnotation(annotations) {
  const text = String(annotations ?? '');
  return TRANSIENT_ANNOTATION_MARKERS.some((m) => text.includes(m));
}

export function hasDeterministicFailureSignal(annotations) {
  const text = String(annotations ?? '');
  return DETERMINISTIC_FAILURE_RES.some((re) => re.test(text));
}

/**
 * @param {{
 *   annotations?: string,
 *   runAttempt?: number,
 *   msSincePreviousAttempt?: number | null,
 *   nowMs?: number,
 * }} ctx
 * @returns {{ rematch: boolean, reason: string }}
 */
export function evaluateTransientRematch({
  annotations = '',
  runAttempt = 1,
  msSincePreviousAttempt = null,
}) {
  if (!hasTransientAnnotation(annotations)) {
    return { rematch: false, reason: 'no_transient_annotation' };
  }
  if (hasDeterministicFailureSignal(annotations)) {
    return { rematch: false, reason: 'deterministic_failure' };
  }
  if (runAttempt >= MAX_REMATCH_ATTEMPTS) {
    return { rematch: false, reason: 'attempt_cap' };
  }
  const nextAttemptIndex = runAttempt; // rerun 后 attempt+1
  const requiredWait =
    REMATCH_BACKOFF_MS[Math.min(nextAttemptIndex, REMATCH_BACKOFF_MS.length - 1)] ?? 0;
  if (
    requiredWait > 0 &&
    msSincePreviousAttempt != null &&
    Number.isFinite(msSincePreviousAttempt) &&
    msSincePreviousAttempt < requiredWait
  ) {
    return { rematch: false, reason: 'backoff' };
  }
  return { rematch: true, reason: 'transient_ok' };
}

/**
 * @param {number} runAttempt 当前 run_attempt（1-based）
 * @returns {number} 若需 rematch，rerun 前应 sleep 的毫秒数
 */
export function rematchSleepMsBeforeRerun(runAttempt) {
  if (runAttempt <= 1) return 0;
  const idx = Math.min(runAttempt - 1, REMATCH_BACKOFF_MS.length - 1);
  return REMATCH_BACKOFF_MS[idx] ?? 0;
}