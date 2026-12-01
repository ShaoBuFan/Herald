# decisions —— 决策记录

每份记录一件已定型的决策，四项内容：**问题、所选方案、被否决的方案、代价**。模板见 [`0000-template.md`](0000-template.md)。

**目录里现在还没有一份成文的决策。** 下面是待决清单——只列问题、候选方向与证据位置，**不含结论**。结论由作者下，那正是这份模板想逼出来的东西（模板原话：「重点在于说明其他方案为什么被否决，而不是复述所选方案的优点」）。

编号方式：定稿时按 `NNNN-短横线小写.md` 命名，依次占用 0001 起。下表的第一列是**预留编号**，不是已有文件。

> **关于「阻塞阶段一」（2026-12-01 调整）**：第一节的四条决定的是阶段一消息数组的**形状**，所以标为「现在就该定」。但「该定」不等于「必须先写完 ADR 才能动手」——它们完全可以**先按最简单的候选方向动手，在代码里撞到问题后再回填 ADR**；2.6 的规则只是要求 AI 不替你选，不要求你在写第一行代码前就定案。每条只回答一句话（选哪个方向、为什么）就够开写，详细的否决理由可以等阶段一跑通后补。**不要把这份清单当成开工的前置条件。**

> **归属说明**：第四节的条目（`0006`、`0007` 与 docstring 翻译）是**已归档的 `chatcli`** 的遗留问题，不是 Herald 主体的决策；`0009`、`0012`、`0013` 的问题描述以归档实现 `core-v2` 为参照物，但问题本身对 Herald 同样成立，予以保留。它们留在清单里是为了不丢上下文，优先级低于 Herald 主体的条目。

---

## 一、现在就该定的（阻塞阶段一）

### 0001. 消息数组要不要保留「思考」与「行动」的结构区分

- **分歧**：把模型的思考与工具调用都塞进同一套消息，还是让数组显式区分两者？
- **候选方向**：
  - A. 统一结构，靠 `role` / 内容块类型隐式区分（更贴近 OpenAI 原生格式）
  - B. 显式区分 Thought 与 Action（ReAct 的结构；思考不产生 observation，行动产生）
  - C. 先统一，留一个字段位，等接 thinking 通道时再启用
- **证据**：[`react-prehistory.md`](../research/react-prehistory.md) §7 第 2 条（ReAct 的结构性发现：Thought 不产生 observation、Action 产生）；[`react-lineage.md`](../research/react-lineage.md) §8（文本 ReAct → 原生工具调用时「可见推理轨迹」如何丢失，以及它如何以 thinking 通道回来）
- **为什么现在定**：它直接决定阶段二事件日志要记什么。阶段一刻意不用事件日志，但这一步做错，阶段二要重做消息数组。

### 0002. 循环的退出条件用什么

- **分歧**：退出由谁决定？模型说「完成」算不算？
- **候选方向**：
  - A. 步数上限（ReAct 用 7 / 5）
  - B. 成本上限（token 或金额）
  - C. 显式停止工具，由模型调用
  - D. 外部真值信号（测试通过、diff 为空）
  - 组合以上多个
- **证据**：[`react-prehistory.md`](../research/react-prehistory.md) §7 第 3 条；[`react-lineage.md`](../research/react-lineage.md) §7（2023 年无界循环的第 1 条失败机制正是「没有非模型意见的终止信号」）
- **注意**：A/B 与 C 可以并存，真正要定的是**哪个是主判据**。

### 0003. 工具校验在什么位置做，失败怎么处理

- **分歧**：两个可以分开也可以合并的问题——(a) 校验发生在执行前还是执行后；(b) 校验失败是回灌成 observation 还是抛异常中断。
- **候选方向**：
  - 校验位置：前置拦截 / 后置回灌 / 两者都要（前置拦不可逆操作，后置回灌可恢复错误）
  - 失败处理：当作 observation 回灌，模型自己恢复 / 抛错结束本轮
- **证据**：[`react-prehistory.md`](../research/react-prehistory.md) §5.3（三条路径与各自代价；SayCan 的 84% → 67% 消融量化了世界接地的作用）；§7 第 5 条
- **注意**：把两问合并成一个决策会让「代价」一节写不清——它们否决的方案不是同一批。

### 0004. 阶段一的第一个工具选什么

- **分歧**：只做 `read_file`，还是额外做一个**会失败**的工具？
- **候选方向**：
  - A. 只做 `read_file`（最小闭环，交付物明确）
  - B. `read_file` + 一个会失败的工具（如受限的 `grep`，文件不存在、无匹配、模式非法都是真实失败）
