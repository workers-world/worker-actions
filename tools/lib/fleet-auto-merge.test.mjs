import assert from "node:assert/strict";
import test from "node:test";
import {
  loadFallbackCatalog,
  matchFleetType,
  typeMatches,
} from "./fleet-auto-merge.mjs";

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
