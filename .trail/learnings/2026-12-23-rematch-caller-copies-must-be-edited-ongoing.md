---
title: Rematch caller copies must be edited in the worker-actions template
author: Ongoing-z
date: 2026-12-23
branch: dev_00_07_00
id: l-ee6956ba
scope: repo
status: active
src: agent
touches:
  - ".github/workflows/ci-transient-rematch.yml"
  - ".github/workflows/worker-ci.yml"
  - package.json
  - templates/ci-release-pr.yml
  - templates/ci-transient-rematch.yml
  - templates/sync-default-branch.yml
  - tools/transient-ci-rematch.test.mjs
  - ".github/workflows/ci.yml"
---

## Decided
- Fleet rematch 的 `workflow_run.branches` 必须含 `chore/**` 与 `bot/**`，因为 bump/bot PR 的 head 不是 `dev_*`/`cursor/**`。过滤发生在薄 caller，改 reusable workflow 无效。
- 消费仓 `.github/workflows/ci.yml`、`ci-transient-rematch.yml`、`sync-default-branch.yml` 是模板副本。逻辑只改 `templates/`，发版后再 sync。副本上只允许改 `@actions/v*` pin 与文件头 bundle 版本。
- `worker-ci` 的 `generated-copy-guard` 在消费仓 PR 上跑：新文件对齐已发布模板，或相对 base 仅为 pin/注释，否则失败并指向 canonical。fleet/release auto-merge 须等该 job 成功。
- 发版 bump `package.json` 到 `0.2.87`；内层 pin 仍对齐最新已发布 tag，由 Phase A 改写。

## Tried and ruled out
- 只改某一个消费仓的 rematch caller（如 browser_run#106）：其它仓仍漏 rematch，且后续模板 sync 会整文件覆盖。
- 只靠文件头「复制到 Worker」：Cloud Agent 仍会改副本，因为任务派在业务仓时改副本能让本仓立刻生效。
- 把 guard 挂在默认 skip 的 workflow-lint 上：Release PR 默认不跑 lint，拦不住。

## Watch out
- `workflow_run` 只加载默认分支上的薄 caller；铺到各仓 default `dev_*` 后才生效。
- 旧 pin 的消费仓在 bump 到含 guard 的 tag 之前没有硬门，须靠 sch1 prompt。
- `--rematch-only` 只铺 rematch caller；`ci.yml` / `sync-default-branch.yml` 的 GENERATED 头要等对应模板 sync。

In the code: `templates/ci-transient-rematch.yml`; `.github/workflows/ci-transient-rematch.yml`; `.github/workflows/worker-ci.yml` `generated-copy-guard`; `tools/check-generated-workflow-copies.mjs`.
