---
title: sync-master git and gh calls need bounded transport retry
author: cursor-agent
date: 2026-12-28
branch: cursor/sch1-task-gate-4520-ac33
id: l-sync-master-git-transport-retry-20261228
scope: repo
status: active
src: agent
touches:
  - .github/actions/sync-master-into-release-branch/remote-retry.sh
  - .github/actions/sync-master-into-release-branch/sync.sh
  - tools/lib/ci-selfheal-catalog.json
  - tools/lib/sync-master-remote-retry.test.mjs
---

## Decided

advisor-worker run 52262215321（issue 165）在 `sync-master-into-release-branch` 的
`git fetch` 报 `GnuTLS recv error (-110)`，annotation 只有 exit code 128，rematch
判为 `ci.unknown.unclassified.none`。preflight 的 compare 重试没有覆盖这个 composite。
`remote-retry.sh` 对 fetch/pull/push 与 gh 只读调用做最多 3 次重试，auth 和
non-fast-forward 立即失败。catalog 增加 log 签名 `ci.infra.git.transport_transient`。

## Tried and ruled out

- 在消费仓改 workflow 副本：副本会被 bundle 覆盖，且消费仓已 pin 最新 tag。

## Watch out

- 重试耗尽时输出固定标记 `sync-master transient remote error persisted`，catalog 靠它覆盖所有可重试错误。
- 中间重试不要把原始传输错误写进日志，否则同一 job 之后的确定性失败会被 rematch 误判。
- stdout 与 stderr 分开，成功路径只返回 stdout。
- 新增的 `git`/`gh` 远端调用要包 `retry_remote`。
