---
title: auto-merge 在 GraphQL connection timed out 后须 reconcile 已 MERGED
author: cursor-agent
date: 2026-12-21
branch: cursor/sch1-merge-graphql-timeout-reconcile
id: l-merge-graphql-connection-timeout-20261221
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-release-auto-merge.yml
  - tools/lib/release-merge-guards.mjs
  - tools/lib/rematch-failed-logs.mjs
---

## Decided

mcp-registry-worker CI run 50782226982（issue 96）上 `gh pr merge` 报
`Post "https://api.github.com/graphql": read tcp … connection timed out`。
Release PR 已在超时前合入，但 auto-merge 只对 TLS handshake / 平台
`Something went wrong` 做 reconcile，读超时直接红灯。

本仓：读超时后先再读 PR state，已 MERGED 当成功；仍 OPEN 才有界重试 merge。
读超时不进入 never-sent 盲重试集。`::error::` 带上 merge stderr。
rematch 拼失败日志前去掉 `##[group]Run` 脚本回显，避免 YAML 里的
`Something went wrong while executing your query` 把真实超时误判成平台瞬时。

发版 bump `package.json` → `0.2.83`；消费者须 pin 含本改动的 tag/SHA。

## Tried and ruled out

- 只靠消费者 empty commit / 人工 rerun：下一轮同样超时仍会 intake。
- 把 connection timed out 并进 `isRetryableGithubGraphqlError`：mutation 可能已生效，盲重试会在已合入 PR 上再 merge。
- 只改 catalog / rematch：attempt 1 仍会因未 reconcile 标红。

## Watch out

- nested `worker-ci.yml` 仍 pin 当前已发布 tag；开发期消费者要吃到本修复须 SHA-pin 且内层 pin 同步，正式路径等 `actions/v0.2.83`。
- rematch 日志补齐只在 `ci.unknown.unclassified.none` 时触发。
