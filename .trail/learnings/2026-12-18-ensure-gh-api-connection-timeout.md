---
title: ensure preflight compare TCP timeout needs retry + log rematch
author: cursor-agent
date: 2026-12-18
branch: cursor/sch1-gh-api-timeout-rematch
id: l-ensure-gh-api-connection-timeout-20261218
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-ensure-release-pr.yml
  - tools/lib/ci-selfheal-catalog.json
  - tools/lib/rematch-failed-logs.mjs
  - .github/workflows/worker-ci-transient-rematch.yml
---

## Decided

market-qa-agent run 50302599459（issue 145 / WW-1591）sync-lock push 上
`ensure-release-pr` preflight 调 `gh api .../compare` 报
`read tcp … connection timed out`；check-run annotation 只有
`Process completed with exit code 1`，in-run rematch 判 `ci.unknown.unclassified.none`。
本仓：(1) preflight/open-pr 对 compare 做 `timeout 60` + 最多 3 次重试；
(2) catalog 增 `ci.infra.github.api_connection_timeout`（source=log）；
(3) rematch 在 unclassified 时拉取 `--log-failed` 再分类。

## Tried and ruled out

- 只靠消费者 empty commit / 人工 rerun：下一轮同样超时仍会 intake。
- 仅靠 annotation 签名：GHA 不会把 stderr 超时写进 annotation。

## Watch out

- rematch 日志补齐只在 `ci.unknown.unclassified.none` 时触发，避免冲淡已有 veto。
- 发版后消费者仍须 pin 到含本改动的 SHA/tag；market-qa 可继续外层 pin。
