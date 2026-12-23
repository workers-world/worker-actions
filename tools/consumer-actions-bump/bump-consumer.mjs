#!/usr/bin/env node
/**
 * Consumer pin bump (org fanout via worker-consumer-actions-bump.yml matrix).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildDispositionCommentBody,
  buildPhase2PrBody,
  compareActionsTags,
  FLEET_LABEL_SUPERSEDED,
  maxOuterWorkflowPinTag,
  parseBumpTitleTag,
} from "./fleet-pin-gate.mjs";
import { rewriteWorkflowPinTree } from "./rewrite-workflow-pins.mjs";
import {
  applyFleetAutoMerge,
  loadFleetCatalog,
} from "../lib/fleet-auto-merge.mjs";

const WORKER_ACTIONS_REPO =
  process.env.WORKER_ACTIONS_REPO || "workers-world/worker-actions";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const HEAD_BRANCH = "chore/bump-worker-actions-pins";
export const PR_TITLE_PREFIX = "chore: bump worker-actions pins to ";

/** @param {string} repo owner/name */
export function buildAuthenticatedRepoUrl(repo, ghToken) {
  return `https://x-access-token:${ghToken}@github.com/${repo}.git`;
}

/** @param {string} text @param {string[]} secrets */
function redactSecrets(text, secrets) {
  let out = text;
  for (const secret of secrets) {
    if (secret && out.includes(secret)) {
      out = out.split(secret).join("***");
    }
  }
  return out;
}

function formatCmdFailure(cmd, args, status, err, secretsToRedact = []) {
  const cmdLine = redactSecrets([cmd, ...args].join(" "), secretsToRedact);
  const errText = redactSecrets((err || "").trim(), secretsToRedact);
  return `${cmdLine} failed (${status}): ${errText}`;
}

function run(cmd, args, opts = {}) {
  const { secretsToRedact = [], ...spawnOpts } = opts;
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...spawnOpts,
  });
  if (r.status !== 0) {
    const err = (r.stderr || r.stdout || "").trim();
    throw new Error(formatCmdFailure(cmd, args, r.status, err, secretsToRedact));
  }
  return (r.stdout || "").trim();
}

export const GIT_PUSH_MAX_ATTEMPTS = 3;

/** GitHub git 远端瞬时 5xx / hang-up；auth 与 non-fast-forward 不重试。 */
export function isRetryableGitPushError(text) {
  const s = String(text ?? "");
  // git 几乎所有 push 拒绝都会带 failed to push some refs，不能单独当永久失败。
  if (
    /authentication failed|permission denied|\b401\b|\b403\b|non-fast-forward|protected branch/i.test(
      s,
    )
  ) {
    return false;
  }
  return /Internal Server Error|HTTP 50[023]|returned error: 50[023]|remote end hung up|502 Bad Gateway|503 Service/i.test(
    s,
  );
}

export function gitPushBackoffMs(attemptIndex) {
  return [1000, 2000, 4000][attemptIndex] ?? 4000;
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * @param {() => string} pushFn
 * @param {{ maxAttempts?: number, sleep?: (ms: number) => void }} [opts]
 */
export function retryGitPush(pushFn, opts = {}) {
  const maxAttempts = opts.maxAttempts ?? GIT_PUSH_MAX_ATTEMPTS;
  const sleep = opts.sleep ?? sleepSync;
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return pushFn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (!isRetryableGitPushError(msg) || attempt >= maxAttempts) {
        throw err;
      }
      sleep(gitPushBackoffMs(attempt - 1));
    }
  }
  throw lastErr;
}

function ghJson(args) {
  const out = run("gh", ["api", ...args]);
  return JSON.parse(out || "null");
}

function gh(args, env) {
  return run("gh", args, { env: { ...process.env, ...env } });
}

