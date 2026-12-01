# core-v2 —— 内核 v2 参考原型

> **定位：参考件，不是 Herald 的答案。**
> 本目录是作者在 2026-11-20 明确授权（「这个新分支重构你全权负责」）下的 AI 产出，
> 性质与 CodeCLI 的初始移植相同：**给作者阅读对照用的教材**。Herald 主体的内核
> 仍由作者本人编写（`AGENTS.md` §2.1 不变）；本目录的每一个立场都是「参考答案」，
> 作者可以逐条否决。

## 它是什么

v1 内核（`src/core/`）是「消息数组 + 完整 turn 回调」的最小闭环。v2 在**不改动
v1 与 app 层任何一行**的前提下，把 [`docs/decisions/README.md`](../../../../docs/decisions/README.md)
待决清单里的四个内核边界问题各给出一个可运行、可测试的示范立场：

| 待决条目 | 问题 | v2 的示范立场 |
|---|---|---|
| **0008** | 事件日志是旁路还是循环的输入源 | **日志为真相**：`EventStore` 追加 JSONL；循环每轮 `project()` 从日志派生请求；消息数组退位 |
| **0009** | 循环要不要消费流式 delta | **消费语义流**：adapter 契约返回 `StreamEvent`（text/thinking/tool_call 三类 delta）；wire 帧解析、tool_call 按 index 重组、`[DONE]`、usage 全部关在 adapter 里 |
| **0010** | 工具结果结构与批次语义 | **content/details/isError 三分** + Pi 式批次语义：顺序 preflight → 并发执行（sequential 整批串行）→ UI 事件按完成序、日志按源序落盘 → `stopReason=length` 整批拒绝 |
| **0011** | 权限放哪层、拒绝怎么表示 | **内核拥有缝，策略填缝**：`authz` 在 preflight 阶段被调用；拒绝是结构化 `outcome: "denied"`，与工具故障、参数非法、截断、中止并列，不压成同一种异常 |

另外示范了两个阶段二文档点名的场景能力：

- **进程被杀**：`loadFile` 容忍尾部半行；`run()` 启动时 `repairUnansweredToolCalls()`
  补齐「assistant 发了调用、结果没写完」的半配对，保证请求严格成对。
- **想回滚**：`store.forkFrom(eventId)` 取前缀，换一个 agent 接着跑。

## 文件指南

| 文件 | 职责 | 值得看什么 |
|---|---|---|
| `events.ts` | 事件词汇表 | 七种事件各自为什么存在；`ToolOutcome` 的六种非 ok 结局 |
| `store.ts` | 追加日志 + JSONL 落盘/恢复 | 单写者取舍；`findUnansweredToolCalls` 的半配对修复 |
| `projection.ts` | 日志 → 模型请求的纯函数投影 | 压缩如何作为「保留区间 + 摘要」实现；为什么元数据事件不进上下文 |
| `adapter.ts` | 流式适配器契约 | 语义事件与 wire 帧的分界线；「失败在流内表达」的契约 |
| `tools.ts` | 工具接口与注册表 | `ToolOutput` 三分结构；`executionMode` |
| `agent.ts` | 循环本体 | `turnLoop` / `collectDraft` / `executeBatch` 三段；steering 排空点；abort 路径 |
| `openai-stream.ts` | OpenAI/DeepSeek 参考适配器 | SSE→语义事件的完整链路；**thinking 不回传**（DeepSeek 400）；chat/completions 没有「单调用完成」边界这件事 |
| `index.ts` | 出口 | — |

## 跑法

```bash
cd archive/02-typescript-codecli
pnpm test        # 全部离线测试（含 core-v2 的 40 个）
pnpm typecheck   # tsc --noEmit
```

测试映射到阶段二文档的四种场景：

| 场景 | 测试 |
|---|---|
| 进程被杀 | `崩溃恢复：补写未完成配对`；`崩溃容忍：尾部半行被丢弃`（store.test） |
| 想回滚 | `forkFrom 之后内核可以从截断点继续跑` |
| 想审计 | `tool_loadout_changed 记账`；`model_changed 记账`；完整一轮的日志序列断言 |
| 想同时喂两个模型 | `同一份日志喂两个模型：投影结果只在 tools 上不同`（projection.test） |

