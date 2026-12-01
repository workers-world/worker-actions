/**
 * Adaptive GitHub Packages / lock shallow-sync helpers (no hardcoded package names).
 */
import fs from "node:fs";
import path from "node:path";

const WW_NPM_SPEC_RE =
  /^npm:@workers-world\/([^@]+)@([0-9]+\.[0-9]+\.[0-9]+)$/;

/** @typedef {{ key: string, spec: string, packageName: string, version: string }} WorkersWorldDep */

/**
 * @param {Record<string, unknown>} pkg
 * @returns {WorkersWorldDep[]}
 */
export function listWorkersWorldNpmPackageDeps(pkg) {
  /** @type {WorkersWorldDep[]} */
  const out = [];
  for (const section of ["dependencies", "devDependencies"]) {
    const deps = pkg[section] ?? {};
    for (const [key, spec] of Object.entries(deps)) {
      const s = String(spec ?? "");
      if (!s.includes("@workers-world/")) continue;
      const m = s.match(WW_NPM_SPEC_RE);
      if (m) {
        out.push({
          key,
          spec: s,
          packageName: m[1],
          version: m[2],
        });
      }
    }
  }
  return out;
}

/**
 * @param {Record<string, unknown>} pkg
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function validateWorkersWorldNpmSpecs(pkg) {
  for (const section of ["dependencies", "devDependencies"]) {
    const deps = pkg[section] ?? {};
    for (const [key, spec] of Object.entries(deps)) {
      const s = String(spec ?? "");
      if (!s.includes("@workers-world/")) continue;
      if (!WW_NPM_SPEC_RE.test(s)) {
        return {
          ok: false,
          message: `package.json 中 ${key} 须为 npm:@workers-world/<name>@X.Y.Z，当前: ${s}`,
        };
      }
    }
  }
  return { ok: true };
}

/** @param {string} key package.json dependency key (alias install path) */
export function workersWorldPackageLockPath(key) {
  return `node_modules/${key}`;
}

const GITHUB_PKG_RESOLVED_RE = /npm\.pkg\.github\.com\/.*\/([^/]+)\/([0-9]+\.[0-9]+\.[0-9]+)\//;

/**
 * @param {unknown} entry lock.packages[node_modules/<key>]
 * @param {string} packageName
 * @param {string} version
 */
export function lockEntryResolvedMatchesVersion(entry, packageName, version) {
  if (!entry || typeof entry !== "object") return false;
  const resolved = String(/** @type {Record<string, unknown>} */ (entry).resolved ?? "");
  if (!resolved.includes("npm.pkg.github.com")) return false;
  const need = `${packageName}/${version}/`;
  if (resolved.includes(need)) return true;
  const m = resolved.match(GITHUB_PKG_RESOLVED_RE);
  if (m && m[1] === packageName && m[2] === version) return true;
  return false;
}

/**
 * Remove lock package entries for root @workers-world deps when resolved/version
 * does not match package.json (npm install alone can leave stale tarballs).
 * @param {Record<string, unknown>} lock
 * @param {WorkersWorldDep[]} wwDeps
 * @returns {number}
 */
export function pruneStaleWorkersWorldLockPackages(lock, wwDeps) {
  const packages = /** @type {Record<string, unknown>} */ (lock.packages ?? {});
  let pruned = 0;
  for (const { key, packageName, version } of wwDeps) {
    const entryPath = workersWorldPackageLockPath(key);
    const entry = packages[entryPath];
    if (!entry) continue;
    if (lockEntryResolvedMatchesVersion(entry, packageName, version)) continue;
    const prefix = `${entryPath}/`;
    for (const p of Object.keys(packages)) {
      if (p === entryPath || p.startsWith(prefix)) {
        delete packages[p];
        pruned += 1;
      }
    }
  }
  lock.packages = packages;
  return pruned;
}

export function rootDepsInSync(pkg, lock) {
  const root = lock.packages?.[""] ?? {};
  function same(a, b) {
    const aa = a ?? {};
    const bb = b ?? {};
    const keys = new Set([...Object.keys(aa), ...Object.keys(bb)]);
    for (const k of keys) {
      if (String(aa[k] ?? "") !== String(bb[k] ?? "")) return false;
    }
    return true;
  }
  return (
    same(pkg.dependencies, root.dependencies) &&
    same(pkg.devDependencies, root.devDependencies)
  );
}

/**
 * Lock must resolve @workers-world packages from GitHub Packages at pinned versions (not file:).
 * @param {string} lockText
 * @param {WorkersWorldDep[]} wwDeps
 * @param {Record<string, unknown>} [lock]
 */
export function lockMatchesWorkersWorldPackages(lockText, wwDeps, lock) {
  if (wwDeps.length === 0) return true;
  for (const { packageName } of wwDeps) {
    if (
      lockText.includes(`"../${packageName}"`) ||
      lockText.includes(`"file:../${packageName}"`)
    ) {
      return false;
    }
  }
  if (!lock?.packages) {
    if (!lockText.includes("npm.pkg.github.com")) return false;
    for (const { packageName, version } of wwDeps) {
      if (!lockText.includes(`${packageName}/${version}/`)) return false;
    }
    return true;
  }
  for (const { key, packageName, version } of wwDeps) {
    const entry = lock.packages[workersWorldPackageLockPath(key)];
    if (!lockEntryResolvedMatchesVersion(entry, packageName, version)) {
      return false;
    }
  }
  return true;
}

