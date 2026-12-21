/**
 * Rematch 在 annotation 仅有「exit code 1」时，用失败 job 日志补齐瞬时签名（如 GH API TCP 超时）。
 * 供 worker-ci-transient-rematch / 消费者 workflow_run rematch 调用。
 */
import { execFileSync } from 'node:child_process';

/**
 * `gh run view --log-failed` 的参数。必须带 --repo：tools 检到 .ww-gha 后
 * cwd git remote 是 worker-actions，不带 --repo 会打到
 * repos/workers-world/worker-actions/actions/runs/<消费仓 run> → 404。
 * @param {string | number} runId
 * @param {{ repo?: string }} [opts]
 */
export function failedJobLogsGhArgs(runId, { repo } = {}) {
  const args = ['run', 'view', String(runId), '--log-failed'];
  const resolved = String(repo || process.env.GH_REPO || process.env.GITHUB_REPOSITORY || '').trim();
  if (resolved) args.push('--repo', resolved);
  return args;
}

/** @param {string | number} runId */
export function readFailedJobLogs(runId, { maxChars = 120_000 } = {}) {
  if (runId == null || runId === '') return '';
  try {
    const out = execFileSync('gh', failedJobLogsGhArgs(runId), {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      timeout: 90_000,
    });
    if (!out) return '';
    return out.length > maxChars ? out.slice(-maxChars) : out;
  } catch {
    return '';
  }
}

/**
 * annotation 未分类时拼上失败日志，再交给 classify（catalog source=log 可命中）。
 * @param {string} annotations
 * @param {string} logs
 */
export function mergeAnnotationsWithFailedLogs(annotations, logs) {
  const ann = String(annotations ?? '');
  const body = String(logs ?? '').trim();
  if (!body) return ann;
  return `${ann}\n--- failed job logs ---\n${body}\n`;
}
