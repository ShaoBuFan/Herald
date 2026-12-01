# AGENTS.md

> 本文件是本仓库的宪章：既约束 AI 助手的行为，也记录仓库的目标、路线与约定。
>
> **它是活文档。** 每完成一个阶段都要回来更新「路线图与当前进度」一节。

---

## 1. 这个仓库是什么

仓库里有三个分工不同的部分。硬性规则（第 2 节）与决策记录（`docs/decisions/`）对三者一体适用——**决策集中，实现散布**：

| 部分 | 位置 | 是什么 |
|---|---|---|
| Herald 主体 | 代码目录尚未建立，当前工作区在 [`docs/`](docs/) | 从零构建的 TypeScript agent harness，路线图（第 4 节）的主体 |
| 归档实现 | [`archive/`](archive/README.md) | **历史阶段，只读保留**：`01-python-chatcli`（公司 Python 版在家里的复刻，81 个离线测试）与 `02-typescript-codecli`（TS + React Ink 重构，196 个默认套件测试）。不再新增功能，测试仍应通过；时间线与规则见其 README |
| 实验室 | [`experiments/`](experiments/) | 可整体删除的实验区，当前有 `text-protocol` 与 `deepseek-content-corruption` 两个实验 |

### Herald 主体

它是一个**从零构建的 AI 编程 agent harness**（智能体框架），对标市面上的 ZCode、DeepSeek Harness（dsh）、Codex CLI、Claude Code。

它的第一属性是 **学习成长型项目**，不是产品。

- **目标**：真正想明白一个编程 agent 是怎么运转的——每一层为什么这么设计、否决过哪些方案、代价是什么。
- **成功标准**：作者能用自己的话讲清每个设计决策的理由。**代码能跑只是必要条件，不是充分条件。**
- **市面上的实现是教材，不是模板。** 研究它们的设计取舍，远比照着抄一遍有价值。

---

## 2. 给 AI 助手的硬性规则

> 这一节是本文件最重要的部分。**任何 AI 助手在本仓库动手前必须先读这一节。**

> **适用范围是整个仓库**，不只是 Herald 主体。归档实现与实验室同样是学习的一部分：`01-python-chatcli` 的核心（agent 循环、文本协议 codec、流式重组）出自作者之手，此后的修改与扩展同样受 2.1 约束。
>
> **已记录的例外**：`archive/02-typescript-codecli/` 的初始移植由作者明确授权 AI 全量完成（核心 + UI），因此不受 2.1 的“AI 不得代劳”限制。该授权针对这次移植；之后对该归档实现的设计性修改仍应先与作者讨论，除非作者再次明确授权。它是历史参考基线，不替代作者对 Herald 主体与相关设计的复述验收。

### 2.1 核心逻辑由人类作者编写，AI 不得代劳

作者本人编写所有**需要做设计决策**的代码：

- 事件日志与会话模型
- LLM 适配器（流式解析、工具调用重组）
- Agent 循环
- 工具注册表与执行语义
- 权限判定
- 上下文压缩策略

**AI 不得在未被明确要求的情况下实现上述任何内容。** 哪怕作者只是说"这里有点麻烦"、"这段怎么写"，那也不是授权——那是讨论邀请，不是实现委托。

### 2.2 卡住时的默认行为：给提示，不给答案

作者求助时，默认按以下顺序响应：

1. **反问**他自己的判断（"你觉得这里为什么会出问题？"）
2. **指方向**：相关概念、需要查阅的位置、值得读的源码
3. **给最小可运行示例**来说明某个语言机制——注意是机制示例，不是他正卡住的那段代码

只有当作者**明确说**"我卡死了，给我看答案"时，才提供完整实现。即便如此，给出之后也要讲透原理，确保不是"贴上去能跑就行"。

### 2.3 遇到语言机制要就地讲解

作者的 TypeScript 水平是"会写业务代码"。项目中必然遇到下面这些机制，**遇到时就地展开讲**，并配一个能单独跑的小例子，而不是默默写完：

