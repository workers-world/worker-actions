---
title: ci-transient-rematch 须覆盖 feature→destin（勿绑 release_track）
author: cursor-agent
date: 2026-12-15
branch: cursor/rematch-destin-feature-prs
id: l-rematch-destin-feature-20261215
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-ci.yml
  - .github/workflows/worker-ci-transient-rematch.yml
---

## Decided
`ci-transient-rematch` 的 `if` 改为：同仓 PR 且 `base_ref` 为 `master` 或 `dev_*`，门禁 failure 即评估 rematch；**不再**要求 `release_track == true`。`actions_bundle_ref` 升到 `actions/v0.2.80`（含 catalog）；rematch job `runs-on` 跟 `GHA_RUNNER`，避开 hosted billing。

## Tried and ruled out
- 只放宽 `base_ref == master` 仍要求 `release_track`：feature head（如 `chore/bump-*`）使 gate 为 false，rematch 继续 skip——正是 lib-newbook-worker issue 103（run 49481745859 verify 自托管失联）漏自愈的原因。
- 仅靠 checkout-with-transient-retry：job 空 steps / Set up job 前失联时 retry 到不了。

## Watch out
消费者须 bump 外层 `worker-ci` pin（或临时 `@<sha>`）后才吃到 `if` 变更；nested rematch `runs-on` 还须 nested pin 对齐到含该改动的 ref。下一版 `actions/v0.2.x` tag 发出后改回 tag pin。