/** @returns {string | null} latest actions/v* tag on worker-actions */
export function fetchLatestPublishedActionsTag() {
  /** @type {{ name: string }[]} */
  const tags = [];
  let page = 1;
  for (;;) {
    // IMPORTANT: do not use `gh api -f` here — fields force POST, and
    // POST /repos/.../tags returns 404. Query string keeps GET list semantics.
    const batch = ghJson([
      `repos/${WORKER_ACTIONS_REPO}/tags?per_page=100&page=${page}`,
    ]);
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const t of batch) {
      if (t?.name?.startsWith("actions/v")) tags.push(t);
    }
    if (batch.length < 100) break;
    page += 1;
    if (page > 20) break;
  }
  if (tags.length === 0) return null;
  tags.sort((a, b) => compareActionsTags(a.name, b.name));
  return tags[tags.length - 1].name;
}

/**
 * @param {string} repo
 * @param {string} name
 * @param {string} color
 * @param {string} description
 */
function ensureRepoLabel(repo, name, color, description) {
  const listed = JSON.parse(
    gh(["label", "list", "--repo", repo, "--limit", "100", "--json", "name"]),
  );
  if (listed.some((l) => l.name === name)) return;
  gh([
    "label",
    "create",
    name,
    "--repo",
    repo,
    "--color",
    color,
    "--description",
    description,
  ]);
}

/**
 * @param {string} repo
 * @param {number} prNumber
 * @param {string} body
 */
function closeBumpPrWithDisposition(repo, prNumber, body) {
  ensureRepoLabel(
    repo,
    FLEET_LABEL_SUPERSEDED,
    "ededed",
    "Fleet pin bump superseded or obsolete (Gate P2)",
  );
  gh([
    "pr",
    "comment",
    prNumber.toString(),
    "--repo",
    repo,
    "--body",
    body,
  ]);
  gh([
    "pr",
    "edit",
    prNumber.toString(),
    "--repo",
    repo,
    "--add-label",
    FLEET_LABEL_SUPERSEDED,
  ]);
  gh(["pr", "close", prNumber.toString(), "--repo", repo]);
}

/**
 * @param {string} repo
 * @param {number} prNumber
 * @param {string} body
 */
function applyFleetReadyAutoMerge(repo, prNumber, body) {
  const catalog = loadFleetCatalog((args) => gh(args));
  try {
    const result = applyFleetAutoMerge({
      repo,
      prNumber,
      typeId: "actions-pin",
      body,
      gh: (args) => gh(args),
      catalog,
    });
    if (!result.autoMerge) {
      notice(`Gate P2: catalog actions-pin autoMerge=false; labeled only on PR #${prNumber}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`::error title=consumer-actions-bump::Gate P2 auto-merge failed on ${repo}#${prNumber}: ${msg}`);
    throw err;
  }
}

/** @returns {string | null} first line stdout, or null if empty / missing ref */
function runOptional(cmd, args, opts = {}) {
  const { secretsToRedact = [], ...spawnOpts } = opts;
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...spawnOpts,
  });
  if (r.status !== 0) {
    const err = (r.stderr || r.stdout || "").trim();
    throw new Error(formatCmdFailure(cmd, args, r.status, err, secretsToRedact));
  }
  const out = (r.stdout || "").trim();
  return out || null;
}

/**
 * Shallow clone only has default branch; leftover bot branch may still exist on remote
 * (delete_branch_on_merge=false) without a remote-tracking ref → bare --force-with-lease rejects with "stale info".
 *
 * @param {string} pushUrl authenticated clone/push URL
 * @param {string} headBranch bot-owned head only
 * @returns {string | null} remote tip SHA, or null if branch absent
 */
export function resolveRemoteHeadSha(pushUrl, headBranch, secretsToRedact = []) {
  const out = runOptional(
    "git",
    ["ls-remote", pushUrl, `refs/heads/${headBranch}`],
    { secretsToRedact },
  );
  if (!out) return null;
  const line = out.split("\n").find((l) => l.trim())?.trim();
  if (!line) return null;
  const sha = line.split(/\s+/)[0];
  return sha || null;
}

/**
 * @param {string} headBranch
 * @param {string | null} remoteHeadSha from {@link resolveRemoteHeadSha}
 * @returns {string[]} git push options before `<repository> <refspec>`
 */
