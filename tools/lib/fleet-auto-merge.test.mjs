import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  loadFallbackCatalog,
  matchFleetType,
  typeMatches,
} from "./fleet-auto-merge.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("fallback catalog matches actions-pin and sdk-pin", () => {
  const catalog = loadFallbackCatalog();
  assert.equal(
    matchFleetType(catalog, {
      title: "chore: bump worker-actions pins to actions/v0.2.83",
      head: "chore/bump-worker-actions-pins",
    })?.id,
    "actions-pin",
  );
  assert.equal(
    matchFleetType(catalog, {
      title: "chore(deps): bump framework_sdk_worker to v0.4.40",
      head: "chore/bump-sdk-pin-framework_sdk_worker",
    })?.id,
    "sdk-pin",
  );
});

test("fallback catalog matches bundle-backfill and dev-pin-align", () => {
  const catalog = loadFallbackCatalog();
  assert.equal(
    matchFleetType(catalog, {
      title: "chore: actions bundle actions/v0.2.83 (pins + manifest) [skip actions-release]",
      head: "chore/actions-bundle-0.2.83",
    })?.id,
    "bundle-backfill",
  );
  assert.equal(
    matchFleetType(catalog, {
      title: "chore: align dev nested pins to actions/v0.2.82 (WW-303)",
      head: "chore/dev-align-nested-pins",
    })?.id,
    "dev-pin-align",
  );
  assert.equal(
    matchFleetType(catalog, {
      title: "chore: actions bundle actions/v0.2.83 (pins + manifest) [skip actions-release]",
      head: "feature/manual",
    }),
    null,
  );
  assert.equal(
    matchFleetType(catalog, {
      title: "release: worker-actions v0.2.83",
      head: "dev_00_05_00",
    }),
    null,
  );
});

test("human feature PR does not match catalog", () => {
  const catalog = loadFallbackCatalog();
  assert.equal(
    matchFleetType(catalog, { title: "feat: something", head: "cursor/foo" }),
    null,
  );
});

test("title match requires headPrefix when head is present", () => {
  const catalog = loadFallbackCatalog();
  const npm = catalog.types.find((t) => t.id === "npm-deps");
  assert.equal(typeMatches(npm, "chore: bump Cloudflare npm deps (peer-aware)", "feature/manual"), false);
});

test("worker-actions ci.yml auto-merges destin backfill after lint", () => {
  const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /branches: \["master", "dev_\*"\]/);
  assert.match(ci, /uses: \.\/\.github\/workflows\/worker-fleet-auto-merge\.yml/);
  assert.doesNotMatch(ci, /^\s*secrets:\s*inherit\s*$/m);
  assert.match(ci, /chore\/actions-bundle-/);
  assert.match(ci, /chore\/dev-align-nested-pins/);
});

test("fleet-auto-merge allows catalog match without fleet:ready", () => {
  const wf = fs.readFileSync(
    path.join(root, ".github/workflows/worker-fleet-auto-merge.yml"),
    "utf8",
  );
  assert.match(wf, /catalog match/);
  assert.match(wf, /chore\/actions-bundle-/);
  assert.match(wf, /chore\/dev-align-nested-pins/);
  assert.doesNotMatch(
    wf,
    /missing fleet:ready; skip/,
  );
});
