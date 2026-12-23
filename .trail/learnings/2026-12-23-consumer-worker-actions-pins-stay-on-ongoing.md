---
title: Consumer worker-actions pins stay on published tags; SHA is not a repair
author: Ongoing-z
date: 2026-12-23
branch: dev_00_06_00
id: l-c6832cae
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/release-actions-bundle.yml"
  - ".github/workflows/worker-ci.yml"
  - ".github/workflows/worker-consumer-actions-bump.yml"
  - ".github/workflows/worker-verify-dogfood.yml"
  - ".github/workflows/worker-workflow-lint.yml"
  - docs/actions-releases.md
  - docs/consumer-actions-bump.md
  - tools/actions-bundle/nested-pins-lib.sh
  - tools/consumer-actions-bump/bump-consumer.mjs
  - tools/consumer-actions-bump/bump-consumer.test.mjs
---

## Decided
- Consumer fanout (`rewrite-workflow-pins.mjs`) rewrites outer `workers-world/worker-actions/...@<40-hex>` to the target `actions/v*` so leftover SHA pins are not skipped forever.
- Gate P1 / workflow-lint treat bundle inner `worker-actions@<40-hex>` as unaligned. Phase A `rewrite_nested_pins` turns those SHA pins into the tag being cut.
- Business repos must pin published `@actions/vX.Y.Z` only. A gate.gha_ci agent that cannot edit reusable internals should fix worker-actions or wait for tag+fanout, not SHA-pin each consumer.

## Tried and ruled out
- Letting sch1 agents SHA-pin worker-ci “until the next tag”: outer SHA does not move inner leaf pins, and the old fanout regex only rewrote `@actions/v*`, so SHA files stayed behind and the next agent flipped them back to a tag.
- Re-dispatching fanout of already published `actions/v0.2.86` after this P1 change: that tag tree still contains inner SHA pins (`ensure-release-pr`, `transient-rematch`, dogfood checkout), so P1 fails until a new tag is cut with Phase A rewrite.

## Watch out
- Third-party Actions SHA pins (`actions/checkout@<sha>`) stay allowed.
- `actions_bundle_ref` is a checkout ref, not a `uses:` pin; rematch tests still accept tag or SHA there.
- Destin inner pins were moved from leftover SHA to `@actions/v0.2.86` without bumping `package.json`; shipping a clean tag still needs a version bump.

In the code: `tools/consumer-actions-bump/rewrite-workflow-pins.mjs`; `tools/consumer-actions-bump/verify-tag-nested-pins.mjs`; `tools/actions-bundle/nested-pins-lib.sh`; `.github/workflows/worker-workflow-lint.yml`; `docs/actions-releases.md`.