export function buildBotHeadPushLeaseFlags(headBranch, remoteHeadSha) {
  if (remoteHeadSha) {
    // Must be a single argv with "=". Separate "--force-with-lease" + "ref:sha"
    // makes git treat "ref:sha" as a refspec and the push URL as another refspec
    // (error: src refspec https://x-access-token does not match any).
    return [`--force-with-lease=refs/heads/${headBranch}:${remoteHeadSha}`];
  }
  return [];
}

function notice(msg) {
  console.log(`::notice title=consumer-actions-bump::${msg.replace(/\n/g, " ")}`);
}

function warning(msg) {
  console.log(`::warning title=consumer-actions-bump::${msg.replace(/\n/g, " ")}`);
}

function appendSummary(lines) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  fs.appendFileSync(summaryPath, `${lines.join("\n")}\n`);
}

/** Paths an actions-only pin bump must never touch (#360 / WW-1088). */
export const ACTIONS_BUMP_MANIFEST_GUARD_PATHS = [
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
];

/**
 * @param {string} repoRoot consumer clone root
 * @returns {Record<string, string | null>}
 */
export function snapshotActionsBumpManifestGuards(repoRoot) {
  /** @type {Record<string, string | null>} */
  const snap = {};
  for (const rel of ACTIONS_BUMP_MANIFEST_GUARD_PATHS) {
    const abs = path.join(repoRoot, rel);
    snap[rel] = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
  }
  return snap;
}

/**
 * Pin-only bump must not rewrite framework_sdk_* in package.json or leave lock stale (#360).
 *
 * @param {string} repoRoot
 * @param {Record<string, string | null>} before
 */
export function assertActionsPinBumpLeavesManifestsUnchanged(repoRoot, before) {
  for (const rel of ACTIONS_BUMP_MANIFEST_GUARD_PATHS) {
    const abs = path.join(repoRoot, rel);
    const after = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
    if (after !== before[rel]) {
      throw new Error(
        `actions pin bump must not modify ${rel} (SDK/lock drift breaks npm ci; use worker-consumer-sdk-bump + sync-lock)`,
      );
    }
  }
}

/**
 * @param {string} repoRoot
 * @param {string[]} changedAbsPaths absolute paths changed by rewrite
 */
export function assertActionsPinBumpOnlyTouchesWorkflows(repoRoot, changedAbsPaths) {
  for (const abs of changedAbsPaths) {
    const rel = path.relative(repoRoot, abs).replace(/\\/g, "/");
    if (!rel.startsWith(".github/workflows/")) {
      throw new Error(
        `actions pin bump out of scope: ${rel} (only .github/workflows/** outer pins)`,
      );
    }
  }
}

/**
 * @param {string} repo owner/name
 * @param {string} tagName actions/vX.Y.Z
 */
