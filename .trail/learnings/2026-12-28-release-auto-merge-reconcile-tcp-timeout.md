---
title: release-auto-merge 失败后一律 reconcile，TCP 超时确认仍 OPEN 才重试
author: cursor-agent
date: 2026-12-28
branch: cursor/sch1-task-gate-4518-b6a1
id: l-release-merge-tcp-reconcile-20261228
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-release-auto-merge.yml
  - tools/lib/release-merge-guards.mjs
  - tools/lib/release-merge-guards.test.mjs
---

## Decided

sch2 run 52262970931（issue 98 / WW-2231）与更早的 run 50782723726（issue 80）都在
`gh pr merge` 报 `Post "https://api.github.com/graphql": read tcp … read: connection timed out`。
Release PR 实际已经合入，只是响应丢失。原先 reconcile 只在 TLS handshake 与
`Something went wrong while executing your query` 耗尽后执行，所以 job 标红。

现在任何非草稿的 merge 失败都再读一次 PR：已 MERGED 当成功。传输层错误（connection timed out、
i/o timeout、connection reset、EOF）且 PR 仍 OPEN、head 未变、非草稿时才有界重试 merge。
`gh pr view` 这类只读调用对传输层错误直接有界重试。merge 带 `--match-head-commit`，
避免重试窗口里合入未验证的新 head。

## Tried and ruled out

- 把 TCP 超时并入 `is_retryable_graphql`：会在 mutation 可能已生效时盲重试 merge。
- 只靠 workflow_run rematch：首个 attempt 仍是 failure，gate.gha_ci 会继续 intake。

## Watch out

- 单次 `gh` 调用没有额外 timeout，TCP 挂起时一次尝试可能持续数分钟。
- nested `worker-release-auto-merge.yml` pin 由 release-actions-bundle 对齐；消费仓须等新 tag。
