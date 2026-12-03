import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'gh-run-annotations.mjs');

function runAnnotations(env) {
  return execFileSync(process.execPath, [script], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      ...env,
    },
  });
}

const baseEnv = {
  GITHUB_REPOSITORY: 'workers-world/deploy-tracker-worker',
  GITHUB_RUN_ID: '47096418378',
};

test('skips when no GITHUB_TOKEN or GH_TOKEN', () => {
  const out = runAnnotations({ ...baseEnv });
  assert.match(out, /缺少 GITHUB_TOKEN/);
});

test('does not skip missing-token message when GH_TOKEN is set', () => {
  const out = runAnnotations({ ...baseEnv, GH_TOKEN: 'ghs_test_token' });
  assert.doesNotMatch(out, /缺少 GITHUB_TOKEN/);
});

test('does not skip missing-token message when GITHUB_TOKEN is set', () => {
  const out = runAnnotations({ ...baseEnv, GITHUB_TOKEN: 'ghs_test_token' });
  assert.doesNotMatch(out, /缺少 GITHUB_TOKEN/);
});

test('worker-ci-transient-rematch Collect step sets annotation env vars', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const wf = fs.readFileSync(
    path.join(root, '.github/workflows/worker-ci-transient-rematch.yml'),
    'utf8',
  );
  const collect = wf.match(/Collect run annotations[\s\S]*?run:\s*\|/);
  assert.ok(collect, 'expected Collect run annotations step');
  const block = collect[0];
  assert.match(block, /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
  assert.match(block, /GITHUB_REPOSITORY:\s*\$\{\{\s*github\.repository\s*\}\}/);
  assert.match(block, /GITHUB_RUN_ID:\s*\$\{\{\s*github\.run_id\s*\}\}/);
});