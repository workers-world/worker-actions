---
title: "workflow_run rematch lives in a reusable workflow, consumers keep a thin caller"
author: Ongoing-z
date: 2026-12-21
branch: dev_00_05_00
id: l-4d58aeb6
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci-transient-rematch.yml"
  - ".github/workflows/worker-ci-failure-comment.yml"
  - docs/actions-workflows.md
  - docs/release-pr-ci.md
  - package.json
  - templates/ci-release-pr.yml
  - tools/lib/gha-expression-functions.test.mjs
  - tools/lib/rematch-failed-logs.mjs
  - tools/lib/rematch-failed-logs.test.mjs
  - tools/transient-ci-rematch.test.mjs
---

## Decided
- workflow_run rematch 的 gate / checkout / annotations / rerun 收到 `worker-ci-workflow-run-rematch.yml`（workflow_call）。消费仓只留 `ci-transient-rematch.yml` 薄 caller。可复用文件自己不能挂 workflow_run 给其它仓触发。
- tools 必须检到 `path: .ww-gha`，`GH_REPO` 与 `gh run view/rerun --repo` 指向调用方仓。检到 workspace 根会把 git remote 变成 worker-actions，失败日志 404 后决策落成 `ci.unknown.unclassified.none` 并 skip，job 仍 success。
- annotations 用 `github.token`；collector 空时补 check-run annotations（lost-communication 不在 failed job log 里）。
- 跨仓 tools ref 默认 `job.workflow_sha`，dogfood 显式传 `github.sha`（默认分支信任提交）。勿 checkout 失败 run 的 head_sha。
- 舰队铺开等 tag 打出后再 sync；未发布 tag 不得写进消费仓 pin。

## Tried and ruled out
- 各仓继续复制 230–290 行 workflow_run rematch：副本已分叉，sch9 / 旧副本缺 `.ww-gha` 与 `--repo`。
- 只修 GH_REPO 不补 check-run annotations：lost-communication 仍可能因空 annotations 而 skip。
- 用 composite action 替代 reusable：gate+rematch 两 job、GHA_RUNNER、权限分层放不进 composite。

## Watch out
- `workflow_run` 只加载默认分支上的薄 caller；合入各仓 default `dev_*` 后才生效。
- in-run rematch 仍会 already running 软退出；真正自愈靠 workflow_run。
- strategy-monitor 的 `ci-push-ensure-rematch.yml` 本轮保留，避免和通用 rematch 双跑语义未收口。
- `readFailedJobLogs` 必须带 `--repo`（GH_REPO 或 GITHUB_REPOSITORY）。

In the code: `.github/workflows/worker-ci-workflow-run-rematch.yml`, `templates/ci-transient-rematch.yml`, `tools/run-workflow-run-rematch.mjs`, `tools/lib/rematch-failed-logs.mjs`.