/** @typedef {'ok' | 'root_deps' | 'file_link' | 'missing_github_registry' | 'stale_resolved' | 'missing_lock_entry'} ShallowLockFailureReason */

/**
 * @param {Record<string, unknown>} pkg
 * @param {string} lockText
 * @param {Record<string, unknown>} lock
 * @returns {{ ok: true } | { ok: false, reason: ShallowLockFailureReason, detail?: string }}
 */
/**
 * @param {{ ok: false, reason: ShallowLockFailureReason, detail?: string }} failure
 * @returns {string}
 */
export function shallowLockFailureMessage(failure) {
  switch (failure.reason) {
    case "root_deps":
      return "刷新后 package-lock 根依赖仍与 package.json 不一致。";
    case "file_link":
      return `package-lock 仍含 file: 指向本地 ${failure.detail ?? "SDK"}，无法解析 GitHub Packages。`;
    case "missing_github_registry":
      return "package-lock 中未见 npm.pkg.github.com 解析路径；若 @workers-world 依赖已写入 package.json，请确认 NODE_AUTH_TOKEN（read:packages）有效且对应版本已在 GitHub Packages 发布。";
    case "missing_lock_entry":
      return `package-lock 缺少 ${failure.detail ?? "根 @workers-world"} 条目；请确认 Packages 已发布且 NODE_AUTH_TOKEN（read:packages）正常。`;
    case "stale_resolved":
      return `npm install 已成功，但 package-lock 的 resolved/integrity 未跟到 package.json 中的 @workers-world 版本（${failure.detail ?? "见 lock"}）。这是 lock 刷新问题，不是 Packages 鉴权失败。`;
    default:
      return "package-lock 与 package.json 的 @workers-world 依赖不一致。";
  }
}

export function diagnoseShallowLockFailure(pkg, lockText, lock) {
  const ww = listWorkersWorldNpmPackageDeps(pkg);
  if (!rootDepsInSync(pkg, lock)) {
    return { ok: false, reason: "root_deps" };
  }
  for (const { packageName } of ww) {
    if (
      lockText.includes(`"../${packageName}"`) ||
      lockText.includes(`"file:../${packageName}"`)
    ) {
      return { ok: false, reason: "file_link", detail: packageName };
    }
  }
  if (ww.length === 0) return { ok: true };
  if (!lockText.includes("npm.pkg.github.com")) {
    return { ok: false, reason: "missing_github_registry" };
  }
  const packages = lock.packages ?? {};
  for (const { key, packageName, version } of ww) {
    const entryPath = workersWorldPackageLockPath(key);
    const entry = packages[entryPath];
    if (!entry) {
      return {
        ok: false,
        reason: "missing_lock_entry",
        detail: `${entryPath} (${packageName}@${version})`,
      };
    }
    if (!lockEntryResolvedMatchesVersion(entry, packageName, version)) {
      const resolved = String(/** @type {Record<string, unknown>} */ (entry).resolved ?? "");
      const lockVer = String(/** @type {Record<string, unknown>} */ (entry).version ?? "");
      return {
        ok: false,
        reason: "stale_resolved",
        detail: `${packageName}: package.json 要求 ${version}，lock 中 version=${lockVer || "?"}, resolved=${resolved || "(无)"}`,
      };
    }
  }
  return { ok: true };
}

/**
 * @param {Record<string, unknown>} pkg
 * @param {string} lockText
 * @param {Record<string, unknown>} lock
 */
export function shallowLockInSync(pkg, lockText, lock) {
  const ww = listWorkersWorldNpmPackageDeps(pkg);
  return (
    rootDepsInSync(pkg, lock) &&
    lockMatchesWorkersWorldPackages(lockText, ww, lock)
  );
}

/**
 * @param {string} lockText
 * @param {WorkersWorldDep[]} wwDeps
 */
export function lockHasFileLinkToWorkersWorldPackages(lockText, wwDeps) {
  for (const { packageName } of wwDeps) {
    if (
      lockText.includes(`"../${packageName}"`) ||
      lockText.includes(`"file:../${packageName}"`)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 确保 .npmrc 含 GitHub Packages registry 与 auth 占位行。
 * 写入 ${NODE_AUTH_TOKEN} 环境变量引用而非真实 token：.npmrc 会被 sync-lock bot
 * git add 后 commit/push 到消费者分支，写真实值即泄漏；npm 在运行时从环境展开。
 */
export function ensureNpmrcForGithubPackages(cwd = process.cwd()) {
  const line = "//npm.pkg.github.com/:_authToken=";
  const npmrcPath = path.join(cwd, ".npmrc");
  if (fs.existsSync(npmrcPath)) {
    const rc = fs.readFileSync(npmrcPath, "utf8");
    if (rc.includes("npm.pkg.github.com") && rc.includes(line)) return;
  }
  fs.appendFileSync(
    npmrcPath,
    [
      "",
      "@workers-world:registry=https://npm.pkg.github.com",
      `${line}\${NODE_AUTH_TOKEN}`,
      "",
    ].join("\n"),
  );
}

export function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}
