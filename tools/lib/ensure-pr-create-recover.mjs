/**
 * ensure-release-pr：gh pr create 失败/挂起后的恢复判定。
 * GraphQL 读超时可能发生在 PR 已创建甚至已 auto-merge 之后；只查 open PR 会误红。
 * 与 worker-ensure-release-pr.yml「Open release PR if missing」恢复臂对齐。
 */

/**
 * @param {{
 *   openNumber?: string | number | null,
 *   mergedNumberForHead?: string | number | null,
 *   aheadBy?: string | number | null,
 * }} input
 * @returns {{ recovered: boolean, prNumber: string, reason: string }}
 */
export function recoverEnsurePrCreateFailure({
  openNumber,
  mergedNumberForHead,
  aheadBy,
} = {}) {
  const open = normalizePrNumber(openNumber);
  if (open) {
    return { recovered: true, prNumber: open, reason: 'open_pr_exists' };
  }
  const merged = normalizePrNumber(mergedNumberForHead);
  if (merged) {
    return { recovered: true, prNumber: merged, reason: 'merged_pr_for_head' };
  }
  if (String(aheadBy ?? '').trim() === '0') {
    return { recovered: true, prNumber: '', reason: 'release_already_landed' };
  }
  return { recovered: false, prNumber: '', reason: 'create_failed' };
}

export function normalizePrNumber(value) {
  const s = String(value ?? '').trim();
  return /^[1-9][0-9]*$/.test(s) ? s : '';
}

/**
 * 从 merged PR 列表里挑出 head SHA 等于当前开发轨 tip 的那条。
 * 禁止用「任意历史 merged Release」当成功，避免上一轮合入被误认。
 * @param {Array<{ number?: number | string, headRefOid?: string }> | null | undefined} prs
 * @param {string} headSha
 */
export function findMergedReleasePrForHead(prs, headSha) {
  const sha = String(headSha ?? '').trim().toLowerCase();
  if (!sha || !Array.isArray(prs)) return '';
  for (const pr of prs) {
    const oid = String(pr?.headRefOid ?? '').trim().toLowerCase();
    if (oid && oid === sha) {
      return normalizePrNumber(pr?.number);
    }
  }
  return '';
}
