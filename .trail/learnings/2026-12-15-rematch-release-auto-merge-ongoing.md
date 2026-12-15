---
title: rematch 须等 release-auto-merge；merge 失联也要自愈
author: cursor-agent
date: 2026-12-15
branch: cursor/sch1-task-gate-3851-rematch-merge
id: l-rematch-merge-20261215
scope: repo
status: active
src: agent
touches:
  - .github/workflows/worker-ci.yml
  - .github/workflows/worker-ci-transient-rematch.yml
  - tools/transient-ci-rematch.test.mjs
---

## Decided
`ci-transient-rematch` 的 `needs` 加入 `release-auto-merge`，`if` 与 nested `merge_result` 在 merge job `failure` 时也评估。根因：lib-newbook-worker run 49483820429 上 verify 全绿，merge 因 self-hosted lost communication 标红（实际已合入 #102），而 rematch 原先只看 verify/lint/qodana/builds，在 merge 失败前就已 skip。

## Tried and ruled out
- 只当瞬时、不开上游修复：gate.gha_ci 会反复 intake；消费者无法改 reusable `needs`/`if`。
- 只 pin #392 的 99ed411：仍不覆盖 merge-only 失联。

## Watch out
nested rematch 须 SHA-pin 到含 `merge_result` input 的提交后再传 `with.merge_result`，否则 unexpected input。下一版 `actions/v0.2.x` tag 发出后改回 tag pin。
