---
title: Bundle backfill and pin-align PRs auto-merge after lint
author: Ongoing-z
date: 2026-12-22
branch: dev_00_05_00
id: l-bd7bacb6
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci.yml"
  - ".github/workflows/release-actions-bundle.yml"
  - ".github/workflows/worker-fleet-auto-merge.yml"
  - docs/actions-releases.md
  - docs/actions-workflows.md
  - tools/actions-bundle/align-dev-pins.sh
  - tools/actions-bundle/release-backfill-pr-token.test.mjs
  - tools/lib/fleet-auto-merge-catalog.json
  - tools/lib/fleet-auto-merge.mjs
  - tools/lib/fleet-auto-merge.test.mjs
---

## Decided
- Phase B `chore: actions bundle … [skip actions-release]` and WW-303 pin-align PRs into destin are fleet catalog types (`bundle-backfill`, `dev-pin-align`) with `autoMerge=true`. They must squash into `dev_*` after workflow-lint, without a human merge click.
- Open-PR path labels `fleet:ready` and tries `gh pr merge --auto`; `--auto` is best-effort because Allow auto-merge may be off. The live merge is `ci.yml` `fleet-auto-merge` after lint green.
- Unlabeled existing PRs still merge when title+head match catalog (or the two known prefixes if SSOT is stale). Release PRs `dev_*` → `master` stay human-opened.

## Tried and ruled out
- Leaving backfill PRs for manual merge: easy to forget, destin nested pins lag, next Release PR fails inner-pin consistency.
- Reusing `release-auto-merge` for destin: that job merge-commits into master and requires head `dev_*`.

## Watch out
- `ci.yml` is still fork-safe: merge job maps App/PAT secrets explicitly, never `secrets: inherit`, and only same-repo destin PRs.
- Catalog SSOT is `worker-support-action` `fleet/auto-merge-catalog.json`; worker-actions keeps a fallback copy. Apply falls back if remote SSOT lacks the new type ids.
- In the code: `.github/workflows/ci.yml`, `.github/workflows/release-actions-bundle.yml`, `.github/workflows/worker-fleet-auto-merge.yml`, `tools/lib/fleet-auto-merge.mjs`, `tools/actions-bundle/align-dev-pins.sh`.
