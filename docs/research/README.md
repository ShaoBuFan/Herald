# research —— 研究文件索引

本目录是对照研究的产出，是作者与 AI 共同的成果。

## 上游与下游

```
docs/notes/    作者的阅读原始笔记（AI 不写）
    ↓  提炼
docs/research/ 本目录：事实、证据、判断
    ↓  固化
docs/decisions/   决策：选择与代价
```

**上游是 `docs/notes/`**：作者的阅读现场记录。本目录的内容应当能从那些笔记追溯上去；反过来，**本目录里的判断在作者读进笔记之前，都还没有经过作者的消化**。

**下游是 [`../decisions/`](../decisions/)**：研究文档末尾的「对 Herald 的直接含义」是设计输入，被编进那份待决清单，等作者定夺。

引语不放这里——它们在 [`../ref/`](../ref/)，本文档引用而不复制（PDF 是唯一真相，引语是抄本）。**当前是例外状态**：引语抄本尚未建立，部分正文内嵌了英文块引用，见 [`../ref/README.md`](../ref/README.md) 的「当前状态」。

本目录**不记录各文件的规模（行数）**：它随每次修订漂移，此前正是这一列三次导致索引失真。规模以文件为准。

## 建议阅读顺序

ReAct 这条线的三份文件**不是并列的**，而是一条主线的三段：先弄清 ReAct 从哪来，再弄清它到哪去，最后是读原始论文的路径。

| 顺序 | 文件 | 讲什么 | 证据层级 |
|---|---|---|---|
| 1 | [`react-lineage.md`](react-lineage.md) | **ReAct 之后**：它的提示技巧怎么被原生工具调用（2023-06）与受训练的思考通道先后替换；2023 年无界循环的五条失败机制 | **部分复核**：§2/§3/§4/§9 关于 ReAct 自身的部分已是 PDF 正文级（见该文 §11 补记）；§5 批评线、§6–§8 的非论文材料仍为二手或未验证 |
| 2 | [`react-prehistory.md`](react-prehistory.md) | **ReAct 之前**：推理线与行动线各自走到哪、ReAct 继承了谁、否决了什么 | 七篇 PDF 逐条核对 |
| 3 | [`paper-reading-map.md`](paper-reading-map.md) | **怎么读原始论文**：依赖图、引用矩阵、阅读顺序、尚未取到的 8 篇 | 引用边从 PDF 参考文献表逐条提取 |

**两份主文件为什么没合并**：它们是两次独立调研的产物，证据层级不同（`react-lineage.md` 写于只有摘要页的阶段，`react-prehistory.md` 有七篇 PDF 正文逐条核对）。合并会把这个差异抹平，让未经复核的部分看起来和已复核的一样可靠。各自的「未验证与待补」一节都写明了差异。

**从后往前读也成立**：如果你只关心「现在为什么长这样」而不管历史，直接读 `react-lineage.md` 的 §7（2023 年泡沫的失败机制）与 §9（判决）。

## 另一条线：工程架构对照

[`codex-pi-architecture.md`](codex-pi-architecture.md) 不属于 ReAct 主线，是另一条独立的调研线：读的是 Codex 与 Pi 的源码，不是论文。

| 文件 | 讲什么 | 证据层级 |
|---|---|---|
| [`codex-pi-architecture.md`](codex-pi-architecture.md) | Codex 与 Pi 的内核、协议、工具并发、权限/沙箱、会话持久化对照；以及 CodeCLI 当前所处的位置 | **源码级静态阅读，未运行、未实测** |

> **已移除的一份**：`aslead-chatgpt-plugin.md`（Mattermost aslead-chatgpt 插件的调查，2026-11-22）于 2026-12-01 按作者决定从仓库删除——它持久化了一个非公开公司内部插件的端点路径与归属分析，不适合留在公开库。它回答的问题（「文本协议为什么存在」）的结论已由 `archive/01-python-chatcli/README.md` 的「Mattermost 文本协议」一节覆盖，不再单独成文。历史版本可在 git 历史中找到。

**为什么单列**：它的证据来自两个仓库的源码与仓库内文档，不是论文；结论的时效性也更短（Codex 迭代很快）。不要把它和 ReAct 线的 PDF 级结论混在一起引用。

## 第三条线：线上行为实测

[`deepseek-flash-content-corruption.md`](deepseek-flash-content-corruption.md) 的证据来源与上面两条线都不同：**不是读材料，是本机对线上 API 的实测**。

| 文件 | 讲什么 | 证据层级 |
|---|---|---|
| [`deepseek-flash-content-corruption.md`](deepseek-flash-content-corruption.md) | `deepseek-flash` 在短问候回复上约 50% 概率把异物（思考通道、安全护栏、HTTP 错误页）拼进 `content` 与 `reasoning_content`；`deepseek-v4-pro` 未复现；以及四处调查误判 | **实测级（可重放的请求与原始响应）+ 推断级（机制假设，未证实）** |

**引用注意**：该文的事实部分只有约 180 次请求、单个时间窗、单个账号的样本，触发率不能外推；机制一节全部是推断，不能当结论用。它的价值集中在 §二（原始样本）与 §七（对适配器的设计输入）。

## 设计要点在哪

每份正文末尾都有「对 Herald 的直接含义」一类的小节。**那是设计输入，不是研究结论**——[`../decisions/README.md`](../decisions/README.md) 的待决清单把它们中与 Herald 主体直接相关的条目编了号，并标明每条的证据在哪一节。

**覆盖范围（如实说明）**：目前进清单的是 `react-prehistory.md` §7 的全部 7 条与 `codex-pi-architecture.md` §7 的前 4 条；`codex-pi-architecture.md` §7 第 5–8 条（系统提示可回放、replay vs branch、压缩是内存还是事件、AGENTS.md 缝）与 `react-lineage.md` §10 的 4 条**尚未**进清单——它们仍在研究文件里，需要时再到原文取。

研究文件里保留原文，是为了让每一条判断都能顺着上文读下来。**改动任一处的立场时，两处都要改。**

## 上游材料

原始论文 PDF 在 [`../ref/`](../ref/)（不入 git）。清单、版本说明、重新下载命令见 [`../ref/README.md`](../ref/README.md)。

**注意版本陷阱**：手上的 PDF 版本普遍晚于原始提交（CoT 差近一年），引用边只对特定版本成立。详见 [`paper-reading-map.md`](paper-reading-map.md) 第 0 节。

## 还没做的

- **ReAct 之前的前史，只覆盖了「推理」与「行动」两条线。** 研究本身的前史（比如 RL 与规划社区怎么看 ReAct）没有涉及。
- **论文批评的论战线索不完整。** `react-lineage.md` §5 记录了 Verma et al. 对 ReAct 的批评，但没有覆盖 2023–2024 年围绕 CoT 有效性的那批工作（如 CoT 是否只是表面模式）。
- **中文材料与工程博客未纳入。** 本目录只取一手论文与官方文档。
- **ReAct 线与架构对照都没有实测。** 那两条线的结论全部来自阅读，任何一条都没有在本机复现过。唯一的实测产出是第三条线的 [`deepseek-flash-content-corruption.md`](deepseek-flash-content-corruption.md)，它不涉及论文，也不回答 ReAct 线的问题。
