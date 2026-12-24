#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ACTIONS_BUMP_MANIFEST_GUARD_PATHS,
  assertActionsPinBumpLeavesManifestsUnchanged,
  assertActionsPinBumpOnlyTouchesWorkflows,
  buildAuthenticatedRepoUrl,
  buildBotHeadPushLeaseFlags,
  GIT_PUSH_MAX_ATTEMPTS,
  HEAD_BRANCH,
  gitPushBackoffMs,
  isRetryableGitPushError,
  retryGitPush,
  snapshotActionsBumpManifestGuards,
} from "./bump-consumer.mjs";
import {
  buildDispositionCommentBody,
  buildPhase2PrBody,
  compareActionsTags,
  maxOuterWorkflowPinTag,
  parseBumpTitleTag,
} from "./fleet-pin-gate.mjs";

test("buildBotHeadPushLeaseFlags: explicit lease when remote bot head exists", () => {
  const flags = buildBotHeadPushLeaseFlags(HEAD_BRANCH, "abc123deadbeef");
  assert.deepEqual(flags, [
    `--force-with-lease=refs/heads/${HEAD_BRANCH}:abc123deadbeef`,
  ]);
});

test("buildBotHeadPushLeaseFlags: plain push when remote bot head absent", () => {
  assert.deepEqual(buildBotHeadPushLeaseFlags(HEAD_BRANCH, null), []);
  assert.deepEqual(buildBotHeadPushLeaseFlags(HEAD_BRANCH, undefined), []);
});

test("compareActionsTags orders semver tags", () => {
  assert.equal(compareActionsTags("actions/v0.2.10", "actions/v0.2.9"), 1);
  assert.equal(compareActionsTags("actions/v0.2.9", "actions/v0.2.10"), -1);
  assert.equal(compareActionsTags("actions/v1.0.0", "actions/v1.0.0"), 0);
});

test("parseBumpTitleTag extracts actions tag from bump PR title", () => {
  assert.equal(
    parseBumpTitleTag("chore: bump worker-actions pins to actions/v0.2.43"),
    "actions/v0.2.43",
  );
  assert.equal(parseBumpTitleTag("chore: something else"), null);
});

test("buildPhase2PrBody documents Phase 2 auto-merge", () => {
  const body = buildPhase2PrBody({
    tagName: "actions/v0.2.43",
    fileRelPaths: [".github/workflows/ci.yml"],
    totalReplacements: 3,
  });
  assert.match(body, /Phase 2/);
  assert.match(body, /auto-merge \(squash\)/);
  assert.doesNotMatch(body, /No auto-merge/);
});

test("buildDispositionCommentBody includes disposition superseded", () => {
  const body = buildDispositionCommentBody({
    disposition: "superseded",
    targetTag: "actions/v0.2.43",
    prTitleTag: "actions/v0.2.33",
  });
  assert.match(body, /disposition: superseded/);
});

test("maxOuterWorkflowPinTag finds highest outer pin on default branch workflows", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "outer-pin-"));
  const wf = path.join(root, ".github", "workflows");
  fs.mkdirSync(wf, { recursive: true });
  fs.writeFileSync(
    path.join(wf, "a.yml"),
    "uses: workers-world/worker-actions/.github/workflows/a.yml@actions/v0.2.40\n",
  );
  fs.writeFileSync(
    path.join(wf, "b.yml"),
    "uses: workers-world/worker-actions/.github/workflows/b.yml@actions/v0.2.41\n",
  );
  assert.equal(maxOuterWorkflowPinTag(wf), "actions/v0.2.41");
});

test("maxOuterWorkflowPinTag ignores SHA-only outer pins", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "outer-pin-sha-"));
  const wf = path.join(root, ".github", "workflows");
  fs.mkdirSync(wf, { recursive: true });
  fs.writeFileSync(
    path.join(wf, "ci.yml"),
    "uses: workers-world/worker-actions/.github/workflows/worker-ci.yml@b5e39e64f9f2fc3920cf5b9e0c76900364d177cc\n",
  );
  assert.equal(maxOuterWorkflowPinTag(wf), null);
});

