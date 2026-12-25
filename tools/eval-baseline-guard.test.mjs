import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EVAL_BASELINE_PR_MARKER,
  buildEvalBaselineSkipPrCommentBody,
  buildEvalBaselineSkipWorkflowWarning,
  escapeWorkflowCommandValue,
  filesBlockAutoMerge,
  pathTouchesEvalBaseline,
} from './eval-baseline-guard.mjs';

test('golden / rules / qodana paths block auto-merge', () => {
  assert.equal(pathTouchesEvalBaseline('mok1/test/golden/foo.json'), true);
  assert.equal(pathTouchesEvalBaseline('test/golden/case.ts'), true);
  assert.equal(pathTouchesEvalBaseline('rules/intake-kinds.json'), true);
  assert.equal(pathTouchesEvalBaseline('sch1/rules/intake-kinds.json'), true);
  assert.equal(pathTouchesEvalBaseline('qodana.sarif.json'), true);
  assert.equal(pathTouchesEvalBaseline('.qodana/baseline.json'), true);
  assert.equal(pathTouchesEvalBaseline('src/index.ts'), false);
  assert.equal(pathTouchesEvalBaseline('docs/rules.md'), false);
});

test('filesBlockAutoMerge is false-allow when any hit exists', () => {
  const blocked = filesBlockAutoMerge(['src/a.ts', 'test/golden/x.json']);
  assert.equal(blocked.allowAutoMerge, false);
  assert.deepEqual(blocked.hits, ['test/golden/x.json']);
  const ok = filesBlockAutoMerge(['src/a.ts', 'README.md']);
  assert.equal(ok.allowAutoMerge, true);
});

test('escapeWorkflowCommandValue escapes percent and newlines', () => {
  assert.equal(escapeWorkflowCommandValue('a%b\nc'), 'a%25b%0Ac');
});

test('buildEvalBaselineSkipWorkflowWarning is a titled GHA warning with hits', () => {
  const line = buildEvalBaselineSkipWorkflowWarning(['rules/intake-kinds.json']);
  assert.match(line, /^::warning title=/);
  assert.match(line, /rules\/intake-kinds\.json/);
  assert.match(line, /auto-merge skipped/);
  assert.match(line, /人工合并/);
});

test('buildEvalBaselineSkipPrCommentBody includes marker, reason, hits, manual merge', () => {
  const body = buildEvalBaselineSkipPrCommentBody({
    hits: ['rules/intake-kinds.json', 'test/golden/a.json'],
    runUrl: 'https://example.com/run/1',
  });
  assert.ok(body.includes(EVAL_BASELINE_PR_MARKER));
  assert.match(body, /跳过自动合入 master/);
  assert.match(body, /WW-1821/);
  assert.match(body, /`rules\/intake-kinds\.json`/);
  assert.match(body, /`test\/golden\/a\.json`/);
  assert.match(body, /仍可人工/);
  assert.match(body, /https:\/\/example\.com\/run\/1/);
});