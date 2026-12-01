# CONTRIBUTING —— 分支与协作指南

> 这份文档描述**本仓库现在实际在用的流程**，不描述"理想流程"。
> 规则改了就来改这里，别让它和仓库设置对不上。
> 面向单人 + AI 的小团队，采用 trunk-based（主干开发）。

---

## 0. 一分钟速查

```bash
git switch main && git pull --ff-only     # 1. 从最新主干出发
git switch -c feat/短任务名                # 2. 切分支
# …改代码，小步提交…
git push -u origin feat/短任务名           # 3. 推送
gh pr create --base main                  # 4. 开 PR（跨天/交接任务改用 --draft）
# 5. 等 CI（会自动跑）→ 合并 → 删分支
git switch main && git pull --ff-only     # 6. 回到最新主干
```

短任务写完再开 PR；跨天或要交接的任务，用 `gh pr create --draft` 先开，完成时 `gh pr ready`。**方案本身还没定的，别开 PR——去 `spike/*`**。判断标准见 §2.0。

违规操作会被拒绝：

```bash
git push origin main     # ✗ 受保护分支，服务端拒绝
git push --force origin main  # ✗ 同样拒绝
```

---

## 1. 分支结构

只有两类工作分支，加一条主干。

```
                    ┌────────────────────┐
   spike/*  ──×──▶  │  永不合并回 main   │   结论蒸馏后另开 feat/*
                    └────────────────────┘

   feat/*   ──PR──▶  main  ──tag──▶  v0.x.y
   fix/*             ▲
   chore/*           │ 所有分支都从 main 切出
   docs/*            │
   refactor/*
```

| 层 | 分支命名 | 生命周期 | 从哪来 | 合到哪 | 门禁 |
|---|---|---|---|---|---|
| **主干** | `main` | 永久 | — | — | 只能经 PR；CI 三项全绿；分支须与 main 同步 |
| **功能待合并** | `feat/*` `fix/*` `chore/*` `docs/*` `refactor/*` | 小时～2 天 | `main` | `main`（PR） | CI + 自查 |
| **快速试验** | `spike/*` | 可长可短 | `main` | **不合并** | 无 |

`spike/*` **既不合并不开 PR**；其余分支"什么时候开 PR、要不要 Draft"见 §2.0。

**前缀的含义**（Conventional Commits 风格，只表示改动性质，不是不同层级）：

| 前缀 | 用于 |
|---|---|
| `feat/` | 新功能 |
| `fix/` | 修 bug |
| `chore/` | 杂务：依赖、CI、配置 |
| `docs/` | 只改文档 |
| `refactor/` | 不改行为的重构 |
| `spike/` | 不承诺合并的探索 |

**分支名用短横线，全小写**：`feat/agent-loop`，不要 `feat/AgentLoop`。

### 为什么没有 deploy / develop / release 分支

- 发布用 **tag**（`v0.1.0`）指向 main 的某个提交，不可变、可追溯，天然回答"线上是哪份代码"。
- 长期存在的 `deploy` 分支只会成为 main 的延迟副本，迟早漂移。
- 将来如果真出现"线上旧版还要修 bug"的需求，再从 tag 切 `release/0.1`，那时候它才有存在意义。

### 分支活不过一两天

这是 trunk-based 的核心。活过两天说明任务没拆小，或者该降级去 `spike/`。
**做不完的功能不要养在分支里**——拆小，或者先放 spike 验证。

---

## 2. 一次完整的功能开发

### 2.0 先写后开，还是先开再写

PR 有两种开法。选哪种由任务属性决定，不由个人习惯决定：

| 情况 | 用哪种 | 命令 |
|---|---|---|
| 要不要做、能不能做都还不确定 | **去 `spike/*`，不开 PR** | — |
| 要做，但实现路径完全没想清 | 先 spike 验证，确定后再开分支 | — |
| 半小时内完成、改动集中 | **PR-last**：写完再开 | `gh pr create` |
| 超过一个工作时段 / 跨天 | **PR-first**：先开 Draft | `gh pr create --draft` |
| 要交接（AI 或别人接着写） | **PR-first** | 同上 |
| 想从第一条提交就拿到 CI 信号 | **PR-first** | 同上 |

