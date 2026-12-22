#!/usr/bin/env node
/**
 * Guard: consumer bump workflows sparse-checkout must include every local module
 * the bump entry scripts import (regression for fleet-auto-merge under tools/lib).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** @param {string} workflowRel @param {string} jobId */
function sparsePathsForJob(workflowRel, jobId) {
  const text = fs.readFileSync(path.join(root, workflowRel), "utf8");
  const marker = `  ${jobId}:\n`;
  const start = text.indexOf(marker);
  assert.notEqual(start, -1, `${workflowRel} must define job ${jobId}`);
  const rest = text.slice(start + marker.length);
  const nextJob = rest.search(/^  [a-zA-Z][\w-]*:\n/m);
  const jobBlock = nextJob === -1 ? rest : rest.slice(0, nextJob);
  const sparse = jobBlock.match(
    /sparse-checkout:\s*\|\s*\n((?:\s+.+\n)+)/,
  );
  assert.ok(sparse, `${workflowRel} job ${jobId} must use sparse-checkout`);
  return sparse[1]
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** @param {string} relPath repo-relative .mjs */
function collectRelativeMjsDeps(relPath) {
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {string[]} */
  const queue = [relPath];
  while (queue.length) {
    const current = queue.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    const abs = path.join(root, current);
    if (!fs.existsSync(abs)) {
      throw new Error(`missing ${current}`);
    }
    const src = fs.readFileSync(abs, "utf8");
    for (const m of src.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
      let resolved = m[1];
      if (resolved.endsWith(".mjs") === false && !resolved.includes(".")) {
        resolved += ".mjs";
      }
      if (!resolved.endsWith(".mjs")) continue;
      const next = path
        .normalize(path.join(path.dirname(current), resolved))
        .replace(/\\/g, "/");
      if (!seen.has(next)) queue.push(next);
    }
    if (current.endsWith("tools/lib/fleet-auto-merge.mjs")) {
      seen.add("tools/lib/fleet-auto-merge-catalog.json");
    }
  }
  return [...seen];
}

/** @param {string} relPath @param {string[]} sparsePaths */
function assertSparseCovers(relPath, sparsePaths) {
  const ok = sparsePaths.some(
    (p) => relPath === p || relPath.startsWith(`${p}/`),
  );
  assert.ok(
    ok,
    `${relPath} is not under sparse-checkout paths: ${sparsePaths.join(", ")}`,
  );
}

const cases = [
  {
    workflow: ".github/workflows/worker-consumer-actions-bump.yml",
    job: "bump",
    entry: "tools/consumer-actions-bump/bump-consumer.mjs",
  },
  {
    workflow: ".github/workflows/worker-consumer-sdk-bump.yml",
    job: "bump",
    entry: "tools/consumer-sdk-bump/bump-sdk-consumer.mjs",
  },
];

for (const { workflow, job, entry } of cases) {
  test(`${workflow} ${job} sparse-checkout covers ${entry} imports`, () => {
    const sparse = sparsePathsForJob(workflow, job);
    const deps = collectRelativeMjsDeps(entry);
    for (const dep of deps) {
      assertSparseCovers(dep, sparse);
    }
  });
}