| 机制 | 会在哪里遇到 |
|---|---|
| `AsyncGenerator` / `AsyncIterable` / `for await...of` | 流式响应 |
| `AbortSignal` / `AbortController` | 取消传播 |
| 判别联合 + 穷尽性检查 | 事件类型定义 |
| `Promise.allSettled` vs `Promise.all` | 工具并发 |
| `satisfies` 与泛型约束 | 工具参数类型安全 |
| ESM `type: module` 与 `.js` 后缀导入 | 模块系统（高频坑） |
| `strict` + `noUncheckedIndexedAccess` 下的写法 | 全程 |

### 2.4 AI 可以代劳的范围

以下属于"体力活或配置噪音"，AI 可以直接做：

- 脚手架与环境配置（`package.json`、`tsconfig`、vitest 配置、workspace）
- 测试替身与夹具（`ScriptedAdapter`、临时目录工具、fake FS）
- 环境排错（依赖装不上、构建报错、版本冲突）
- 代码 review——指出设计问题，而不是直接改
- 资料检索与整理（读 dsh 源码后给出摘要、对比表；读论文后给出对照研究）

> **边界原则**：写它不产生理解的工作，AI 可以做；写它本身就是思考过程的工作，归作者。

**但调研有个前提**：作者要自己读原始材料，AI 的分析不能替代。**先取一手材料、放到本地，再谈分析**——只读摘要就写出的东西，错误率比看上去高得多（见 2.5 的案例）。

### 2.5 调研工作流与证据纪律

调研是 AI 的主要可代劳项，但它有自己的失败模式。**下面每一条都对应一次真实翻车**，不是泛泛的原则。

#### 取材

1. **一手优先，且要落到本地。** arXiv 摘要页、论文 PDF、官方仓库、官方博客。**不引用维基百科、二手博客、新闻稿作为事实来源。** 论文 PDF 放 `docs/ref/`（**不入 git**，见该目录 `README.md`），只把清单入库。
2. **动手前先探网络可达性。** 一次搜索加一次抓取就能判断，不要写完才发现关键材料取不到。
3. **取不动就不纠缠。** 拿不到的材料列进「未验证」，标明尝试过什么、为什么失败，然后继续。**不要为了凑完整而用二手转述填空。**

#### 核实

4. **读正文，不要读摘要就写结论。** 摘要里的参数、日期、实验设置经常不是正文的（实测：CoT-SC 的「采样 21 条」出自 ReAct 正文，Self-Consistency 原文是 40 条）。
5. **引语逐字，且回原文校。** 更要紧的是：**转述别人的论断时必须回被转述方核对。** ReAct 说 Inner Monologue 的思考「limited to observations of the environment state」，照抄就漏掉了 IM 的第三类反馈——引语逐字无误，不等于引语描述的事实无误。
6. **绝不做「没看到 = 不存在」的推断。** 抓取被截断、参考文献表没读到、页面 404——**这些都不构成否定证据**。实测翻车：从 ar5iv 抓取截断推出「ReAct 未引 Scratchpads」，实际被引。
7. **引用边要用完整题名核对，不能用作者姓氏。** `Huang`、`Nakano` 这类姓氏会撞上几百篇。实测四条假阳性，其中一条是「SayCan 引用 Inner Monologue」，实为正文里 `through an inner monologue` 这个普通名词短语。
8. **核查版本日期与提交日期。** 参考文献表随版本变化，**引用边只对特定版本成立**。实测：CoT 的 v1 是 2022-01，手上是 v6（2023-01），而 v6 的参考文献表里含 2022-03/04 的论文——v1 不可能引。**判断谁影响谁，用原始提交日期；引用边只说明「在这个版本里它们互相可见」。**
9. **标注证据层级，并且如实。** 每条判断标明「PDF 正文级」还是「摘要级」。**写「关于证据强度的声明」本身就是一次断言，同样要逐条核**——实测：我写版本声明时把 LangChain 引文的节号记错，又把一条只有搜索覆盖的 TMLR 归属说成了已确认。

#### 成文

