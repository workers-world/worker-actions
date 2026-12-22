import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workflow = fs.readFileSync(
  path.join(root, ".github/workflows/release-actions-bundle.yml"),
  "utf8",
);

test("bundle backfill PR list/create uses release-bot App token", () => {
  const phaseB = workflow.split("Phase B: backfill PR")[1];
  assert.ok(phaseB, "release-actions-bundle.yml must contain Phase B backfill");

  const exportIdx = phaseB.indexOf('export GH_TOKEN="${WORKFLOW_PUSH_GH_TOKEN}"');
  const listIdx = phaseB.indexOf("gh pr list");
  const createIdx = phaseB.indexOf("gh pr create");

  assert.notEqual(exportIdx, -1, "Phase B must export App token before gh pr list/create");
  assert.notEqual(listIdx, -1, "Phase B must gh pr list existing backfill PR");
  assert.notEqual(createIdx, -1, "Phase B must gh pr create the backfill PR");
  assert.ok(exportIdx < listIdx, "App token export must precede gh pr list");
  assert.ok(exportIdx < createIdx, "App token export must precede gh pr create");
});

test("bundle backfill does not open the PR as github-actions[bot]", () => {
  const phaseB = workflow.split("Phase B: backfill PR")[1] ?? "";
  const createBlock = phaseB.slice(phaseB.indexOf("gh pr create"));
  assert.match(
    phaseB.slice(0, phaseB.indexOf("gh pr create")),
    /export GH_TOKEN="\$\{WORKFLOW_PUSH_GH_TOKEN\}"/,
  );
  assert.doesNotMatch(
    createBlock.slice(0, 400),
    /GH_TOKEN:\s*\$\{\{\s*secrets\.GITHUB_TOKEN\s*\}\}/,
  );
});

test("bundle backfill applies fleet auto-merge after opening the PR", () => {
  const phaseB = workflow.split("Phase B: backfill PR")[1] ?? "";
  const applyIdx = phaseB.indexOf("fleet-auto-merge.mjs apply");
  const createIdx = phaseB.indexOf("gh pr create");
  assert.notEqual(applyIdx, -1, "Phase B must apply fleet auto-merge");
  assert.ok(createIdx < applyIdx, "fleet auto-merge must run after gh pr create");
  assert.match(phaseB, /--type bundle-backfill --soft-auto/);
});
