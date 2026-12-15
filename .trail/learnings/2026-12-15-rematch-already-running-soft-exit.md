---
title: in-run rematch must soft-exit on already-running; heal via workflow_run
author: cursor-agent
date: 2026-12-15
branch: cursor/rematch-already-running-soft-exit
id: l-rematch-already-running-soft-exit
scope: repo
status: active
src: agent
---

## Decided

`worker-ci-transient-rematch` 在同 run 内调 `gh run rerun` 时，若报
`This workflow is already running` / `cannot be rerun`，改为 summary 记
`already_running` 并 `exit 0`，避免 rematch job 再标红。真正自愈依赖消费者
`workflow_run` rematch（CI completed 后再 rerun），与本仓 dogfood
`ci-transient-rematch.yml` 同模式。

## Tried and ruled out

- 在 in-run rematch 内 sleep/poll 等到 run completed：死锁（本 job 占着 run）。
- 把 already-running 当硬失败：market-qa-agent run 49559163783 即因此二次标红并开 intake。

## Watch out

- 消费者若无 workflow_run rematch，软退出后 verify 仍红，需人工 `gh run rerun --failed`。
- 下一 actions tag 应带上本改动；外层 SHA pin 消费者可提前吃到。