- **证据**：[`react-prehistory.md`](../research/react-prehistory.md) §7 第 4 条（ReAct 失败案例中 23% 来自检索无效，而它把失败当 observation 回灌；但那只读工具的闭环练不到这段语义）
- **注意**：这是**流程决策**（学什么先），不是架构决策。ADR 记录它有点勉强，但模板要求的问题项「若不存在分歧则不值得记录」在这里成立——B 的代价是阶段一交付物变模糊。

## 二、有分歧但不阻塞阶段一

### 0005. `LlmAdapter` 要不要为「多次采样」预留接口

- **分歧**：Self-Consistency 要同一问题采样几十条路径。这个能力要不要进接口？
- **候选方向**：A. 不预留，只覆盖「一条轨迹、多轮工具调用」；B. 接口层支持 `n` 参数，即使实现先只用 1
- **证据**：[`react-prehistory.md`](../research/react-prehistory.md) §2.3（CoT-SC 的机制与其在 agent 语义下的不成立：每步有副作用，采样几十条带副作用的轨迹要么全部回滚要么只对只读侧投票）；§7 第 1 条
- **注意**：真要做时，「同一问题跑 N 次」是不是同一个接口的问题——也可能该单独立项。

### 0008. 事件日志是「旁路记录」还是「循环的输入源」

- **分歧**：日志与循环的关系——日志是循环旁边追加的审计副本，还是循环的上下文改从日志投影而来（`MessageStore` 退位）？
- **候选方向**：
  - A. 旁路记录：循环继续读写消息数组，日志另行追加；恢复/回滚时从数组另建映射
  - B. 日志为真相，循环读投影：循环的输入是「日志 → 投影」的结果，消息数组不再是状态本体（Codex 从 rollout 重建、Pi 从 session 树投影，都是这个形态）
- **证据**：[`codex-pi-architecture.md`](../research/codex-pi-architecture.md) §6.1（三家对比：Codex rollout / Pi session tree / CodeCLI 数组）；§2.5（`RolloutItem` 里除消息外还记了什么）；§3.5（Pi 的 JSONL 树与投影）；§7 第 1 条
- **为什么现在登记**：这是阶段二第一个硬协议（「事件日志该记什么」）的前置问题——先定日志与循环的关系，才轮到「记什么」。

### 0009. 循环要不要消费流式 delta（`ModelAdapter.complete` 的返回类型）

- **分歧**：core 看到的是完整 `ModelTurn`（adapter 内部缓冲 SSE），还是流事件（text delta、partial tool call）？
- **候选方向**：
  - A. 维持 `complete(): Promise<ModelTurn>`：SSE 帧边界、`[DONE]`、tool_call 分片按 index 重组、usage 到达时机全部关在 adapter 里
  - B. 循环消费流：adapter 返回事件流，循环在工具调用尚未完成时即可感知（Pi 的 `AssistantMessageEventStream`、Codex 的 `ResponseEvent` 是这个形态）
- **证据**：[`codex-pi-architecture.md`](../research/codex-pi-architecture.md) §6.5（三家流式粒度对比）；§3.2（Pi 循环逐事件 emit `message_update`）；§2.3（Codex `try_run_sampling_request` 消费 `ResponseEvent`）；§7 第 3 条
- **注意**：这不是「UI 有没有流式显示」——CodeCLI 已有流式预览；分歧在于**循环能否对部分输出做决策**（提前派发、截断处理）。选 B 则 `ModelAdapter` 接口变更，属内核接口变更。

### 0010. 工具结果的数据结构与并发批次语义

- **分歧**：(a) 结果是 `data + error` 一个字段，还是拆「给模型的 / 给 UI 的 / 给调用方的」？(b) 批次并发吗？结果按什么顺序落盘？输出被截断的工具怎么办？
- **候选方向**：
  - 结构：`data/error` 单字段 / `content + details + isError`（+ 可选 `structuredContent`）分层（Pi 的 `AgentToolResult` 形态：content 给模型，details 给 UI）
  - 并发：全部顺序执行 / 默认并发 + 逐工具 `sequential` 标记，任一 sequential 则整批串行（Pi）/ 读写锁 + 逐工具 `parallel` 标记（Codex）
  - 落盘顺序：完成顺序与源顺序不区分 / 事件按完成序、消息按 assistant 源序（Pi 把两者分开）
  - 截断：截断的工具照常执行 / `stopReason === "length"` 时整批拒绝执行（Pi）
- **证据**：[`codex-pi-architecture.md`](../research/codex-pi-architecture.md) §3.4（Pi 的批次语义全貌）；§2.3（Codex 的读写锁与逐工具标记）；§7 第 4 条
- **注意**：与 0003 相邻但不同层——0003 定「失败怎么处理」的策略，本条定内核携带失败信息的数据结构与批次语义；两问分开写 ADR，否决的方案不是同一批。

### 0012. steering 的语义边界：排空点、遗留队列与打断