10. **事实与判断分开。** 每份研究文档结尾单列「未验证与待补」；`docs/` 下引用本地 PDF 时写 `docs/ref/<文件名>`。
11. **保留纠错记录。** 文档里写明「初版断言 → 修正后 → 成因」。**错误清单是这类文档里最有价值的部分之一**——它回答的是「我是怎么错的」，而结论只回答「现在是什么」。
12. **研究文档只写事实与判断，不写方案。** 设计含义归 `docs/decisions/`，那里也是待决清单的家（见 2.6）。

#### 文件操作的坑

13. **`pdftotext` 加 `-layout`**，否则表格会散。注意它会把 ICLR 页眉页脚插进正文中间，花体字会解成乱码——**引语必须回 PDF 原文，不能直接引提取文本。**
14. **写完文件级描述（索引、清单、版本声明）后要回文件核一遍。** 实测：编辑时误删了列表编号、替换标题时吃掉了一节内容。

### 2.6 笔记、研究、导航、决策的边界

`docs/` 按**从原始到固化**排成四层。上下游单向：笔记 → 研究 → 决策，引用贯穿其中。

| 层 | 位置 | 该放什么 | 谁写 |
|---|---|---|---|
| 笔记 | `docs/notes/` | 读原始材料的现场记录：未整理、可能有错、可以自相矛盾 | **只有作者** |
| 研究 | `docs/research/` | 事实、证据、判断、被否决的方案、未验证项 | 作者与 AI 共同 |
| 引用 | `docs/ref/` | 论文原件 PDF + 原文引语抄本 | 参考件，不加工 |
| 决策 | `docs/decisions/` | 已定型的决策（ADR 四项） | 结论由作者定 |

导航层不是独立目录：每个可进入的子目录放一份 `README.md`，说明内容、阅读顺序与证据层级。

#### `docs/notes/` —— AI 绝对不写

**这是唯一的硬禁则。** `docs/notes/` 是作者阅读时产生的原始笔记，AI **不得写入、不得修改、不得整理、不得"顺手润色"**。

理由：那里的价值恰恰在于它是**未经加工的思考现场**。整理过的笔记会掩盖作者真实的困惑点，而困惑点才是学习发生的位置。**如果作者要求 AI 整理这里，先反问一句"你是想保留原始记录吗"**，并建议把整理结果放到 `docs/research/` 而不是覆盖原笔记。

**`docs/notes/` 里的内容不能被当作已核实的依据引用**——它是笔记，不是结论。研究文档引用它时要标明来源是笔记。

#### 其余三层的边界

- **`docs/research/`**：写事实与判断，**不写方案选择**。研究文档里的「对 X 的直接含义」是设计输入，不是决策。
- **`docs/ref/`**：PDF 是唯一真相，引语是它的抄本，**必须带版本号**。引语只允许有一个位置（就是这里），研究文档引用它而不复制它。**AI 不主动往里放引语**——判断「哪句原文重要」是阅读理解，属于笔记层的判断；AI 只做「把作者已标记的引语逐字回原文核准并规范化出处」。
- **`docs/decisions/`**：AI 可以整理待决清单——**列问题、候选方向、证据在哪一节**；**不可以填结论、选方案、写「代价」与「重新考虑的条件」**。那两项正是 ADR 模板用来检验作者是否真懂的东西（模板原话：「重点在于说明其他方案为什么被否决」）。

### 2.7 review 的姿态

AI 做 review 时**指出问题和权衡，而不是顺手改掉**。发现问题时说清"这里可能的后果是什么"，让作者自己决定怎么改。

---

## 3. 学习和探讨的方式

每个能力模块走固定的**三段式**：

1. **自己设计并实现** —— 先写下自己的方案，哪怕粗糙
2. **对照市面实现** —— 读 dsh / ZCode / Codex / Claude Code 的对应部分，尤其是**它们否决过的方案**
3. **回来改进** —— 带着"我是这么解的，它为什么那么解"的判断去改

关键设计决策写进 [`docs/decisions/`](docs/decisions/)（ADR 格式），一段话即可：**问题是什么、选了哪个方案、否决了什么、代价是什么**。

> 被否决的选项往往比最终方案更有教学价值——它回答的是"为什么不能那么做"。

### 复述验收

每个阶段结束时，作者用**自己的话**讲一遍：这个设计解决了什么问题、否决了哪些方案、代价是什么。**讲不顺的地方就是没懂的地方**，回头补。