export async function bumpConsumerRepo(repo, tagName, options = {}) {
  const {
    dryRun = false,
    ghToken = process.env.GH_TOKEN,
    headBranch = HEAD_BRANCH,
  } = options;

  if (!ghToken) throw new Error("GH_TOKEN required");
  if (!/^actions\/v\d+\.\d+\.\d+$/.test(tagName)) {
    throw new Error(`Invalid tag: ${tagName}`);
  }

  process.env.GH_TOKEN = ghToken;

  const meta = ghJson([`repos/${repo}`, "--jq", "{default_branch:.default_branch}"]);
  const defaultBranch = meta.default_branch;
  if (!defaultBranch) throw new Error(`Could not resolve default branch for ${repo}`);

  if (!/^dev_/.test(defaultBranch)) {
    const msg = `Skip ${repo}: default branch \`${defaultBranch}\` is not dev_* (WW-150)`;
    warning(msg);
    appendSummary([`### Skip: ${repo}`, "", msg]);
    return { status: "skipped", reason: "default_branch_not_dev", defaultBranch };
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "consumer-bump-"));
  try {
    // Private consumers need an authenticated clone URL (public repos work either way).
    const authUrl = buildAuthenticatedRepoUrl(repo, ghToken);
    const gitSecrets = [ghToken];
    run(
      "git",
      ["clone", "--depth", "1", "--branch", defaultBranch, authUrl, tmp],
      { secretsToRedact: gitSecrets },
    );

    const workflowsDir = path.join(tmp, ".github", "workflows");
    const manifestBefore = snapshotActionsBumpManifestGuards(tmp);
    const maxDevPin = maxOuterWorkflowPinTag(workflowsDir);

    const listOpenBumpPrs = () =>
      JSON.parse(
        gh([
          "pr",
          "list",
          "--repo",
          repo,
          "--base",
          defaultBranch,
          "--state",
          "open",
          "--json",
          "number,title,headRefName",
        ]),
      ).filter((p) => (p.title || "").startsWith(PR_TITLE_PREFIX.trim()));

    /** @param {typeof bumpPrs} bumpPrs */
    const closeForeignHeadBumpPrs = (bumpPrs) => {
      for (const pr of bumpPrs) {
        if (pr.headRefName === headBranch) continue;
        const body = buildDispositionCommentBody({
          disposition: "foreign_head",
          targetTag: tagName,
          headBranch,
        });
        closeBumpPrWithDisposition(repo, pr.number, body);
        notice(`Closed foreign-head bump PR #${pr.number} on ${repo}`);
      }
    };

    /** @param {typeof bumpPrs} bumpPrs */
    const closeSupersededCanonicalBumpPrs = (bumpPrs) => {
      for (const pr of bumpPrs) {
        if (pr.headRefName !== headBranch) continue;
        const prTag = parseBumpTitleTag(pr.title);
        if (prTag && compareActionsTags(prTag, tagName) < 0) {
          const body = buildDispositionCommentBody({
            disposition: "superseded",
            targetTag: tagName,
            prTitleTag: prTag,
          });
          closeBumpPrWithDisposition(repo, pr.number, body);
          notice(`Closed superseded bump PR #${pr.number} (${prTag} < ${tagName})`);
        }
      }
    };

    if (maxDevPin && compareActionsTags(tagName, maxDevPin) < 0) {
      const bumpPrs = listOpenBumpPrs();
      for (const pr of bumpPrs) {
        const prTag = parseBumpTitleTag(pr.title);
        const body = buildDispositionCommentBody({
          disposition: "obsolete_downgrade",
          targetTag: tagName,
          prTitleTag: prTag || undefined,
          maxDevPin,
        });
        closeBumpPrWithDisposition(repo, pr.number, body);
      }
      const msg = `Skip ${repo}: fanout target ${tagName} is below dev max outer pin ${maxDevPin} (would downgrade)`;
      warning(msg);
      appendSummary([`### Skip: ${repo}`, "", msg]);
      return {
        status: "skipped",
        reason: "would_downgrade_dev",
        maxDevPin,
        defaultBranch,
      };
    }

    const { files, totalReplacements } = rewriteWorkflowPinTree(workflowsDir, tagName);
    assertActionsPinBumpOnlyTouchesWorkflows(tmp, files);
    assertActionsPinBumpLeavesManifestsUnchanged(tmp, manifestBefore);

    if (totalReplacements === 0) {
      const bumpPrs = listOpenBumpPrs();
      closeForeignHeadBumpPrs(bumpPrs);
      closeSupersededCanonicalBumpPrs(listOpenBumpPrs());
      const msg = `No worker-actions @actions/v* or @<40-hex SHA> pins under .github/workflows in ${repo}`;
      notice(msg);
      appendSummary([`### ${repo}`, "", msg]);
      return { status: "noop", defaultBranch };
    }

    if (dryRun) {
      notice(`Dry run: would bump ${totalReplacements} pin(s) in ${files.length} file(s) on ${defaultBranch}`);
      appendSummary([
        `### Dry run: ${repo}`,
        "",
        `- Tag: \`${tagName}\``,
        `- Files: ${files.map((f) => `\`${path.relative(tmp, f)}\``).join(", ")}`,
        `- Replacements: ${totalReplacements}`,
      ]);
      return { status: "dry_run", files, totalReplacements, defaultBranch };
    }

    closeForeignHeadBumpPrs(listOpenBumpPrs());
    const ourPr = listOpenBumpPrs().find((p) => p.headRefName === headBranch);

    const latestPublished = fetchLatestPublishedActionsTag();
    if (latestPublished && compareActionsTags(tagName, latestPublished) < 0) {
      const msg = `Skip ${repo}: TARGET_TAG ${tagName} is older than latest published ${latestPublished}`;
      warning(msg);
      appendSummary([`### Skip: ${repo}`, "", msg]);
      return {
        status: "skipped",
        reason: "target_older_than_latest_tag",
        latestPublished,
        defaultBranch,
      };
    }

    run("git", ["-C", tmp, "config", "user.name", "github-actions[bot]"]);
    run("git", ["-C", tmp, "config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);
    run("git", ["-C", tmp, "checkout", "-B", headBranch]);
    run("git", ["-C", tmp, "add", ".github/workflows"]);
    run("git", [
      "-C",
      tmp,
      "commit",
      "-m",
      `${PR_TITLE_PREFIX}${tagName}`,
    ]);

    // Prefer x-access-token URL (same as release-actions-bundle Phase B).
    // Plain https + http.extraHeader bearer failed on ubuntu-latest with:
    //   fatal: could not read Username for 'https://github.com'
    const pushUrl = buildAuthenticatedRepoUrl(repo, ghToken);
    const remoteHeadSha = resolveRemoteHeadSha(pushUrl, headBranch, gitSecrets);
    const pushLeaseFlags = buildBotHeadPushLeaseFlags(headBranch, remoteHeadSha);
    retryGitPush(() =>
      run(
        "git",
        ["-C", tmp, "push", ...pushLeaseFlags, pushUrl, `${headBranch}:${headBranch}`],
        { secretsToRedact: gitSecrets },
      ),
    );

    const prTitle = `${PR_TITLE_PREFIX}${tagName}`;
    const fileRelPaths = files.map((f) => path.relative(tmp, f));
    const prBody = buildPhase2PrBody({
      tagName,
      fileRelPaths,
      totalReplacements,
    });

    let prNumber = ourPr?.number;
    if (prNumber) {
      notice(`Updated existing bump PR #${prNumber} on ${repo} → ${tagName}`);
      gh([
        "pr",
        "comment",
        prNumber.toString(),
        "--repo",
        repo,
        "--body",
        `<!-- consumer-actions-bump bot -->
Force-updated head \`${headBranch}\` to \`${tagName}\` (${totalReplacements} pin replacement(s)).`,
      ]);
      gh(["pr", "edit", prNumber.toString(), "--repo", repo, "--title", prTitle]);
    } else {
      ensureRepoLabel(repo, "fleet:actions-pin", "1d76db", "Fleet bot PR type actions-pin");
      const createdUrl = gh([
        "pr",
        "create",
        "--repo",
        repo,
        "--base",
        defaultBranch,
        "--head",
        headBranch,
        "--title",
        prTitle,
        "--label",
        "fleet:actions-pin",
        "--body",
        prBody,
      ]);
      notice(`Opened bump PR on ${repo}: ${createdUrl}`);
      prNumber = Number(
        gh([
          "pr",
          "list",
          "--repo",
          repo,
          "--head",
          headBranch,
          "--base",
          defaultBranch,
          "--state",
          "open",
          "--json",
          "number",
          "--jq",
          ".[0].number",
        ]),
      );
    }

    applyFleetReadyAutoMerge(repo, prNumber, prBody);
    notice(`Gate P2: catalog-driven fleet labels/auto-merge applied on PR #${prNumber}`);

    appendSummary([
      `### ${repo}`,
      "",
      `- Tag: \`${tagName}\``,
      `- Base: \`${defaultBranch}\``,
      `- Head: \`${headBranch}\``,
      `- PR: #${prNumber}`,
      `- Pin replacements: ${totalReplacements}`,
    ]);

    return {
      status: "opened_or_updated",
      prNumber,
      files,
      totalReplacements,
      defaultBranch,
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function main() {
  const repo = process.env.CONSUMER_REPO;
  if (!repo) {
    console.error("CONSUMER_REPO env required (set per matrix job)");
    process.exit(1);
  }
  const tagName = process.env.TARGET_TAG;
  const dryRun = process.env.DRY_RUN === "true" || process.env.DRY_RUN === "1";

  if (!tagName) {
    console.error("TARGET_TAG env required");
    process.exit(1);
  }

  const result = await bumpConsumerRepo(repo, tagName, { dryRun });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
