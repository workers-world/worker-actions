import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  COPY_SPECS,
  evaluateCopyChange,
  extractActionsPin,
  rewriteTemplate,
} from './check-generated-workflow-copies.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rematchSpec = COPY_SPECS.find((s) => s.consumerPath.endsWith('ci-transient-rematch.yml'));
const ciSpec = COPY_SPECS.find((s) => s.consumerPath.endsWith('/ci.yml'));

function readTemplate(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('extractActionsPin reads published tag', () => {
  const text = 'uses: workers-world/worker-actions/.github/workflows/worker-ci.yml@actions/v0.2.86\n';
  assert.equal(extractActionsPin(text), 'actions/v0.2.86');
});

test('pin-only rematch bump is allowed', () => {
  const current = readTemplate('templates/ci-transient-rematch.yml');
  const bumped = current.replaceAll('@actions/v0.2.86', '@actions/v0.2.87');
  const result = evaluateCopyChange({
    spec: rematchSpec,
    oldText: current,
    newText: bumped,
    templateText: current,
    tag: 'actions/v0.2.87',
  });
  assert.equal(result.ok, true);
});

test('adding chore branches to a rematch copy is rejected', () => {
  const published = `name: CI transient rematch
on:
  workflow_run:
    branches:
      - master
      - "dev_*"
      - "cursor/**"
jobs:
  rematch:
    uses: workers-world/worker-actions/.github/workflows/worker-ci-workflow-run-rematch.yml@actions/v0.2.86
`;
  const edited = published.replace(
    '      - "cursor/**"\n',
    '      - "cursor/**"\n      - "chore/**"\n      - "bot/**"\n',
  );
  const result = evaluateCopyChange({
    spec: rematchSpec,
    oldText: published,
    newText: edited,
    templateText: published,
    tag: 'actions/v0.2.86',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'logic-edit');
  assert.match(result.message, /templates\/ci-transient-rematch\.yml/);
});

test('consumer rematch matching the published template is allowed', () => {
  const template = readTemplate('templates/ci-transient-rematch.yml');
  const synced = rewriteTemplate(template, 'actions/v0.2.86');
  const result = evaluateCopyChange({
    spec: rematchSpec,
    oldText: 'name: stale\n',
    newText: synced,
    templateText: template,
    tag: 'actions/v0.2.86',
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'matches-template');
});

test('ci.yml with-block override still matches template family', () => {
  const template = readTemplate('templates/ci-release-pr.yml');
  const overridden = rewriteTemplate(template, 'actions/v0.2.86').replace(
    '      sync_packages_lock: true\n',
    '      materialize_sdk: false\n      sync_packages_lock: true\n',
  );
  const result = evaluateCopyChange({
    spec: ciSpec,
    oldText: 'name: old\n',
    newText: overridden,
    templateText: template,
    tag: 'actions/v0.2.86',
  });
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'matches-template');
});

test('ci.yml extra job is rejected', () => {
  const template = readTemplate('templates/ci-release-pr.yml');
  const current = rewriteTemplate(template, 'actions/v0.2.86');
  const edited = `${current}  extra:\n    runs-on: ubuntu-latest\n    steps: []\n`;
  const result = evaluateCopyChange({
    spec: ciSpec,
    oldText: current,
    newText: edited,
    templateText: template,
    tag: 'actions/v0.2.86',
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /templates\/ci-release-pr\.yml/);
});

test('worker-ci runs generated-copy-guard on consumer PRs and blocks auto-merge', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/worker-ci.yml'), 'utf8');
  assert.match(wf, /generated-copy-guard:/);
  assert.match(wf, /check-generated-workflow-copies\.mjs/);
  assert.match(wf, /needs\.generated-copy-guard\.result == 'success'/);
});

test('worker-ci skips release-auto-merge when eval baseline paths change', () => {
  const wf = fs.readFileSync(path.join(root, '.github/workflows/worker-ci.yml'), 'utf8');
  assert.match(wf, /eval-baseline-guard:/);
  assert.match(wf, /eval-baseline-guard\.mjs/);
  assert.match(wf, /needs\.eval-baseline-guard\.outputs\.allow_auto_merge == 'true'/);
  assert.match(wf, /Post eval baseline skip notice on PR/);
  assert.match(wf, /eval-baseline-guard\.mjs --pr-notice/);
});

test('SHA pin is rejected', () => {
  const result = evaluateCopyChange({
    spec: rematchSpec,
    oldText: 'uses: x@actions/v0.2.86\n',
    newText: 'uses: workers-world/worker-actions/.github/workflows/worker-ci-workflow-run-rematch.yml@aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n',
    templateText: readTemplate('templates/ci-transient-rematch.yml'),
    tag: null,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'bad-pin');
});
