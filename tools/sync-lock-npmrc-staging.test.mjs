import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const realGit = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const BRANCH = 'dev_00_01_00';
const COMMIT_STEP = '- name: Commit healed package-lock.json';

function readCommitStep(workflow) {
  const lines = fs.readFileSync(path.join(root, workflow), 'utf8').split('\n');
  const start = lines.findIndex((line) => line.trim() === COMMIT_STEP);
  assert.notEqual(start, -1, `${workflow} is missing "${COMMIT_STEP}"`);
  const runAt = lines.findIndex((line, i) => i > start && line.trim() === 'run: |');
  assert.notEqual(runAt, -1, `${workflow} commit step has no run block`);
  const runIndent = lines[runAt].search(/\S/);
  const body = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() !== '' && line.search(/\S/) <= runIndent) break;
    body.push(line);
  }
  const indent = body.find((line) => line.trim() !== '').search(/\S/);
  return body.map((line) => line.slice(indent)).join('\n');
}

function setup(t, { npmrc = false } = {}) {
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'sync-lock-npmrc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = {
    ...process.env,
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.com',
  };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_CONFIG_GLOBAL']) {
    delete env[key];
  }
  const git = (cwd, ...args) =>
    execFileSync(realGit, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });

  const origin = path.join(dir, 'origin.git');
  const work = path.join(dir, 'work');
  git(dir, 'init', '-q', '--bare', '-b', BRANCH, origin);
  git(dir, 'clone', '-q', origin, work);
  git(work, 'checkout', '-q', '-b', BRANCH);
  fs.writeFileSync(path.join(work, 'package.json'), '{}\n');
  fs.writeFileSync(path.join(work, 'package-lock.json'), '{"v":1}\n');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'base');
  git(work, 'push', '-q', 'origin', `HEAD:${BRANCH}`);

  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'git'),
    `#!/usr/bin/env bash
if [ "$1" = add ] && [ -n "\${FAIL_NPMRC_ADD:-}" ]; then
  for arg in "$@"; do
    if [ "$arg" = .npmrc ]; then
      echo "fatal: simulated npmrc staging failure" >&2
      exit 128
    fi
  done
fi
exec "${realGit}" "$@"
`,
    { mode: 0o755 },
  );

  const actionRoot = path.join(dir, 'actions', 'sync-master-into-release-branch');
  const lockDir = path.join(dir, 'actions', 'package-lock-in-sync');
  fs.mkdirSync(actionRoot, { recursive: true });
  fs.mkdirSync(lockDir, { recursive: true });
  fs.writeFileSync(path.join(lockDir, 'lock-matches-package-json.mjs'), 'process.exit(1);\n');
  fs.writeFileSync(path.join(lockDir, 'refresh-package-lock.mjs'), '');

  fs.writeFileSync(path.join(work, 'package-lock.json'), '{"v":2}\n');
  if (npmrc) fs.writeFileSync(path.join(work, '.npmrc'), 'legacy-peer-deps=true\n');

  return {
    work,
    actionRoot,
    env: {
      ...env,
      PATH: `${bin}:${process.env.PATH}`,
      SYNC_LOCK_BRANCH: BRANCH,
      NODE_AUTH_TOKEN: 'test-token',
    },
    headFiles: () =>
      git(work, 'show', '--name-only', '--format=', 'HEAD').split('\n').filter(Boolean).sort(),
    pushed: () => git(origin, 'rev-parse', BRANCH) === git(work, 'rev-parse', 'HEAD'),
  };
}

const targets = [
  ...[
    '.github/workflows/worker-sync-packages-lock.yml',
    '.github/workflows/worker-verify-dogfood.yml',
  ].map((workflow) => ({
    name: path.basename(workflow),
    pushes: true,
    run: (fx, extra = {}) =>
      spawnSync('bash', ['-e', '-c', readCommitStep(workflow)], {
        cwd: fx.work,
        encoding: 'utf8',
        env: { ...fx.env, ...extra },
      }),
  })),
  {
    name: 'regenerate-lock-from-package-json.sh',
    pushes: false,
    run: (fx, extra = {}) =>
      spawnSync(
        'bash',
        [
          path.join(root, '.github/actions/sync-master-into-release-branch/regenerate-lock-from-package-json.sh'),
          fx.actionRoot,
        ],
        { cwd: fx.work, encoding: 'utf8', env: { ...fx.env, ...extra } },
      ),
  },
];

for (const target of targets) {
  test(`${target.name} commits package-lock.json when .npmrc is absent`, (t) => {
    const fx = setup(t);
    const r = target.run(fx);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fx.headFiles(), ['package-lock.json']);
    if (target.pushes) assert.ok(fx.pushed());
  });

  test(`${target.name} commits .npmrc alongside package-lock.json when present`, (t) => {
    const fx = setup(t, { npmrc: true });
    const r = target.run(fx);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fx.headFiles(), ['.npmrc', 'package-lock.json']);
    if (target.pushes) assert.ok(fx.pushed());
  });

  test(`${target.name} fails when package-lock.json is missing`, (t) => {
    const fx = setup(t);
    fs.rmSync(path.join(fx.work, 'package-lock.json'));
    execFileSync(realGit, ['rm', '-q', '--cached', 'package-lock.json'], { cwd: fx.work, env: fx.env });
    const r = target.run(fx);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /package-lock\.json/);
  });

  test(`${target.name} surfaces real .npmrc staging errors`, (t) => {
    const fx = setup(t, { npmrc: true });
    const r = target.run(fx, { FAIL_NPMRC_ADD: '1' });
    assert.equal(r.status, 128);
    assert.match(r.stderr, /simulated npmrc staging failure/);
  });
}

test('no workflow or action stages .npmrc unconditionally or swallows its errors', () => {
  const offenders = [];
  for (const base of ['.github', 'templates', 'docs/templates']) {
    const dir = path.join(root, base);
    for (const entry of fs.readdirSync(dir, { recursive: true })) {
      if (!/\.(ya?ml|sh)$/.test(entry)) continue;
      const file = path.join(base, entry);
      for (const line of fs.readFileSync(path.join(root, file), 'utf8').split('\n')) {
        if (!/\bgit add\b.*\.npmrc/.test(line)) continue;
        if (/package-lock\.json|2>\s*\/dev\/null|\|\|/.test(line)) offenders.push(`${file}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
