---
title: push ensure lost-communication needs rematch + gh create timeout
author: cursor-agent
date: 2026-12-15
branch: cursor/ensure-push-rematch-lost-comm
id: l-push-ensure-rematch-110
scope: repo
status: active
src: agent
---

## Decided
Push 上 `ensure-release-pr` 在 sync-master 推 tip 后若 runner 失联，既有 rematch 只覆盖 PR 门禁，会漏掉并触发 gate.gha_ci（strategy-monitor issue 110）。`ci-transient-rematch` 须 `needs` ensure，并在 push+ensure failure 时评估；`gh pr create` 加 `timeout 180`，失败/超时后若已有 open Release PR 则当成功。

## Tried and ruled out
仅靠消费者等下一 actions tag：ensure 恢复与 push rematch 必须先合入 worker-actions。对已 tip 前进的失败 run，rematch 仍可能 sha_superseded——消费者侧可另加 workflow_run 恢复（承认已有 Release PR / 补开）。

## Watch out
`Error: The operation was canceled.` 本身不 rematch（可能 concurrency）；本 incident 靠 annotation「lost communication」。PR 路径仍勿整段绑 `release_track`（feature→destin）；push ensure 臂可以绑。