**关键区分：Draft PR 解决的是"可见性"，不是"不确定性"。**

- **方案本身不确定**（做不做、用哪种做法）→ 这是探索，去 `spike/*`。spike 不开 PR，因为它不承诺合并；给它开 PR 等于提前承诺，试错过程还会全部留在 diff 里，最后要么带着垃圾合并，要么废弃一个已经公开的 PR。
- **方案已定，只是实现要花时间或需要别人看见** → 这才是 Draft PR 的场景。

判断只需要三个问题，任一为"是"就用 Draft：

1. 有第二个人（或协作者）需要在过程中看到进展吗？
2. 改动会跨天，但确定要合并吗？
3. 想从第一次提交就拿到 CI 信号吗？

三个都"否" → 短任务，PR-last。

Draft PR 的含义：不可合并、不触发"请审查"通知，但 diff、commit 列表、CI 状态照常更新。开发完成后转正：

```bash
gh pr ready
```

**两种方式最终的审查对象完全相同**：base 到分支最新状态的累计 diff（GitHub 的 "Files changed" 页）。区别只是这份 diff 什么时候开始被别人看见。

**反模式**：用 Draft PR 当"也许要合"的探索容器。结果是 PR 里堆满试错 diff，审查不可读；而且 PR 一开，就有了"这件事要进 main"的隐含承诺，会诱导你在没想清楚时继续做下去。

需要先把任务描述清楚、再交给别人（或几天后的自己）的，用 Issue 当容器，见 §3。

### 2.1 从最新 main 切分支

```bash
git switch main
git pull --ff-only
git switch -c feat/agent-loop
```

### 2.2 小步提交

提交信息用 Conventional Commits，描述可用中文：

```
feat: 加入最小 agent 循环
fix: 工具调用分片按 index 累加
docs: 补充事件日志的取舍记录
chore: 升级 CI 的 Node 版本
```

好提交的标准：**只看标题就知道改了什么**；正文写"为什么"，不写"改了哪些文件"（diff 已经说明了）。

### 2.3 推送并开 PR

**PR-last（短任务）**：写完再推、再开。

```bash
git push -u origin feat/agent-loop
gh pr create --base main --title "feat: 加入最小 agent 循环" --body "……"
```

**PR-first（跨天/交接任务）**：切完分支就开 Draft，边写边推。

```bash
gh pr create --draft --base main --title "feat: 加入最小 agent 循环" --body "计划：…… 验收：……"
# 开发期间
git push
# 完成
gh pr ready
```

PR 正文至少写三件事：

1. **改了什么**（一段话）
2. **为什么**（关联的问题/决策）
3. **怎么验**（本地跑了什么、CI 跑什么）

Draft 开头写的计划到结束时可能已经变了——**合并前回头更新一次正文**，别让描述和 diff 对不上。

### 2.4 等 CI

PR 上会自动跑三个 job：

| Job | 内容 | 是否必需 |
|---|---|---|
| `codecli (TypeScript)` | `pnpm typecheck` + `pnpm test`（196 例） | **必需**，红了不能合 |
| `chatcli (Python)` | `unittest`（81 例） | **必需**，红了不能合 |
| `experiments (text-protocol)` | Node 10 例 + Python 27 例 | 非必需，红了不阻塞（原因见 §4） |

本地等价命令：

```bash
(cd archive/02-typescript-codecli && pnpm typecheck && pnpm test)
(cd archive/01-python-chatcli && python -m unittest discover -s sdk -p 'test_*.py')
(cd experiments/text-protocol && node --test --test-isolation=none)
(cd experiments/text-protocol/python && python -m unittest test_mini_agent)
```

用括号是为了每条命令各自独立、不依赖上一条留下的工作目录。

### 2.5 合并

