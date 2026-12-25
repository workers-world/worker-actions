#!/usr/bin/env node
/**
 * Release PR 若改 golden / rules JSON / Qodana baseline，则不允许 auto-merge。
 * 人仍可手动合。exit 0 始终（由 workflow 读 allow_auto_merge）。
 * 阻断时在 workflow 打 warning annotation，并由 --pr-notice 贴/更新 PR 评论（marker 去重）。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const GOLDEN_RE = /(^|\/)test\/golden\//;
const QODANA_SARIF_RE = /(^|\/)qodana\.sarif\.json$/;
const QODANA_DIR_RE = /(^|\/)\.qodana\//;
const RULES_JSON_RE = /(^|\/)rules\/[^/]+\.json$/;

/** Sticky PR comment marker（与 worker-ci-failure-comment / ai-pr-review 同模式）. */
export const EVAL_BASELINE_PR_MARKER = '<!-- workers-world-eval-baseline-guard -->';

export function pathTouchesEvalBaseline(filePath) {
  const p = String(filePath || '').replace(/\\/g, '/');
  return (
    GOLDEN_RE.test(p) ||
    QODANA_SARIF_RE.test(p) ||
    QODANA_DIR_RE.test(p) ||
    RULES_JSON_RE.test(p)
  );
}

export function filesBlockAutoMerge(files) {
  const hits = (files || []).filter((f) => pathTouchesEvalBaseline(f));
  return { allowAutoMerge: hits.length === 0, hits };
}

/** GHA workflow command 消息转义（%, CR, LF）. */
export function escapeWorkflowCommandValue(value) {
  return String(value || '')
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
}

export function buildEvalBaselineSkipWorkflowWarning(hits) {
  const list = (hits || []).join(', ');
  const message =
    `自动合入 master 已跳过：本 PR diff 触及评测基线路径（test/golden、rules/*.json、qodana.sarif.json、.qodana/）。` +
    `命中：${list || '(无)'}。CI 门禁可通过，但仍须维护者人工合并。`;
  const title = 'Eval baseline gate — auto-merge skipped';
  return `::warning title=${escapeWorkflowCommandValue(title)}::${escapeWorkflowCommandValue(message)}`;
}

export function buildEvalBaselineSkipPrCommentBody({ hits, runUrl = '' }) {
  const lines = (hits || []).map((f) => `- \`${f}\``);
  const runLine = runUrl ? `\n\n[查看本次 CI run](${runUrl})` : '';
  return `${EVAL_BASELINE_PR_MARKER}
## 已跳过自动合入 master

本 Release PR 的 diff 触及**评测基线 / 规则 JSON / Qodana baseline** 路径（WW-1821），**不会自动合入** \`master\`。**仍可人工 Review 后合并。**

**命中文件：**

${lines.join('\n')}${runLine}

_其余 CI 门禁通过后，请由维护者手动 Merge。_`;
}

function gitChangedFiles(repoRoot, baseSha) {
  const result = spawnSync('git', ['diff', '--name-only', `${baseSha}...HEAD`], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'git diff failed');
  }
  return result.stdout
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function writeScanOutputs(result) {
  const out = process.env.GITHUB_OUTPUT;
  const allowLine = `allow_auto_merge=${result.allowAutoMerge ? 'true' : 'false'}\n`;
  if (out) {
    fs.appendFileSync(out, allowLine);
    const delim = `baseline_hits_${crypto.randomUUID()}`;
    const hitsText = (result.hits || []).join('\n');
    fs.appendFileSync(out, `baseline_hits<<${delim}\n${hitsText}\n${delim}\n`);
  }
  process.stdout.write(allowLine);
}

function parseHitsEnv(raw) {
  return String(raw || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function postEvalBaselinePrNotice({ hits, repo, prNumber, runUrl, token }) {
  const body = buildEvalBaselineSkipPrCommentBody({ hits, runUrl });
  const ghEnv = { ...process.env, GH_TOKEN: token };
  const listJson = execFileSync(
    'gh',
    ['api', `repos/${repo}/issues/${prNumber}/comments`, '--paginate'],
    { encoding: 'utf8', env: ghEnv },
  );
  const comments = JSON.parse(listJson);
  const existing = comments.find((c) => c.body?.includes(EVAL_BASELINE_PR_MARKER));
  const tmpBody = path.join('/tmp', `eval-baseline-notice-body-${process.pid}.md`);
  const tmpJson = path.join('/tmp', `eval-baseline-notice-patch-${process.pid}.json`);
  fs.writeFileSync(tmpBody, body, 'utf8');
  fs.writeFileSync(tmpJson, JSON.stringify({ body }), 'utf8');
  try {
    if (existing) {
      execFileSync(
        'gh',
        [
          'api',
          '--method',
          'PATCH',
          `repos/${repo}/issues/comments/${existing.id}`,
          '--input',
          tmpJson,
        ],
        { stdio: 'inherit', env: ghEnv },
      );
      console.log(`Updated eval-baseline-guard PR comment ${existing.id}`);
    } else {
      execFileSync(
        'gh',
        ['pr', 'comment', String(prNumber), '--repo', repo, '--body-file', tmpBody],
        { stdio: 'inherit', env: ghEnv },
      );
      console.log('Created eval-baseline-guard PR comment');
    }
  } finally {
    for (const f of [tmpBody, tmpJson]) {
      try {
        fs.unlinkSync(f);
      } catch {
        /* ignore */
      }
    }
  }
}

function parseArgs(argv) {
  const args = { base: '', repoRoot: process.cwd(), files: null, prNotice: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--base') {
      args.base = argv[++i] || '';
    } else if (argv[i] === '--repo-root') {
      args.repoRoot = argv[++i] || process.cwd();
    } else if (argv[i] === '--files') {
      args.files = (argv[++i] || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (argv[i] === '--pr-notice') {
      args.prNotice = true;
    }
  }
  return args;
}

const isDirect = process.argv[1] && process.argv[1].endsWith('eval-baseline-guard.mjs');
if (isDirect) {
  const args = parseArgs(process.argv);
  if (args.prNotice) {
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
    const repo = process.env.GITHUB_REPOSITORY || '';
    const prNumber = process.env.PR_NUMBER || '';
    const runUrl = process.env.RUN_URL || '';
    const hits = parseHitsEnv(process.env.BASELINE_HITS);
    if (!token || !repo || !prNumber || !hits.length) {
      console.log('eval-baseline-guard --pr-notice: skip (missing token/repo/pr/hits)');
      process.exit(0);
    }
    postEvalBaselinePrNotice({ hits, repo, prNumber, runUrl, token });
  } else {
    const files = args.files ?? gitChangedFiles(args.repoRoot, args.base);
    const result = filesBlockAutoMerge(files);
    if (!result.allowAutoMerge) {
      console.log(
        `eval-baseline-guard: skip auto-merge; hits=${result.hits.join(', ')}`,
      );
      console.log(buildEvalBaselineSkipWorkflowWarning(result.hits));
    } else {
      console.log('eval-baseline-guard: no golden/rules/qodana baseline paths');
    }
    writeScanOutputs(result);
  }
}