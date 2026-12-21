#!/usr/bin/env node
/**
 * workflow_run rematch：CI completed 后再评估瞬时失败并 gh run rerun --failed。
 * 由 worker-ci-workflow-run-rematch.yml 调用；env 入、summary/日志出。
 *
 * 必须 GH_REPO / --repo 指向调用方仓。tools 在 .ww-gha 时 cwd remote 是 worker-actions。
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  evaluateTransientRematch,
  MAX_REMATCH_ATTEMPTS,
  rematchSleepMsBeforeRerun,
} from './lib/transient-ci-rematch.mjs';
import {
  mergeAnnotationsWithFailedLogs,
  readFailedJobLogs,
} from './lib/rematch-failed-logs.mjs';

const ANNOTATION_EMPTY_RE = /无 workflow annotations|跳过 annotations|拉取 annotations/;

/**
 * @param {NodeJS.ProcessEnv} env
 */
export function resolveRematchRepo(env = process.env) {
  return String(env.GH_REPO || env.GITHUB_REPOSITORY || '').trim();
}

/**
 * @param {string} repo
 * @param {string} runId
 * @param {string} runAttempt
 * @param {{ execFileSync?: typeof execFileSync }} [deps]
 */
export function confirmFailedRunBelongsToRepo(repo, runId, runAttempt, deps = {}) {
  const exec = deps.execFileSync ?? execFileSync;
  const raw = exec(
    'gh',
    [
      'api',
      `repos/${repo}/actions/runs/${runId}`,
      '--jq',
      '{repo: .repository.full_name, conclusion: .conclusion, head_fork: .head_repository.fork, head_repo: .head_repository.full_name, head_branch: (.head_branch // ""), run_attempt: .run_attempt}',
    ],
    { encoding: 'utf8' },
  );
  const meta = JSON.parse(raw);
  if (meta.repo !== repo || meta.head_repo !== repo || meta.head_fork !== false) {
    throw new Error(`run ${runId} does not belong to same-repo non-fork ${repo}`);
  }
  if (meta.conclusion !== 'failure') {
    throw new Error(`run ${runId} conclusion is ${meta.conclusion}, expected failure`);
  }
  if (runAttempt && String(meta.run_attempt) !== String(runAttempt)) {
    throw new Error(`run ${runId} attempt ${meta.run_attempt} != ${runAttempt}`);
  }
  return { headBranch: String(meta.head_branch || '') };
}

/**
 * collector 空时按本 attempt 的 failed/cancelled job 再拉 check-run annotations。
 * lost-communication 只在 check-run annotation，不在 --log-failed。
 * @param {string} initial
 * @param {string} repo
 * @param {string} runId
 * @param {string} runAttempt
 * @param {{ execFileSync?: typeof execFileSync }} [deps]
 */
export function collectAnnotationsWithCheckRunFallback(initial, repo, runId, runAttempt, deps = {}) {
  const exec = deps.execFileSync ?? execFileSync;
  const text = String(initial ?? '');
  if (!ANNOTATION_EMPTY_RE.test(text)) return text;
  let jobIds = '';
  try {
    jobIds = exec(
      'gh',
      [
        'api',
        `repos/${repo}/actions/runs/${runId}/attempts/${runAttempt}/jobs?per_page=100`,
        '--jq',
        '.jobs[] | select(.conclusion=="failure" or .conclusion=="cancelled") | .id',
      ],
      { encoding: 'utf8' },
    );
  } catch {
    return text;
  }
  const lines = [];
  for (const jobId of jobIds.split('\n')) {
    const id = jobId.trim();
    if (!id) continue;
    try {
      const chunk = exec(
        'gh',
        [
          'api',
          `repos/${repo}/check-runs/${id}/annotations`,
          '--jq',
          '.[] | .message // empty',
        ],
        { encoding: 'utf8' },
      );
      if (chunk.trim()) lines.push(chunk.trimEnd());
    } catch {
      // fail-open：单个 job annotations 拉失败不阻断
    }
  }
  return lines.length ? `${lines.join('\n')}\n` : text;
}

function collectWorkflowAnnotations(repo, runId, env) {
  const toolsDir = path.dirname(fileURLToPath(import.meta.url));
  const collector = path.join(toolsDir, 'gh-run-annotations.mjs');
  try {
    return execFileSync(process.execPath, [collector], {
      encoding: 'utf8',
      env: {
        ...env,
        GITHUB_TOKEN: env.GITHUB_TOKEN || env.GH_TOKEN,
        GH_TOKEN: env.GH_TOKEN || env.GITHUB_TOKEN,
        GITHUB_REPOSITORY: repo,
        GITHUB_RUN_ID: runId,
      },
      timeout: 60_000,
    });
  } catch (err) {
    const out = err && typeof err === 'object' && 'stdout' in err ? String(err.stdout || '') : '';
    return out || '(拉取 annotations 失败)\n';
  }
}