- **分歧**：运行中插话什么时候生效？core-v2 参考实现目前的答案是「轮界排空」——每轮请求前入日志。这留下三个待答的子问题：
  - 纯文本终稿那一轮里的插话，本轮永不生效，静默推迟到下一次 run；
  - 遗留 steer 在下一次 run 排空时落在**新 prompt 之后**（排空点在 run() 追加 user_message 之后执行），日志顺序与实际输入时间相反；
  - 要不要支持「插话打断当前轮」（中止当前流、插话入日志、立即重发请求）？
- **候选方向**：
  - A. 维持轮界排空，把排空点挪到 run() 入口（追加 user_message 之前）；打断不做
  - B. 支持打断当前轮（Claude Code 式）；代价是「流中途被弃的 assistant 输出」在日志里怎么记要重新定义
  - C. 降级命名为 follow-up 队列：只在 run 结束后的下一次 run 前生效，命名与文档如实反映现状
- **证据**：`archive/02-typescript-codecli/src/core-v2/agent.ts` 的 `steer()`/`drainSteering()`（排空点位置）；`archive/02-typescript-codecli/tests/core-v2/agent.test.ts`「steering：运行中入队，下一轮请求前进入日志」「压缩切点不计 steer」
- **注意**：参考实现 README 原写「steering 有了（运行中插话）」，实测语义是轮界排空，措辞已改；行为选 A/B/C 仍待定。

## 三、阶段三才需要，现在只登记

### 系统提示的措辞需要可评测

- **问题**：怎么避免「改一句看起来意思差不多的话」变成赌注？
- **证据**：[`react-prehistory.md`](../research/react-prehistory.md) §2.6（16 种触发句，最好 78.7、最差 9.3，基线 17.7；同为「鼓励思考」的措辞内部差 33 个点）；§7 第 6 条
- **为什么现在不写 ADR**：它需要先有系统提示装配和评测夹具，现在没有可对比的对象。

### 上下文成本要不要算调用次数

- **问题**：成本估算只看 token 数，还是也算提示模板的调用次数？
- **证据**：[`react-prehistory.md`](../research/react-prehistory.md) §2.6（Zero-shot CoT 是两次调用，论文自己把它与 few-shot 的示例工程做了明确交换）；§7 第 7 条

### 0011. 权限判定放哪一层，拒绝在内核里怎么表示

- **分歧**：(a) 权限检查挂在哪：模型可见工具列表 / 执行入口 / OS 隔离？(b) 拒绝在 core 里是什么：与工具故障同一种异常，还是结构化的独立结果（denied / blocked / aborted / failed）？
- **候选方向**：
  - 层级：仅列表过滤 / 列表 + 执行入口（CodeCLI 现状，core 另有 unknown tool 快照检查）/ 列表 + 入口 + OS 沙箱（Codex）/ 不设内建审批，交给扩展钩子与容器（Pi 的立场）
  - 拒绝表示：统一 `ToolExecutionError` 异常 / 结构化结果（Codex 把 `ExecApprovalRequest` 做成协议一等事件；Pi 的 `beforeToolCall` 返回 `{ block, reason }`）
- **证据**：[`codex-pi-architecture.md`](../research/codex-pi-architecture.md) §6.4（「要不要问人 / 能做什么 / 怎么保证不越界」三问分离）；§2.4（Codex 三层：AskForApproval + execpolicy + OS 沙箱）；§3.6（Pi 的安全立场原文）；§7 第 2 条
- **为什么现在只登记**：权限系统在阶段三；但「拒绝的结构化表示」与 0010 的结果数据结构相关，两条要一起看。

### 0013. authz 缝要不要接收 AbortSignal（审批等待期间的中止语义）

- **分歧**：authz 大概率是「等人的操作」（y/n 审批）。core-v2 参考实现里 abort 只能打断工具执行，打断不了挂起的 authz——审批 prompt 会一直挂着，直到被答复；工具在答复后才被 aborted 检查拦下，无副作用但 UI 卡住。
- **候选方向**：
  - A. `AuthzRequest` 附带 signal（或独立 context 参数），app 层审批 UI 自行监听并提前返回 deny
  - B. 内核在 abort 时主动短路等待中的 authz，以结构化 aborted 结果收场（要处理审批 UI 与内核的竞态）
  - C. 不动，契约写明 authz 必须自行可取消
- **证据**：`archive/02-typescript-codecli/src/core-v2/agent.ts` executeBatch 的 preflight 段（authz 调用点未传 signal）；core-v2 README「已知取舍」的 fail-closed 条目
- **注意**：与 0011 分开写——0011 定权限的层级与拒绝的结构，本条只定 authz 这个缝的取消语义。

## 四、chatcli 与仓库事务（与论文研究无关）

### chatcli 英文 docstring 是否翻译

