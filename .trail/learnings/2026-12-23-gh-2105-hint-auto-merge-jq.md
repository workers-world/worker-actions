# release-auto-merge 须把 gh stdout 与 stderr 分开，避免 2.105 hint 污染 jq

## Decided

email-rule-worker issue 494 / run `51267515059`：Release PR verify 全绿，
`release-auto-merge` 在 `jq -r '.state'` 失败，日志
`jq: parse error: Invalid numeric literal at line 1, column 5`。

grokbot-box 的 `gh` 为 2.105.0。检测到 `CURSOR_AGENT` 时，未合并 PR 的
`gh pr view` 把 `hint: if you need to wait...` 打到 **stderr**。
`run_gh_tls_retry` 原先 `out="$("$@" 2>&1)"`，成功路径把 hint+JSON 交给 jq。

修复：stderr 写入临时文件；成功只返回 stdout；失败分类看 stderr（空则回落
stdout）。`worker-fleet-auto-merge.yml` 本来就不合并 stderr，不受影响。
`package.json` 已是待发 `0.2.86`，合入 master 后由 `release-actions-bundle`
打 tag，消费者再 bump 外层 pin。

## Tried and ruled out

不是产品仓 lock / Vitest / npm ci 回归。不能靠 caller 清掉 runner 上的
`CURSOR_AGENT`（reusable workflow 不继承 caller env）。`GH_PROMPT_DISABLED` /
`CI` / `GITHUB_ACTIONS` 关不掉 hint。只在消费仓写 trail learning 不能恢复
Release auto-merge（issue 492 文档 PR 合入后 issue 494 再次 intake）。

## Watch out

看 merge job 的 `gh --version` ≥ 2.105 且 jq column 5，即可判为此类。
发版前消费者 CI 仍 pin `actions/v0.2.85`，Release 会继续红。开发期若临时
pin SHA，nested `worker-release-auto-merge.yml` 也必须指向含本修复的 ref，
否则外层升了仍跑旧叶子。
