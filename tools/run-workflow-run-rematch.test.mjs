import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectAnnotationsWithCheckRunFallback,
  confirmFailedRunBelongsToRepo,
  resolveRematchRepo,
} from './run-workflow-run-rematch.mjs';

test('resolveRematchRepo prefers GH_REPO over GITHUB_REPOSITORY', () => {
  assert.equal(
    resolveRematchRepo({ GH_REPO: 'workers-world/sch2', GITHUB_REPOSITORY: 'workers-world/worker-actions' }),
    'workers-world/sch2',
  );
  assert.equal(resolveRematchRepo({ GITHUB_REPOSITORY: 'workers-world/mok1' }), 'workers-world/mok1');
});

test('confirmFailedRunBelongsToRepo rejects fork / other repo / non-failure', () => {
  const ok = confirmFailedRunBelongsToRepo('workers-world/mok1', '1', '1', {
    execFileSync: () =>
      JSON.stringify({
        repo: 'workers-world/mok1',
        conclusion: 'failure',
        head_fork: false,
        head_repo: 'workers-world/mok1',
        head_branch: 'dev_00_01_00',
        run_attempt: 1,
      }),
  });
  assert.equal(ok.headBranch, 'dev_00_01_00');

  assert.throws(() =>
    confirmFailedRunBelongsToRepo('workers-world/mok1', '1', '1', {
      execFileSync: () =>
        JSON.stringify({
          repo: 'workers-world/mok1',
          conclusion: 'failure',
          head_fork: true,
          head_repo: 'evil/fork',
          head_branch: 'x',
          run_attempt: 1,
        }),
    }),
  );
});

test('collectAnnotationsWithCheckRunFallback fills empty collector from check-run messages', () => {
  const calls = [];
  const out = collectAnnotationsWithCheckRunFallback(
    '(本 run 无 workflow annotations)\n',
    'workers-world/market-qa-agent',
    '50739433885',
    '1',
    {
      execFileSync: (_cmd, args) => {
        calls.push(args.join(' '));
        if (String(args[1]).includes('/jobs')) return '111\n222\n';
        if (String(args[1]).includes('check-runs/111')) {
          return 'The self-hosted runner lost communication with the server.\n';
        }
        return '';
      },
    },
  );
  assert.match(out, /lost communication/);
  assert.ok(calls.some((c) => c.includes('attempts/1/jobs')));
});

test('collectAnnotationsWithCheckRunFallback keeps non-empty collector text', () => {
  const initial = '[verify] ERROR\nlost communication\n';
  const out = collectAnnotationsWithCheckRunFallback(initial, 'r', '1', '1', {
    execFileSync: () => {
      throw new Error('should not fetch fallback');
    },
  });
  assert.equal(out, initial);
});