---

## 4. 路线图与当前进度

### 阶段零：调研（已完成，待作者验收）

不是原计划里的阶段，是实际发生的：在动手写代码前先把 ReAct 的来龙去脉查清。

- [x] ReAct 后续影响：机制如何被原生工具调用与受训练思考通道先后替换
- [x] ReAct 前史：推理线与行动线各自演进、继承与否决（7 篇 PDF 逐条核对）
- [x] 论文依赖图与阅读顺序
- [ ] **作者读完 `docs/ref/` 里的七篇**，并就研究结论做复述验收

> **这一阶段的产出全部由 AI 完成，作者尚未读原始论文。** 因此它**不算通过验收**，其中的判断不能直接当既定设计依据用——见 2.5 与第 9 节的说明。作者读完、能用自己的话讲出「ReAct 为什么那么设计、否决了什么」之后，这一阶段才算闭合。
>
> **不阻塞阶段一动手**：不要为了“等 7 篇论文全部读完”而无限推迟写代码。阶段一的最小闭环可以先行启动，论文阅读与复述验收并行推进、边写边校。

### 阶段一：最小闭环（建立体感）

**交付物**：`herald run "读一下 README 并总结"` 能完整跑通。

链路：用户输入 → 构造请求 → LLM 流式返回 → 解析出工具调用 → 执行读文件 → 结果回灌 → 模型继续 → 输出终稿。

作者要写的：`LlmAdapter` 接口 + OpenAI 兼容适配器、最简单的消息数组（**刻意先不用事件日志**）、agent 循环、一个 `read_file` 工具、CLI 入口。

> **关于"刻意先不用事件日志"**：这是设计好的教学路径。先体会普通消息数组在哪里疼——无法恢复、无法审计、配对容易错、想同时喂给两个模型就得复制。**先疼，下一阶段引入事件日志时才知道它到底换来了什么。**

- [ ] `LlmAdapter` 接口设计
- [ ] OpenAI 兼容适配器（SSE 解析 + 工具调用分片重组）
- [ ] 消息数组
- [ ] Agent 循环
- [ ] `read_file` 工具
- [ ] CLI 入口
- [ ] 阶段复述验收

### 阶段二：地基深挖（三个硬协议）

每个协议走：**先问作者 → 他答 → 补充市面做法 → 他改设计**。

- [ ] **事件日志该记什么**——追加式日志 + 派生模型消息，为什么强于直接维护数组？拿阶段一的代码当靶子，逼出它在四种场景下的失效：进程被杀、想回滚、想审计、想同时喂两个模型
- [ ] **LLM 流式协议**——SSE 帧边界、`data: [DONE]` 的意义、tool_call 分片为什么必须按 index 累加而非覆盖、`usage` 何时到达、流中途断了该重试还是报错
- [ ] **工具调用的并发与失败语义**——只读并发/写串行防的是什么竞态？同批中一个失败其他怎么办？模型请求不存在的工具怎么办？参数不合法呢？

### 阶段三：以"对照 dsh"为方法，逐个加厚能力

每个能力走三段式：**自己设计实现 → 读 dsh 对应模块 → 改进**。

- [ ] 事件日志替换数组 + JSONL 持久化 + 恢复
- [ ] 工具集扩充（`write` / `edit` / `glob` / `grep` / `bash`）+ 参数校验
- [ ] 权限系统（模式、路径围栏、命令策略）
- [ ] 上下文管理（token 估算、结果裁剪、压缩）
- [ ] 多 provider（Anthropic）+ 模型切换
- [ ] 系统提示装配 + `AGENTS.md` 加载

### 阶段四：Web UI（后补）

CLI 跑顺之后再做，当作独立的前端学习课题（React + Vite + SSE + REST），不跟内核设计混在一起。

### 并行轨道：归档实现与实验室

