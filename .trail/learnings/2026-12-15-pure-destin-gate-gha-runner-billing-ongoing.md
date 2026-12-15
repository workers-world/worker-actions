---
title: pure-destin-gate 须跟 GHA_RUNNER（hosted billing 会卡死整棵 CI）
author: cursor-agent
date: 2026-12-15
branch: cursor/pure-destin-gate-billing-self-hosted
cost: { minutes: 5, tokens: 0 }
id: l-pure-destin-billing-20261215
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-ci.yml
  - tools/lib/gha-expression-functions.test.mjs
---

## Decided
`pure-destin-gate` 的 `runs-on` 恢复为与 `push-admission` / `ci-summary` 相同的 `GHA_RUNNER` 表达式；保留 `timeout-minutes: 10`。#347 为避让自托管槽改回 `ubuntu-latest`，但 org GitHub-hosted spending/payments 失败时该 job 无法启动（空 steps、annotation 指向 Billing），下游 verify/ensure 全部 skipped，业务仓 destin push CI 整红（例：workers-world/ww#293 run 49476449609）。秒级无 checkout 门岗抢槽成本远低于整棵 CI 被 billing 卡死。

## Tried and ruled out
- 只在业务仓改 workflow：门岗在 reusable `worker-ci` 内，caller 无法覆盖 `runs-on`。
- 继续硬编码 `ubuntu-latest` + 等财务加额度：与 ww#53 / #70 / worker-actions#218 既有「billing → self-hosted」策略不一致，且会反复 intake。

## Watch out
消费者须 bump 外层 `@actions/v*`（或临时 `@<sha>`）后才吃到修复；仅合入本仓 destin 不够。单测勿再断言 `pure-destin-gate` 必须是 `ubuntu-latest`。
