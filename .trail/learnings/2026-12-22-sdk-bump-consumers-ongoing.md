---
title: SDK 消费方 bump 前必须刷新 consumers 快照
author: Ongoing-z
date: 2026-12-22
branch: dev_00_06_00
cost: { minutes: 1, tokens: 0 }
id: l-f2cf617e
scope: repo
status: active
src: agent
touches:
  - tools/consumer-actions-bump/fetch-consumers.mjs
  - ".github/workflows/worker-consumer-sdk-bump.yml"
---

## Decided
- `worker-consumer-sdk-bump` prepare 在拉 `GET /v1/consumers?status=upgradable` 之前先 `POST /v1/consumers/scan?dep=`（`CONSUMERS_REFRESH=1`），避免 SDK 刚打 tag 时 D1 快照仍按旧 latest 把全仓标成 current。
- actions bump 默认不 refresh，保持原 GET-only。

## Watch out
- scan 超时单独加长到 120s；scan 失败应让 prepare 失败，不能回落到过期快照。
- dispatch 仍走 `worker-actions@master`，本改动要进 master 后 SDK 发布才会扫到新快照。

In the code: `tools/consumer-actions-bump/fetch-consumers.mjs`, `.github/workflows/worker-consumer-sdk-bump.yml`.