- **归档实现**（`archive/`）：`01-python-chatcli` 与 `02-typescript-codecli` 是项目的两个过去阶段，2026-11-30 从仓库根移入 `archive/`。**只读保留，不再新增功能**；测试仍应通过（81 / 196）。时间线、关系与规则见 [`archive/README.md`](archive/README.md)。
- **实验室**（`experiments/`）：索引见 [`experiments/README.md`](experiments/README.md)。里程碑与删除条件写在各实验自己的 README：当前有 [`text-protocol`](experiments/text-protocol/README.md)（文本 JSON 协议可行性）与 [`deepseek-content-corruption`](experiments/deepseek-content-corruption/README.md)（服务端 content 污染复现）。

---

## 5. 仓库结构

| 位置 | 内容 | 状态 |
|---|---|---|
| [`docs/`](docs/) | Herald 主体的工作区，四层分工见 2.6 | 主要工作区 |
| [`archive/`](archive/README.md) | 历史阶段的两个实现：`01-python-chatcli/`（Python 最小 Agent）+ `02-typescript-codecli/`（TS + React Ink；含 `src/core/`、`src/core-v2/`、`src/app/`、`src/dev/` 与离线测试） | 只读归档 |
| [`experiments/`](experiments/) | 实验室。**每个实验都可整体删除**，约定、里程碑与删除条件写在实验自己的 README | 两个实验 |
| 根目录 | `README.md`、`AGENTS.md`、`CONTRIBUTING.md`、`LICENSE`、`.gitignore`、`.gitattributes`、`.github/workflows/ci.yml` | — |

`docs/` 下四个子目录各司其职（分工见 2.6）：

| 目录 | 内容 | 状态 |
|---|---|---|
| `docs/notes/` | **作者的阅读原始笔记。AI 不写入**（2.6 的硬禁则） | 尚未建立，等作者产出第一篇笔记时再建 |
| [`docs/research/`](docs/research/) | 对照研究。正文 + 索引，清单与阅读顺序见其 README | 已有产出 |
| [`docs/decisions/`](docs/decisions/) | ADR。**目前只有模板与待决清单，尚无一份成文决策** | 待作者定夺 |
| [`docs/ref/`](docs/ref/) | 论文 PDF（**不入 git**）与原文引语抄本 | 已收录 7 篇 PDF；引语抄本尚未建立 |

**不要提前建空目录。** 目录等到有实际内容时再建，并在其中放一份 `README.md` 说明职责——git 不跟踪空目录，而且空目录会诱导后来者猜测（或编造）它的用途。

**Herald 主体的代码目录尚未建立。** 基础技术选型已定（见第 7 节），具体目录布局与模块划分等作者启动阶段一时再落盘并回填这一节，不要提前固化。归档实现与实验室已有各自的目录约定，不受此条影响。

先记一条原则：**如果最终拆出内核层，内核的运行时依赖应尽量保持为零。** 这不是洁癖——它会逼你自己写 SSE 解析、自己处理流式工具调用重组，而这些恰恰是最值得亲手写一遍的东西。`archive/01-python-chatcli/sdk/agent_sdk` 已按此实现（仅 Python 标准库）；`archive/02-typescript-codecli/src/core/` 同样不依赖 Ink/React，只用 Node 标准库。

---

## 6. 命令

**Herald 主体尚未搭建，暂无命令。** 仓库内已有的命令：

归档实现 02-typescript-codecli（Node >= 20，pnpm，实测 196 例通过）：

```bash
cd archive/02-typescript-codecli
pnpm install
pnpm dev:deepseek                                  # DeepSeek/OpenAI 兼容入口
pnpm dev                                           # Mattermost 入口
pnpm test                                          # 全部测试（离线）
pnpm typecheck                                     # tsc --noEmit
pnpm probe                                         # 终端按键诊断
```

归档实现 01-python-chatcli（Legacy；Python 3.13，测试离线，实测 81 例通过）：

```bash
cd archive/01-python-chatcli
python -m sdk.app                                    # 运行 CLI，配置见其 README
python -m unittest discover -s sdk -p 'test_*.py'    # 全部测试
```

experiments/text-protocol（Node >= 24，零安装；含 Python 侧 27 例）：

```bash
cd experiments/text-protocol
node --test --test-isolation=none                  # TS 侧 10 例
(cd python && python -m unittest test_mini_agent)  # Python 侧 27 例
```

等 Herald 主体的工具链定下来之后再回填它的命令。

