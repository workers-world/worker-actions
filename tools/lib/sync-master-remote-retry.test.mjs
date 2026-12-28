import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { classifyFailureText } from './ci-selfheal-catalog.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const actionDir = path.join(root, '.github/actions/sync-master-into-release-branch');
const realGit = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const TLS_ERROR =
  "fatal: unable to access 'https://github.com/workers-world/advisor-worker/': GnuTLS recv error (-110): The TLS connection was non-properly terminated.";

function setup(t) {
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'sync-retry-'));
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
  const git = (cwd, ...args) =>
    execFileSync(realGit, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });
  const origin = path.join(dir, 'origin.git');
  const seed = path.join(dir, 'seed');
  const work = path.join(dir, 'work');
  git(dir, 'init', '-q', '--bare', '-b', 'master', origin);
  git(dir, 'clone', '-q', origin, seed);
  git(seed, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(seed, 'push', '-q', 'origin', 'HEAD:master', 'HEAD:dev_00_19_00');
  git(seed, 'commit', '-q', '--allow-empty', '-m', 'master moves');
  git(seed, 'push', '-q', 'origin', 'HEAD:master');
  git(dir, 'clone', '-q', '-b', 'dev_00_19_00', origin, work);

  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const calls = path.join(dir, 'calls');
  fs.writeFileSync(calls, '');
  const flaky = (name) => `
if [ "${name} $1" = "\${FAIL_ON:-}" ]; then
  echo x >> "${calls}"
  if [ "$(wc -l < "${calls}")" -le "\${FAIL_TIMES:-0}" ]; then
    echo "$FAIL_MSG" >&2
    exit 128
  fi
fi`;
  fs.writeFileSync(path.join(bin, 'git'), `#!/usr/bin/env bash${flaky('git')}\nexec "${realGit}" "$@"\n`, {
    mode: 0o755,
  });
  fs.writeFileSync(
    path.join(bin, 'gh'),
    `#!/usr/bin/env bash${flaky('gh')}\necho "hint: noise" >&2\necho 1\n`,
    { mode: 0o755 },
  );
  const output = path.join(dir, 'output');
  fs.writeFileSync(output, '');

  return {
    calls: () => fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).length,
    output: () => fs.readFileSync(output, 'utf8'),
    synced: () =>
      spawnSync(realGit, ['merge-base', '--is-ancestor', 'master', 'dev_00_19_00'], { cwd: origin, env })
        .status === 0,
    run: (extra = {}) =>
      spawnSync('bash', [path.join(actionDir, 'sync.sh'), actionDir], {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...env,
          PATH: `${bin}:${process.env.PATH}`,
          RELEASE_BRANCH: 'dev_00_19_00',
          MASTER_BRANCH: 'master',
          REPO: 'workers-world/advisor-worker',
          GITHUB_OUTPUT: output,
          SYNC_RETRY_BACKOFF_SECONDS: '0',
          FAIL_MSG: TLS_ERROR,
          ...extra,
        },
      }),
  };
}

for (const target of ['git fetch', 'git pull', 'git push']) {
  test(`sync-master retries transient ${target} failure`, (t) => {
    const fx = setup(t);
    const r = fx.run({ FAIL_ON: target, FAIL_TIMES: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fx.calls(), 2);
    assert.ok(fx.synced());
    assert.match(fx.output(), /skipped=false/);
    assert.doesNotMatch(r.stderr, /GnuTLS/);
  });
}

test('sync-master retries transient gh api failure and keeps stdout clean', (t) => {
  const fx = setup(t);
  const r = fx.run({
    FAIL_ON: 'gh api',
    FAIL_TIMES: '1',
    FAIL_MSG: 'Get "https://api.github.com/repos/x/y/compare/a...b": read tcp: read: connection timed out',
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fx.calls(), 3);
  assert.ok(fx.synced());
});

test('sync-master gives up after 3 attempts and surfaces the transport error', (t) => {
  const fx = setup(t);
  const r = fx.run({ FAIL_ON: 'git fetch', FAIL_TIMES: '9' });
  assert.equal(r.status, 128);
  assert.equal(fx.calls(), 3);
  assert.match(r.stderr, /GnuTLS recv error/);
});

for (const [target, msg] of [
  ['git fetch', 'fatal: the remote end hung up unexpectedly'],
  ['git fetch', 'error: RPC failed; curl 56 Recv failure\nfatal: early EOF'],
  ['gh api', 'gh: Bad Gateway (HTTP 502)'],
]) {
  test(`exhausted ${target} retries are rematchable: ${msg.split('\n')[0]}`, (t) => {
    const fx = setup(t);
    const r = fx.run({ FAIL_ON: target, FAIL_TIMES: '9', FAIL_MSG: msg });
    assert.equal(r.status, 128);
    assert.equal(fx.calls(), 3);
    assert.equal(classifyFailureText(r.stderr).rematchCandidate?.id, 'ci.infra.git.transport_transient');
  });
}

test('sync-master does not retry auth failures', (t) => {
  const fx = setup(t);
  const r = fx.run({
    FAIL_ON: 'git push',
    FAIL_TIMES: '9',
    FAIL_MSG: "fatal: Authentication failed for 'https://github.com/x/y/'",
  });
  assert.equal(r.status, 128);
  assert.equal(fx.calls(), 1);
  assert.equal(classifyFailureText(r.stderr).rematchCandidate, null);
});
