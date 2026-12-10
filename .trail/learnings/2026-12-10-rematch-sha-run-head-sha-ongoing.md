---
title: rematch SHA 闸勿用 run.head_sha 自证未前进
author: Ongoing-z
date: 2026-12-10
branch: dev_00_05_00
id: l-8f4bfb22
scope: repo
status: active
src: agent
---

## Watch out
`GET /actions/runs/{id}` 的 `head_sha` 是 run 触发时固化的，rerun 不变、恒等于失败时的 HEAD_SHA——拿它当「tip 未前进」的证据是同义反复，永远放行（3a4d109 首版即此 bug：pr list 未命中 head SHA 时回退到 run.head_sha，导致 SHA 闸只在亚秒级竞态下才拦得住）。
判断 tip 是否前进要取**分支真实 tip**：失败 run 的 `head_branch`（PR head 分支或 push 分支）经 `repos/{repo}/branches/{branch}` API 比较，含 `/` 的分支名用 `encodeURIComponent`（实测 `release%2F1.85` 可用）。backoff sleep 后的二次闸同样要重拉分支 tip，勿复用任何固化值。tip 拉取失败（fork PR 404 / 分支已删）按 fail-open 放行，summary 记 `current: (unset)`。分支 API 只需 metadata read，极简 permissions（actions:write + checks:read）下可用。
另外 `Error: The operation was canceled.` 勿归为可自动 rerun 的瞬时签名：canceled 常来自 concurrency cancel，rerun 会冲掉新 CI。