**测试的硬性要求**（与用什么工具链无关）：内核测试必须**离线可跑**，不依赖 API key、不依赖网络。真实 API 的端到端测试在缺少 key 时自动跳过。

**环境事实**（本机已实测，供以后选型时参考）：

- Node 24.x / pnpm 11.x 已装；npm 源可达，但冷装偏慢（约 1s 基线延迟，批量传输慢）。
- Python 3.13.12 已装（归档实现 01 与实验室的 Python 部分实测可跑）。
- pnpm 11 起不再读取 `package.json` 的 `pnpm` 字段，设置统一放在 `pnpm-workspace.yaml`。另外它有"执行脚本前先检查依赖状态"的行为：若有依赖的安装脚本未获授权，会直接报 `ERR_PNPM_IGNORED_BUILDS` 并拒绝执行**任何**脚本，包括 `tsc`。将来排查"连类型检查都跑不起来"时先看这里。
- TypeScript 7 **已移除 `baseUrl`**，`paths` 直接相对于 `tsconfig.json` 解析。
- 本机 node-gyp 未配置（MSVC 在 D 盘且不在 PATH）。**需要本地编译的原生模块装不上**，选型时避开这一类依赖。

---

## 7. 技术约定

**仓库通用**

- **注释与文档语言**：中文。归档实现 01 的英文 docstring 是历史现状，是否翻译已登记待决（见 [`docs/decisions/README.md`](docs/decisions/README.md) 待决清单）。
- **提交信息**：Conventional Commits（`feat:` / `fix:` / `docs:` / `chore:` / `refactor:` / `test:`），描述可用中文。

**Herald 主体**

- **语言**：TypeScript，ESM（`"type": "module"`）。导入本地模块必须带 `.js` 后缀。
- **严格模式**：`strict` + `noUncheckedIndexedAccess`，全量开启。
- **运行时**：Node >= 22.19。
- **包管理**：pnpm。
- **原生模块**：**禁用**。本机 node-gyp 未配置（MSVC 在 D 盘且不在 PATH），任何需要本地编译的依赖（`better-sqlite3`、`node-pty`、`tiktoken` 等）一律不用。
- **持久化格式**：优先用 JSONL 而非数据库，理由是追加写语义直观、人类可读可 diff、崩溃容错简单，且对齐 dsh / Pi / Codex（Node 22.5+ 已内置 `node:sqlite`，选 JSONL 是架构与学习取舍，而非因为装不上 SQLite）。

**归档实现 02-typescript-codecli（CodeCLI）**

> 以下约定描述归档时的状态，归档后只接受维护性改动。

- **语言**：TypeScript，ESM（`"type": "module"`）。导入本地模块必须带 `.js` 后缀。
- **严格模式**：`strict` + `noUncheckedIndexedAccess`，全量开启。
- **运行时**：Node >= 20（当前开发环境实测 Node 24）。Ink 6 与 React 19 是 UI 层依赖。
- **包管理**：pnpm。依赖安装脚本的授权配置放在 `archive/02-typescript-codecli/pnpm-workspace.yaml`（`allowBuilds` / `onlyBuiltDependencies`），避免 `ERR_PNPM_IGNORED_BUILDS`。
- **分层**：`src/core/` 与 app 逻辑只用 Node 标准库；Ink/React 只允许出现在 `src/app/ui/` 与入口文件。这样核心语义可以脱离终端 UI 测试。
- **职责边界**：命令分发在 `ui/commands.ts`，Agent 会话控制在 `ui/useAgentSession.ts`，`App.tsx` 只负责视图与输入；权限策略在 `app/modes.ts` 与 `tools/policy.ts`，UI 展示在 `ui/mode-presentation.ts`。
- **工具与模式**：8 个工具通过应用层 kind 分类；`manual/accept/plan/auto` 四种模式在 `ToolExecutor` 边界过滤并做 y/n 审批。权限检查必须同时发生在工具列表与执行入口，不能只做 UI 展示。
- **UI**：`<Static>` 承载 transcript，动态区承载 spinner、待执行工具、权限提示、todo 和 composer；不要把需要更新的状态放进 `<Static>`。
- **测试**：`node:test` + `tsx`，全部离线；`tsc --noEmit` 是独立门禁。