用 **merge commit**（GitHub 的 "Create a merge commit"），**不要 squash**。原因见 §7：merge commit 会把 PR 号和源分支名写进 main 的历史，这是溯源的关键。

合并前确认：

- [ ] CI 三项全绿
- [ ] diff 自己看过一遍（哪怕只有几行）
- [ ] PR 标题能独立说明这次改动

### 2.6 删源分支

```bash
git switch main && git pull --ff-only
git branch -d feat/agent-loop             # 本地
git push origin --delete feat/agent-loop  # 远程
```

**已合并的分支可以放心删**——提交已经在 main 里，PR 记录永久保留，分支名已经写进 merge commit。详见 §7。

---

## 3. Issue-first 任务流

Issue 是 GitHub 上唯一"不需要代码就能存在"的协作对象。需要先把任务描述清楚、再交给别人（或几天后的自己）时，用它当容器。

### 3.1 Issue 里写什么

- **目标**：要解决什么问题，一句话说清
- **边界**：这次不做什么（防止范围蔓延）
- **验收标准**：可勾选的清单，做完逐条打勾
- **关联**：相关的设计文档、决策条目、上一个 Issue

### 3.2 两种容器，各管一段

| 容器 | 装什么 | 什么时候出现 |
|---|---|---|
| Issue | 为什么做、验收标准、讨论 | 第一天 |
| 分支 | 代码的物理载体 | 从 Issue 派生 |
| Draft PR | 从第一笔提交到最新的累计 diff | 第一笔提交之后 |

GitLab 把 Issue 和 MR 合成一个对象，MR 可以先于代码存在；GitHub 拆成两个，PR 必须有 diff。所以 GitHub 上的等价做法是：**Issue 管需求，Draft PR 管变更**。

### 3.3 从 Issue 创建分支

网页：打开 Issue → 右侧 **Development** → **Create a branch** → 改分支名 → base 选 `main` → **Create branch**。

命令行：

```bash
gh issue develop <N> --name feat/你的分支名 --base main --checkout
```

分支已存在、要事后关联：Issue 右侧 **Development** → 选择该分支 → **Apply**。注意：**手动命名成 `4-foo` 不会自动关联**——关联是动作产生的，不是名字产生的。

GitHub 不会为"创建分支"生成时间线事件，关联记录只在 Development 区。这是与 GitLab 的一处差异。

### 3.4 把 commit 和 PR 关联到 Issue

commit message 里写 `#N` 会产生交叉引用：

```bash
git commit -m "docs: 补充 Issue-first 任务流 (#<N>)"
```

PR 描述里写关闭关键字（推荐，溯源最完整）：

```bash
gh pr create --base main --body "Closes #<N>"
```

规则：

- 关键字：`close/closes/closed`、`fix/fixes/fixed`、`resolve/resolves/resolved`
- **PR 的目标分支必须是仓库默认分支（main）**，否则关键字被静默忽略，Issue 不会关闭
- 合并进 main 时 Issue 自动关闭
- 只在 commit 里写关闭关键字也会关 Issue，但 PR 不会被列为 linked PR——所以 PR 描述里也要写
- 一个 PR 最多关联 10 个 Issue，一个 Issue 最多关联 10 个 PR

### 3.5 什么时候用 Issue-first

- 任务要交接给别人，或隔几天后由自己继续
- 需要先写清验收标准再动手
- 一个 Issue 会拆成多个 PR
- 想从第一天就有"为什么做"的书面记录

短任务、单点修改不需要 Issue——直接切 `feat/*` 分支、开 PR 即可。

### 3.6 与 GitLab 的差异

| | GitLab | GitHub |
|---|---|---|
| 任务容器 | Issue | Issue |
| 变更容器 | Leader 可以预先创建空 MR | PR 必须有 diff |
| 交接物 | Issue + MR | Issue + 分支；PR 由写代码的人开 |
| 分支创建记录 | 写入 Issue 时间线 | 只在 Development 区 |
| Leader 的控制点 | 建 MR、指派 | 评审、合并 |

---

## 4. 主分支保护

