# Codex 与 Pi：两种 agent harness 的架构对照

调研日期：2026-11-19。本文是对两个开源 coding agent 的**源码静态阅读**，没有运行、没有跑测试、没有实测行为。所有判断都标了证据层级；无法验证的部分单列在末尾。

> **对象说明**：本文的「Pi」指 [Pi Coding Agent](https://pi.dev/)，源码在 [`badlogic/pi-mono`](https://github.com/badlogic/pi-mono)（现指向 `earendil-works/pi`，包名是 `@earendil-works/pi-*`）。这是一个 TypeScript 的 minimal agent harness，不是 pi.ai 那个聊天产品。
>
> **补上的缺口**：[`react-lineage.md`](react-lineage.md) §11 曾把「Codex CLI 的内部循环结构」列为未验证、刻意不引用具体细节。本文用源码补上了这一块。

---

## 1. 调研对象与规模

| 项目 | Codex | Pi | CodeCLI |
|---|---|---|---|
| 仓库 | [`openai/codex`](https://github.com/openai/codex) | [`badlogic/pi-mono`](https://github.com/badlogic/pi-mono) → `earendil-works/pi` | 本仓库 [`archive/02-typescript-codecli/`](../../archive/02-typescript-codecli/) |
| 钉住的提交 | `39c29c3bb620f91e84a3bb266bb496dfb697c101` | `653f332b6fe22e2e927dd3d553d20234a3de27f0` | `2de768e` + 未提交改动 |
| 提交日期 | 2026-11-19 | 2026-11-19 | 当前工作区 |
| 许可证 | Apache-2.0 | MIT | 本仓库 |
| 语言 | Rust（`codex-rs/`）+ Node 启动器（`codex-cli/bin/codex.js`） | TypeScript（ESM，`packages/`） | TypeScript（ESM） |
| 源码规模 | 6,116 个 `.rs`，约 242 万行；约 120 个 crate | 2,706 个 `.ts`，约 61.5 万行 | 61 个源文件，约 8.7k 行 |
| 其中「内核」 | `codex-rs/core` 约 54.7 万行 | `packages/agent` 约 7.1k 行 | `src/core` 约 787 行 |
| 测试 | 1,743 个 `*_test(s).rs` 文件 | 1,029 个 `.test.ts`，约 30 万行 | 仓库自述 144 例，测试约 4k 行 |

**规模口径**：行数包含测试、文档注释与生成代码；Codex 的行数覆盖 `codex-rs/` 下全部 crate（统计时 `vendor/`、`third_party/` 下没有 `.rs` 文件），未包含仓库外的依赖。这些数字只用于说明量级，不用于比较「效率」。CodeCLI 的 144 例本次**没有运行**。

> **过时提示（2026-12-01）**：上表 CodeCLI 的「144 例」「61 个源文件，约 8.7k 行」是调研日（2026-11-19）的快照。归档时（2026-11-22）默认套件已增至 196 例，且新增了 `src/core-v2/` 与 `src/dev/`；现行数字以 [`archive/02-typescript-codecli/README.md`](../../archive/02-typescript-codecli/README.md) 为准。本文其余对 CodeCLI 的描述仍按调研日的快照，引用时注意。

---

## 2. Codex：内核即服务

### 2.1 分层

Codex 不是一个「CLI 程序」，而是一个 **agent 内核 + 多个客户端**的产品。关键分层：

| 层 | 位置 | 职责 |
|---|---|---|
| 内核 | `codex-rs/core/` | agent 循环、任务状态机、工具派发、审批、压缩、AGENTS.md、会话 |
| 协议 | `codex-rs/protocol/` | `Op` / `EventMsg` / `Session` / `Turn` 等类型；约 3.5 万行 |
| 外部客户端协议 | `codex-rs/app-server/` + `app-server-protocol/` | JSON-RPC；给 IDE、桌面端等客户端 |
| 客户端/入口 | `codex-rs/tui/`、`exec/`、`app-server` | 交互式 TUI、非交互执行、对外的 JSON-RPC 服务 |
| 工具规格 | `codex-rs/tools/` | `ToolSpec`、JSON Schema、工具输出、tool search |
| 隔离 | `codex-rs/sandboxing/`、`linux-sandbox/`、`windows-sandbox-*`、`bwrap/` | macOS Seatbelt、Linux bubblewrap/Landlock、Windows restricted token |
| 策略 | `codex-rs/execpolicy/` | 命令前缀规则、审批策略 |
| 持久化 | `codex-rs/rollout/` + `history/` | JSONL rollout、恢复、fork、搜索、压缩 |
| 提示词 | `codex-rs/prompts/` | base instructions、权限说明、压缩摘要提示 |

内核 README 的原话是：`codex-core` **"implements the business logic for Codex. It is designed to be used by the various Codex UIs written in Rust."** 这句话是理解整个仓库的钥匙：TUI 不是内核的一部分，内核是被客户端驱动的。

### 2.2 控制流：SQ/EQ + Session/Task/Turn

`codex-rs/docs/protocol_v1.md` 给了明确的词汇表：

- **Codex**：本地核心引擎，通过 **SQ（Submission Queue）/ EQ（Event Queue）** 与 UI 通信。
- **Session**：当前配置与状态；由 `Op::ConfigureSession` 初始化。
- **Task**：一次用户输入触发的完整工作；一个 Session 同时最多一个 Task。
- **Turn**：Task 中的一次迭代——请求模型、流式收集、执行命令/补丁、必要时请求审批；一轮的输出是下一轮的输入。

数据流可以压缩成：

```
UI ──Op::UserTurn──▶ Codex
                      │
                      ├─ RegularTask::run_turns
                      │    └─ run_turn
                      │         ├─ 组装 StepContext（工具、权限、环境）
                      │         ├─ run_sampling_request
                      │         │    ├─ build_prompt
                      │         │    ├─ 流式 ResponseEvent
                      │         │    └─ handle_output_item_done
                      │         │         └─ ToolCallRuntime::handle_tool_call
                      │         └─ 根据 needs_follow_up / pending input 决定下一轮
                      │
                      └──EventMsg──▶ UI
```

关键文件：

- `core/src/session/turn.rs:218`：`run_turn`，一轮的生命周期。
- `core/src/session/turn.rs:2018`：`run_sampling_request`，准备 prompt、建 `ToolCallRuntime`、处理重试与流式响应。
- `core/src/session/turn.rs:3013`：`try_run_sampling_request`，消费流事件；`OutputItemDone` 时调用 `handle_output_item_done`。
- `core/src/stream_events_utils.rs:351`：`handle_output_item_done`，把模型输出分成「工具调用」「普通消息」「直接回给模型」三类；工具调用入 `in_flight`，普通消息落历史。
- `core/src/tools/parallel.rs:147`：`handle_tool_call`，真正的工具派发入口。
- `core/src/tasks/regular.rs`：`RegularTask::run_turns`，在一轮结束后若还有 pending input，就继续下一轮。

`protocol_v1.md` 自己声明：`Op` / `EventMsg` **"are primarily in-process Rust types rather than a stable serde wire contract"**，并且是 `non_exhaustive`。所以不要把 `protocol.rs` 当成对外 API；对外客户端走的是 `app-server` 的 JSON-RPC。**Codex 有两套协议：内核内的 SQ/EQ，和对外客户端的 app-server。**

### 2.3 循环与工具派发

Codex 的循环不是「调模型 → 有工具就执行 → 再调模型」这么一句话，而是把每一步拆成了可取消、可观测、可重试的状态机：

- **任务层**：`RegularTask` 负责「一轮结束后是否还要继续」；pending input、预算耗尽、采样中断都会影响继续与否。
- **采样层**：`run_sampling_request` 负责请求模型、处理流式事件、重试、token 统计。
- **派发层**：`ToolCallRuntime` 负责工具准入、并行/串行与派发；审批、沙箱和结果回填由它调用的工具 runtime / `ToolOrchestrator` 完成。
- **持久化层**：每个完成的 `ResponseItem` 立刻写 rollout，而不是等整轮结束。

`ToolCallRuntime` 的并发控制很直接：内部有一个 `Arc<RwLock<()>>`，**支持并行的工具拿读锁，不支持并行的工具拿写锁**；`ToolRouter::tool_supports_parallel` 按工具决定。这不是「所有工具一律并发」，而是「读多写一的读写锁 + 每工具能力标记」。

### 2.4 权限与沙箱：审批在派发层，隔离在 OS 层

Codex 把权限拆成三个不同的东西：

1. **审批策略**：`AskForApproval`，取值有 `UnlessTrusted`、`OnRequest`（默认）、`Granular`、`Never`。它决定「要不要问人」。
2. **执行策略**：`execpolicy` 的前缀规则（`default.rules`、`PolicyParser`、`prefix_rule`）。它决定「哪些命令可以自动放行 / 必须问 / 直接拒绝」。
3. **OS 沙箱**：macOS 的 `sandbox-exec` Seatbelt、Linux 的 bubblewrap/Landlock、Windows 的 restricted token / elevated sandbox。它决定「即使命令跑了，它能碰什么」。

`ToolOrchestrator` 的注释把顺序写得很清楚：**"Coordinates tool approval, sandbox selection, and retries after sandbox denial."** 即：先审批，再在选定的沙箱里跑；沙箱拒绝后，按策略决定是否升级权限重试。审批拒绝、沙箱拒绝、策略禁止走的是不同的处理路径；沙箱拒绝还可能触发一次升级重试。

这套设计的代价是巨大的：`codex-rs` 里和沙箱/审批相关的 crate 有十几个，平台分支极多。好处是**权限不依赖 UI**——TUI、IDE、远程客户端都走同一套派发层，不会出现「某个客户端忘了检查」的漏洞。CodeCLI 的 AGENTS.md 里那条「权限检查必须同时发生在工具列表与执行入口」，在 Codex 这里的对应物是「工具路由器 + 执行 orchestrator + OS 沙箱」三层。

### 2.5 会话与上下文：rollout 就是会话

Codex 的持久化不是「把消息数组存成 JSON」，而是 **append-only 的 JSONL rollout**。`rollout/src/recorder.rs` 的文件名格式是：

```
rollout-<timestamp>-<conversation_id>.jsonl
```

`history/src/lib.rs:415` 的 `RolloutItem` 包含：

- `SessionMeta`
- `DynamicToolsUpdated`
- `ResponseItem`（模型输入/输出的规范项）
- `InterAgentCommunication`
- `Compacted`
- `TurnContext`
- `TokenUsageRecord`
- `WorldState`
- `SecurityRiskScore`
- `RetainedContext`
- `EventMsg`
- `RealtimeItem`

这意味着 **rollout 不只是消息历史，而是会话的事件流**：工具调用、压缩、token 使用、上下文窗口、甚至部分 UI 事件都在里面。恢复会话时，Codex 从 rollout 重建历史。代码里还有 fork/revert 相关机制（`with_forked_from_ordinal_exclusive`、`thread/revert` 注释），它们同样依赖 rollout 的可重放性。

上下文管理同样是持久化的一部分：压缩产生 `Compacted` 项，而不是在内存里悄悄截断。`core/src/compact.rs`、`compact_token_budget.rs`、`session/async_compaction.rs` 负责阈值判断、摘要生成和替换。提示词由 `build_prompt` 每步组装：

- `base_instructions`（`codex_prompts::render_model_instructions` 等）
- `tool_router.model_visible_specs()`（模型可见的工具）
- 历史 `ResponseItem`
- `parallel_tool_calls: true`
- 可选的 `incremental_tools`（只发部分工具）

AGENTS.md 由 `core/src/agents_md.rs` 发现：从项目根到 cwd 逐层收集 `AGENTS.md`，`AGENTS.override.md` 优先；用户级和项目级可以同时存在。

### 2.6 工具面：不是 8 个工具，而是一个工具平台

Codex 的内置工具远不止文件读写：

- `apply_patch`：**Freeform** 工具，参数不是 JSON，而是 Lark 语法定义的补丁文本（`core/assets/tools/apply_patch.lark`）。
- `exec_command` / `write_stdin`：统一执行/终端交互；支持后台进程、TTY、stdin 写入。
- `plan`：计划模式。
- `request_user_input`：向用户提问。
- `view_image`：看图。
- `web_search`：托管搜索工具（`ToolSpec::WebSearch`）。
- MCP 工具、`mcp_resource`。
- `code_mode`：把工具调用变成可执行代码（`codex_code_mode`）。
- 多 agent 工具（`spawn_agent`、`send_message` 等）。
- `tool_search`、动态工具（`DynamicToolSpec`）、插件工具。

`ToolSpec` 的枚举本身就是证据：`Function`、`Namespace`、`ToolSearch`、`WebSearch`、`Freeform`。**Codex 把「工具」当成一种可扩展的协议面，而不是一张固定注册表。** 这也是它和 CodeCLI 最直观的规模差异。

### 2.7 判断

**Codex 是产品，不是教材。** 它的价值不在于「照着写一个」，而在于它把几个问题回答得很硬：

- 内核如何被多个客户端驱动（SQ/EQ + app-server）。
- 权限如何不依赖 UI（派发层 + OS 沙箱 + 策略）。
- 会话如何做到可恢复、可 fork、可审计（rollout 事件流）。
- 工具如何并发、如何失败、如何升级权限（RwLock + orchestrator）。

代价是 242 万行 Rust、约 120 个 crate、大量平台分支和产品特性（realtime、guardian、cloud、multi-agent）。**把它当模板会淹死；把它当「边界与失败语义的参考手册」才有用。**

---

## 3. Pi：内核即库

### 3.1 分层

Pi 的包结构比 Codex 小得多，但分层同样清楚：

| 包 | 职责 |
|---|---|
| `packages/ai` | 多 provider / 多 API 的流式抽象（`KnownApi`、`KnownProvider`、`Model`、`AssistantMessageEventStream`） |
| `packages/agent` | **通用 agent loop**：`Agent`、`agentLoop`、事件、工具执行、钩子 |
| `packages/coding-agent` | 产品层：会话树、工具、系统提示、扩展、CLI/RPC/SDK |
| `packages/tui` | 终端 UI |
| `packages/mcp` | MCP 客户端 |
| `packages/codemode` | 代码模式 |
| `packages/evals` | 评测 |
| `apps/` | 应用入口 |

关键点：**`packages/agent` 不知道「coding agent」的存在。** 它只认 `AgentMessage`、`AgentTool`、`AgentLoopConfig`。文件读写、bash、会话树、权限——全在 `coding-agent`。这和 Codex 的「core 知道一切」正好相反。

### 3.2 循环：952 行，事件流 + 钩子

`packages/agent/src/agent-loop.ts` 只有 952 行，核心是 `runLoop`（第 172 行）：

```
外层循环：处理 follow-up 消息
  内层循环：处理工具调用与 steering 消息
    1. prepareNextTurn（可选）
    2. 注入 prepared + pending 消息
    3. prepareRequest（可选）
    4. streamAssistantResponse
       - transformContext
       - convertToLlm
       - streamFn
       - 逐事件 emit message_start/update/end
    5. 若有 toolCalls：executeToolCalls
    6. finishTurn（可选）
    7. 有工具结果 / steering → 继续；否则检查 follow-up
```

事件类型（`types.ts:528`）：

- `agent_start` / `agent_end`
- `turn_start` / `turn_end`
- `message_start` / `message_update` / `message_end`
- `tool_execution_start` / `tool_execution_update` / `tool_execution_end`

这套事件不是「日志」，而是**运行时的 UI 流**。会话持久化是另一套东西（见 3.5）。

钩子是 Pi 架构的核心：

- `prepareRequest`：每次模型请求前，替换 context/model/thinking level。
- `prepareNextTurn`：`turn_end` 后、下一轮前，替换上下文或追加消息。
- `finishTurn`：决定 `continue` 还是 `end`。
- `beforeToolCall`：参数校验后，返回 `{ block: true }` 可阻止执行。
- `afterToolCall`：覆盖工具结果的部分字段。

**循环本身不决定权限、不决定压缩、不决定模型切换**——这些都由 `coding-agent` 通过钩子注入。这是 Pi 最重要的架构选择：**内核只负责顺序与事件，产品语义外挂。**

### 3.3 消息管线：AgentMessage → Message

Pi 区分两种消息：

- **`AgentMessage`**：agent 运行时的消息，可以包含 UI 专用类型（通知、自定义消息），通过 declaration merging 扩展。
- **`Message`**：LLM 能理解的消息（`user` / `assistant` / `toolResult` / `system`）。

每次请求前：

```
AgentMessage[] ──transformContext──▶ AgentMessage[] ──convertToLlm──▶ Message[] ──▶ LLM
```

`transformContext` 用来裁剪旧消息、注入外部上下文；`convertToLlm` 负责过滤 UI-only 消息、把自定义类型转成 LLM 格式。两者都有「不得抛错」的契约。

更特别的是**系统提示与工具声明也存在于 transcript 里**。`session-format.md` 写明：

- 会话的第一条 system 消息携带完整的 prompt sections 和 tool declarations。
- 后续变化以 system 消息追加，`sections` 按名字 patch，`toolsAdded` / `toolsRemoved` 列出增删。
- 回放这些 system 消息，就能还原当前的 prompt 和工具集；**没有单独的 prompt 状态条目**。

`agent-loop.ts:342` 的 `declareToolChanges` 会在每次请求前比较「transcript 里声明的工具」与「运行时实际可执行的工具」，把差异写成 system 消息。这样模型能感知工具载荷的变化，回放也能精确重建。

### 3.4 工具执行：并行是默认，顺序是例外

Pi 的工具执行语义写得非常细（`agent-loop.ts:518`）：

- 默认 `parallel`。
- 先**顺序 preflight**：解析参数、校验 schema、跑 `beforeToolCall`；任何一个工具标记 `executionMode: "sequential"`，整批改为顺序。
- 允许执行的工具用 `Promise.all` 并发执行。
- `tool_execution_end` 按**完成顺序**发出；`toolResult` 消息按**assistant 源顺序**落盘。
- 如果 assistant 的 `stopReason === "length"`（输出被 token 限制截断），**整批工具调用全部失败**，不执行任何可能带截断参数的工具。
- 未知工具、参数校验失败、`beforeToolCall` 阻止、工具抛错——全部变成 `isError: true` 的 tool result，循环继续。
- `terminate: true` 只有在**整批**结果都设置时才提前结束；混合批次继续。

这套语义直接回答了 Herald 阶段二的第三个硬协议：**并发、失败、顺序**。Pi 的答案是「并发执行、源序落盘、截断整批失败、错误一律回灌」。

### 3.5 会话：JSONL 树，不是数组

Pi 的会话是 JSONL 文件，每行一个 entry，通过 `id` / `parentId` 组成**树**（`session-format.md`）：

```
~/.pi/agent/sessions/--<path>--/<timestamp>_<session-id>.jsonl
```

entry 类型包括：

- `message`（user / assistant / toolResult / system）
- `model_change`
- `thinking_level_change`
- `usage`
- `compaction`
- `branch_summary`
- `custom`（扩展状态，不进 LLM 上下文）
- `custom_message`（扩展注入，进 LLM 上下文）
- `context_edit`（对早期 entry 的追加式修改，只影响未来模型上下文）
- `label`
- `session_info`

当前 entry 标识 active branch；从早期 entry 继续就产生分支。fork/clone 复制选定历史到新文件。**回滚不是删除，而是换一条分支。**

压缩也是树的一部分：`CompactionEntry` 保存 `summary`、`firstKeptEntryId`、`tokensBefore`，重建上下文时用 summary + `firstKeptEntryId` 之后的消息。原始 entry 保留，只是不再进入模型上下文。

### 3.6 权限与信任：没有内建沙箱

Pi 的 `docs/security.md` 写得非常直白：

> "Pi can read, change, and execute files with the permissions of the account that started it, and it does not ask for approval before every tool call."
>
> "Safety comes from limiting the files, credentials, processes, and network services Pi can access and affect..."
>
> "Project trust controls which project resources load at startup, but it does not make that content or the resulting actions safe."

也就是说：

- **没有内建审批模式**（不像 CodeCLI 的 manual/accept/plan/auto）。
- **没有内建 OS 沙箱**。安全边界靠容器、虚拟机、独立用户账号。
- **project trust** 只决定是否加载项目里的 `.pi/settings.json`、`.pi/extensions`、`.pi/mcp.json` 等资源，**不限制工具调用能访问什么**。
- 扩展在 Pi 进程内运行，拥有同样的 OS 权限。

权限只能通过扩展的 `tool_call` 钩子实现。仓库里有一个 `packages/coding-agent/examples/extensions/permission-gate.ts`，但它是示例，不是内核的一部分。`agent-session.ts:717` 安装的 `beforeToolCall` 只是把事件转发给扩展 runner；没有 handler 时直接返回 `undefined`。

这是 Pi 和 Codex 最大的哲学差异：**Codex 把「安全」做进内核；Pi 把「安全」交给运行环境。**

### 3.7 接口与扩展

Pi 的同一套 agent/session 支持多种接口：

- 交互式 TUI
- print 模式（一次性输出）
- JSON 模式（把 agent 事件写成 JSONL）
- RPC 模式（stdin 收 JSONL 命令，stdout 写响应/事件）
- TypeScript SDK（进程内创建/控制 session）

扩展是进程内 TypeScript 模块，可以：

- 注册工具、命令、快捷键、provider、MCP server
- 拦截 `tool_call` / `tool_result`
- 注入上下文、定制压缩
- 存储自定义 session entry
- 渲染自定义 TUI

Skills 按需加载；prompt templates 在编辑器输入阶段展开；Pi packages 通过 npm/git 分发这些资源。**扩展不是沙箱里的插件，而是和 Pi 同权限的代码**——文档反复强调这一点。

### 3.8 判断

Pi 的架构适合学习，原因是它把「什么是内核」和「什么是产品」切得很干净：

- 内核 7.1k 行，循环 952 行；读完可以真正理解 agent loop。
- `coding-agent` 176k 行，说明**产品层才是大头**：工具、会话树、压缩、扩展、TUI、provider 适配。
- 它主动放弃了很多东西：没有内建沙箱、没有 plan mode、没有 sub-agent。README 原话："Pi ships with powerful defaults but skips features like sub-agents and plan mode."
- 代价是：默认不安全，适合「信任的环境 + 容器」；扩展生态的权限模型也依赖用户自律。

---

## 4. CodeCLI 现在的位置

CodeCLI 是 Herald 的参考实现，不是 Herald 主体。它的现状可以用三句话概括：

1. **循环很小**：`src/core` 787 行；`Agent.runStream` 是 `AsyncGenerator<AgentEvent>`；消息数组 + `maxRounds` + 无效响应重试 + 顺序工具执行。
2. **产品层不小**：`src/app` 约 7.7k 行；适配器、prompt registry、8 个工具、4 种权限模式、审批、路径围栏、会话快照、Ink UI。
3. **缺的正是 Herald 阶段二要补的**：没有事件日志、没有流式 delta 进入循环、没有工具并发、没有压缩、没有 AGENTS.md 加载、会话是整文件快照而不是 append-only。

具体对照：

| 维度 | CodeCLI 现状 | 与 Codex/Pi 的差距 |
|---|---|---|
| 循环 | 消息数组 + 顺序工具 + 完成轮次 | 没有事件日志；没有并发；没有 steering/follow-up 队列 |
| 流式 | adapter 内部累积 SSE（`streaming-chat-completions.ts` 按 `index` 重组 tool_call），core 只看到最终 `ModelTurn` | 循环不感知 delta/partial tool call；没有 `message_update` 级事件 |
| 工具失败 | 未知工具/异常 → tool result error，循环继续 | 没有「截断整批失败」「terminate」「afterToolCall 覆盖」等语义 |
| 权限 | 模式过滤工具列表 + `ApprovalToolExecutor` 执行入口审批 + `safePath` 路径围栏 | 没有 OS 沙箱；没有命令前缀策略；审批 promise 由 UI 持有 |
| 会话 | `SessionStore.save()` 写完整 JSON 快照（`conversation_*.json`，schema v2） | 没有 append-only、没有分支/回滚、没有事件回放 |
| 上下文 | 有显示用的粗略 token 估算；无压缩/预算 | 长会话会直接撞上下文上限 |
| 提示词 | `composeSystemPrompt(base, mode, effort)` + `PromptRegistry` sections | 没有 AGENTS.md 加载；没有把 prompt/tool 声明持久化进 transcript |
| provider | `ModelAdapter` 接口 + OpenAI 兼容 / Mattermost 适配器 | 没有多 provider 注册表；没有模型能力元数据 |

这张表不是在说 CodeCLI「差」——它的定位是「可运行的 TS/Ink 参考基线」，而且它把权限检查放在工具列表与执行入口两处，这一点和 Codex 的「路由器 + orchestrator」在精神上是一致的。差距主要来自**阶段**，不是来自错误。

---

## 5. 对照表

> 「Herald 路线图」列是计划，不是已实现。Codex/Pi/CodeCLI 列是源码事实。

| 维度 | Codex | Pi | CodeCLI | Herald 路线图 |
|---|---|---|---|---|
| 形态 | 内核 + 多客户端；SQ/EQ + app-server JSON-RPC | 库 + 产品层；事件流 + RPC/SDK | 进程内 core + Ink UI | 阶段一 CLI；阶段四 Web UI |
| 循环所有权 | `core` 拥有 Task/Turn/审批/压缩/工具派发 | `agent` 只拥有 turn 顺序；产品语义走钩子 | `core/agent.ts` 拥有消息数组与工具循环；UI 拥有会话控制 | 阶段一作者手写循环；阶段二事件日志 |
| 事件模型 | `EventMsg` 事件流；关键事件写入 rollout | `AgentEvent` 运行时事件；会话另存 JSONL 树 | `AgentEvent` 异步生成器；不持久化 | 阶段二引入事件日志 |
| 流式粒度 | 循环消费 `ResponseEvent`（含 delta、completed） | 循环消费 `AssistantMessageEventStream`（text/thinking/toolcall delta） | adapter 缓冲 SSE，循环只拿完整 `ModelTurn` | 阶段二「LLM 流式协议」 |
| 工具并发 | 每工具 `parallel` 标记 + `RwLock`；读并行/写串行 | 默认并行；顺序 preflight；有 sequential 工具则整批串行 | 顺序执行 | 阶段二「工具并发与失败语义」 |
| 工具失败 | 审批拒绝/沙箱拒绝/策略禁止/模型可恢复错误分开 | 一律 error tool result；截断整批失败；`terminate` 需整批一致 | 异常转 error tool result；无截断语义 | 阶段二决定 |
| 权限/隔离 | `AskForApproval` + execpolicy + OS 沙箱 | 无内建审批/沙箱；扩展钩子 + 容器/OS | 模式 + 执行入口审批 + 路径围栏 | 阶段三「权限系统」 |
| 会话持久化 | append-only JSONL rollout，含事件/压缩/token | JSONL 树，含 message/compaction/context_edit/branch | 完整 JSON 快照 | 阶段三事件日志 + JSONL |
| 回滚/分支 | rollout + `response_id` 书签；代码有 fork/revert 机制 | `id`/`parentId` 树；branch/clone/fork | 无 | 阶段三恢复 |
| 上下文压缩 | `Compacted` 事件 + 摘要 + 预算 | `CompactionEntry` + `firstKeptEntryId` | 无 | 阶段三 |
| 提示词/工具声明 | 每步 `build_prompt` 重建；可增量工具 | 存在 transcript 的 system 消息里，可回放 | 每轮组合字符串 | 阶段三系统提示装配 |
| provider | 多 provider / 多 API | `pi-ai` 多 provider / 多 API | OpenAI 兼容 + Mattermost | 阶段三多 provider |
| UI 解耦 | 内核无 TUI | agent 无 TUI | core 无 Ink；app 有 Ink | 阶段四 Web UI |
| 扩展机制 | MCP / code mode / plugins / hooks / multi-agent | 进程内 TS 扩展 / skills / packages | prompt registry / 工具注册表 | 非目标，但留缝 |
| 规模 | 242 万行 Rust，约 120 crate | 61.5 万行 TS；agent 7.1k | 8.7k 行 TS；core 787 | 从零开始 |

---

## 6. 结构性差异：六个真正值得看的地方

### 6.1 会话状态的「真相」在哪里

**事实**：

- Codex：rollout 是会话。`ResponseItem`、`Compacted`、`TurnContext`、`EventMsg` 都进同一个 JSONL；恢复时从日志重建。
- Pi：session tree 是会话。`buildSessionProjection()` 把当前分支投影成模型消息；agent loop 通过 `prepareRequest` 接收投影。
- CodeCLI：message array 是会话。`SessionStore` 只是把这个数组整体序列化；UI 的 transcript 是另一份视图。

**判断**：这不是「持久化格式」的差异，而是**循环的输入源**的差异。Codex/Pi 的循环读的是「从日志/树投影出来的上下文」，CodeCLI 的循环读的是「自己维护的数组」。前者天然支持恢复、回滚、审计、多视图；后者每加一个能力都要在数组外面补一套。Herald 阶段一刻意不用事件日志，正是为了让这个差异变得可感——Codex 和 Pi 是两个不同方向的证明：一个用事件流，一个用树。

### 6.2 循环与产品逻辑的边界

**事实**：

- Codex 的 `core` 知道工具、审批、沙箱、压缩、AGENTS.md、MCP。产品逻辑和内核逻辑高度耦合在一个 crate 里（虽然拆了很多子模块）。
- Pi 的 `agent` 只知道 turn、消息、工具、钩子；压缩、权限、模型切换、会话都在 `coding-agent`。
- CodeCLI 的 `core` 知道消息数组和工具循环；权限、会话、prompt、UI 在 `app`。

**判断**：三种边界对应三种「改一个能力要动哪里」：

- Codex：改权限要动 core + tools + sandbox + protocol；改 UI 不用动 core。
- Pi：改权限只需写一个扩展；改循环语义要动 agent core。
- CodeCLI：改权限动 `app/modes.ts` + `tools/policy.ts`；改循环动 `core/agent.ts`。

没有哪种绝对更好。Codex 的边界适合「多个客户端共享同一套安全语义」；Pi 的边界适合「用户自定义一切」；CodeCLI 的边界适合「先跑通，再长」。

### 6.3 协议是内部实现还是对外契约

**事实**：

- Codex 有两套：内核内 SQ/EQ（`Op`/`EventMsg`，非稳定 wire contract）+ 对外 app-server JSON-RPC。
- Pi 有运行时事件流（`AgentEvent`）+ RPC 模式（JSONL 命令/事件）+ TS SDK。
- CodeCLI 只有进程内 `AsyncGenerator<AgentEvent>`；没有对外协议。

**判断**：协议边界决定「谁能替换 UI」。Codex 的 app-server 让 IDE/桌面端等客户端都能接；Pi 的 RPC/SDK 让 TUI/print/JSON/外部程序共用同一套 agent；CodeCLI 的 UI 和 core 在同一个进程里，替换 UI 就要改代码。Herald 阶段四要 Web UI，这个边界最好在阶段二就想清楚：**事件日志是内部实现，还是未来 UI/客户端的协议？**

### 6.4 权限是「策略」还是「隔离」

**事实**：

- Codex：策略（AskForApproval + execpolicy）和隔离（OS 沙箱）都有，且在工具派发层强制执行。
- Pi：只有「信任边界」——project trust 管加载，OS/容器管隔离；没有内建审批。
- CodeCLI：有策略（模式 + 审批）和路径围栏，但没有 OS 隔离。

**判断**：这三者回答的是不同问题：

- 「要不要问人」——审批策略。
- 「问了之后能做什么」——权限范围（路径、命令、网络）。
- 「即使批准了，怎么保证它不越界」——OS 隔离。

Herald 的路线图把「权限系统（模式、路径围栏、命令策略）」放在阶段三，但没有说要不要 OS 沙箱。Codex 证明「策略 + 隔离」可以做得很深，代价是平台分支；Pi 证明「不做隔离」也可以是一个明确的产品选择，只要把边界写清楚。**这是一个需要作者自己定的取舍，不是能靠读代码得出答案的问题。**

### 6.5 流式粒度：循环看到 delta 还是完整 turn

**事实**：

- Codex 的 `try_run_sampling_request` 消费 `ResponseEvent`，包括 `OutputItemAdded`、`OutputItemDone`、`Completed` 等；工具调用在 `OutputItemDone` 时入队。
- Pi 的 `streamAssistantResponse` 消费 `start`/`text_delta`/`toolcall_delta`/`done`/`error`，逐事件 emit `message_update`。
- CodeCLI 的 `streaming-chat-completions.ts` 在 adapter 内部累积 SSE，按 `index` 重组 tool_call，最后返回完整 `ModelTurn`；core 看不到 delta。

**判断**：这不是「有没有流式 UI」的问题，而是**循环能不能对部分输出做决策**。Pi 在 `toolcall_start` / `toolcall_delta` 阶段就能看到部分工具调用；Codex 可以在 `OutputItemDone` 时立刻派发，而不等整个 response 完成；CodeCLI 必须等整个 turn 完成才能开始执行工具。对 Herald 阶段二的「SSE 帧边界、`[DONE]`、tool_call 分片按 index 累加」来说，**循环的输入类型**（delta 流 vs 完整 turn）会直接决定这些机制放在哪一层。

### 6.6 工具声明是否进入 transcript

**事实**：

- Pi 把 prompt sections 和 tool declarations 写进 system 消息；工具增删以 diff 形式追加；回放即可还原。
- Codex 每步 `build_prompt` 重建工具列表；`incremental_tools` 时只发部分工具；工具列表不进入历史消息。
- CodeCLI 每轮把 `tools` 放在 `ModelRequest` 里；不进入消息数组。

**判断**：Pi 的做法让「模型当时看到了什么工具」成为可审计的事实；Codex/CodeCLI 的做法让工具列表更像「当前配置」，历史里不一定能还原。前者的代价是 transcript 更复杂（system 消息要 patch）；后者的代价是回放时可能无法精确还原当时的能力边界。对 Herald 的「事件日志该记什么」，这是一个具体的候选问题：**日志要不要记录每轮的工具声明和 prompt 版本？**

---

## 7. 对 Herald 的直接含义（设计输入，不含方案）

下面只列问题，不选方向。每条都对应上面的源码事实。

1. **事件日志是「持久化格式」还是「循环的输入源」？** Codex 的循环读 rollout 投影；Pi 的循环读 session tree 投影；CodeCLI 的循环读自己维护的数组。阶段二要先回答这个，才知道日志该记什么。
2. **权限判定放在哪一层？** 工具列表、执行入口、还是 OS 隔离？Codex 三层都有；Pi 只有扩展钩子；CodeCLI 前两层有、第三层没有。
3. **流式协议要不要让循环看到 delta 和 partial tool call？** 这决定 SSE 解析、tool_call 分片重组、usage 到达时机放在 adapter 还是 core。
4. **工具并发的语义是什么？** 全局顺序、全局并发、还是每工具标记？结果按完成顺序还是源顺序落盘？截断的输出要不要整批失败？
5. **系统提示与工具声明要不要可回放？** Pi 把两者写进 transcript；Codex/CodeCLI 每轮重建。这直接影响「想审计当时模型看到了什么」能不能做到。
6. **会话恢复要 replay 还是 branch？** Codex 用 rollout + response_id 书签；Pi 用 `id`/`parentId` 树。两者都能回滚，但代价不同。
7. **上下文压缩是内存操作还是持久化事件？** Codex 的 `Compacted` 和 Pi 的 `CompactionEntry` 都进日志；CodeCLI 还没有压缩。
8. **阶段一要不要为 AGENTS.md 留缝？** Codex 有专门的 `agents_md.rs`；Pi 有 context files + project trust；CodeCLI 目前不加载 AGENTS.md。

---

## 8. 未验证与待补

> **证据层级**：本文的事实陈述来自两个仓库的源码与仓库内文档（源码级）；CodeCLI 的事实来自本仓库源码（源码级）。**没有任何一条来自运行、测试或性能测量。**

**没有做的事**：

- 没有运行 Codex 或 Pi；没有跑 `cargo test`、`pnpm test`、`./test.sh`。
- 没有做安全测试、沙箱逃逸测试、并发压力测试。
- 没有比较两者的 token 成本、延迟、吞吐。
- 没有读 Codex 的完整 app-server 协议、TUI、cloud、guardian、realtime、multi-agent、code_mode 实现；只读了与内核循环/权限/会话相关的部分。
- 没有读 Pi 的 TUI、provider 具体实现、extension runner 全貌、compaction 的具体摘要提示；只读了 agent loop、类型、session 文档与关键源码。
- 没有核对 Codex `protocol_v1.md` 与代码的每一处差异；文档自己声明「code might not completely match this spec」。
- 没有验证 Pi 在交互模式下是否有默认加载的 permission 扩展；源码里只看到 `packages/coding-agent/examples/extensions/permission-gate.ts`，未看到内置审批模块。
- 没有验证 Codex 的 `AskForApproval` 各模式在真实 TUI 中的默认值；本文依据枚举与配置代码。
- 没有验证 CodeCLI 的 144 例测试；本次只做静态阅读。
- LOC 统计包含测试与注释；Codex 的数字覆盖全部 crate，不能直接和「内核规模」划等号。
- 对象身份已由 pi.dev 官网确认（仓库 README 的 logo 与安装脚本都指向 pi.dev）；但 `badlogic/pi-mono` 与 `earendil-works/pi` 的迁移历史本身未逐条核对，本文按克隆到的提交描述。

**可能过时的地方**：

- Codex 仓库极大且迭代快；`core/src/session/turn.rs` 的拆分、`ToolCallRuntime` 的锁策略、`RolloutItem` 的变体都可能在下个提交变化。
- Pi 的 session format 当前是 v3；v1/v2 会自动迁移。本文只描述 v3。
- CodeCLI 的未提交改动（`App.tsx`、`app.test.tsx`）可能影响 UI 层描述；本文只按当前工作区源码描述。

---

## 9. 纠错记录

保留初版判断与修正，方便看出「我是怎么错的」。

1. **初版以为 Codex 的主循环在 `core/src/codex.rs`。**
   修正：没有这个文件；循环拆在 `session/turn.rs`（`run_turn` / `run_sampling_request`）、`tasks/regular.rs`（`run_turns`）、`tools/parallel.rs`（`handle_tool_call`）。
   成因：按早期 Codex 仓库的结构想象，没有先列目录。

2. **初版以为 Pi 有内建的权限模式（类似 CodeCLI 的 manual/accept/plan/auto）。**
   修正：没有。`agent-session.ts` 的 `beforeToolCall` 只转发扩展事件；`docs/security.md` 明确说不会对每个工具调用请求批准；安全边界靠容器/OS。
   成因：把「有 permission 这个词」当成「有权限系统」；实际只有示例扩展 `permission-gate.ts`。

3. **初版以为 Codex 只有一套 Op/EventMsg 协议。**
   修正：内核内是 SQ/EQ（`protocol.rs`，非稳定 wire contract）；对外客户端另走 `app-server` 的 JSON-RPC。
   成因：先读了 `protocol_v1.md`，没注意 `app-server/` 是独立的一层。

4. **初版以为 Pi 的 `AgentEvent` 事件流就是会话日志。**
   修正：事件流是运行时 UI 流；会话是另一套 JSONL 树（`session-manager.ts` / `session-format.md`），两者不是同一个东西。
   成因：把「事件」和「持久化事件」混为一谈。

5. **初版以为 CodeCLI 会加载 AGENTS.md。**
   修正：没有。`src/` 里只有 Mattermost 提示词示例提到 AGENTS.md；没有文件发现/加载逻辑。AGENTS.md 加载是 Herald 阶段三的计划，不是 CodeCLI 的现状。
   成因：把仓库根目录的 AGENTS.md 约定误当成 CodeCLI 的运行时能力。

---

## 10. 材料与复现

本地克隆（在仓库外，不入 git）：

```bash
mkdir -p D:/CodeProject/AI/_research
cd D:/CodeProject/AI/_research
git clone --depth 1 https://github.com/openai/codex.git codex
git clone --depth 1 https://github.com/badlogic/pi-mono.git pi-mono
git -C codex rev-parse HEAD          # 39c29c3bb620f91e84a3bb266bb496dfb697c101
git -C pi-mono rev-parse HEAD        # 653f332b6fe22e2e927dd3d553d20234a3de27f0
```

Codex 关键文件：

| 主题 | 位置 |
|---|---|
| 协议词汇与流程 | `codex-rs/docs/protocol_v1.md` |
| 循环 | `codex-rs/core/src/session/turn.rs`（`run_turn`、`run_sampling_request`、`try_run_sampling_request`） |
| 任务驱动 | `codex-rs/core/src/tasks/regular.rs` |
| 工具派发 | `codex-rs/core/src/tools/parallel.rs`、`orchestrator.rs`、`registry.rs`、`router.rs` |
| 审批 | `codex-rs/core/src/tools/approvals.rs`、`codex-rs/core/src/exec_policy.rs` |
| 沙箱 | `codex-rs/core/README.md`、`codex-rs/sandboxing/`、`linux-sandbox/`、`windows-sandbox-*` |
| 会话 | `codex-rs/rollout/src/recorder.rs`、`codex-rs/history/src/lib.rs` |
| 提示词 | `codex-rs/core/src/session/turn.rs:1969`（`build_prompt`）、`codex-rs/prompts/` |
| 工具类 | `codex-rs/tools/src/tool_spec.rs`、`codex-rs/core/src/tools/handlers/` |

Pi 关键文件：

| 主题 | 位置 |
|---|---|
| 循环 | `packages/agent/src/agent-loop.ts` |
| 类型/事件/钩子 | `packages/agent/src/types.ts` |
| 产品层会话 | `packages/coding-agent/src/core/agent-session.ts` |
| 会话树 | `packages/coding-agent/src/core/session-manager.ts`、`docs/session-format.md` |
| 系统提示 | `packages/coding-agent/src/core/system-prompt.ts` |
| 工具 | `packages/coding-agent/src/core/tools/` |
| 安全 | `packages/coding-agent/docs/security.md` |
| 架构说明 | `packages/coding-agent/docs/how-pi-works.md` |
| 压缩 | `packages/coding-agent/docs/compaction.md`、`src/core/compaction/` |

CodeCLI 关键文件（路径按 2026-11-30 归档后的位置；调研时项目尚在仓库根的 `codecli/`，对应关系是 `src/…` → `archive/02-typescript-codecli/src/…`）：

| 主题 | 位置（相对 `archive/02-typescript-codecli/`） |
|---|---|
| 循环/事件 | `src/core/agent.ts`、`src/core/events.ts` |
| 消息/请求 | `src/core/models.ts`、`src/core/request.ts` |
| 工具注册表 | `src/core/tools/registry.ts` |
| 权限 | `src/app/modes.ts`、`src/app/tools/policy.ts`、`src/app/tools/shared.ts` |
| 流式适配 | `src/app/adapters/streaming-chat-completions.ts` |
| 会话 | `src/app/session/store.ts` |
| 提示词 | `src/app/modes.ts`（`composeSystemPrompt`）、`src/app/prompt/registry.ts` |
