#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  findMergedReleasePrForHead,
  recoverEnsurePrCreateFailure,
} from './ensure-pr-create-recover.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ensureYml = path.join(root, '.github/workflows/worker-ensure-release-pr.yml');

test('open PR after create timeout is success', () => {
  assert.deepEqual(
    recoverEnsurePrCreateFailure({ openNumber: '221', mergedNumberForHead: '', aheadBy: '2' }),
    { recovered: true, prNumber: '221', reason: 'open_pr_exists' },
  );
});

test('merged PR for current head after create hang is success', () => {
  assert.deepEqual(
    recoverEnsurePrCreateFailure({
      openNumber: '',
      mergedNumberForHead: 221,
      aheadBy: '0',
    }),
    { recovered: true, prNumber: '221', reason: 'merged_pr_for_head' },
  );
});

test('ahead_by=0 after create hang means release already landed', () => {
  assert.deepEqual(
    recoverEnsurePrCreateFailure({ openNumber: '', mergedNumberForHead: '', aheadBy: 0 }),
    { recovered: true, prNumber: '', reason: 'release_already_landed' },
  );
});

test('still ahead with no open/merged PR stays failed', () => {
  assert.deepEqual(
    recoverEnsurePrCreateFailure({ openNumber: '', mergedNumberForHead: '', aheadBy: '3' }),
    { recovered: false, prNumber: '', reason: 'create_failed' },
  );
});

test('findMergedReleasePrForHead ignores older release heads', () => {
  const prs = [
    { number: 218, headRefOid: 'f4001d9c707cc751be3cfc87bfaaaf2f74597dd9' },
    { number: 221, headRefOid: '417107d1f109f4ae01803f18974d16de32d842f5' },
  ];
  assert.equal(
    findMergedReleasePrForHead(prs, '417107d1f109f4ae01803f18974d16de32d842f5'),
    '221',
  );
  assert.equal(findMergedReleasePrForHead(prs, 'deadbeef'), '');
  assert.equal(findMergedReleasePrForHead(prs, ''), '');
});

test('ensure workflow recovers create hang via merged head or landed compare', () => {
  const wf = fs.readFileSync(ensureYml, 'utf8');
  assert.match(wf, /timeout -k 10 180 gh pr create/);
  assert.match(wf, /gh_pr_list_json merged/);
  assert.match(wf, /headRefOid/);
  assert.match(wf, /merged_pr_for_head/);
  assert.match(wf, /release_already_landed/);
  assert.match(wf, /timeout -k 5 60 gh pr list/);
});
