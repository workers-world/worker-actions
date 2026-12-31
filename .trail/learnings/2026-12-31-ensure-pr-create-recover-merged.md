---
title: ensure gh pr create 挂起后须承认当前 head 已 merged 的 Release
author: cursor-agent
date: 2026-12-31
branch: cursor/ensure-pr-create-recover-4964
id: l-ensure-pr-create-recover-merged-20261231
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-ensure-release-pr.yml
  - tools/lib/ensure-pr-create-recover.mjs
  - tools/lib/ensure-pr-create-recover.test.mjs
---

## Decided

advisor-worker dest CI run 52949985535：`gh pr create` 在 GraphQL 读超时前已开出 Release PR 221，随后 auto-merge 合入。
原恢复逻辑只查 open PR，PR 已合入后 ensure 标红；rematch 因 dest tip 已被 sync-master 推进而 `sha_superseded`。

`gh pr create` 改为 `timeout -k 10 180`。失败或创建后找不到 open PR 时：承认当前 open Release；或承认 `headRefOid` 等于当前开发轨 tip 的 merged Release；或 compare `ahead_by==0`（已合入 master）。
禁止把任意历史 merged Release 当成成功。

## Tried and ruled out

- 消费仓 SHA pin 或改 GENERATED COPY 逻辑：根因在 reusable `worker-ensure-release-pr.yml`，须等新 `actions/v*`。
- 只靠 rematch：首个 attempt 仍 failure，gate.gha_ci 会继续 intake；且 tip 前进后 rematch 会 skip。

## Watch out

- 消费仓 pin 必须继续停在已发布 `@actions/v*`，不得改 SHA / `dev_*` / `@master`。
- 单次 `gh pr list` 仍可能挂起，恢复路径已加 `timeout -k` 与有界重试。
