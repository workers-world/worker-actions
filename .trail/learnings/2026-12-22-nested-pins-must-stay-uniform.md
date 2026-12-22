---
title: Destin nested @actions pins must stay one version
author: cursor-agent
date: 2026-12-22
branch: cursor/sch1-task-gate-4257-f99d
id: l-nested-pins-uniform-20261222
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-ci.yml
  - .github/workflows/worker-workflow-lint.yml
  - docs/actions-releases.md
---

## Decided
A new nested `uses:` on destin must pin the same `@actions/vX.Y.Z` as the rest of the bundle (latest published tag). `package.json` may already be bumped to the pending version; workflow-lint still requires every inner pin to be identical, and that version must be latest **or** pending. Mixing latest (`v0.2.82`) with pending (`v0.2.83`) fails CI. `release-actions-bundle` Phase A rewrites all inner pins before tagging, so destin does not need to pre-write the unpublished tag.

## Tried and ruled out
- Pinning only the new `worker-fleet-auto-merge.yml` caller to pending `actions/v0.2.83` because older tags lack that file: workflow-lint on the v0.2.83 release PR failed with mixed inner pins (issue 408).
- Aligning the whole tree to unpublished `actions/v0.2.83` before the tag exists: templates would advertise a tag consumers cannot resolve yet.

## Watch out
- `worker-dev-pin-align` rewrites mixed pins back to the latest published tag; that unblocks lint but is not a substitute for writing the matching pin in the feature commit.
- After the tag exists, Phase B backfill moves destin pins to the new version together.