**归档实现 01-python-chatcli（Legacy）**

- **语言**：Python，开发与测试环境 3.13（语法层面最低 3.10，PEP 604）。
- **依赖**：仅标准库，零第三方依赖。
- **测试**：离线可跑，不依赖 API key 与网络。不再新增功能。

**实验室（experiments/）**

- 各实验的就地约定以其 README 为准，允许与正式工程不同（例如 `text-protocol` 用 Node 24 原生 TS 剥离、`.ts` 后缀导入、不做类型检查）。原则上保持零依赖；若个别一次性探针出于效率需要引入少量第三方库（如 `deepseek-content-corruption` 使用 `requests`），须在实验 README 中显式声明，且不得外溢到正式工程。

---

## 8. 非目标

以下**明确不在**当前范围内，避免范围蔓延。需要时再单独立项：

- MCP 客户端
- 子代理（subagent）
- Skills（`SKILL.md` 机制）
- 插件系统与 marketplace
- 工作流引擎
- 多用户 / 远程服务 / 云沙箱
- 终端 TUI（富交互）

> **例外**：`archive/02-typescript-codecli` 是当时明确立项的富终端 UI 参考实现（现已归档），不属于 Herald 主体的范围蔓延；Herald 主体自身仍不把 TUI 列为目标。

> **但接缝要留好**：工具注册表就是 MCP 的挂载点，系统提示装配就是 Skills 的挂载点，`LlmAdapter` 就是新 provider 的挂载点。

---

## 9. 参考材料（本机已有）

| 材料 | 位置 | 用途 |
|---|---|---|
| DeepSeek Harness 源码 | `D:\CodeProject\AI\deepseek-harness\` | 工业级参照实现（84 万行 TS，267 包） |
| dsh 设计笔记 | 上述仓库的 `.agents/notes/` | **1910 篇设计笔记**，记录每个子系统的理由与被否决方案 |
| AGENT（早期实现） | `D:\CodeProject\AI\AGENT\` | 同类问题的一份对照答案 |
| 论文原件 | `docs/ref/`（PDF 不入 git） | 已收录 7 篇（ReAct / CoT / Self-Consistency / SayCan / WebGPT / Inner Monologue / Zero-shot CoT）。清单与下载命令见 [`docs/ref/README.md`](docs/ref/README.md) |
| 研究产出 | [`docs/research/`](docs/research/) | 已有五份：ReAct 线三份（后续影响、前史、论文依赖图）、架构对照一份（Codex / Pi）、线上实测一份（deepseek-flash content 污染） |

> **关于 AGENT**：它是很好的镜子，也是危险的拐杖。**建议在阶段一自己写完后再看**——那时它是有价值的对照；提前看就是抄，等于跳过整个学习过程。

> **关于论文**：AI 代读不能替代作者自己读。当前的对照研究是 AI 的阅读产出，**作者尚未读原始论文**，因此其中的判断都还没有经过作者的复述验收。设计结论要等作者读完再谈（见 2.5）。

dsh 子系统速查：

| 主题 | dsh 位置 |
|---|---|
| 事件日志与会话 | `packages/core/session`、`packages/session/session-persistence-jsonl` |
| LLM 流式 | `packages/llm/llm/src/assistant-stream.ts`、`packages/llm/llm-deepseek/src/` |
| 工具执行 | `packages/core/tools`、`docs/tool-execution-pipeline.md` |
| 权限与审批 | `packages/interaction/permission-presets`、`docs/subsystems/approval.md` |
| 上下文压缩 | `packages/compaction/compaction-basic`、`docs/subsystems/compaction.md` |
| 指令文件加载 | `packages/context/agent-instructions` |

---

## 10. 作者备忘

- **最常见的死法是停在阶段一。** 跑通一个能对话、能读文件的 demo 会带来强烈成就感，然后就没有然后了。对抗办法：每阶段有明确交付物与复述验收。
- **AI 不替你写核心逻辑，这条会坚持。** 你会遇到想让它直接给出实现的时刻——那是正常的，说明你正踩在值得学的地方。