test("assertActionsPinBumpLeavesManifestsUnchanged: rejects package.json drift", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "manifest-guard-"));
  const pkgPath = path.join(root, "package.json");
  fs.writeFileSync(
    pkgPath,
    JSON.stringify({
      dependencies: {
        framework_sdk_worker: "npm:@workers-world/framework_sdk_worker@0.4.63",
      },
    }),
  );
  const before = snapshotActionsBumpManifestGuards(root);
  fs.writeFileSync(
    pkgPath,
    JSON.stringify({
      dependencies: {
        framework_sdk_worker: "npm:@workers-world/framework_sdk_worker@0.4.64",
      },
    }),
  );
  assert.throws(
    () => assertActionsPinBumpLeavesManifestsUnchanged(root, before),
    /must not modify package\.json/,
  );
});

test("assertActionsPinBumpLeavesManifestsUnchanged: pass when manifests unchanged", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "manifest-guard-ok-"));
  fs.writeFileSync(
    path.join(root, "package.json"),
    '{"dependencies":{"framework_sdk_worker":"npm:@workers-world/framework_sdk_worker@0.4.63"}}',
  );
  const before = snapshotActionsBumpManifestGuards(root);
  assert.doesNotThrow(() =>
    assertActionsPinBumpLeavesManifestsUnchanged(root, before),
  );
  assert.equal(ACTIONS_BUMP_MANIFEST_GUARD_PATHS.includes("package-lock.json"), true);
});

test("assertActionsPinBumpOnlyTouchesWorkflows: rejects paths outside workflows", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wf-scope-"));
  const pkg = path.join(root, "package.json");
  assert.throws(
    () => assertActionsPinBumpOnlyTouchesWorkflows(root, [pkg]),
    /out of scope/,
  );
});

test("buildAuthenticatedRepoUrl: x-access-token embed (private consumer clone/push)", () => {
  const url = buildAuthenticatedRepoUrl("workers-world/browser_run", "fake-app-token");
  assert.equal(
    url,
    "https://x-access-token:fake-app-token@github.com/workers-world/browser_run.git",
  );
  assert.doesNotMatch(url, /^https:\/\/github\.com\//);
});

test("isRetryableGitPushError: GitHub 5xx yes, auth/non-fast-forward no", () => {
  assert.equal(isRetryableGitPushError("remote: Internal Server Error"), true);
  assert.equal(
    isRetryableGitPushError(
      "remote: Internal Server Error\n ! [remote rejected] chore/bump -> chore/bump (Internal Server Error)\nerror: failed to push some refs to 'https://github.com/workers-world/fund-monitor-worker.git'",
    ),
    true,
  );
  assert.equal(isRetryableGitPushError("The remote end hung up unexpectedly"), true);
  assert.equal(isRetryableGitPushError("HTTP 503"), true);
  assert.equal(
    isRetryableGitPushError("fatal: unable to access 'https://github.com/x.git/': The requested URL returned error: 502"),
    true,
  );
  assert.equal(isRetryableGitPushError("Authentication failed"), false);
  assert.equal(isRetryableGitPushError("non-fast-forward"), false);
  assert.equal(
    isRetryableGitPushError(
      " ! [rejected] chore/bump -> chore/bump (non-fast-forward)\nerror: failed to push some refs",
    ),
    false,
  );
});

test("retryGitPush: retries 503 then succeeds; auth fails immediately", () => {
  let n = 0;
  const sleeps = [];
  const ok = retryGitPush(
    () => {
      n += 1;
      if (n < 3) {
        throw new Error("git push failed (128): remote: Internal Server Error");
      }
      return "pushed";
    },
    { sleep: (ms) => sleeps.push(ms) },
  );
  assert.equal(ok, "pushed");
  assert.equal(n, 3);
  assert.deepEqual(sleeps, [gitPushBackoffMs(0), gitPushBackoffMs(1)]);

  let authTries = 0;
  assert.throws(
    () =>
      retryGitPush(
        () => {
          authTries += 1;
          throw new Error("git push failed (128): Authentication failed");
        },
        { sleep: () => {} },
      ),
    /Authentication failed/,
  );
  assert.equal(authTries, 1);
});

test("retryGitPush: gives up after max attempts", () => {
  let n = 0;
  assert.throws(
    () =>
      retryGitPush(
        () => {
          n += 1;
          throw new Error("git push failed (128): HTTP 503");
        },
        { sleep: () => {} },
      ),
    /HTTP 503/,
  );
  assert.equal(n, GIT_PUSH_MAX_ATTEMPTS);
});
