#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  diagnoseShallowLockFailure,
  ensureNpmrcForGithubPackages,
  listWorkersWorldNpmPackageDeps,
  lockEntryResolvedMatchesVersion,
  lockMatchesWorkersWorldPackages,
  pruneStaleWorkersWorldLockPackages,
  rootDepsInSync,
  shallowLockFailureMessage,
  shallowLockInSync,
  workersWorldPackageLockPath,
} from "../.github/actions/package-lock-in-sync/github-packages-lock.mjs";

function wwLockEntry(
  packageName,
  version,
  { resolvedVersion = version } = {},
) {
  const resolved = `https://npm.pkg.github.com/download/@workers-world/${packageName}/${resolvedVersion}/deadbeef`;
  return {
    name: `@workers-world/${packageName}`,
    version,
    resolved,
    integrity: "sha512-placeholder",
  };
}

function lockWithWwRoot(
  depKey,
  packageName,
  version,
  { resolvedVersion = version } = {},
) {
  const spec = `npm:@workers-world/${packageName}@${version}`;
  const pkg = { dependencies: { [depKey]: spec } };
  const lock = {
    name: "w",
    lockfileVersion: 3,
    packages: {
      "": { dependencies: { [depKey]: spec } },
      [workersWorldPackageLockPath(depKey)]: wwLockEntry(
        packageName,
        version,
        { resolvedVersion },
      ),
    },
  };
  const lockText = JSON.stringify(lock);
  return { pkg, lock, lockText, ww: listWorkersWorldNpmPackageDeps(pkg) };
}

test("listWorkersWorldNpmPackageDeps discovers all root npm:@workers-world/* specs", () => {
  const pkg = {
    dependencies: {
      framework_sdk_cli: "npm:@workers-world/framework_sdk_cli@0.2.12",
      chanfana: "^1.0.0",
    },
    devDependencies: {
      framework_sdk_worker: "npm:@workers-world/framework_sdk_worker@9.0.0",
    },
  };
  const deps = listWorkersWorldNpmPackageDeps(pkg);
  assert.equal(deps.length, 2);
  assert.deepEqual(deps.map((d) => d.packageName).sort(), [
    "framework_sdk_cli",
    "framework_sdk_worker",
  ]);
});

test("lockMatchesWorkersWorldPackages checks node_modules alias resolved, not tarball substring alone", () => {
  const { lock, lockText, ww } = lockWithWwRoot(
    "framework_sdk_cli",
    "framework_sdk_cli",
    "0.2.12",
  );
  assert.equal(lockMatchesWorkersWorldPackages(lockText, ww, lock), true);

  const stale = lockWithWwRoot("framework_sdk_cli", "framework_sdk_cli", "0.2.12", {
    resolvedVersion: "0.2.11",
  });
  assert.equal(
    lockMatchesWorkersWorldPackages(stale.lockText, stale.ww, stale.lock),
    false,
  );

  const wrongVer = lockWithWwRoot("framework_sdk_cli", "framework_sdk_cli", "0.2.12", {
    resolvedVersion: "0.2.10",
  });
  assert.equal(
    lockMatchesWorkersWorldPackages(wrongVer.lockText, wrongVer.ww, wrongVer.lock),
    false,
  );
});

test("shallowLockInSync combines root deps and github packages resolved paths", () => {
  const { pkg, lock, lockText } = lockWithWwRoot(
    "framework_sdk_worker",
    "framework_sdk_worker",
    "1.0.0",
  );
  assert.equal(shallowLockInSync(pkg, lockText, lock), true);
  const stale = lockWithWwRoot(
    "framework_sdk_worker",
    "framework_sdk_worker",
    "1.0.0",
    { resolvedVersion: "0.9.0" },
  );
  assert.equal(shallowLockInSync(stale.pkg, stale.lockText, stale.lock), false);
  assert.equal(rootDepsInSync(pkg, lock), true);
});

test("diagnoseShallowLockFailure distinguishes stale resolved from missing registry", () => {
  const stale = lockWithWwRoot("framework_sdk_ui", "framework_sdk_ui", "0.1.39", {
    resolvedVersion: "0.1.38",
  });
  const failure = diagnoseShallowLockFailure(stale.pkg, stale.lockText, stale.lock);
  assert.equal(failure.ok, false);
  assert.equal(failure.reason, "stale_resolved");
  assert.match(shallowLockFailureMessage(failure), /不是 Packages 鉴权失败/);
  assert.doesNotMatch(shallowLockFailureMessage(failure), /GHA_TOKEN/);

  const noGh = lockWithWwRoot("framework_sdk_ui", "framework_sdk_ui", "0.1.39");
  noGh.lock.packages[workersWorldPackageLockPath("framework_sdk_ui")] = {
    version: "0.1.39",
  };
  const noGhText = JSON.stringify(noGh.lock);
  const authish = diagnoseShallowLockFailure(noGh.pkg, noGhText, noGh.lock);
  assert.equal(authish.ok, false);
  assert.equal(authish.reason, "missing_github_registry");
  assert.match(shallowLockFailureMessage(authish), /NODE_AUTH_TOKEN/);
});

test("pruneStaleWorkersWorldLockPackages drops alias root entry and nested paths", () => {
  const stale = lockWithWwRoot("framework_sdk_ui", "framework_sdk_ui", "0.1.39", {
    resolvedVersion: "0.1.38",
  });
  stale.lock.packages["node_modules/framework_sdk_ui/node_modules/foo"] = {
    version: "1.0.0",
  };
  const ww = listWorkersWorldNpmPackageDeps(stale.pkg);
  const n = pruneStaleWorkersWorldLockPackages(stale.lock, ww);
  assert.ok(n >= 2);
  assert.equal(
    stale.lock.packages[workersWorldPackageLockPath("framework_sdk_ui")],
    undefined,
  );
  assert.equal(
    lockEntryResolvedMatchesVersion(
      {
        resolved:
          "https://npm.pkg.github.com/download/@workers-world/framework_sdk_ui/0.1.39/abc",
        version: "0.1.39",
      },
      "framework_sdk_ui",
      "0.1.39",
    ),
    true,
  );
});

test("ensureNpmrcForGithubPackages writes ${NODE_AUTH_TOKEN} placeholder, never the token value", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "npmrc-ensure-"));
  ensureNpmrcForGithubPackages(dir);
  const rc = fs.readFileSync(path.join(dir, ".npmrc"), "utf8");
  assert.ok(rc.includes("@workers-world:registry=https://npm.pkg.github.com"));
  assert.ok(rc.includes("//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}"));
  assert.ok(!/github_pat_|ghp_/.test(rc));
});

test("ensureNpmrcForGithubPackages is idempotent when auth line already present", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "npmrc-ensure-"));
  fs.writeFileSync(
    path.join(dir, ".npmrc"),
    "//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n",
  );
  ensureNpmrcForGithubPackages(dir);
  const rc = fs.readFileSync(path.join(dir, ".npmrc"), "utf8");
  assert.equal(rc.split("_authToken").length - 1, 1);
});