`main` 在 GitHub 上开启了分支保护，规则如下（2026-11-30 配置，2026-12-01 调整必需检查）：

| 规则 | 值 | 效果 |
|---|---|---|
| 必须经 Pull Request | 是（批准数 0） | 任何人都不能直推 |
| 必须通过状态检查 | `codecli (TypeScript)`、`chatcli (Python)` | CI 红了不能合 |
| 分支必须最新 | strict | PR 期间 main 前进了，要先同步才能合 |
| 禁止 force push | 是 | 不能改写 main 历史 |
| 禁止删除 | 是 | main 不能被删 |
| 管理员也受约束 | 是 | 仓库 owner 同样不能绕过 |
| 未解决评论 | 不能合并 | 讨论必须收口 |

"批准数 0"是因为单人团队不需要自己批自己；将来有第二个人，把它改成 1。

> **为什么 `experiments (text-protocol)` 不是必需检查（2026-12-01 移除）**：`experiments/` 的约定是「每个实验可整体删除」（见其 README），把它锁进必需检查会让删实验直接卡死所有 PR。CI 里的 `experiments (text-protocol)` job **仍然照常跑**、结果照常显示，只是红了不阻塞合并。将来若某个实验升格为正式工程，再把它加回必需列表。

### 查看当前保护设置

```bash
gh api repos/ShaoBuFan/Herald/branches/main/protection \
  --jq '{checks:.required_status_checks.contexts, strict:.required_status_checks.strict,
         pr:.required_pull_request_reviews.required_approving_review_count,
         admins:.enforce_admins.enabled,
         force_push:.allow_force_pushes.enabled,
         delete:.allow_deletions.enabled}'
```

### 紧急情况临时解除

只有一种情况值得这么做：CI 本身坏了，导致 hotfix 进不去。

```bash
gh api -X DELETE repos/ShaoBuFan/Herald/branches/main/protection
# …处理…
# 再按原参数重新开启（见下方完整命令）
```

解除保护期间，任何 push 都会直接进 main，**处理完立刻恢复**。这条后门本身就是工业流程里最常被滥用的地方。

### 重新开启保护（完整命令）

```bash
gh api -X PUT repos/ShaoBuFan/Herald/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "contexts": ["codecli (TypeScript)", "chatcli (Python)"]
  },
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "required_approving_review_count": 0,
    "dismiss_stale_reviews": true,
    "require_code_owner_reviews": false
  },
  "restrictions": null,
  "required_linear_history": false,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}
JSON
```

---

## 5. 解决冲突

### 5.1 冲突从哪来

trunk-based 下冲突只有一个来源：**你的分支和 main 改了同一处**。
因为 main 受 strict 保护，PR 期间 main 前进了，GitHub 会提示 "This branch is out-of-date"，此时需要你把 main 的新提交同步进分支。

### 5.2 首选做法：rebase

```bash
git switch feat/agent-loop
git fetch origin
git rebase origin/main
```

rebase 把"你的提交"重新接到最新 main 后面，历史保持线性。**只对自己的功能分支 rebase，永远不要 rebase main 或别人的共享分支。**

### 5.3 处理冲突

rebase 停下来时，`git status` 会列出冲突文件。每个文件里会出现：

```text
<<<<<<< HEAD
main 上的版本
=======
你分支上的版本
>>>>>>> feat/agent-loop
```

步骤：

1. 打开文件，手工合并成**一份正确的代码**（不是二选一，通常要融合）
2. 删掉 `<<<<<<<` / `=======` / `>>>>>>>` 三行标记
3. `git add <文件>`
4. `git rebase --continue`
5. 全部解决后跑测试，确认没把逻辑改坏
6. 强推（见 5.4）

想放弃这次 rebase，回到开始前的状态：

```bash
git rebase --abort
```

### 5.4 已经推送过的分支怎么更新

rebase 改写了提交，普通 push 会被拒绝。用 `--force-with-lease`：

```bash
git push --force-with-lease
```

