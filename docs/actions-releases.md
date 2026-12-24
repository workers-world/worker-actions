# Actions Bundle 发布（workers-world/worker-actions）

Worker 仓通过 **semver tag** 引用可复用 workflow，**禁止** `@master`。

发版链 Mermaid（`release-actions-bundle` + `gh-release-on-tag`）见 [actions-workflows.md §6](./actions-workflows.md#6-bundle-发版链)。GitHub Release 页面见 [gh-release.md](./gh-release.md)。

| 项 | 约定 |
|----|------|
| Tag 格式 | `actions/vX.Y.Z`（与业务 `v*` Release 区分） |
| 当前版本 | **权威 = [package.json](../package.json) `version`**（对齐 SDK 语义）；CI 回填的说明书见 [manifest/actions-bundle.yaml](../manifest/actions-bundle.yaml) |
| Caller 示例 | `uses: workers-world/worker-actions/.github/workflows/worker-ci.yml@actions/v0.1.0` |
| 跨仓嵌套（门面 / leaf 对业务仓暴露） | **reusable workflow 与 composite action 一律全路径** `workers-world/worker-actions/.github/…@actions/vX.Y.Z`。跨仓 `workflow_call` 时 `$/`/`./` 会解析到 **业务仓**（workflow：`workflow was not found`；composite：`Can't find 'action.yml' under …/counter-worker/.github/actions/…`）。 |
| 同仓例外 | 本仓 smoke / dogfood、或 **先 checkout** `workers-world/worker-actions` 再 `uses: ./.gha-actions-bundle/...`（如 OCR）仍可用相对路径。 |

## 为何不用 `@master`

`@master` 在共享仓被误改或攻陷时，全 Org Worker 行为会无感知漂移，且 `secrets: inherit` 会把 Secret 暴露给可变 workflow。固定 tag 后，升级需显式 bump。


## 坑：跨仓时 `$/` / `./` 嵌套（workflow **与** composite）

业务仓 `uses: …/worker-ci.yml@actions/vX.Y.Z` 时，bundle **内部**若再写：

| 写法 | 实际解析到 | 典型报错 |
|------|------------|----------|
| `uses: $/.github/workflows/….yml` 或 `./.github/workflows/…` | **caller 业务仓** | `workflow was not found` |
| `uses: ./.github/actions/package-lock-in-sync` | **caller 业务仓** | `Can't find 'action.yml' under …/<worker>/.github/actions/…` |

（历史：`v0.4.35` 在 `worker-sync-packages-lock` / `worker-verify` 用相对路径引用 composite → counter-worker sync-lock 红。）

**结论**：对业务仓暴露的 reusable workflow 内，嵌套 **workflow 与 composite** 都必须写全路径并 pin **与本 bundle 同版本** tag：

```yaml
uses: workers-world/worker-actions/.github/actions/package-lock-in-sync@actions/vX.Y.Z
uses: workers-world/worker-actions/.github/workflows/worker-sync-packages-lock.yml@actions/vX.Y.Z
```

`$/` / `./` **仅**用于：同仓 smoke / dogfood；或已 `actions/checkout` 把 bundle 拉进 workspace 后的本地 `uses:`（如 OCR）。

## 两层版本（外层 pin vs 内层嵌套）

| 层 | 谁写 | 例子 | 作用 |
|----|------|------|------|
| **外层** | 业务仓 / templates | `worker-ci.yml@actions/v0.4.8` | 选定整份 bundle 入口 |
| **内层** | bundle 内 workflow | `worker-ci` → `ai-pr-review.yml@actions/vX.Y.Z`（可选） | 叶子 workflow / composite 实际版本 |

**外层升了、内层没升 = 仍跑旧叶子。**  
例如 tag `actions/v0.4.4` 内容里嵌套仍写 `@actions/v0.4.3` 时，业务仓即便 pin `v0.4.4`，OCR/notify 等仍解析到 `v0.4.3`。

`manifest/actions-bundle.yaml` 只是「当前推荐 tag」说明书，**不参与** GHA 解析；真正生效的是 YAML 里的 `uses: …@tag`。

## 方案 B：tag 先存在，再手工 bump 消费者（推荐）

**原则**：业务仓 `uses: …@actions/vX.Y.Z` 里的 tag **必须已在 GitHub 上存在**；不要在 `release-actions-bundle` 打 tag **之前** 把各仓 pin 升到「即将打的版本」，否则会出现 codeload 404 / `workflow was not found` 窗口期。

| 阶段 | 谁做 | 说明 |
|------|------|------|
| 1. 开发 bundle | 本仓 `dev_*` | 内层嵌套 pin 与 **本 PR 目标版本** 对齐；跨仓 reusable 用全路径 `@actions/v…` |
| 2. bump 版本 | 本仓 `dev_*`（Release PR 内） | **本地 bump [package.json](../package.json) `version`**（如 `0.2.66`）——版本权威，随 PR 评审；未 bump 则合入 master 后跳过发版 |
| 3. 合入 master | CI auto-merge | 改动了 `.github/workflows/**`、`.github/actions/**` 或 `package.json` 时触发发版 |
| 4. 打 tag | `release-actions-bundle` | 读 `package.json` `version` → 对齐内层 pin → `actions/vX.Y.Z` push 到远端（**tag 树内 pin 须等于该 tag**；该版本 tag 已存在则跳过） |
| 5. bump 消费者 | **各业务仓** | tag 存在后，在需要升级的仓内 bump 外层 `@actions/v…` 并走 Release PR |

**开发期验证**（tag 尚未打出时）：本仓内层 pin 对齐 **latest 已发布 tag** 或 **package.json 待发 tag**（workflow-lint 禁止 `workers-world/worker-actions/...@<40-hex SHA>`）。业务仓 **禁止** 把 `workers-world/worker-actions` 从 `@actions/v*` 改成 `@<commit-sha>` 或 `@dev_*`。外层 SHA 带不动内层叶子；fanout 现在会把消费仓残留 SHA 改写成目标 tag，但内层仍须等 tag 树对齐。bundle 未发版时：修 **worker-actions** 仓、发 `actions/v*`，再等 fanout / 手工 bump 外层 tag。

**不要**在发版 PR 里预写「下一版 tag」到各消费者——等 tag 打出后再逐仓 bump pin。

（历史坑：先 bump `v0.4.21`、tag 未 push → 全 Org CI 红；内层 `$/` 解析到业务仓 → `ensure-gh-cli` 404。）

## 发布流程（尽量少本地操作）

### 本仓（workers-world/worker-actions）合入 master

1. 在 `dev_*` 开发 → **`git push`**
2. [`ci.yml`](../.github/workflows/ci.yml) 跑 `workflow-lint`（fork PR 仍无 secrets）；同仓 destin bot 回填/对齐 PR 在 lint 绿后 squash 自动合入。**Release PR 需人工开**（`dev_*` → `master`），PR 上同样有 workflow-lint 把关
3. **勿网页直推 master**（branch protection 禁止；manifest 回填 PR 合入即可）

> 历史：`ci.yml` 曾内置 ensure-release-pr / OCR / auto-merge；公开仓化后为 fork 安全收敛为仅 lint。如需恢复自动开 PR，可在私有部署中参考 `templates/ci-release-pr.yml` 的形态（注意 caller 不能同时 `uses:./` + `secrets: inherit`）。

### Actions bundle tag → 各仓 bump pin

1. 上一步合入 `master` 且改动了 `.github/workflows/**`、`.github/actions/**` 或 `package.json` 时，[`release-actions-bundle.yml`](../.github/workflows/release-actions-bundle.yml) **自动**（**两阶段**，避免 PAT 无 `workflow` scope 时 tag push 被拒）：
   - 版本取 **`package.json` `version`**（对齐 SDK：本地 bump 才发版；该版本 tag 已存在 → **跳过发版**，step summary 提示 bump；**无** auto patch+1）
   - **Phase A（tag 树）**：在 `chore/actions-bundle-*` 分支上重写 `.github/actions`、`.github/workflows`、`templates`、`docs/templates` 内全部 `@actions/v*` **以及** `workers-world/worker-actions/...@<40-hex SHA>` → 即将发布的 tag；写入 `manifest/actions-bundle.yaml` → 在该 commit 打 **annotated tag** 并 push（**caller pin 此 tag 时 nested leaf 与 tag 同版本**）。Gate P1 把 tag 树里的内层 SHA pin 视为未对齐。`manifest.sha` 语义为 tag peel（`git rev-list -n 1 actions/vX.Y.Z`）；**不能**用 amend 把「本 commit 自己的 SHA」写进同一 commit（对象 id 鸡生蛋，曾把悬空中间 SHA 写进 tag 树，见 #205）。打 tag 后用 **新 commit** 把 `sha` 校正为 peel，再走 Phase B 回填。`workflow-lint` 的 `check_manifest_sha_matches_tag`：tag 在本地时校验 `sha == peel`；若 `released_at` 已写但 tag 缺失（或 sha 对象不可达），则**失败**而非 skip（防止 ephemeral tag 删除后 dev 仍声称已发布，见 #293）。
   - **Phase B（回填）**：自 **dev**（仓库 default branch，通常为 `dev_*`）切 `chore/actions-bundle-*` 分支 → idempotent 复核 nested pin + manifest → 开 PR **合入开发轨**（含已校正的 manifest；**不**再开向 master 的回填 PR）。开 PR 后打 `fleet:bundle-backfill` + `fleet:ready` 并尝试 squash `--auto`；`ci.yml` 在 **workflow-lint 绿**后 squash 合入 destin，**无需人工审批/合并**。合入开发轨 后经正常 **开发轨→master Release** 单向进入 master。回填 PR **标题**须含 `[skip actions-release]`（bot 自动带上）；各 commit subject 亦含该 token。**Squash 合入**时 GitHub 用 **PR 标题**作 squash commit 的 subject、各 commit 说明进正文；**merge commit** 时首行为 `Merge pull request #N …`、PR 标题在其后首个非空行。`release-actions-bundle` gate（`tools/actions-bundle/skip-actions-release.mjs`）检查 **squash subject 或 merge 的 PR 标题行**，**不**扫描全文——正文里历史 commit 的 `[skip actions-release]` **不会**误跳过发版（Release PR squash 正文常含此类历史行）。见 #294：仅查首行时 merge 回填会误 patch+1
   - **tag push、Phase B 分支 push、以及 `gh pr create` / `gh pr list`** 必须用 release-bot App installation token（`WORKFLOW_PUSH_GH_TOKEN` = mint 输出，`permission-workflows: write`；tag 树含 `.github/workflows/**`）。清掉 checkout 写入的 `includeIf.gitdir*` 后再 push。**禁止**回落 `GHA_TOKEN`（classic PAT 常无 `workflow` scope → 拒推）。未配置 `RELEASE_BOT_APP_ID`（Variable 或 Secret）+ `RELEASE_BOT_PRIVATE_KEY` 时 **显式失败**（见 docs/github-app-token-migration.md）。开 PR 若仍用 `GITHUB_TOKEN`，作者为 `github-actions[bot]`，公开仓 `pull_request` CI 会停在 approval；回填 PR 合入后 run 以 approval expired 失败且 0 jobs（与 `align-dev-pins.sh` 用 App 开 PR 的路径对齐）
2. tag push 触发 [`gh-release-on-tag.yml`](../.github/workflows/gh-release-on-tag.yml) → [`create-gh-release.yml`](../.github/workflows/create-gh-release.yml) 建 GitHub Release 页（见 [gh-release.md](./gh-release.md)）
3. tag 推送成功后，在需要升级的 **各业务仓** bump `@actions/v…` 并走 Release PR。  
   **Org fanout（WW-150）**：新 **annotated** `actions/v*` tag 会触发 [`worker-consumer-actions-bump.yml`](../.github/workflows/worker-consumer-actions-bump.yml)，经 deploy-tracker consumers API 对 **upgradable** 消费者自动开/更新 bump PR（仅 `.github/workflows` 外层 pin；**不自动合**）。见 [consumer-actions-bump.md](./consumer-actions-bump.md)。

**嵌套 reusable workflow / composite action（跨仓暴露路径）**：一律全路径 `@actions/vX.Y.Z`（与本 bundle 同版本）。  
本仓 dogfood `ci.yml` / `smoke-dollar-self` 仍可用 `./` 或 `$/` 验证同仓相对路径。

**手动发版**（minor/major 或应急指定版本）：Actions → **Release actions bundle** → Run workflow，填写 `version`（如 `0.5.0`）；留空则读 `package.json` `version`（该版本已发过则跳过）。

**无需**本地 `git tag` / 手工合 开发轨→master / 在 tag 存在前改业务仓 pin。发版 = 在 Release PR 里 bump `package.json` 的 `version`，tag 由 CI 打出（与 `framework_sdk_worker` 的 `package.json` → publish → `v*` tag 同一语义）。

（`$/` 同仓语法须 github.com 托管 runner 或 runner ≥ 2.336.0；actionlint 1.7.x 尚不识别 `$/` 与已文档化的 `job.workflow_*`，`workflow-lint` 内已有对应 ignore。）

## master ↔ `dev_*`：何时合、何时别合

本仓 CI 触发（见 [`ci.yml`](../.github/workflows/ci.yml)）：

| 事件 | 结果 |
|------|------|
| **push** 到 `dev_*` | `workflow-lint`（无 secrets；Release PR 人工开） |
| **PR → master**（含 fork） | `workflow-lint` |

**Dev 内层 pin 落后**：若 dev 上 nested `@actions/v*` 落后于最新已发布 tag（workflow-lint 同规则：仅允许 **latest** 或 **package.json `version` 待发 tag**），[`worker-dev-pin-align.yml`](../.github/workflows/worker-dev-pin-align.yml) 会定时 / 新 tag / push dev 后自动开或更新 **→ dev** 的对齐 PR（不合 master）。对齐 PR 同样走 fleet catalog `dev-pin-align`：lint 绿后 squash 合入 destin，无需人工审批。若同一 tag 的 **bundle 回填 PR**（`chore/actions-bundle-*` → dev）已打开，align 会 **跳过**，避免与 Phase B 重复改 pin/manifest。见 WW-303 / #144。

因此：**把 master 合进正在发版的 `dev_*`（无论本地 merge 再 push，还是另开 PR base=`dev_*`）都会再跑一轮流水线**，用 PR 合并不省 OCR。

| 场景 | 是否把 master 合进当前 `dev_*` |
|------|--------------------------------|
| **正在开着的 Release PR**（发版中） | **不要合**。bot 回填的 manifest 可忽略，不影响本轮即将打出的 tag |
| **下一档开发** | **从最新 `origin/master` 切新 `dev_*`**（自然带上 manifest），勿在旧 Release 分支上反复合 |
| 合入被冲突挡住 | 才同步 master，并接受再跑一轮 OCR |

```bash
# 开新一轮（推荐）
git fetch origin
git checkout -b dev_00_06_00 origin/master
```

manifest 自动 bump 合进 master 后：给**下一档分支**用，不是给**当前正在发版的 `dev_*`** 反复合的。

## 遗留 / 应急 promote（禁止直推 master）

`worker-promote.yml` **不再** `git push` 到 master，改为：

1. 若无 open PR：`gh pr create`（`dev_*` → `master`）
2. `gh pr merge --merge`；若被 required checks 阻挡则 `--auto` 并轮询至 MERGED

适用：`action-notify-email` / `framework_sdk_worker` 等尚未完全迁到 `worker-ci` 门禁的仓，以及手动 `workflow_dispatch`。  
**日常 Worker 仍用 `worker-ci`**（ensure-release-pr → verify/qodana → release-auto-merge；可选 ai-pr-review 非门禁），不要再开独立 promote 抢跑。

**npm 包仓**（如 `framework_sdk_ui`）勿在任意 dev push 上照搬 Worker 的 ensure 行为；在 `worker-ensure-release-pr` caller 传 `require_version_bump: true`，仅当 dev 根 `package.json` `version` 相对 `master` **严格升高** 时才自动 dev→master Release PR（标题含版本号）。详见 [release-pr-ci.md](./release-pr-ci.md)。

Caller：`permissions: {}` + `secrets: inherit`（须 `GHA_TOKEN`）。

## 升级 Worker

**常规路径**：`release-actions-bundle` 打出新 tag 后，在需要升级的各仓 bump 外层 pin 并走 Release PR。

```bash
# 批量替换（tag 必须已存在）
sed -i '' 's|@actions/v0\.4\.31|@actions/v0.4.33|g' .github/workflows/*.yml
```

新仓接入：在 `ci.yml` 中 `uses: workers-world/worker-actions/.github/workflows/worker-ci.yml@actions/vX.Y.Z` 即可。

共置目录批量核对：meta 根 `./sync-worker-github-configs.sh --check`（权威模板见 `workers-world-dot-github/templates/`；合法 `with:` 定制见 `templates/github/worker-ci-overrides.yaml`）。

业务仓升级时：**优先只 bump** 外层 `worker-ci.yml` / `sync-default-branch.yml` 等入口 pin；leaf 嵌套 pin 由 bundle 内部维护。  
**不要长期停在「外层已升、内层仍旧」的中间 tag**（例如外层 `v0.4.4`、内层仍 `@v0.4.3`）。

## Tag 保护（推荐）

- 禁止 force-move / 删除 `actions/*` tag
- 仅 maintainer 可打 tag（或仅通过 `release-actions-bundle` + PAT）

## 版本历史

| Tag | SHA | 日期 | 摘要 |
|-----|-----|------|------|
| `actions/v0.2.59` | （合入 master 后 `release-actions-bundle` patch+1） | — | **#221 R11**：回滚 R10 sync-lock 双 `package-lock-in-sync`；`builds-correctness-gate` 自适应 poll（2s→5s→10s→cap **20s**，首轮立即查询）；内层 pin 对齐本 tag |
| `actions/v0.2.58` | （合入 master 后 `release-actions-bundle` patch+1） | — | **#221 R10**：回滚 R9 gate poll **5s→20s**（保留首轮立即查询）；sync-lock 合并已 in-sync 的双 `package-lock-in-sync`（R11 已回滚）；内层 pin 对齐本 tag |
| `actions/v0.2.57` | （合入 master 后 `release-actions-bundle` patch+1） | — | **#221 R9**：回滚 R8（`correctness_on_builds` 仍 GHA `npm ci`）；`builds-correctness-gate` 默认 poll **5s**、首轮立即查询；内层 pin 对齐本 tag |
| `actions/v0.2.48` | （合入 master 后 `release-actions-bundle` patch+1） | — | **billing**：`worker-ci` gate/push-admission/ci-summary + workflow-lint runner + leaf ensure/merge/notify/failure-comment 私有仓走 `GHA_RUNNER`；内层 pin 对齐本 tag |
| `actions/v0.2.47` | 407b14e | 2026-10-30 | Dev auto-align nested pins (WW-303)；gate 仍 `ubuntu-latest`（私有 consumer 在 org 计费限额下 blocked） |
| `actions/v0.2.10` | （合入 master 后 `release-actions-bundle` patch+1） | — | 公开仓 `runs-on` 固定 `ubuntu-latest`（`worker-ensure-release-pr` 补齐 private 门控）；内层嵌套 pin 与本 tag 对齐 |
| `actions/v0.2.9` | 41ba6e4 | 2026-09-30 | 内层嵌套 pin 对齐 `v0.2.8`（zizmor baseline）；**未**修复 ensure-release-pr / 旧嵌套上的 self-hosted 门控 |
| `actions/v0.2.8` | （合入 master 后 `release-actions-bundle` patch+1） | — | 恢复 `worker-ci` `workflow_call.secrets`（v0.2.7 误删回归）；保留 `create_draft_release_pr` 默认 false |
| `actions/v0.2.7` | fd66f97 | 2026-09-30 | Release PR 默认 ready（`create_draft_release_pr: false`）；**回归**：`worker-ci` 未声明 `workflow_call.secrets`，显式 caller `secrets:` 映射会 startup_failure |
| `actions/v0.2.6` | — | 2026-09-30 | 末版含完整 `workflow_call.secrets`；draft Release PR 默认 |
| `actions/v0.4.6` | （本 PR 合入后自动 patch+1） | 2026-08-11 | `worker-promote`→PR merge；同仓嵌套改 `$/`；Smoke dollar-self |
| `actions/v0.4.5` | e6df1a5 | 2026-08-11 | 嵌套 pin / templates 与 bundle 同版本；OCR `Checkout base`→`path: base` |
| `actions/v0.4.4` | e8012f0 | 2026-08-11 | PR #54：OCR/AI Gateway/权限与阻断阈值等（嵌套仍指向 v0.4.3，由 v0.4.5 修正） |
| `actions/v0.6.0` | （合入 master 后 workflow_dispatch 指定 `0.6.0`） | 2026-08-07 | `ocr-autofix` + `enable_autofix`；嵌套 pin 同版本（计划中） |
| `actions/v0.1.0` | （合入 master 后 workflow_dispatch 指定 `0.5.0`） | 2026-08-07 | `worker-ci` 一键编排；嵌套 pin 同版本（计划中，实际已由 0.4.x 覆盖） |
| `actions/v0.4.0` | （合入 master 后由 Actions 自动打） | 2026-08-07 | 相对路径嵌套；sync-default / notify permissions；首版 pin |

## 相关

- [actions-workflows.md](./actions-workflows.md)（§6 Bundle 发版链 Mermaid）
- [release-pr-ci.md](./release-pr-ci.md)
- [README.md](../README.md)
