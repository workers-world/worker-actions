import assert from 'node:assert/strict';
import test from 'node:test';
import { filesBlockAutoMerge, pathTouchesEvalBaseline } from './eval-baseline-guard.mjs';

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