它比 `--force` 安全：如果远程在你 fetch 之后又被别人改过，它会拒绝推送，而不是覆盖。

### 5.5 特殊冲突类型

| `git status` 显示 | 含义 | 处理 |
|---|---|---|
| `both modified` | 同文件两边都改 | 手工合并 |
| `both added` | 两边新增了同名文件 | 决定保留哪个，或改名并存 |
| `deleted by us` / `deleted by them` | 一边删了、一边改了 | 想清楚该删还是该留，别机械选边 |
| `both deleted` | 两边都删了 | `git rm <文件>` 即可 |

### 5.6 两条原则

1. **冲突解决不是"选一边"**。多数冲突需要理解两边意图后融合；机械选择会在几周后变成 bug。
2. **解决完必须跑测试**。冲突合并出来的代码是唯一没被任何一次 CI 完整验证过的代码。

---

## 6. 发布

```bash
git switch main && git pull --ff-only
git tag -a v0.1.0 -m "v0.1.0：阶段一最小闭环"
git push origin v0.1.0
gh release create v0.1.0 --title "v0.1.0" --notes "……"
```

版本号用语义化版本：`vMAJOR.MINOR.PATCH`。学习项目在 0.x 阶段，破坏性改动只升 MINOR。

---

## 7. 删了分支还能溯源吗

能。删分支删的只是**指针和名字**，不是提交。

以本仓库的 PR #1 为例：

```
*   aeb6cca Merge pull request #1 from ShaoBuFan/chore/ci
|\
| * 67b671c ci: 新增 GitHub Actions，PR 与 main 上跑三套离线测试
|/
* c1e0378 refactor: 整理仓库层级……
```

- 源分支 `chore/ci` 删掉后，`67b671c` 仍在 main 的历史里；
- merge commit `aeb6cca` 的标题**把 PR 号和分支名写进了历史**；
- PR #1 永久保留：作者、时间、diff、CI 结果、讨论；
- 即使源分支被删，GitHub 仍保留 `refs/pull/1/head`，`git fetch origin refs/pull/1/head` 可取回。

**真正会丢数据的只有一种操作：删除未合并的分支。** 已合并的分支随便删；未合并的分支删前先 tag 或确认不要了。

想要更强的审计能力，靠这三件事，而不是靠保留分支：

1. PR 正文写清动机
2. 合并用 merge commit，不用 squash
3. 发布打 tag

---

## 8. 常见问题

**Q：CI 红了怎么办？**
先看是哪个 job。本地复现同一命令（§2.4），修好再 push。PR 上会重新跑。

**Q：PR 提示 "branch is out of date"？**
main 在 PR 期间前进了。按 §5.2 rebase 到 `origin/main`，解决冲突后 `git push --force-with-lease`。

**Q：`git pull` 报 "may have crashed in this repository earlier / index.lock"？**
上一次 git 进程异常退出留了锁。确认没有 git 在跑后，删掉 `.git/index.lock` 再重试：
```bash
rm .git/index.lock
```

**Q：想直接改一个错别字，也要走 PR 吗？**
是。保护规则对所有人都一样；`docs/` 前缀的分支 + PR 也就是两分钟的事。

**Q：spike 分支怎么处理？**
不合并、不要求测试、允许推倒重来。结论成熟后，从 main 切 `feat/*` 把蒸馏后的结果写进去。spike 可以长期保留，也可以随时 `git reset --hard origin/main` 清空。

**Q：AI 可以直接 push main 吗？**
不能——服务端会拒绝。AI 的改动同样走分支 + PR。

---

## 9. 这套流程的取舍

- **优点**：main 永远可运行、可发布；每个改动有 PR 记录和 CI 证据；历史线性，容易定位问题；没有长期分支的合并债务。
- **代价**：多一步 PR；strict 模式下偶尔要 rebase；单人团队也要假装有"评审"这一环。
- **不适用的场景**：如果团队变大、需要同时维护多个已发布版本，再引入 `release/*` 分支和更正式的 review 规则。现在不需要，就不要提前建。
