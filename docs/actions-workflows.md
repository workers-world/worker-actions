# Actions 流程图（workers-world/worker-actions）

本页是 Org 可复用 GitHub Actions 的 **可视化索引**：触发条件、job 依赖、跨 workflow 调用与 composite action 落点。文字规范仍以 [release-pr-ci.md](./release-pr-ci.md)、[actions-releases.md](./actions-releases.md) 为准；图内 **不写死** pin 版本号（当前推荐 tag 见 [manifest/actions-bundle.yaml](../manifest/actions-bundle.yaml)）。

## 目录

1. [总览与图例](#1-总览与图例)
2. [全局调用关系](#2-全局调用关系)
3. [Release PR 端到端](#3-release-pr-端到端)
4. [入口 workflow](#4-入口-workflow)
5. [Leaf workflow 详图](#5-leaf-workflow-详图)
6. [Bundle 发版链](#6-bundle-发版链)
7. [工具 / 验证](#7-工具--验证)
8. [Composite actions 矩阵](#8-composite-actions-矩阵)
9. [Workflow 速查表](#9-workflow-速查表)

---

## 1. 总览与图例

| 符号 / 约定 | 含义 |
|-------------|------|
| 实线箭头 `-->` | `uses:` 调用 reusable workflow，或 `needs` 依赖 |
| `|label|` | 事件或条件（如 `push dev_*`、`PR`、`workflow_run`） |
| 入口 | 可直接被业务仓 / 本仓 / dispatch 触发的 workflow |
| Leaf | 仅 `workflow_call`，由门面或其他 reusable 嵌套调用 |
| 节点 ID | camelCase；不用空格；避免 Mermaid 保留字（如 `end`） |

**两条主轨：**

| 轨 | 入口 | 用途 |
|----|------|------|
| Worker Release PR | `worker-ci.yml`（业务仓）/ `ci.yml`（本仓 dogfood） | `dev_*` → Release PR → 门禁 → auto-merge → `master` |
| Actions Bundle | `release-actions-bundle.yml` + `gh-release-on-tag.yml` + `worker-consumer-actions-bump.yml`（试点 mok1） | 打 `actions/vX.Y.Z` + GitHub Release 页；mok1 自动 bump PR（Phase 1） |

---

## 2. 全局调用关系

跨 workflow 的 `uses:` / `workflow_run` 边。业务仓 `ci-transient-rematch.yml` 只做薄 caller，逻辑在 `worker-ci-workflow-run-rematch.yml`。

```mermaid
flowchart TB
  subgraph entry [入口]
    WCI[worker-ci.yml]
    CI[ci.yml]
    REL[release-actions-bundle.yml]
    GHR[gh-release-on-tag.yml]
    SYNC[worker-sync-default-dev-branch.yml]
  end

  WCI --> WL[worker-workflow-lint]
  WCI --> WV[worker-verify]
  WCI --> BCG[builds-correctness-gate composite]
  WCI --> ERP[worker-ensure-release-pr]
  WCI --> QOD[worker-qodana-scan]
  WCI --> AIR[ai-pr-review]
  WCI --> RAM[worker-release-auto-merge]
  WCI --> NTF[worker-notify-release-pr-blocked]
  WCI --> INRUN[worker-ci-transient-rematch]

  CI --> WL

  THIN[消费仓 ci-transient-rematch.yml] -->|workflow_run CI completed| WRR[worker-ci-workflow-run-rematch]
  DOG[本仓 ci-transient-rematch.yml] -->|workflow_run| WRR

  WV --> SPL[worker-sync-packages-lock]
  WV --> PROM[worker-promote]

  PG[worker-promote-gated] --> PROM
```

来源：[`.github/workflows/`](../.github/workflows/)（尤其 [`worker-ci.yml`](../.github/workflows/worker-ci.yml)、[`ci.yml`](../.github/workflows/ci.yml)）。

`worker-sync-default-dev-branch` 由业务仓 **独立** workflow 调用（与 `ci.yml` 无 `needs`）；verify 失败时仍可同步默认分支。

> 本仓 `ci.yml` 当前仅保留 fork-safe 的 `workflow-lint`（无 secrets）；Release PR / auto-merge / notify 链只在业务仓经 `worker-ci` 挂载。本仓发版（dev → master）由人工开 PR，见 [actions-releases.md](./actions-releases.md)。

---

## 3. Release PR 端到端

业务仓经 `worker-ci` 编排后的 push / PR 双轨（简化并行关系）。

```mermaid
flowchart TB
  subgraph pushEvent [push_dev]
    pushLint[workflow-lint]
    pushVerify[verify]
  end

  subgraph prEvent [pull_request_dev_to_master]
    prLint[workflow-lint]
    prVerify[verify]
    qodana[qodana]
    aiReview[ai-pr-review]
    merge[release-auto-merge]
    notify[notify-blocked]
  end

  pushLint --> ensurePR[ensure-release-pr]
  ensurePR --> releasePR[Release_PR_open]
  releasePR -.->|synchronize| prEvent

  prLint --> aiReview
  prVerify --> merge
  qodana --> merge
  prLint --> merge
  merge -->|failure_or_skipped| notify
```

| 事件 | 运行的 job |
|------|------------|
| `push` → `dev_*` | verify（含 sync-lock）→ ensure-release-pr；另有独立 Sync default branch |
| `pull_request` → `master`（head=`dev_*`） | verify、可选 workflow-lint（`skip_workflow_lint: false`）、qodana、可选 ai-pr-review → release-auto-merge；失败/绿门未合时 notify-blocked |

文字说明见 [release-pr-ci.md](./release-pr-ci.md)。

---

## 4. 入口 workflow

### 4.1 `worker-ci.yml`（业务仓门面）

唯一推荐入口：业务仓 `ci.yml` 只 `uses` 本文件，勿再展开 leaf。

```mermaid
flowchart TB
  lint[workflow-lint]
  verify[verify]
  ensure[ensure-release-pr]
  qodana[qodana]
  aiReview[ai-pr-review]
  merge[release-auto-merge]
  notify[notify-blocked]

  lint -->|push_dev_and_success| ensure
  lint -->|PR_and_success| aiReview
  lint --> merge
  verify --> merge
  qodana --> merge
  lint --> notify
  verify --> notify
  qodana --> notify
  merge --> notify
```

| Job | needs | 主要触发条件 |
|-----|-------|-------------|
| workflow-lint | — | Release PR 且 `skip_workflow_lint: false`（默认 skipped） |
| verify | — | 始终（由 nested worker-verify 按事件细分） |
| ensure-release-pr | workflow-lint, verify | push `dev_*`；lint 常 skipped |
| qodana | — | 同仓 Release PR（`dev_*` → `master`） |
| ai-pr-review | workflow-lint | 同上 + lint success；默认 `skip_ai_review: true`；非 merge 门禁 |
| release-auto-merge | lint, verify, qodana | 三门全 success/skipped；可选非 draft |
| notify-blocked | lint, verify, qodana, merge | PR 且 merge 非 success |

来源：[`worker-ci.yml`](../.github/workflows/worker-ci.yml)。

### 4.2 `ci.yml`（本仓 dogfood）

本仓无应用代码，且 `ci.yml` 须对所有 PR（含 fork）安全：**仅**跑无 secrets 的 `workflow-lint`。Release PR / auto-merge / notify 链不在本仓挂载——本仓 `dev_*` → `master` 由人工开 PR（见 [actions-releases.md](./actions-releases.md)）。

```mermaid
flowchart LR
  lint[workflow-lint]
```

来源：[`ci.yml`](../.github/workflows/ci.yml)。合入 `master` 且改了 workflows/actions 后由 [Bundle 发版链](#6-bundle-发版链) 打 tag。

### 4.3 业务仓 caller 模板

推荐形态（与 `worker-ci` 注释一致）：单一 job `uses: …/worker-ci.yml@actions/vX.Y.Z`，`secrets: inherit`，`with` 只传仓间差异。

[`docs/templates/ci-release-pr.yml`](./templates/ci-release-pr.yml) 仍为 **展开 leaf** 的历史示例；新仓优先薄壳调 `worker-ci`，避免与门面双轨漂移。Sync default branch 须 **另建** 独立 workflow，勿并入 `ci.yml`。

---

## 5. Leaf workflow 详图

### 5.1 Verify 轨

#### `worker-verify.yml`

```mermaid
flowchart LR
  syncLock[sync-lock_optional] --> verifyJob[verify]
  verifyJob --> promoteJob[promote_optional_legacy]
```

verify 步骤摘要：sync-lock（push `dev_*` 与同仓 `pull_request`，CI heal lock + 浅层 lock 导出，**不**跑干净 `npm ci` / dry-run；#221 R4 Axis C）→ verify job：checkout（PR **head SHA**）→ setup-node **Node 24**（tarball cache；自托管关 save）→ **托管** `node_modules` restore（#221 R6）→ 物化 SDK（可选）→ **`npm ci --prefer-offline` 当 cache/自托管**（PR 硬门禁；**自托管另加 `--ignore-scripts`**，避开缺 make 时的 native 编译，#292 / sync-lock #291）→ **`correctness_on_builds: false`（默认）**：`npm run check`（与独立 `npm test` **并行**当脚本不同；#221 R5 Axis B）→ 托管 `node_modules` save（R6）→ **`correctness_on_builds: true`（#221 R7；R9 回滚 R8 npm ci 跳过）**：仍跑 setup-node / 物化 / `npm ci` / cache save，**跳过** check∥test（Builds build command）→ worker-ci 并行 **`builds-correctness-gate`**（#221 R11：首轮立即查询 + 自适应 **2s→5s→10s→cap 20s** 轮询 CF Workers Builds GitHub Check；R9 曾试固定 5s、R10 固定 20s）。

| 事件 | npm ci / lock 门禁 |
|------|-------------------|
| `pull_request`（feature→`dev_*` 或 Release→`master`） | sync-lock 浅层 + heal；verify **`npm ci` 必须 success**；失败阻断合入 / auto-merge |
| `push` → `dev_*` | sync-lock 可选刷新 lock（**无** push 侧 npm ci 硬跑）；合入门槛只在 PR |

| Job | 条件 |
|-----|------|
| sync-lock | `sync_packages_lock` +（push `dev_*` **或** 同仓 `pull_request`）→ 调 `worker-sync-packages-lock` |
| verify | sync-lock success 或 skipped |
| promote | `promote: true` + push `dev_*` → 调 `worker-promote`（日常 Release PR 仓须 `false`） |

来源：[`worker-verify.yml`](../.github/workflows/worker-verify.yml)。

#### `worker-sync-packages-lock.yml`

```mermaid
flowchart LR
  checkout[checkout_with_PAT] --> refresh[refresh_package-lock] --> commit[commit_and_push]
```

来源：[`worker-sync-packages-lock.yml`](../.github/workflows/worker-sync-packages-lock.yml)。#221 R11：回滚 R10——heal 预检与 `run_verify` 门禁/export 各一次 `package-lock-in-sync`（lock 已同步时仍双调用）。

### 5.2 门禁

#### `worker-workflow-lint.yml`

```mermaid
flowchart LR
  checkout[checkout_caller] --> install[actionlint_shellcheck]
  install --> zbase[checkout_zizmor_baseline]
  zbase --> zmerge[merge_zizmor_yml]
  zmerge --> zrun[zizmor_config]
  zrun --> lint[actionlint]
  lint --> parse[JSON_YAML_parse]
  parse --> pin[forbid_master_pin]
  pin --> hygiene[hygiene_and_secrets_scan]
```

zizmor：从 `zizmor_baseline_repository`（默认 `workers-world/worker-actions`）与 `zizmor_baseline_ref`（嵌套 reusable 时须与 `@actions/vX.Y.Z` pin 一致；直接 `uses` 本 workflow 且 `github.workflow_ref` 指向 `worker-workflow-lint.yml@…` 时可从 workflow_ref 解析）拉取 `zizmor.yml` 基线（`actions/*` 与 `workers-world/*` 为 **ref-pin**，其余 hash-pin），与 caller 仓库根目录或 `.github/` 下的 `zizmor.yml` **合并** 后以 `--config` 运行。嵌套门面（如 `worker-ci`）时 `github.workflow_ref` 为 caller 的 `ci.yml`，不得用作基线 ref。多数 consumer 无本地配置时仍获得基线；若有（例如仅 `secrets-inherit` ignore），合并后保留 caller 规则且基线 unpinned-uses 策略仍生效。zizmor 在 `--config` 模式下不会二次加载本地文件，故必须显式合并。

actionlint 仍 pin `1.7.12`：`$/` 同仓引用与 GitHub.com 已文档化的 `job.workflow_sha` / `job.workflow_ref` / `job.workflow_repository` / `job.workflow_file_path` 会误报，`workflow-lint` 用 `-ignore` 放行；未知 `job.*` 仍阻断。

来源：[`worker-workflow-lint.yml`](../.github/workflows/worker-workflow-lint.yml)。

#### `worker-qodana-scan.yml`

```mermaid
flowchart LR
  checkout[checkout_head_sha] --> gate[qodana-scan-gate]
  gate -->|org未启用或skip| skipSum[skip_pass_summary]
  gate -->|shouldScan| validate[validate_qodana_yaml]
  validate --> scan[JetBrains_qodana-action]
  scan --> parse[qodana-parse_composite]
  skipSum --> parse
  parse --> artifact[upload_artifact]
  artifact --> comment[PR_comment]
  comment --> failOnly[qodana-parse_fail_only]
```

来源：[`worker-qodana-scan.yml`](../.github/workflows/worker-qodana-scan.yml)；说明见 [qodana-ci.md](./qodana-ci.md)。

#### `ai-pr-review.yml`

```mermaid
flowchart TB
  start[workflow_call] --> skipCheck{skip_or_no_token}
  skipCheck -->|skip| done[workflow_success]
  skipCheck -->|run| review[review_continue_on_error]
  review --> preflight[LLM_preflight]
  preflight --> checkoutBundle[checkout_actions_bundle]
  checkoutBundle --> composite[ai-pr-review_composite]
  composite --> comment[sticky_PR_comment]
```

来源：[`ai-pr-review.yml`](../.github/workflows/ai-pr-review.yml)；说明见 [ai-review/README.md](./ai-review/README.md)。（OCR 已移除。）

### 5.3 Release PR 操作

#### `worker-ensure-release-pr.yml`

```mermaid
flowchart LR
  installGh[ensure_gh] --> createPr[gh_pr_create_if_missing]
```

条件由 caller（`worker-ci` / `ci.yml`）限制为 push `dev_*`。来源：[`worker-ensure-release-pr.yml`](../.github/workflows/worker-ensure-release-pr.yml)。

#### `worker-release-auto-merge.yml`

```mermaid
flowchart LR
  installGh[ensure_gh] --> checkPr[validate_PR_mergeable] --> mergePr[gh_pr_merge]
```

`gh pr merge` 若遇 GraphQL TLS handshake / 平台 `Something went wrong` / `api.github.com/graphql` 的 `connection timed out` 或 `i/o timeout`，先再读 PR `state`：已 `MERGED` 则当成功。读超时不得当作请求未发出而盲重试；仍 `OPEN` 时才有界重试 merge。`::error::gh pr merge 失败` 须带上 stderr，便于 rematch 分类。

来源：[`worker-release-auto-merge.yml`](../.github/workflows/worker-release-auto-merge.yml)。

#### `worker-notify-release-pr-blocked.yml`

```mermaid
flowchart LR
  checkout[checkout_bundle_tools] --> annotations[gh-run-annotations]
  annotations --> buildMail[build_email]
  buildMail --> send[action-notify-email]
```

来源：[`worker-notify-release-pr-blocked.yml`](../.github/workflows/worker-notify-release-pr-blocked.yml)。

### 5.4 默认分支

#### `worker-sync-default-dev-branch.yml`

```mermaid
flowchart LR
  installGh[ensure_gh] --> scan[scan_remote_dev_branches]
  scan --> decide{push_is_latest_dev}
  decide -->|yes| patch[PATCH_default_branch]
  decide -->|no| skipSync[skip]
```

业务仓独立挂载；本仓（`.github`）保持 `master` 为默认分支。来源：[`worker-sync-default-dev-branch.yml`](../.github/workflows/worker-sync-default-dev-branch.yml)。

### 5.5 遗留 promote

日常业务仓走 `worker-ci`，勿与 release 门禁抢跑。

#### `worker-promote.yml`

```mermaid
flowchart LR
  installGh[ensure_gh] --> ensurePr[create_or_reuse_Release_PR]
  ensurePr --> tryMerge[gh_pr_merge]
  tryMerge -->|blocked_by_checks| autoMerge[gh_pr_merge_auto_and_poll]
```

来源：[`worker-promote.yml`](../.github/workflows/worker-promote.yml)。

#### `worker-promote-gated.yml`

```mermaid
flowchart LR
  gate[check_verify_qodana_results] -->|pass| promote[worker-promote]
```

来源：[`worker-promote-gated.yml`](../.github/workflows/worker-promote-gated.yml)。

---

## 6. Bundle 发版链

方案 B：**tag 先存在，再在各业务仓手工 bump pin**。详见 [actions-releases.md](./actions-releases.md)。

```mermaid
sequenceDiagram
  participant Dev as dev_branch
  participant CI as ci_yml
  participant Master as master
  participant Rel as release-actions-bundle
  participant GHR as gh-release-on-tag
  participant Consumers as worker_repos

  Dev->>CI: push
  CI->>Master: Release_PR_auto-merge
  Master->>Rel: push_paths_workflows_actions_or_version_bump
  Rel->>Rel: read_package_json_version_and_tag
  Note over Rel: version 未 bump（tag 已存在）则 skip
  Rel->>GHR: push_tag_event
  GHR->>GHR: create_gh_release
  Rel->>Master: open_pins_and_manifest_PR_skip_release
  Note over GHR,Consumers: tag create → worker-consumer-actions-bump（mok1 PR）；push tag → GHR
  Note over Consumers: 其余仓仍手工 bump
```

### `gh-release-on-tag.yml`

`push` → `actions/v*` tag 时调用 [`create-gh-release.yml`](../.github/workflows/create-gh-release.yml)（同仓 dogfood）。与 `release-actions-bundle` 解耦。详见 [gh-release.md](./gh-release.md)。

### `release-actions-bundle.yml`

```mermaid
flowchart LR
  trigger[push_master_or_dispatch] --> resolve[resolve_version]
  resolve --> pins[rewrite_nested_pins]
  pins --> commit[commit_on_chore_branch]
  commit --> tag[git_tag_actions_v]
  tag --> pushTag[push_tag]
  pushTag --> backfillPr[open_pins_manifest_PR_to_dev]
```

触发：`push` → `master` 且 paths 含 `.github/workflows/**` 或 `.github/actions/**`；或 `workflow_dispatch`（可指定 `version`）。**squash subject**（首行）或 **merge commit 的 PR 标题行**含 `[skip actions-release]` 时跳过（全文/squash 正文里的历史 skip 不触发；见 #294）。

来源：[`release-actions-bundle.yml`](../.github/workflows/release-actions-bundle.yml)。

### `worker-consumer-actions-bump.yml`

`create` → annotated `actions/v*` tag 后，对试点消费者（**mok1**）克隆 default `dev_*`、重写 `.github/workflows` 外层 pin、开/更新 `chore/bump-worker-actions-pins` PR。`workflow_dispatch` + `dry_run` 可试点；**不**订阅 `release published`。详见 [consumer-actions-bump.md](./consumer-actions-bump.md)。

### `worker-dev-pin-align.yml`

dev（默认 `dev_*`）内层 nested pin 落后于最新 `actions/v*` 时，重写 Phase A 同款路径并开/更新 PR **base=dev**（WW-303 / #144）。触发：daily schedule、`push` → `dev_*`、annotated `actions/v*` tag `create`、`workflow_dispatch`（`dry_run`）。**不**自动合 master；若 `chore/actions-bundle-*` bundle 回填 PR 已开则 **跳过**（与 `release-actions-bundle` Phase B 去重）。与 consumer bump 独立。

---

## 7. 工具 / 验证

本仓 `ci.yml` 对 **所有 PR（含 fork）** 跑 [`worker-workflow-lint.yml`](../.github/workflows/worker-workflow-lint.yml)（无 secrets）。Java Maven reusable workflow 在独立仓 [workers-world/java-actions](https://github.com/workers-world/java-actions)。

发布管线 **耗时基线 / benchmark**（WW-148 Phase A）：[`release-pipeline-benchmark.md`](./release-pipeline-benchmark.md) · 分析器 [`tools/release-pipeline-benchmark/`](../tools/release-pipeline-benchmark/analyze.mjs)。

---

## 8. Composite actions 矩阵

路径：[`.github/actions/`](../.github/actions/)。

```mermaid
flowchart TB
  subgraph composites [composite_actions]
    ghCli[ensure-gh-cli]
    aiAct[ai-pr-review]
    qodParse[qodana-parse]
  end

  REL[release-actions-bundle] --> ghCli
  AIR[ai-pr-review] --> aiAct
  QOD[worker-qodana-scan] --> qodParse
```

| Composite | 被谁调用 |
|-----------|----------|
| `ensure-gh-cli` | `release-actions-bundle`（部分 leaf 内联安装 gh，未必走此 action） |
| `ghcr-docker-login` | 业务仓容器 deploy workflow（caller；见 [container-worker-deploy-auth.md](./container-worker-deploy-auth.md)） |
| `npm-ci-github-packages` | 业务仓容器 deploy workflow（caller；见 [container-worker-deploy-auth.md](./container-worker-deploy-auth.md)） |
| `ai-pr-review` | `ai-pr-review.yml` |
| `qodana-parse` | `worker-qodana-scan` |
| `qodana-scan-gate` | `worker-qodana-scan` |
| `builds-correctness-gate` | `worker-ci`（#221 R7；轮询 CF Workers Builds GitHub Check） |

跨仓 reusable 嵌套的 **workflow 与 composite** 均须全路径 `@actions/vX.Y.Z`（`$`/`./` 会解析到 caller 业务仓）；仅同仓 smoke 或先 checkout bundle 后可用相对路径（见 [actions-releases.md](./actions-releases.md)）。

---

## 9. Workflow 速查表

| Workflow | 触发 | 类型 | 上游 | 下游 |
|----------|------|------|------|------|
| `ci.yml` | push `dev_*`；PR → `master`（含 fork） | 本仓入口 | — | workflow-lint（无 secrets；fork-safe） |
| `worker-ci.yml` | `workflow_call` | 业务仓门面 | 业务仓 `ci.yml` | lint, verify, builds-correctness-gate, ensure-pr, qodana, ai-pr-review, ci-failure-comment, auto-merge, notify |
| `worker-workflow-lint.yml` | `workflow_call` | Leaf | worker-ci / ci | —（actionlint / manifest 格式 / 卫生 / 凭据扫描） |
| `worker-verify.yml` | `workflow_call` | Leaf | worker-ci | sync-packages-lock, promote |
| `worker-sync-packages-lock.yml` | `workflow_call` | Leaf | worker-verify | — |
| `worker-ensure-release-pr.yml` | `workflow_call` | Leaf | worker-ci / ci | — |
| `worker-qodana-scan.yml` | `workflow_call` | Leaf | worker-ci | composite `qodana-parse`, `qodana-scan-gate` |
| `ai-pr-review.yml` | `workflow_call` | Leaf | worker-ci / caller | composite `ai-pr-review`；非 merge 门禁 |
| `worker-ci-failure-comment.yml` | `workflow_call` | Leaf | worker-ci | PR 门禁失败摘要评论 |
| `worker-outdated-pr-check.yml` | `workflow_call` | Leaf | 业务仓自建 trigger | Outdated PR Check status（72h） |
| `worker-outdated-pr-refresh.yml` | `workflow_call` | Leaf | 业务仓自建 cron | 刷新 outdated status |
| `worker-release-auto-merge.yml` | `workflow_call` | Leaf | worker-ci / ci | — |
| `worker-notify-release-pr-blocked.yml` | `workflow_call` | Leaf | worker-ci / ci | action-notify-email |
| `worker-sync-default-dev-branch.yml` | `workflow_call` | Leaf | 业务仓独立 workflow | — |
| `worker-ci-transient-rematch.yml` | `workflow_call` | Leaf | worker-ci 门禁 failure 后 | 同 run 内 rematch；already running 则软退出 |
| `worker-ci-workflow-run-rematch.yml` | `workflow_call` | Leaf | 业务仓 / 本仓 `ci-transient-rematch.yml`（`workflow_run`） | CI completed 后 rerun；`.ww-gha` + `--repo` 调用方仓 |
| `ci-transient-rematch.yml` | `workflow_run` | 本仓 / 业务仓薄 caller | CI 等 completed | `worker-ci-workflow-run-rematch.yml` |
| `planning-release.yml` | `workflow_call` | Leaf | 业务仓 `planning-release`（dispatch） | prepare → publish（Wrangler versions）；见 [planning-release.md](./planning-release.md) |
| `worker-promote.yml` | `workflow_call` | Leaf / legacy | worker-verify, promote-gated | — |
| `worker-promote-gated.yml` | `workflow_call` | Leaf / legacy | 遗留 caller | worker-promote |
| `release-actions-bundle.yml` | push `master`（paths，含 `package.json` 版本 bump）；dispatch | 本仓发版 | — | tag + manifest/pin 回填 PR → dev |
| `gh-release-on-tag.yml` | push `actions/v*` | 本仓入口 | tag push | create-gh-release |
| `worker-consumer-actions-bump.yml` | `create` tag `actions/v*`；dispatch | 本仓入口 | annotated tag | mok1 bump PR（试点） |
| `worker-dev-pin-align.yml` | schedule；push `dev_*`；`create` tag；dispatch | 本仓入口 | dev lag | dev 内层 pin 对齐 PR |
| `create-gh-release.yml` | `workflow_call` | Leaf（跨仓通用） | gh-release-on-tag / 业务仓 caller | softprops Release |

内层嵌套 pin 与外层入口 pin 须同版本；勿长期「外层已升、内层仍旧」。版本权威 = [package.json](../package.json) `version`；CI 回填的当前推荐 tag 见 [manifest/actions-bundle.yaml](../manifest/actions-bundle.yaml)。

## 相关

- [release-pr-ci.md](./release-pr-ci.md) — Release PR 模型与前置 Secret
- [actions-releases.md](./actions-releases.md) — Bundle tag / bump 消费者
- [gh-release.md](./gh-release.md) — GitHub Release 页面（跨仓 `create-gh-release`）
- [ai-review/README.md](./ai-review/README.md) — AI PR review（OCR 已废弃）
- [qodana-ci.md](./qodana-ci.md) — Qodana
- [container-worker-deploy-auth.md](./container-worker-deploy-auth.md) — 容器 Worker GHCR + npm Packages 鉴权 composite（WW-167）
- Java Maven CI：独立仓 [workers-world/java-actions](https://github.com/workers-world/java-actions)
