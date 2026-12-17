---
title: release-auto-merge 须重试 GraphQL 平台 Something went wrong
author: cursor-agent
date: 2026-12-17
branch: cursor/sch1-task-gate-4152-graphql-merge
id: l-graphql-platform-merge-20261217
scope: repo
status: active
src: agent
touches:
  - tools/lib/release-merge-guards.mjs
  - .github/workflows/worker-release-auto-merge.yml
  - tools/lib/ci-selfheal-catalog.json
---

## Decided
`gh pr merge` 若返回 `GraphQL: Something went wrong while executing your query`，与 TLS handshake 一样做有界重试，并在耗尽后 reconcile「是否已 MERGED」。catalog 增加 `ci.infra.github.graphql_platform_transient`，供 rematch 在 merge-only 失败时自愈。触发票：dld1 run 50017918406 / WW-1580 / issue 78。

## Tried and ruled out
- 只当瞬时、不改 reusable：gate.gha_ci 会反复 intake；消费者无法改 merge 脚本。
- 仅依赖 rematch：`actions/v0.2.80` 的 rematch 不等待 `release-auto-merge`（tip 已修）；且旧 catalog 无此签名 → `no_transient_annotation`。

## Watch out
平台错误与 never-sent TLS 不同：mutation 可能已生效，重试前必须 reconcile。发版 bump `package.json` → `0.2.81` 后由 `release-actions-bundle` 打 `actions/v0.2.81`；消费者再 bump 外层 pin。