function fetchBranchTip(repo, runBranch) {
  if (!runBranch) return '';
  try {
    return execFileSync(
      'gh',
      [
        'api',
        `repos/${repo}/branches/${encodeURIComponent(runBranch)}`,
        '--jq',
        '.commit.sha',
      ],
      { encoding: 'utf8' },
    ).trim();
  } catch {
    return '';
  }
}

function appendSummary(text) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) fs.appendFileSync(file, `${text}\n`);
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
export async function runWorkflowRunRematch(env = process.env) {
  const repo = resolveRematchRepo(env);
  const runId = String(env.RUN_ID || '').trim();
  const runAttempt = Number(env.RUN_ATTEMPT || '1');
  const headSha = String(env.HEAD_SHA || '').trim();
  const workflowName = String(env.WORKFLOW_NAME || '');
  const eventName = String(env.WORKFLOW_EVENT || '');

  if (!repo) throw new Error('GH_REPO / GITHUB_REPOSITORY required');
  if (!/^[0-9]+$/.test(runId)) throw new Error(`invalid run id: ${runId}`);
  if (!/^[0-9a-f]{40}$/.test(headSha)) throw new Error(`invalid head sha: ${headSha}`);

  const { headBranch } = confirmFailedRunBelongsToRepo(repo, runId, String(runAttempt));

  let annotations = collectWorkflowAnnotations(repo, runId, env);
  annotations = collectAnnotationsWithCheckRunFallback(
    annotations,
    repo,
    runId,
    String(runAttempt),
  );
  process.stdout.write(annotations.endsWith('\n') ? annotations : `${annotations}\n`);

  let msSincePrevious = null;
  if (runAttempt > 1) {
    try {
      const json = execFileSync(
        'gh',
        ['api', `repos/${repo}/actions/runs/${runId}`, '--jq', '.updated_at'],
        { encoding: 'utf8' },
      ).trim();
      msSincePrevious = Date.now() - Date.parse(json);
    } catch {
      msSincePrevious = null;
    }
  }

  let currentHeadSha = fetchBranchTip(repo, headBranch);
  const rematchMode = eventName === 'schedule' ? 'scheduled' : 'pr';
  let decision = evaluateTransientRematch({
    annotations,
    runAttempt,
    msSincePreviousAttempt: msSincePrevious,
    failedHeadSha: headSha,
    currentHeadSha: currentHeadSha || null,
    mode: rematchMode,
  });

  let usedFailedLogs = false;
  if (!decision.rematch && decision.reason === 'ci.unknown.unclassified.none') {
    const logs = readFailedJobLogs(runId);
    if (logs) {
      annotations = mergeAnnotationsWithFailedLogs(annotations, logs);
      usedFailedLogs = true;
      decision = evaluateTransientRematch({
        annotations,
        runAttempt,
        msSincePreviousAttempt: msSincePrevious,
        failedHeadSha: headSha,
        currentHeadSha: currentHeadSha || null,
        mode: rematchMode,
      });
    }
  }

  const summary = [
    '## ci-transient-rematch (workflow_run)',
    '',
    `workflow: \`${workflowName}\` event=\`${eventName || '?'}\` mode=\`${rematchMode}\` attempt ${runAttempt} / max ${MAX_REMATCH_ATTEMPTS}`,
    `signature: \`${decision.signatureId ?? ''}\` veto: \`${decision.vetoId ?? ''}\` failed_logs=${usedFailedLogs}`,
    `head_sha: \`${headSha}\` current: \`${currentHeadSha || '(unset)'}\``,
    `decision: **${decision.reason}** (rematch=${decision.rematch})`,
  ].join('\n');
  appendSummary(summary);

  if (!decision.rematch) {
    console.log(`Skip rerun: ${decision.reason}`);
    return { rematch: false, reason: decision.reason };
  }

  const sleepMs = rematchSleepMsBeforeRerun(runAttempt);
  if (sleepMs > 0) {
    console.log(`Backoff sleep ${sleepMs}ms before gh run rerun`);
    await new Promise((r) => setTimeout(r, sleepMs));
  }

  if (currentHeadSha && headBranch) {
    const tip = fetchBranchTip(repo, headBranch) || currentHeadSha;
    const again = evaluateTransientRematch({
      annotations,
      runAttempt,
      failedHeadSha: headSha,
      currentHeadSha: tip,
      mode: rematchMode,
    });
    if (!again.rematch) {
      console.log(`Skip rerun after backoff: ${again.reason}`);
      appendSummary(`\nrevalidate after backoff: **${again.reason}**\n`);
      return { rematch: false, reason: again.reason };
    }
  }

  execFileSync('gh', ['run', 'rerun', runId, '--failed', '--repo', repo], { stdio: 'inherit' });
  console.log(`Triggered gh run rerun --failed (${decision.signatureId})`);
  return { rematch: true, reason: decision.reason, signatureId: decision.signatureId };
}

const isDirect =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirect) {
  runWorkflowRunRematch().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
