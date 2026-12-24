---
title: Actions fleet refreshes consumers; git push 5xx retries
author: Ongoing-z
date: 2026-12-23
branch: dev_00_07_00
id: l-776a1c71
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/worker-consumer-actions-bump.yml"
  - docs/consumer-actions-bump.md
  - tools/consumer-actions-bump/bump-consumer.mjs
  - tools/consumer-actions-bump/bump-consumer.test.mjs
  - tools/consumer-actions-bump/fetch-consumers.mjs
---

## Decided
- worker-consumer-actions-bump fleet wave sets CONSUMERS_REFRESH=1 so prepare POSTs /v1/consumers/scan before GET upgradable. Canary stays GET-only.
- bump-consumer git push retries GitHub Internal Server Error / 5xx / remote hang-up up to 3 times with 1s/2s/4s backoff. Auth and non-fast-forward fail immediately.
- Do not treat "failed to push some refs" as a permanent error: GitHub 5xx still ends with that line, which is how fund-monitor-worker failed on actions/v0.2.87.

## Tried and ruled out
- Leaving actions fleet GET-only like the previous SDK-bump learning: stale D1 snapshots hide newly registered pipeline consumers.
- Classifying any push rejection that includes failed to push some refs as non-retryable: that would skip the exact Internal Server Error case.

## Watch out
- Fleet refresh and push retry only take effect after the next worker-actions tag is released. This change does not retry fund-monitor-worker or open consumer pin PRs.

In the code:
- .github/workflows/worker-consumer-actions-bump.yml
- tools/consumer-actions-bump/bump-consumer.mjs
- tools/consumer-actions-bump/fetch-consumers.mjs
