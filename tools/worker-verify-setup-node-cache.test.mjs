import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  setupNodeCacheInput,
  setupNodeCacheInputBroken,
} from './lib/transient-ci-rematch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const verifyYml = path.join(root, '.github/workflows/worker-verify.yml');

test('setup-node cache: self-hosted must not enable npm cache (no truthiness trap)', () => {
  assert.equal(setupNodeCacheInputBroken('true'), 'npm', 'broken expr always yields npm');
  assert.equal(setupNodeCacheInput('true'), '');
  assert.notEqual(
    setupNodeCacheInput('true'),
    false,
    'must not return boolean false (setup-node@v7 rejects it)',
  );
  assert.equal(setupNodeCacheInput('false'), 'npm');
});

test('worker-verify.yml setup-node cache expression uses self-hosted-safe form', () => {
  const source = fs.readFileSync(verifyYml, 'utf8');
  assert.match(
    source,
    /cache:\s*\$\{\{\s*env\.VERIFY_ON_SELF_HOSTED\s*!=\s*'true'\s*&&\s*'npm'\s*\|\|\s*''\s*\}\}/,
  );
  assert.match(
    source,
    /package-manager-cache:\s*\$\{\{\s*env\.VERIFY_ON_SELF_HOSTED\s*!=\s*'true'\s*\}\}/,
  );
  assert.doesNotMatch(
    source,
    /VERIFY_ON_SELF_HOSTED\s*==\s*'true'\s*&&\s*false\s*\|\|\s*'npm'/,
  );
});