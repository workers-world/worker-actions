---
title: sync-lock stages .npmrc only when the consumer has one
author: cursor-agent
date: 2026-12-28
branch: cursor/sync-lock-npmrc-staging-7d73
id: l-sync-lock-optional-npmrc-staging-20261228
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-sync-packages-lock.yml
  - .github/workflows/worker-verify-dogfood.yml
  - .github/actions/sync-master-into-release-branch/regenerate-lock-from-package-json.sh
  - tools/sync-lock-npmrc-staging.test.mjs
---

## Decided

manim-playground-worker run 51921171837（issue 75 / WW-2267）没有 `@workers-world/*` 依赖，
`refresh-package-lock.mjs` 因此不会创建 `.npmrc`，无条件 `git add package-lock.json .npmrc`
以 exit 128 失败。提交刷新后的 lock 时始终暂存 `package-lock.json`，只在 `.npmrc` 存在时暂存它。

## Tried and ruled out

- `git add package-lock.json .npmrc 2>/dev/null || git add package-lock.json`：会吞掉 `.npmrc` 存在时的真实暂存错误。

## Watch out

- `worker-verify-dogfood.yml` 内联了一份 sync-lock 步骤，改 `worker-sync-packages-lock.yml` 时要同步。
- `worker-sync-packages-lock-dogfood.yml` 只是占位，没有提交逻辑。