批次语义各有独立用例：并发完成序 vs 源序、sequential 整批串行、截断整批拒绝、
terminate 整批一致、unknown_tool / invalid_args / denied 的结构化回灌。

## v1 → v2 对照

| 维度 | v1（`src/core/`） | v2（本目录） |
|---|---|---|
| 状态 | `MessageStore` 消息数组，循环自己维护 | `EventStore` 事件日志，循环读 `project()` 投影 |
| 恢复 | `SessionStore.save()` 整文件 JSON 快照 | 追加 JSONL + 容错读取 + 半配对修复 |
| 回滚 | 无 | `forkFrom(eventId)` 前缀 |
| 流式 | adapter 缓冲成完整 `ModelTurn`，core 看不到 delta | 循环消费语义 `StreamEvent`，delta 实时上抛 |
| 工具结果 | `data: unknown` + 抛异常 | `content/details/isError` 三分 + 六种结构化 outcome |
| 工具并发 | 顺序执行 | 并发为默认，sequential 标记整批串行 |
| 权限 | app 层 `ApprovalToolExecutor` 抛异常 | 内核 `authz` 缝 + 结构化 denied |
| 压缩 | 无 | `compacted` 日志事件 + 投影保留区间 |
| 会话退出 | `maxRounds` 抛 `MaxRoundsExceeded` | `RunResult.stopKind`（completed/max_rounds/aborted/error/terminated） |
| 心智模型 | 循环拥有会话 | 日志拥有会话，循环是投影的消费者 |

## v2 刻意没做的事（都是有意收窄，不是遗漏）

- **schema 校验**：工具参数只做 JSON 对象解析，JSON Schema 校验留给工具自查
  （v1 同）；Pi 用 TypeBox、Codex 用 serde 的方案在 README 待决清单层面再议。
- **auto compaction**：只有手动 `compact()`；阈值判断、自动触发是阶段三的事。
- **follow-up 队列**：steering 有了（**轮界插话**：每轮请求前排空生效；纯文本终稿那一轮里的插话要等下一次 run），「插话打断当前轮」与「agent 停下之后的续话」没有（待决清单 0012）。
- **afterToolCall 钩子**：只有执行前的 authz 缝；结果改写钩子未做。
- **权限模式策略**：manual/accept/plan/auto 仍在 app 层（v1 的 `modes.ts`）；
  v2 只提供 `authz` 缝——策略不进内核是本目录的立场，不是疏忽。
- **对外协议**：事件只在进程内（`onEvent` 回调）；app-server 式 JSON-RPC 是
  阶段四 Web UI 之前的另一个决策。

## 已知的取舍与风险

- **日志一致性弱于工业级**：追加即落盘靠 `fs.appendFile`，没有 fsync/写前
  tmp+rename。写失败**不再静默**——`run()` 与 `compact()` 出口经 `settle()`
  把写错误上抛（内存态分叉会被如实暴露，不是悄悄掩盖）；崩溃容忍仍依赖
  「尾部半行丢弃」。要更强保证，换 `open + write` 带校验和即可，接口不变。
- **批次结果整批延迟落盘**：源序落盘把整批结果攒到批次结束一次写——进程死在
  批次中间会连已完成工具的结果一起丢（下次 run 修复成 aborted）。逐条就绪
  即写能保住已完成项，但需要另解「按 assistant 源序落盘」的问题。
- **authz 崩溃按 fail-closed 处理**：authz 抛异常时拒绝执行并如实回灌
  （outcome=denied），异常不炸出循环——内核的保证是「副作用发生前外部有
  机会说不」，检查本身失败时这个保证不成立。authz 的取消语义（审批等待
  期间 abort 怎么办）另见待决清单 0013。
- **压缩摘要在 wire 上是 system 消息**：位置在对话中段。OpenAI 接受；
  DeepSeek 建议 system 在首位——严格 provider 可能需要 adapter 把中段
  system 转成 user 包一层。这是投影/adapter 分工的展示位。
- **`compacted` 只有最后一次生效**：多次压缩时旧摘要被新摘要覆盖
  （新摘要应把旧摘要内容并进去）。Pi 的做法相同。
- **UI 事件 ≠ 日志**：`AgentEvent`（onEvent 回调）按完成顺序，`KernelEvent`
  （store）按源顺序。两者类型不同、职责不同，不要混用。
