import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findUnsupportedMatchesCalls, GHA_RUNNER_RUNS_ON_EXPR } from './gha-expression-functions.mjs';
import { PURE_DEV_BRANCH_BASH_RE } from './pure-dev-branch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowsDir = path.join(root, '.github/workflows');

test('findUnsupportedMatchesCalls flags expression matches()', () => {
  const sample = `
jobs:
  release:
    if: matches(github.head_ref, '^dev_[0-9]+_[0-9]+_[0-9]+$')
    runs-on: ubuntu-latest
`;
  const hits = findUnsupportedMatchesCalls(sample);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 4);
});

test('findUnsupportedMatchesCalls ignores comment-only matches mentions', () => {
  const sample = `
    # GHA expressions have no matches(); use bash gate.
    if: needs.pure-dev-gate.outputs.release_track == 'true'
`;
  assert.deepEqual(findUnsupportedMatchesCalls(sample), []);
});

test('workflow YAML must not call unsupported matches()', () => {
  const files = fs
    .readdirSync(workflowsDir)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort();
  assert.ok(files.length > 0, 'expected workflow files');

  const all = [];
  for (const file of files) {
    const source = fs.readFileSync(path.join(workflowsDir, file), 'utf8');
    for (const hit of findUnsupportedMatchesCalls(source)) {
      all.push(`${file}:${hit.line}: ${hit.text}`);
    }
  }
  assert.deepEqual(all, [], `unsupported matches() in workflows:\n${all.join('\n')}`);
});

test('worker-ci pure-destin-gate bash pattern stays aligned with PURE_DEV_BRANCH_BASH_RE', () => {
  const source = fs.readFileSync(path.join(workflowsDir, 'worker-ci.yml'), 'utf8');
  assert.match(
    source,
    new RegExp(
      String.raw`\[\[ "\$\{BRANCH\}" =~ ${PURE_DEV_BRANCH_BASH_RE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \]\]`,
    ),
  );
  assert.match(source, /pure-destin-gate:/);
  assert.doesNotMatch(source, /^\s+if:.*\bmatches\s*\(/m);
});

const CRITICAL_RUNS_ON_JOBS = [
  {
    file: 'worker-ci.yml',
    patterns: ['push-admission:', 'builds-correctness-gate:', 'ci-summary:'],
  },
  {
    file: 'worker-ensure-release-pr.yml',
    patterns: ['ensure:'],
  },
  {
    file: 'worker-release-auto-merge.yml',
    patterns: ['merge:'],
  },
  {
    file: 'worker-ci-failure-comment.yml',
    patterns: ['comment:'],
  },
  {
    file: 'worker-notify-release-pr-blocked.yml',
    patterns: ['notify:'],
  },
];

test('worker-ci pure-destin-gate runs on ubuntu-latest (no self-hosted slot)', () => {
  const source = fs.readFileSync(path.join(workflowsDir, 'worker-ci.yml'), 'utf8');
  const m = source.match(/pure-destin-gate:[\s\S]*?runs-on:\s*(.+)$/m);
  assert.ok(m, 'expected pure-destin-gate runs-on');
  assert.equal(m[1].trim(), 'ubuntu-latest');
  const t = source.match(/pure-destin-gate:[\s\S]*?timeout-minutes:\s*(\d+)/m);
  assert.ok(t, 'expected pure-destin-gate timeout');
  assert.ok(Number(t[1]) >= 5, 'pure-destin-gate timeout should cover peak runner queue');
});

test('release-pr critical path jobs use GHA_RUNNER runs-on expression', () => {
  for (const { file, patterns } of CRITICAL_RUNS_ON_JOBS) {
    const source = fs.readFileSync(path.join(workflowsDir, file), 'utf8');
    for (const jobKey of patterns) {
      const blockRe = new RegExp(
        `${jobKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?runs-on:\\s*(.+)$`,
        'm',
      );
      const m = source.match(blockRe);
      assert.ok(m, `${file}: expected runs-on under ${jobKey}`);
      assert.equal(
        m[1].trim(),
        GHA_RUNNER_RUNS_ON_EXPR,
        `${file} ${jobKey} runs-on must match GHA_RUNNER_RUNS_ON_EXPR`,
      );
    }
  }
  const workerCi = fs.readFileSync(path.join(workflowsDir, 'worker-ci.yml'), 'utf8');
  assert.match(
    workerCi,
    /workflow-lint:[\s\S]*?runner:\s*\$\{\{ github\.event\.repository\.private && vars\.GHA_RUNNER != '' && vars\.GHA_RUNNER \|\| 'ubuntu-latest' \}\}/,
  );
});

test('debounce_flush job uses ubuntu-latest only', () => {
  const source = fs.readFileSync(
    path.join(workflowsDir, 'worker-notify-release-pr-blocked.yml'),
    'utf8',
  );
  const m = source.match(/debounce_flush:[\s\S]*?runs-on:\s*(.+)$/m);
  assert.ok(m, 'expected debounce_flush job runs-on');
  assert.equal(m[1].trim(), 'ubuntu-latest');
});

test('flush_gate falls back when debounce_first_seen_at missing (bundle skew)', () => {
  const source = fs.readFileSync(
    path.join(workflowsDir, 'worker-notify-release-pr-blocked.yml'),
    'utf8',
  );
  assert.match(source, /first_seen="\$\{\{ steps\.meta\.outputs\.debounce_first_seen_at \}\}"/);
  assert.match(source, /save="\$\{\{ steps\.meta\.outputs\.save_debounce_at \}\}"/);
  assert.match(source, /first="\$\{first_seen:-\$\{save:-\$restored\}\}"/);
  assert.match(source, /DEBOUNCE_FIRST_SEEN_MS: \$\{\{ steps\.flush_gate\.outputs\.first_seen \}\}/);
});
