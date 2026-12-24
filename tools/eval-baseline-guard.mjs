#!/usr/bin/env node
/**
 * Release PR 若改 golden / rules JSON / Qodana baseline，则不允许 auto-merge。
 * 人仍可手动合。exit 0 始终（由 workflow 读 allow_auto_merge）。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const GOLDEN_RE = /(^|\/)test\/golden\//;
const QODANA_SARIF_RE = /(^|\/)qodana\.sarif\.json$/;
const QODANA_DIR_RE = /(^|\/)\.qodana\//;
const RULES_JSON_RE = /(^|\/)rules\/[^/]+\.json$/;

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

function writeOutput(allow) {
  const out = process.env.GITHUB_OUTPUT;
  const line = `allow_auto_merge=${allow ? 'true' : 'false'}\n`;
  if (out) {
    fs.appendFileSync(out, line);
  }
  process.stdout.write(line);
}

function parseArgs(argv) {
  const args = { base: '', repoRoot: process.cwd(), files: null };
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
    }
  }
  return args;
}

const isDirect = process.argv[1] && process.argv[1].endsWith('eval-baseline-guard.mjs');
if (isDirect) {
  const args = parseArgs(process.argv);
  const files = args.files ?? gitChangedFiles(args.repoRoot, args.base);
  const result = filesBlockAutoMerge(files);
  if (!result.allowAutoMerge) {
    console.log(
      `eval-baseline-guard: skip auto-merge; hits=${result.hits.join(', ')}`,
    );
  } else {
    console.log('eval-baseline-guard: no golden/rules/qodana baseline paths');
  }
  writeOutput(result.allowAutoMerge);
}
