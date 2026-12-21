---
title: bundle backfill PR must be opened with release-bot App token
author: cursor-agent
date: 2026-12-21
branch: cursor/sch1-task-gate-4228-a894
id: l-bundle-backfill-pr-app-token-20261221
scope: repo
status: active
src: agent
touches:
  - .github/workflows/release-actions-bundle.yml
  - tools/actions-bundle/align-dev-pins.sh
  - docs/actions-releases.md
---

## Decided
Phase B 回填 PR 的 `gh pr list` / `gh pr create` 与分支 push 一样使用 `WORKFLOW_PUSH_GH_TOKEN`（release-bot App）。`align-dev-pins.sh` 早已如此；App 作者的 pin-align PR 上 `ci.yml` 能直接跑通 workflow-lint。

## Tried and ruled out
- 把失败当成 workflow-lint / actionlint 回归：run 50765257550 的 jobs API 为空、日志 404，页面 annotation 是 “required approval but was not approved before it expired”。
- 只在 `ci.yml` 对 `github-actions[bot]` 做 job 级 skip：approval 等待发生在 job 启动前，skip 挡不住 expired failure。
- 维持 `GITHUB_TOKEN` 开 PR：作者是 `github-actions[bot]`，公开仓 pull_request CI 进入 approval；回填 PR 被人工合入后 run 记为 failure，触发 gate.gha_ci intake。

## Watch out
- 步骤级 `GH_TOKEN` 仍可留给只读的 `gh repo view`；一旦进入 `gh pr list` / `gh pr create` 必须先 `export GH_TOKEN="${WORKFLOW_PUSH_GH_TOKEN}"`。
- 历史回填 PR（如 actions/v0.2.82 #403）即使用 GITHUB_TOKEN 打开，失败 run 也不会因本次代码合入而重跑。
