---
title: Destin fleet PRs must run verify even when opened by github-actions bot
author: Ongoing-z
date: 2026-12-22
branch: dev_00_05_00
id: l-c13fd7bd
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/worker-ci.yml"
  - ".github/workflows/worker-consumer-sdk-bump.yml"
  - docs/consumer-actions-bump.md
  - docs/release-pr-ci.md
  - package.json
  - tools/consumer-actions-bump/bump-consumer.mjs
  - tools/consumer-sdk-bump/bump-sdk-consumer.mjs
---

## Decided
- `worker-ci` skipped verify on `opened` when actor is `github-actions[bot]`. Fleet bump PRs then sat as Ready to merge with no checks. Bot PRs to `dev_*` with `fleet:ready` or head `chore/bump-*` / `bot/*` now run verify.
- After verify green, `fleet-auto-merge` squash-merges only same-repo non-draft PRs that still have `fleet:ready`, with head SHA TOCTOU guard. Release `dev_*` → `master` stays on `release-auto-merge`.
- New reusable workflow is pinned `@actions/v0.2.83` because older tags do not contain `worker-fleet-auto-merge.yml`. Consumers get it only after that tag exists and Gate P2 fans out.

## Tried and ruled out
- Extending `release-auto-merge` to destin bump PRs: that job is merge-commit into master and requires head `dev_*`.
- Merging destin PRs on label alone without verify: recreates the ungated Ready-to-merge path.

## Watch out
- Until consumers pin `actions/v0.2.83`, layer-1 `fleet-merge-ready` in worker-support-action is the live merge path.
- In the code: `.github/workflows/worker-ci.yml`, `.github/workflows/worker-fleet-auto-merge.yml`, `tools/lib/fleet-auto-merge.mjs`.
