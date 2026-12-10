/**
 * 对已知瞬时 CI 注解判断是否可自动 gh run rerun（上限 + 退避）。
 * 签名权威：ci-selfheal-catalog.json；本文件只做 rematch 决策与 SHA 再校验。
 */

import {
  classifyFailureText,
  hasDeterministicFailureSignal,
  hasTransientAnnotation,
  loadCatalog,
} from './ci-selfheal-catalog.mjs';

export { hasDeterministicFailureSignal, hasTransientAnnotation, loadCatalog };

export const MAX_REMATCH_ATTEMPTS = 3;

/** 第 n 次触发 rerun 前的最小间隔（attempt 1 无需等待）。 */
export const REMATCH_BACKOFF_MS = [0, 90_000, 300_000];

/**
 * @deprecated 请用 catalog；保留导出供旧测试/对照。
 * 由 loadCatalog 派生，勿再手写。
 */
export function listLegacyTransientMarkers() {
  return loadCatalog()
    .signatures.filter((s) => s.class === 'infra' && s.action === 'rerun_failed' && s.enabled)
    .filter((s) => s.match.op === 'includes')
    .map((s) => s.match.value);
}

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

/**
 * rematch 写前：失败 run 的 head SHA 必须仍是 PR（或分支）当前 tip。
 * @param {{ failedHeadSha?: string | null, currentHeadSha?: string | null }} ctx
 * @returns {{ ok: boolean, reason?: string }}
 */
export function assertHeadShaStillCurrent({ failedHeadSha, currentHeadSha } = {}) {
  const failed = String(failedHeadSha ?? '').trim().toLowerCase();
  const current = String(currentHeadSha ?? '').trim().toLowerCase();
  // 两边都未传 → 跳过本闸（单元测试 / 旧调用）
  if (!failed && !current) {
    return { ok: true };
  }
  if (!failed || !/^[0-9a-f]{40}$/.test(failed)) {
    return { ok: false, reason: 'sha_invalid' };
  }
  // 只传了 failed、未传 current → 兼容旧路径，不挡
  if (!current) {
    return { ok: true };
  }
  if (!/^[0-9a-f]{40}$/.test(current)) {
    return { ok: false, reason: 'sha_invalid' };
  }
  if (failed !== current) {
    return { ok: false, reason: 'sha_superseded' };
  }
  return { ok: true };
}

/**
 * @param {{
 *   annotations?: string,
 *   runAttempt?: number,
 *   msSincePreviousAttempt?: number | null,
 *   failedHeadSha?: string | null,
 *   currentHeadSha?: string | null,
 *   mode?: 'pr' | 'scheduled',
 * }} ctx
 * @returns {{
 *   rematch: boolean,
 *   reason: string,
 *   signatureId?: string | null,
 *   vetoId?: string | null,
 *   hits?: string[],
 * }}
 */
export function evaluateTransientRematch({
  annotations = '',
  runAttempt = 1,
  msSincePreviousAttempt = null,
  failedHeadSha = null,
  currentHeadSha = null,
  mode = 'pr',
} = {}) {
  const shaGate = assertHeadShaStillCurrent({ failedHeadSha, currentHeadSha });
  if (!shaGate.ok) {
    return {
      rematch: false,
      reason: shaGate.reason ?? 'sha_superseded',
      signatureId: null,
      vetoId: null,
      hits: [],
    };
  }

  const scheduled = mode === 'scheduled';
  const { hits, veto, rematchCandidate, primary } = classifyFailureText(annotations, {
    rematchOwners: scheduled ? ['runner'] : undefined,
  });
  const hitIds = hits.map((h) => h.id);

  // 混合失败一票否决：任意 code/config/user 命中 → 整 run 不 rematch
  if (veto) {
    return {
      rematch: false,
      reason: rematchCandidate ? 'mixed_failure' : veto.id,
      signatureId: rematchCandidate?.id ?? veto.id,
      vetoId: veto.id,
      hits: hitIds,
    };
  }

  if (!rematchCandidate) {
    return {
      rematch: false,
      reason: primary?.id === 'ci.unknown.unclassified.none'
        ? 'ci.unknown.unclassified.none'
        : 'no_transient_annotation',
      signatureId: primary?.id ?? null,
      vetoId: null,
      hits: hitIds,
    };
  }

  let cap = Number.isInteger(rematchCandidate.cap) ? rematchCandidate.cap : MAX_REMATCH_ATTEMPTS - 1;
  // scheduled：只允许 1 次额外 rerun（cap 压成 1）
  if (scheduled) {
    cap = Math.min(cap, 1);
  }
  // catalog cap = 允许的额外 rerun 次数；runAttempt 1-based，attempt>=3 等价旧 MAX
  const maxAttempt = Math.min(MAX_REMATCH_ATTEMPTS, cap + 1);
  if (runAttempt >= maxAttempt) {
    return {
      rematch: false,
      reason: 'attempt_cap',
      signatureId: rematchCandidate.id,
      vetoId: null,
      hits: hitIds,
    };
  }

  const nextAttemptIndex = runAttempt;
  const requiredWait =
    REMATCH_BACKOFF_MS[Math.min(nextAttemptIndex, REMATCH_BACKOFF_MS.length - 1)] ?? 0;
  if (
    requiredWait > 0 &&
    msSincePreviousAttempt != null &&
    Number.isFinite(msSincePreviousAttempt) &&
    msSincePreviousAttempt < requiredWait
  ) {
    return {
      rematch: false,
      reason: 'backoff',
      signatureId: rematchCandidate.id,
      vetoId: null,
      hits: hitIds,
    };
  }

  return {
    rematch: true,
    reason: rematchCandidate.id,
    signatureId: rematchCandidate.id,
    vetoId: null,
    hits: hitIds,
  };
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