- **分歧**：chatcli 回迁代码的 docstring 与注释基本是英文（仅 `model.py` 有中文注释），与「注释与文档语言：中文」的仓库约定冲突。
- **候选方向**：A. 全部翻译为中文；B. 保持原样，新增注释用中文；C. 保持原样且不做约定。
- **证据**：`../AGENTS.md` 第 7 节；`archive/01-python-chatcli/sdk/` 下 15 个文件的 docstring 为英文。

### 0006. chatcli 文本协议层（TextChatClient + TextProtocolAdapter）要不要撤并

- **状态**：作者已定方向 A，两度收紧边界（2026-10-24 执行）——先撤并包装层，再把 codec 移出 SDK，最终 codec 并入 `MattermostModel` 所在的 `app/adapters/mattermost.py`：文本协议是 Mattermost「只有 role/content」这一约束的适配手段，不设独立模块；SDK 只保留循环、契约、错误类型与默认实现。ADR 正文（否决方案与代价）待作者撰写——被否决的方案已有三个（包装层、SDK 内纯函数、app 内独立模块）。
- **归属提示（2026-12-01）**：`chatcli` 已于 2026-11-30 归档为只读，本条的**代码层面已随归档封存**。是否仍要为它补写 ADR 正文，由作者决定；若不补，本条可视为「已决策、未成文」的历史记录。

- **分歧**：文本编解码需不需要独立成「文本进、文本出」的适配层？还是 MattermostModel 直接实现 ModelAdapter、编解码降为纯函数？
- **候选方向**：
  - A. 撤并：MattermostModel 加可注入 transport、直接实现 ModelAdapter，渲染/解析留在 SDK 作纯函数（对齐 OpenAI 适配器的「纯函数 + 注入 transport」模式）
  - B. 维持现状：保留 TextChatClient 协议与包装层，等第二个文本-only API 出现再议
- **证据**：`archive/01-python-chatcli/sdk/app/adapters/mattermost.py` 现已是唯一实现，内部同时含 codec 与 `MattermostModel`（transport 可注入，见同文件 707–751 行）；编解码的离线测试走 `archive/01-python-chatcli/sdk/test_app.py` 的 `MattermostModelTests`；OpenAI 适配器的对照模式见 `archive/01-python-chatcli/sdk/app/adapters/openai_common.py` 与 `chat_completions.py` 的 transport 注入；`experiments/text-protocol/README.md` 计划产出第 4 条正面对「文本协议下 LlmAdapter 边界」提问，其实验结论与本条互相影响。
- **路径变更说明（2026-11-30）**：本条早先引用的 `chatcli/sdk/agent_sdk/text_protocol.py`、`chatcli/sdk/app/model.py`（当时路径）、`ScriptedTextClient` 均已在 2026-10-24 的撤并中删除，只剩 `__pycache__` 里的旧字节码；上面已改为现存文件，2026-11-30 随项目归档入 `archive/01-python-chatcli/`。
- **注意**：撤并不是删缝，是把缝从文本层挪到传输层——任一方案都得回答「离线测试从哪注入」。

### 0007. `ToolExecutor.list_tools` 要不要改为逐轮重读（渐进式工具披露的前提）

- **分歧**：工具清单目前按 run 开始的快照生效；要不要改为每轮重读，给渐进式披露（模型可见集合随 run 进行而增长）留出机制？
- **候选方向**：
  - A. 维持现状：当前只有四个工具，逐轮重读暂无消费者
  - B. 逐轮重读：SDK 不加披露功能，披露策略是 `ToolExecutor` 实现内部的状态机（如带 `reveal()` 的注册表 + 一个 discover 工具）；循环守卫改为对「本次请求实际展示的清单」生效
- **证据**：`archive/01-python-chatcli/sdk/agent_sdk/agent.py` 的快照守卫与 `test_agent_sdk.py` 的 `ToolSnapshotTests`；`AGENTS.md` §8 为 MCP / Skills 预留的接缝（大工具清单是渐进式披露的真实动机，Claude Code 的 Skills 是其典型形态）；Mattermost 侧每轮重渲染 system，B 无额外成本
- **注意**：B 会翻转 0006 伴生语义「中途注册的工具对本次 run 不可见」；但「守卫验证的是模型看到的清单而非存在的清单」这条不变量在两个方案下都成立——未揭示的工具即使被幻觉点名也会被拦下回灌。

---

## 与研究文件的关系

上表所有「证据」都指向 [`../research/`](../research/) 里某一份的某一节。各研究文件末尾的「对 Herald 的直接含义」（如 [`react-lineage.md`](../research/react-lineage.md) §10、[`codex-pi-architecture.md`](../research/codex-pi-architecture.md) §7）是这些条目的**原始表述**——本清单只是把它们编排成了可决策的形式，没有做取舍。

**动其中一处时，另一处要一起改。**
