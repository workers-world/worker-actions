---
title: "actionlint 1.7.12 needs ignore for documented job.workflow_* contexts"
author: cursor-agent
date: 2026-12-21
branch: cursor/sch1-task-gate-4226-fe83
id: l-actionlint-job-workflow-sha-ignore-20261221
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-workflow-lint.yml
  - .github/workflows/worker-ci-workflow-run-rematch.yml
  - tools/transient-ci-rematch.test.mjs
  - docs/actions-releases.md
  - docs/actions-workflows.md
---

## Decided
- `worker-ci-workflow-run-rematch.yml` 继续用 `job.workflow_sha` 作为跨仓 tools 默认 ref；这是 GitHub.com 文档中的 reusable workflow 身份，不是笔误。
- 官方 actionlint 最新发行版仍是 `1.7.12`，其 `job` 对象类型没有 `workflow_sha` / `workflow_ref` / `workflow_repository` / `workflow_file_path`，会把合法表达式判失败并挡住 Release PR 的 `workflow-lint`。
- 与 `$/` 误报同一处理：在 `worker-workflow-lint.yml` 增加窄口径 `-ignore`，只放行这四个已文档化属性；`job.not_a_real_prop` 一类未知属性仍失败。

## Tried and ruled out
- 升到非官方 fork 的 actionlint 1.9.0：`rhysd/actionlint` 最新 tag 仍是 `v1.7.12`，下载路径按官方 checksums 校验，不能换成未发布或 fork 产物。
- 改写成 `job['workflow_sha']`：1.7.12 对 index 语法同样报 `property "workflow_sha" is not defined`。
- 去掉 `job.workflow_sha`、改 checkout 调用方 `github.sha`：消费仓会把 tools 指到自己的仓，破坏 rematch 默认 pin。

## Watch out
- Release PR `dev_*` → `master` 会跑 `ci.yml` 的 workflow-lint；PR #399 合入 `dev_00_05_00` 后第一次在 `master` 目标 PR 上暴露此误报。
- 以后若官方 actionlint 发行版收录 `job.workflow_*`，应升级 pin 并删掉这条 ignore，不要长期堆积。
